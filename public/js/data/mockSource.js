// แหล่งข้อมูลจำลองของถัง BinGO (2 ช่อง) — คืนค่ารูปแบบเดียวกับ API จริง (ดู README "Data contract")
// เวลาเป็น milliseconds ทั้งหมด
import { replay, levelOf, isRecyclable } from './status.js';

const STEP = 10 * 60e3;
const DAY = 864e5;
const BKK = 7 * 3600e3;

// อัตราเพิ่มของขยะ (% ต่อ 10 นาที) ตามชั่วโมงของวัน (เวลาไทย)
const HOURLY = [0.02, 0.01, 0.01, 0.01, 0.02, 0.05, 0.15, 0.45, 0.55, 0.5, 0.6, 1.2,
  1.4, 1.0, 0.6, 0.55, 0.9, 1.0, 0.7, 0.4, 0.35, 0.3, 0.15, 0.05];

// ช่องของถัง (ตรงกับ server/config.js)
const COMPARTMENTS = [
  { name: 'พลาสติก', sort_bin: 1, rate: 0.7, pctPerItem: 1.6, mix: [['plastic', 1]] },
  { name: 'ทั่วไป', sort_bin: 3, rate: 1.0, pctPerItem: 1.1, mix: [['general', 0.45], ['organic', 0.25], ['paper', 0.2], ['metal', 0.1]] },
];
const WEIGHT = { plastic: [12, 40], metal: [15, 60], paper: [5, 30], general: [30, 150], organic: [50, 250] };

export const SCENARIOS = [
  { id: 'normal',  label: 'ปกติ' },
  { id: 'near',    label: 'ใกล้เต็ม' },
  { id: 'full',    label: 'เต็ม' },
  { id: 'emptied', label: 'เทแล้ว' },
  { id: 'offline', label: 'ออฟไลน์' },
  { id: 'camera',  label: 'กล้องเสีย' },
  { id: 'servo',   label: 'ขยะติดถาด' },
];
const TARGET = { normal: [46, 31], near: [76, 40], full: [93, 62], emptied: [92, 55], offline: [58, 44], camera: [52, 38], servo: [61, 47] };

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hourOf = (t) => new Date(t + BKK).getUTCHours();
const isWeekend = (t) => { const d = new Date(t + BKK).getUTCDay(); return d === 0 || d === 6; };
const round1 = (v) => Math.round(v * 10) / 10;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function pick(mix, r) { let acc = 0; for (const [k, p] of mix) { acc += p; if (r < acc) return k; } return mix[mix.length - 1][0]; }

/** จำลองระดับของช่องเดียว คืน fill[] และ map index -> ระดับก่อนเท */
function simulate(ts, comp, target, rnd, tailFrom) {
  const fill = new Array(ts.length);
  const pickupAt = new Map();
  let f = 2;
  for (let i = 0; i < ts.length; i++) {
    const t = ts[i];
    const h = hourOf(t);
    const wk = isWeekend(t) ? 0.45 : 1;
    const dt = i ? (t - ts[i - 1]) / STEP : 1;
    f += HOURLY[h] * wk * comp.rate * (0.6 + 0.8 * rnd()) * dt;
    if (t < tailFrom) {
      const work = !isWeekend(t) && h >= 8 && h <= 17;
      if ((f >= 88 && work && rnd() < 0.22) || (f >= 72 && h === 8 && !isWeekend(t) && rnd() < 0.35)) {
        pickupAt.set(i, round1(Math.min(f, 100)));
        f = rnd() * 3;
      }
      f = Math.min(f, 100);
    }
    fill[i] = f;
  }
  // ปรับช่วงหลังการเทครั้งล่าสุดให้จบที่ค่าเป้าหมายของสถานการณ์
  const last = Math.max(0, ...pickupAt.keys());
  const base = fill[last];
  const k = fill[ts.length - 1] - base > 0.5 ? (target - base) / (fill[ts.length - 1] - base) : 1;
  for (let i = last + 1; i < ts.length; i++) fill[i] = Math.min(100, base + (fill[i] - base) * k);
  return { fill, pickupAt };
}

