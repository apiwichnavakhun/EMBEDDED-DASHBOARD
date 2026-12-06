// ตรรกะหลักของถัง BinGO: รับข้อมูลจาก gateway → คำนวณ % / สถานะ / เหตุการณ์ → บันทึก → ส่งให้ Dashboard
import { CFG, step, levelOf, fillFromDistance, median3 } from './logic.js';
import { binConfig, isRecyclable } from './config.js';
import { compKind } from './flex.js';

const DAY = 864e5;
const BKK = 7 * 3600e3;
const RANGES = { '24h': [DAY, 5 * 60e3], '7d': [7 * DAY, 3600e3], '30d': [30 * DAY, 3 * 3600e3] };
const ITEM_RESULTS = ['sorted', 'unmapped', 'rejected', 'not_sent', 'no_class'];

const DUMP_DEVICE = {
  normal:      { state: 'ok' },
  retrying:    { state: 'warn',  message: 'ขยะยังค้างบนถาด กำลังลองเทซ้ำ' },
  item_stuck:  { state: 'error', message: 'ขยะติดถาด เทไม่ลงหลังลองซ้ำ กรุณาเอาออก' },
  check_scale: { state: 'warn',  message: 'ยืนยันน้ำหนักหลังเทไม่ได้ ตรวจตาชั่ง' },
  servo_error: { state: 'error', message: 'servo หมุนไม่ครบรอบ ตรวจไฟเลี้ยง servo' },
};

const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const dayKey = (t) => new Date(t + BKK).toISOString().slice(0, 10);

function newCompartment() {
  return { seen: false, fill: null, raw: [], level: 'ok', armed: false, peak: 0, distance_mm: null, sensorOk: false,
    weight_g: 0, items: 0, classes: {}, lastEmptied: null };
}
const newDevice = () => ({ state: null, message: null, last_seen: null, last_ok: null, info: {} });

