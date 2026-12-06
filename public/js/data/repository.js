// ชั้นข้อมูลที่ UI เรียกใช้ — รวมข้อมูลจาก source (mock หรือ api) แล้วคำนวณสิ่งที่หน้าจอต้องใช้
// UI ห้ามเรียก source ตรงๆ เพื่อให้สลับ mock -> api ได้โดยไม่แก้ UI
import { CFG, deriveStatus, deriveDevice, levelOf, worstStatus, isRecyclable, CLASS_META } from './status.js';
import { createMockSource } from './mockSource.js';
import { createApiSource } from './apiSource.js';

const H = 3600e3;
const DAY = 24 * H;
const BKK = 7 * H;
const hourOf = (t) => new Date(t + BKK).getUTCHours();

export function createSource(config) {
  return config.dataSource === 'api' ? createApiSource(config) : createMockSource(config);
}

const fillAt = (p, i) => (p.fills ? p.fills[i] : null);

/** อัตราเพิ่มเฉลี่ย (% ต่อชั่วโมง) ของช่อง i แยกตามชั่วโมงของวัน จากข้อมูลรายชั่วโมง 7 วัน
 *  (จุดรายชั่วโมงเก็บค่าสูงสุดของชั่วโมง ส่วนต่างระหว่างจุด = ขยะที่เพิ่มในชั่วโมงของจุดหลัง) */
function hourlyProfile(points, i) {
  const sum = new Array(24).fill(0), n = new Array(24).fill(0);
  let prev = null;
  for (const p of points) {
    const f = fillAt(p, i);
    if (f == null) continue;
    if (prev) {
      const d = f - prev.f;
      const dtH = (p.t - prev.t) / H;
      if (dtH > 0 && dtH <= 3 && d >= 0 && prev.f < 99) {
        const h = hourOf(p.t);
        sum[h] += d / dtH; n[h]++;
      }
    }
    prev = { t: p.t, f };
  }
  return sum.map((s, h) => (n[h] ? s / n[h] : 0));
}

/** พยากรณ์เวลาที่ถึง 90% โดยเดินตามพฤติกรรมรายชั่วโมงย้อนหลัง */
function forecastFull(fill, now, profile) {
  if (fill == null) return null;
  if (fill >= CFG.full) return { reached: true };
  if (!profile.some((v) => v > 0)) return null;
  let f = fill, t = now;
  const stepMs = 10 * 60e3;
  while (t - now < 3 * DAY) {
    f += profile[hourOf(t)] * (stepMs / H);
    t += stepMs;
    if (f >= CFG.full) return { t };
  }
  return { beyond: true };
}

function peakWindow(profile) {
  let best = 0, at = 0;
  for (let h = 0; h < 24; h++) {
    const v = profile[h] + profile[(h + 1) % 24];
    if (v > best) { best = v; at = h; }
  }
  return best > 0 ? { from: at, to: (at + 2) % 24, rate: best / 2 } : null;
}

/** รวมเป็นแท่ง: 24 ชม. = แท่งละ 2 ชม., 7/30 วัน = แท่งละวัน */
function buckets(points, range) {
  const size = range === '24h' ? 2 * H : DAY;
  const map = new Map();
  for (const p of points) {
    const k = Math.floor((p.t + BKK) / size) * size - BKK;
    const b = map.get(k) || { t: k, recycle: 0, non_recycle: 0, weight_g: 0 };
    b.recycle += p.recycle || 0; b.non_recycle += p.non_recycle || 0; b.weight_g += p.weight_g || 0;
    map.set(k, b);
  }
  return [...map.values()].sort((a, b) => a.t - b.t);
}

function wasteSummary(compartments) {
  const classes = {};
  for (const c of compartments) for (const [k, v] of Object.entries(c.classes || {})) classes[k] = (classes[k] || 0) + v;
  let recycle = 0, non = 0;
  for (const [k, v] of Object.entries(classes)) { if (isRecyclable(k)) recycle += v; else non += v; }
  const total = recycle + non;
  const order = Object.keys(CLASS_META);
  return {
    recycle, non_recycle: non, total,
    pctRecycle: total ? Math.round((recycle / total) * 100) : 0,
    classes: Object.entries(classes).sort((a, b) => b[1] - a[1] || order.indexOf(a[0]) - order.indexOf(b[0])),
  };
}