function build(scenario, now) {
  const rnd = mulberry32(20261206);
  const end = scenario === 'offline' ? now - 47 * 60e3 : scenario === 'emptied' ? now - 9 * 60e3 : now;
  const ts = [];
  for (let t = Math.floor((end - 30 * DAY) / STEP) * STEP; t < end; t += STEP) ts.push(t);
  ts.push(end);
  const tailFrom = end - 18 * 3600e3;

  const sims = COMPARTMENTS.map((c, ci) => simulate(ts, c, TARGET[scenario][ci], mulberry32(100 + ci), tailFrom));

  // เพิ่งเท: ช่องพลาสติกถูกเทเมื่อ 8 นาทีก่อน
  if (scenario === 'emptied') {
    const n = ts.length;
    sims[0].pickupAt.set(n, round1(sims[0].fill[n - 1]));
    [[now - 8 * 60e3, 2.4], [now - 4 * 60e3, 2.9], [now - 20e3, 3.3]].forEach(([t, v]) => {
      ts.push(t); sims[0].fill.push(v);
      sims[1].fill.push(sims[1].fill[sims[1].fill.length - 1] + 0.1);
    });
  }

  // ขยะทีละชิ้น + สถานะตั้งแต่เทครั้งล่าสุด
  const readings = ts.map((t, i) => ({ t, fills: sims.map((s) => round1(s.fill[i])) }));
  const items = [];
  const pickups = [];
  const state = COMPARTMENTS.map(() => ({ acc: 0, weight_g: 0, items: 0, classes: {}, last_emptied: null }));
  for (let i = 0; i < ts.length; i++) {
    COMPARTMENTS.forEach((comp, ci) => {
      const s = state[ci];
      const sim = sims[ci];
      let d;
      if (sim.pickupAt.has(i)) {
        pickups.push({ t: ts[i], compartment: ci, before: sim.pickupAt.get(i), weight_g: s.weight_g, items: s.items });
        Object.assign(s, { acc: 0, weight_g: 0, items: 0, classes: {}, last_emptied: ts[i] });
        d = sim.fill[i];
      } else {
        d = i ? Math.max(0, sim.fill[i] - sim.fill[i - 1]) : sim.fill[i];
      }
      s.acc += d / comp.pctPerItem;
      while (s.acc >= 1) {
        s.acc -= 1;
        const cls = pick(comp.mix, rnd());
        const [lo, hi] = WEIGHT[cls];
        const w = Math.round(lo + rnd() * (hi - lo));
        const t = ts[i] - Math.round(rnd() * STEP * 0.9);
        items.push({ t, class: cls, confidence: round1(60 + rnd() * 38) / 100, sort_bin: comp.sort_bin, compartment: ci, weight_g: w, result: 'sorted' });
        s.weight_g += w; s.items += 1; s.classes[cls] = (s.classes[cls] || 0) + 1;
        if (rnd() < 0.03) items.push({ t: t - 40e3, class: null, confidence: null, sort_bin: null, compartment: null, weight_g: w, result: 'no_class' });
      }
    });
  }
  items.sort((a, b) => a.t - b.t);

  // อุปกรณ์
  const lastSeen = readings[readings.length - 1].t;
  const lastItem = items.filter((x) => x.result === 'sorted').pop();
  const devices = {
    camera: { state: 'ok', message: null, last_seen: lastSeen, last_ok: lastSeen,
      info: { last_result: lastItem ? `${lastItem.class} ${Math.round(lastItem.confidence * 100)}%` : null } },
    servo: { state: 'ok', message: null, last_seen: lastSeen, last_ok: lastSeen,
      info: { last_action: `เทลงช่อง${COMPARTMENTS[lastItem?.compartment ?? 0].name}`, sorted_today: 23 } },
    sensor_node: { state: 'ok', message: null, last_seen: lastSeen, last_ok: lastSeen, info: {} },
  };
  let dump = 'normal';
  if (scenario === 'camera') Object.assign(devices.camera, { state: 'error', message: 'no reply over UART', last_ok: now - 6 * 60e3 });
  if (scenario === 'servo') {
    dump = 'item_stuck';
    Object.assign(devices.servo, { state: 'error', message: 'ขยะติดถาด เทไม่ลงหลังลองซ้ำ กรุณาเอาออก', last_ok: now - 3 * 60e3 });
  }

  const incidents = [
    { device: 'sensor_node', state: 'unresponsive', t_start: now - 3 * DAY - 5.2 * 3600e3, t_end: now - 3 * DAY - 4.9 * 3600e3, message: 'บอร์ดเซนเซอร์ไม่ตอบ ESP-NOW' },
    { device: 'servo', state: 'error', t_start: now - 9 * DAY - 2 * 3600e3, t_end: now - 9 * DAY - 1.9 * 3600e3, message: 'ขยะติดถาด เทไม่ลงหลังลองซ้ำ กรุณาเอาออก' },
    { device: 'camera', state: 'warn', t_start: now - 14 * DAY - 13 * 3600e3, t_end: now - 14 * DAY - 12.6 * 3600e3, message: 'ส่งภาพไปจำแนกไม่สำเร็จ: YOLO HTTP error' },
    { device: 'servo', state: 'warn', t_start: now - 21 * DAY - 6 * 3600e3, t_end: now - 21 * DAY - 5.9 * 3600e3, message: 'ยืนยันน้ำหนักหลังเทไม่ได้ ตรวจตาชั่ง' },
  ];
  if (scenario === 'camera') incidents.unshift({ device: 'camera', state: 'error', t_start: devices.camera.last_ok, t_end: null, message: devices.camera.message });
  if (scenario === 'servo') incidents.unshift({ device: 'servo', state: 'error', t_start: devices.servo.last_ok, t_end: null, message: devices.servo.message });
  if (scenario === 'offline') {
    for (const k of ['camera', 'servo', 'sensor_node']) incidents.unshift({ device: k, state: 'unresponsive', t_start: lastSeen + 5 * 60e3, t_end: null, message: 'ถังออฟไลน์' });
  }

  return { scenario, readings, items, pickups: pickups.reverse(), state, devices, dump, incidents };
}

