// แหล่งข้อมูลจริง (รอบหน้า) — เรียก endpoint ตาม DASHBOARD_SPEC ข้อ 6
// คืนค่ารูปแบบเดียวกับ mockSource เพื่อให้ UI ไม่ต้องแก้

// ESP32 ส่งเวลาเป็นวินาที (unix) — แปลงเป็น ms ถ้าค่าน้อยกว่า 1e12
const ms = (t) => (t == null ? t : t < 1e12 ? t * 1000 : t);
const fixDevice = (d) => d && { ...d, last_seen: ms(d.last_seen), last_ok: ms(d.last_ok) };
const fixDevices = (o = {}) => Object.fromEntries(Object.entries(o).map(([k, d]) => [k, fixDevice(d)]));

export function createApiSource({ apiBase, binId }) {
  const url = (p) => `${apiBase}/api/bins/${encodeURIComponent(binId)}${p}`;
  async function get(p) {
    const res = await fetch(url(p), { headers: { Accept: 'application/json' }, cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${p}`);
    return res.json();
  }

  return {
    kind: 'api',
    scenarios: null,
    async getBin() {
      const b = await get('');
      return {
        ...b,
        last_seen: ms(b.last_seen),
        compartments: (b.compartments || []).map((c) => ({ ...c, last_emptied: ms(c.last_emptied) })),
        devices: fixDevices(b.devices),
      };
    },
    async getHistory(range) {
      return (await get(`/history?range=${range}`)).map((r) => ({ ...r, t: ms(r.t) }));
    },
    async getPickups() {
      return (await get('/pickups')).map((p) => ({ ...p, t: ms(p.t) }));
    },
    async getEvents() {
      return (await get('/events')).map((e) => ({ ...e, t: ms(e.t) }));
    },
    async getItems(limit = 30) {
      return (await get(`/items?limit=${limit}`)).map((x) => ({ ...x, t: ms(x.t) }));
    },
    async getDevices() {
      const { incidents, ...d } = await get('/devices');
      return {
        ...fixDevices(d),
        incidents: (incidents || []).map((x) => ({ ...x, t_start: ms(x.t_start), t_end: ms(x.t_end) })),
      };
    },
  };
}