export function createBinService({ store, notify = async () => false, log = console }) {
  let states = {};

  function ensure(id) {
    const cfg = binConfig(id);
    const s = (states[id] ||= { lastSeen: 0, offline: false, tray_g: null, dump_status: null, env: {}, rssi: null,
      compartments: [], devices: {} });
    while (s.compartments.length < cfg.compartments.length) s.compartments.push(newCompartment());
    for (const k of ['camera', 'servo', 'sensor_node']) s.devices[k] ||= newDevice();
    return { s, cfg };
  }

  const save = (id) => store.saveState(id, states[id]).catch((e) => log.error('saveState', e.message));

  /** เปลี่ยนสถานะอุปกรณ์ + เปิด/ปิดประวัติปัญหา */
  async function setDevice(id, key, state, message, now, info) {
    const d = states[id].devices[key];
    if (info) d.info = { ...d.info, ...info };
    if (state !== 'unresponsive') d.last_seen = now;
    if (state === 'ok') d.last_ok = now;
    if (d.state === state && d.message === message) return;
    if (d.state && d.state !== 'ok') await store.closeIncident(id, key, now);
    if (state !== 'ok') await store.openIncident({ bin_id: id, device: key, state, message, t_start: now });
    d.state = state; d.message = state === 'ok' ? null : message;
  }

  function compartmentLabel(cfg, i) {
    return cfg.compartments.length > 1 ? `${cfg.name} · ช่อง${cfg.compartments[i].name}` : cfg.name;
  }

  return {
    async init() {
      states = await store.loadStates();
      log.log(`binService: โหลดสถานะ ${Object.keys(states).length} ถัง (${store.kind})`);
    },

    /** POST /api/telemetry (และ /api/update แบบเดิมที่ส่ง fill มาตรงๆ) */
    async ingestTelemetry(id, body, now = Date.now()) {
      const { s, cfg } = ensure(id);
      const dists = Array.isArray(body.distance_mm) ? body.distance_mm.map(num) : [];
      const legacy = num(body.fill);
      const fired = [];

      for (const [i, cc] of cfg.compartments.entries()) {
        const c = s.compartments[i];
        let raw;
        if (legacy != null && !dists.length) {
          if (i > 0) continue;
          raw = Math.max(0, Math.min(100, legacy));
        } else {
          const d = dists[cc.sensor ?? i] ?? null;
          c.distance_mm = d;
          raw = fillFromDistance(d, cc.emptyMm, cc.fullMm);
        }
        c.sensorOk = raw != null;
        if (raw == null) continue;
        c.raw = [...c.raw, raw].slice(-3);
        const fill = median3(c.raw);
        const prev = c.fill;
        if (!c.seen) { // ครั้งแรก: ตั้งค่าเริ่มต้นโดยไม่แจ้งเตือน (กันแจ้งซ้ำหลังรีสตาร์ต)
          Object.assign(c, { seen: true, fill, level: levelOf(fill), armed: levelOf(fill) !== 'ok', peak: fill });
          continue;
        }
        const r = step(c.level, fill, c.armed);
        Object.assign(c, { level: r.level, armed: r.armed, fill });
        const bigDrop = prev != null && prev - fill >= 30 && fill <= CFG.emptyAt + 5;
        if (r.event === 'emptied' || bigDrop) {
          await store.insertPickup({ bin_id: id, t: now, compartment: i, before: Math.max(c.peak, prev ?? 0),
            weight_g: c.weight_g, items: c.items });
          Object.assign(c, { peak: fill, weight_g: 0, items: 0, classes: {}, lastEmptied: now });
        } else {
          c.peak = Math.max(c.peak, fill);
        }
        if (r.event) fired.push({ i, type: r.event, fill });
      }

      // อุปกรณ์
      if ('node_online' in body) {
        const online = body.node_online !== false;
        await setDevice(id, 'sensor_node', online ? 'ok' : 'unresponsive', online ? null : 'บอร์ดเซนเซอร์ไม่ตอบ ESP-NOW', now);
        const dump = DUMP_DEVICE[body.dump_status] || DUMP_DEVICE.normal;
        if (online) await setDevice(id, 'servo', dump.state, dump.message || null, now);
        else await setDevice(id, 'servo', 'unresponsive', 'บอร์ดเซนเซอร์ไม่ตอบ', now);
        s.dump_status = DUMP_DEVICE[body.dump_status] ? body.dump_status : 'normal';
      }
      if (typeof body.camera_ok === 'boolean') {
        if (!body.camera_ok) await setDevice(id, 'camera', 'error', String(body.camera_error || 'กล้องไม่ตอบผ่าน UART').slice(0, 120), now);
        else if (body.yolo_error) await setDevice(id, 'camera', 'warn', `ส่งภาพไปจำแนกไม่สำเร็จ: ${String(body.yolo_error).slice(0, 80)}`, now);
        else await setDevice(id, 'camera', 'ok', null, now);
      }

      s.tray_g = num(body.tray_g);
      s.env = { temp_c: num(body.env?.temp_c), humidity: num(body.env?.humidity), lux: num(body.env?.lux) };
      s.rssi = num(body.rssi);
      s.lastSeen = now;
      if (s.offline) { s.offline = false; await store.insertEvent({ bin_id: id, t: now, type: 'online', compartment: null, fill: null, notified: false }); }

      await store.insertTelemetry({
        bin_id: id, t: now, fills: s.compartments.map((c) => c.fill), dists: dists.slice(0, 4),
        tray_g: s.tray_g, dump_status: s.dump_status, node_online: 'node_online' in body ? body.node_online !== false : null,
        camera_ok: typeof body.camera_ok === 'boolean' ? body.camera_ok : null,
        temp_c: s.env.temp_c, humidity: s.env.humidity, lux: s.env.lux, rssi: s.rssi,
      });

      for (const ev of fired) {
        const comp = s.compartments[ev.i];
        let notified = false;
        try {
          notified = await notify(ev.type, { name: compartmentLabel(cfg, ev.i), binName: cfg.name, kind: compKind(cfg.compartments[ev.i]),
            fill: comp.fill, level: comp.level, updatedAt: now });
        } catch (e) { log.error('notify', e.message); }
        await store.insertEvent({ bin_id: id, t: now, type: ev.type, compartment: ev.i, fill: ev.fill, notified });
      }
      await save(id);
      return { ok: true, fills: s.compartments.map((c) => c.fill), events: fired.map((e) => ({ compartment: e.i, type: e.type })) };
    },

    /** POST /api/items — ขยะ 1 ชิ้นที่ gateway จำแนกแล้ว */
    async ingestItem(id, body, now = Date.now()) {
      const { s, cfg } = ensure(id);
      const t = now - Math.max(0, Math.min(3600e3, num(body.age_ms) ?? 0));
      const cls = body.class ? String(body.class).toLowerCase().slice(0, 40) : null;
      const sortBin = num(body.sort_bin);
      const ci = cfg.compartments.findIndex((c) => c.sortBin === sortBin);
      const result = ITEM_RESULTS.includes(body.result) ? body.result : 'sorted';
      const w = num(body.weight_g);
      const weight = w != null && w > 0 ? Math.round(w) : null;
      const conf = num(body.confidence);
      const row = { bin_id: id, t, class: cls, confidence: conf != null ? Math.max(0, Math.min(1, conf)) : null,
        sort_bin: sortBin, compartment: ci >= 0 ? ci : null, weight_g: weight, result, recyclable: isRecyclable(cls) };
      await store.insertItem(row);
      if (result === 'sorted' && ci >= 0) {
        const c = s.compartments[ci];
        c.weight_g += weight || 0; c.items += 1;
        if (cls) c.classes[cls] = (c.classes[cls] || 0) + 1;
        const sv = s.devices.servo.info;
        const today = dayKey(now);
        sv.sorted_today = sv.day === today ? (sv.sorted_today || 0) + 1 : 1;
        sv.day = today;
        sv.last_action = `เทลงช่อง${cfg.compartments[ci].name}`;
      }
      if (cls) s.devices.camera.info.last_result = `${cls}${conf != null ? ` ${Math.round(conf * 100)}%` : ''}`;
      await save(id);
      return { ok: true, compartment: row.compartment };
    },

    /** เรียกทุกนาที: ตรวจถังที่เงียบเกิน 5 นาที */
    async checkOffline(now = Date.now()) {
      for (const [id, s] of Object.entries(states)) {
        if (s.offline || !s.lastSeen || now - s.lastSeen <= CFG.offlineMs) continue;
        s.offline = true;
        await store.insertEvent({ bin_id: id, t: now, type: 'offline', compartment: null, fill: null, notified: false });
        for (const k of ['camera', 'servo', 'sensor_node']) await setDevice(id, k, 'unresponsive', 'ถังออฟไลน์', now);
        await save(id);
      }
    },

    async prune(days = 90) { await store.prune(Date.now() - days * DAY); },

    /** ข้อมูลสำหรับข้อความสถานะใน LINE */
    lineStatus() {
      const out = [];
      for (const [id, s] of Object.entries(states)) {
        const cfg = binConfig(id);
        s.compartments.forEach((c, i) => {
          if (i < cfg.compartments.length) out.push({ name: compartmentLabel(cfg, i), binName: cfg.name, kind: compKind(cfg.compartments[i]),
            fill: c.fill, level: c.level, updatedAt: s.lastSeen });
        });
      }
      return out;
    },

    /** ข้อมูลสำหรับข้อความ "ประวัติการเก็บ" ใน LINE */
    async lineHistory(id) {
      const { s, cfg } = ensure(id);
      const pickups = await store.pickups(id, Date.now() - 30 * DAY);
      return {
        binName: cfg.name,
        compartments: cfg.compartments.map((cc, i) => ({
          name: cc.name, kind: compKind(cc),
          count: pickups.filter((p) => p.compartment === i).length,
          lastEmptied: s.compartments[i]?.lastEmptied || null,
        })),
        pickups,
      };
    },

    /** ผู้ใช้แจ้งปัญหาผ่าน LINE → บันทึกเป็นเหตุการณ์ type 'report' (แสดงใน Dashboard) */
    async addReport(id, message, now = Date.now()) {
      const text = String(message).replace(/\s+/g, ' ').trim().slice(0, 200);
      await store.insertEvent({ bin_id: id, t: now, type: 'report', compartment: null, fill: null, notified: false, message: text });
      return text;
    },

    hasBin: (id) => !!states[id],

    // ---------- อ่าน (Dashboard) ----------
    getBin(id) {
      const { s, cfg } = ensure(id);
      return {
        bin_id: id, name: cfg.name, last_seen: s.lastSeen || null,
        tray_g: s.tray_g, dump_status: s.dump_status, env: s.env, rssi: s.rssi,
        compartments: cfg.compartments.map((cc, i) => {
          const c = s.compartments[i];
          return { index: i, name: cc.name, sort_bin: cc.sortBin, fill: c.fill, level: c.level, sensor_ok: c.sensorOk,
            distance_mm: c.distance_mm, weight_g: c.weight_g, items: c.items, classes: c.classes, last_emptied: c.lastEmptied };
        }),
        devices: Object.fromEntries(Object.entries(s.devices).map(([k, d]) => [k, { ...d }])),
      };
    },
    async getHistory(id, range) {
      const [span, bucket] = RANGES[range] || RANGES['24h'];
      const n = binConfig(id).compartments.length;
      const rows = await store.history(id, Date.now() - span, bucket);
      return rows.map((r) => ({ ...r, fills: r.fills ? r.fills.slice(0, n) : null }));
    },
    getPickups: (id) => store.pickups(id, Date.now() - 30 * DAY),
    getEvents: (id) => store.events(id, Date.now() - 30 * DAY),
    getItems: (id, limit) => store.items(id, Date.now() - 30 * DAY, limit),
    async getDevices(id) {
      const bin = this.getBin(id);
      return { ...bin.devices, incidents: await store.incidents(id, Date.now() - 30 * DAY) };
    },
  };
}