export function createRepository(source) {
  return {
    isMock: source.kind === 'mock',
    scenarios: source.scenarios,
    getScenario: () => source.getScenario?.(),
    setScenario: (id) => source.setScenario?.(id),

    async getHome() {
      const [bin, events, h7] = await Promise.all([source.getBin(), source.getEvents(), source.getHistory('7d')]);
      const now = Date.now();
      const offline = !bin.last_seen || now - bin.last_seen > CFG.offlineMs;
      const compartments = (bin.compartments || []).map((c, i) => {
        const hasFill = c.fill != null;
        const level = c.level || (hasFill ? levelOf(c.fill) : 'ok');
        const status = offline ? 'offline' : !hasFill ? 'nodata'
          : deriveStatus({ level, fill: c.fill, lastSeen: bin.last_seen, lastEmptiedAt: c.last_emptied, now });
        return {
          ...c, status,
          forecast: offline || !hasFill ? null : forecastFull(c.fill, now, hourlyProfile(h7, i)),
        };
      });
      const status = worstStatus(compartments.map((c) => c.status));
      const lead = compartments.find((c) => c.status === status) || compartments[0];
      const weightTotal = compartments.reduce((s, c) => s + (c.weight_g || 0), 0);
      const devices = Object.fromEntries(Object.entries(bin.devices || {}).map(([k, d]) => [k, { ...d, state: deriveDevice(d, offline) }]));
      return {
        name: bin.name, lastSeen: bin.last_seen, online: !offline, status, lead,
        compartments,
        weight: { g: weightTotal, items: compartments.reduce((s, c) => s + (c.items || 0), 0) },
        waste: wasteSummary(compartments),
        devices, env: bin.env || {}, dumpStatus: bin.dump_status,
        recentEvents: events.slice(0, 3),
      };
    },

    async getDevices() {
      const d = await source.getDevices();
      const bin = await source.getBin();
      const offline = !bin.last_seen || Date.now() - bin.last_seen > CFG.offlineMs;
      const { incidents, ...devs } = d;
      return {
        ...Object.fromEntries(Object.entries(devs).map(([k, x]) => [k, { ...x, state: deriveDevice(x, offline) }])),
        incidents: incidents || [],
      };
    },

    async getHistory(range) {
      const [bin, points, h7, pickups, events, items, devices] = await Promise.all([
        source.getBin(),
        source.getHistory(range),
        range === '7d' ? null : source.getHistory('7d'),
        source.getPickups(), source.getEvents(), source.getItems(30), this.getDevices(),
      ]);
      const now = Date.now();
      const names = (bin.compartments || []).map((c) => c.name);
      const since = now - (range === '30d' ? 30 : range === '7d' ? 7 : 1) * DAY;
      const ref = range === '7d' ? points : h7;
      // ช่วงที่ขยะเพิ่มเร็วสุด: รวมทุกช่อง
      const profiles = names.map((_, i) => hourlyProfile(ref, i));
      const combined = new Array(24).fill(0).map((_, h) => profiles.reduce((s, p) => s + p[h], 0));

      const p30 = pickups.filter((p) => p.t >= now - 30 * DAY);
      const withGap = p30.map((p) => {
        const prev = p30.find((q) => q.t < p.t && q.compartment === p.compartment);
        return { ...p, gap: prev ? p.t - prev.t : null };
      });
      const gaps = withGap.map((p) => p.gap).filter(Boolean);
      const totals = points.reduce((s, p) => ({ r: s.r + (p.recycle || 0), n: s.n + (p.non_recycle || 0), w: s.w + (p.weight_g || 0) }), { r: 0, n: 0, w: 0 });

      return {
        range, names,
        points,
        events: events.filter((e) => e.t >= since),
        allEvents: events.filter((e) => e.t >= now - 30 * DAY),
        pickups: withGap,
        items,
        stats: {
          lastPickup: withGap[0] || null,
          avgInterval: gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : null,
          count30: p30.length,
          peak: peakWindow(combined),
          avgBefore: p30.length ? Math.round(p30.reduce((s, p) => s + p.before, 0) / p30.length) : null,
        },
        waste: { buckets: buckets(points, range), recycle: totals.r, non_recycle: totals.n, weight_g: totals.w },
        devices,
      };
    },
  };
}