export function createMockSource({ binId }) {
  let scenario = 'normal';
  let db = build(scenario, Date.now());
  const live = mulberry32(42);

  // จำลอง gateway ส่งข้อมูลทุก ~30 วินาที (ไม่ส่งเมื่อออฟไลน์)
  function tick() {
    if (db.scenario === 'offline') return;
    const now = Date.now();
    const last = db.readings[db.readings.length - 1];
    if (now - last.t < 15e3) return;
    const h = hourOf(now);
    const fills = last.fills.map((f, ci) => round1(Math.min(100,
      f + HOURLY[h] * COMPARTMENTS[ci].rate * (isWeekend(now) ? 0.45 : 1) * (0.5 + live()) * ((now - last.t) / STEP))));
    db.readings.push({ t: now, fills });
    for (const k of Object.keys(db.devices)) db.devices[k].last_seen = now;
  }

  const latency = () => sleep(120 + Math.random() * 220);
  const compartmentsNow = () => {
    const last = db.readings[db.readings.length - 1];
    return COMPARTMENTS.map((c, ci) => {
      const recent = db.readings.slice(-150).map((r) => ({ t: r.t, fill: r.fills[ci] }));
      const s = db.state[ci];
      return {
        index: ci, name: c.name, sort_bin: c.sort_bin, fill: last.fills[ci],
        level: recent.length ? replay(recent).level : levelOf(last.fills[ci]),
        sensor_ok: true, distance_mm: Math.round(350 - (last.fills[ci] / 100) * 290),
        weight_g: s.weight_g, items: s.items, classes: { ...s.classes }, last_emptied: s.last_emptied,
      };
    });
  };

  return {
    kind: 'mock',
    scenarios: SCENARIOS,
    getScenario: () => scenario,
    setScenario(id) {
      if (!TARGET[id]) return;
      scenario = id;
      db = build(id, Date.now());
    },

    // GET /api/bins/:id
    async getBin() {
      await latency(); tick();
      const last = db.readings[db.readings.length - 1];
      return {
        bin_id: binId, name: 'BinGO CEDT', last_seen: last.t,
        tray_g: 0, dump_status: db.dump,
        env: { temp_c: 29.4, humidity: 63, lux: 310 }, rssi: -61,
        compartments: compartmentsNow(),
        devices: structuredClone(db.devices),
      };
    },

    // GET /api/bins/:id/history?range=24h|7d|30d
    async getHistory(range) {
      await latency();
      const now = Date.now();
      const span = range === '30d' ? 30 * DAY : range === '7d' ? 7 * DAY : DAY;
      const bucket = range === '30d' ? 3 * 3600e3 : range === '7d' ? 3600e3 : 10 * 60e3;
      const map = new Map();
      const at = (t) => {
        const b = Math.floor(t / bucket) * bucket;
        if (!map.has(b)) map.set(b, { t: b, fills: null, weight_g: 0, recycle: 0, non_recycle: 0 });
        return map.get(b);
      };
      for (const r of db.readings) {
        if (r.t < now - span) continue;
        const p = at(r.t);
        p.fills = p.fills ? p.fills.map((f, i) => Math.max(f, r.fills[i])) : [...r.fills];
      }
      for (const x of db.items) {
        if (x.t < now - span || x.result !== 'sorted') continue;
        const p = at(x.t);
        p.weight_g += x.weight_g;
        if (isRecyclable(x.class)) p.recycle++; else p.non_recycle++;
      }
      return [...map.values()].sort((a, b) => a.t - b.t);
    },

    // GET /api/bins/:id/pickups
    async getPickups() { await latency(); return db.pickups.map((p) => ({ ...p })); },

    // GET /api/bins/:id/events (ใหม่สุดก่อน)
    async getEvents() {
      await latency();
      const ev = [];
      COMPARTMENTS.forEach((_, ci) => {
        replay(db.readings.map((r) => ({ t: r.t, fill: r.fills[ci] }))).events
          .forEach((e) => ev.push({ ...e, compartment: ci, notified: true }));
      });
      if (db.scenario === 'offline') {
        ev.push({ t: db.readings[db.readings.length - 1].t + 5 * 60e3, type: 'offline', compartment: null, fill: null, notified: false });
      }
      return ev.sort((a, b) => b.t - a.t);
    },

    // GET /api/bins/:id/items?limit=
    async getItems(limit = 30) {
      await latency();
      return db.items.slice(-limit).reverse().map((x) => ({ ...x }));
    },

    // GET /api/bins/:id/devices
    async getDevices() {
      await latency();
      return { ...structuredClone(db.devices), incidents: db.incidents.map((x) => ({ ...x })) };
    },
  };
}
