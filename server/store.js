// ที่เก็บข้อมูล: Postgres เมื่อมี DATABASE_URL (ใช้งานจริง), ไม่มีก็เก็บในหน่วยความจำ (ทดสอบ/พัฒนา)
// ทั้งสองแบบมีฟังก์ชันเหมือนกัน เวลาเป็น ms ทั้งหมด

const SCHEMA = `
create table if not exists bin_state (bin_id text primary key, data jsonb not null, updated_at timestamptz not null default now());
create table if not exists telemetry (
  id bigserial primary key, bin_id text not null, t timestamptz not null,
  fill1 real, fill2 real, fill3 real, fill4 real,
  dist1 int, dist2 int, dist3 int, dist4 int,
  tray_g int, dump_status text, node_online boolean, camera_ok boolean,
  temp_c real, humidity real, lux real, rssi int);
create index if not exists telemetry_bin_t on telemetry (bin_id, t);
create table if not exists items (
  id bigserial primary key, bin_id text not null, t timestamptz not null,
  class text, confidence real, sort_bin int, compartment int, weight_g int, result text, recyclable boolean);
create index if not exists items_bin_t on items (bin_id, t);
create table if not exists events (
  id bigserial primary key, bin_id text not null, t timestamptz not null,
  type text not null, compartment int, fill real, notified boolean not null default false, message text);
create index if not exists events_bin_t on events (bin_id, t);
create table if not exists pickups (
  id bigserial primary key, bin_id text not null, t timestamptz not null,
  compartment int, before real, weight_g int, items int);
create index if not exists pickups_bin_t on pickups (bin_id, t);
create table if not exists incidents (
  id bigserial primary key, bin_id text not null, device text not null, state text not null,
  message text, t_start timestamptz not null, t_end timestamptz);
create index if not exists incidents_bin_t on incidents (bin_id, t_start);
`;

const ts = (ms) => new Date(ms);
const ms = (d) => (d == null ? null : new Date(d).getTime());
const bucketOf = (t, b) => Math.floor(t / b) * b;

function mergeHistory(tele, items) {
  const map = new Map();
  for (const r of tele) map.set(r.t, { t: r.t, fills: r.fills, weight_g: 0, recycle: 0, non_recycle: 0 });
  for (const r of items) {
    const p = map.get(r.t) || { t: r.t, fills: null, weight_g: 0, recycle: 0, non_recycle: 0 };
    p.weight_g = r.weight_g; p.recycle = r.recycle; p.non_recycle = r.non_recycle;
    map.set(r.t, p);
  }
  return [...map.values()].sort((a, b) => a.t - b.t);
}

// ---------------- Postgres ----------------
async function createPgStore(url) {
  const { default: pg } = await import('pg');
  const ssl = /sslmode=disable|localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false };
  const pool = new pg.Pool({ connectionString: url, ssl, max: 5 });
  await pool.query(SCHEMA);
  const q = (text, params) => pool.query(text, params).then((r) => r.rows);

  return {
    kind: 'postgres',
    async loadStates() {
      const rows = await q('select bin_id, data from bin_state');
      return Object.fromEntries(rows.map((r) => [r.bin_id, r.data]));
    },
    saveState: (id, data) => q(
      'insert into bin_state (bin_id, data, updated_at) values ($1, $2, now()) on conflict (bin_id) do update set data = $2, updated_at = now()',
      [id, data]),
    insertTelemetry: (r) => q(
      `insert into telemetry (bin_id, t, fill1, fill2, fill3, fill4, dist1, dist2, dist3, dist4, tray_g, dump_status, node_online, camera_ok, temp_c, humidity, lux, rssi)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
      [r.bin_id, ts(r.t), ...[0, 1, 2, 3].map((i) => r.fills[i] ?? null), ...[0, 1, 2, 3].map((i) => r.dists[i] ?? null),
        r.tray_g, r.dump_status, r.node_online, r.camera_ok, r.temp_c, r.humidity, r.lux, r.rssi]),
    insertItem: (r) => q(
      'insert into items (bin_id, t, class, confidence, sort_bin, compartment, weight_g, result, recyclable) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [r.bin_id, ts(r.t), r.class, r.confidence, r.sort_bin, r.compartment, r.weight_g, r.result, r.recyclable]),
    insertEvent: (r) => q(
      'insert into events (bin_id, t, type, compartment, fill, notified, message) values ($1,$2,$3,$4,$5,$6,$7)',
      [r.bin_id, ts(r.t), r.type, r.compartment, r.fill, !!r.notified, r.message ?? null]),
    insertPickup: (r) => q(
      'insert into pickups (bin_id, t, compartment, before, weight_g, items) values ($1,$2,$3,$4,$5,$6)',
      [r.bin_id, ts(r.t), r.compartment, r.before, r.weight_g, r.items]),
    openIncident: (r) => q(
      'insert into incidents (bin_id, device, state, message, t_start) values ($1,$2,$3,$4,$5)',
      [r.bin_id, r.device, r.state, r.message, ts(r.t_start)]),
    closeIncident: (binId, device, t) => q(
      'update incidents set t_end = $3 where bin_id = $1 and device = $2 and t_end is null', [binId, device, ts(t)]),

    async history(binId, since, bucket) {
      const tele = await q(
        `select floor(extract(epoch from t) * 1000 / $3)::bigint * $3 as b,
                max(fill1) f1, max(fill2) f2, max(fill3) f3, max(fill4) f4
         from telemetry where bin_id = $1 and t >= $2 group by 1 order by 1`, [binId, ts(since), bucket]);
      const items = await q(
        `select floor(extract(epoch from t) * 1000 / $3)::bigint * $3 as b,
                coalesce(sum(weight_g), 0)::int w,
                count(*) filter (where recyclable)::int r, count(*) filter (where not recyclable)::int n
         from items where bin_id = $1 and t >= $2 and result = 'sorted' group by 1 order by 1`, [binId, ts(since), bucket]);
      return mergeHistory(
        tele.map((x) => ({ t: Number(x.b), fills: [x.f1, x.f2, x.f3, x.f4] })),
        items.map((x) => ({ t: Number(x.b), weight_g: x.w, recycle: x.r, non_recycle: x.n })));
    },
    async items(binId, since, limit = 50) {
      const rows = await q('select * from items where bin_id = $1 and t >= $2 order by t desc limit $3', [binId, ts(since), limit]);
      return rows.map((r) => ({ t: ms(r.t), class: r.class, confidence: r.confidence, sort_bin: r.sort_bin, compartment: r.compartment, weight_g: r.weight_g, result: r.result }));
    },
    async events(binId, since) {
      const rows = await q('select * from events where bin_id = $1 and t >= $2 order by t desc limit 200', [binId, ts(since)]);
      return rows.map((r) => ({ t: ms(r.t), type: r.type, compartment: r.compartment, fill: r.fill, notified: r.notified, message: r.message }));
    },
    async pickups(binId, since) {
      const rows = await q('select * from pickups where bin_id = $1 and t >= $2 order by t desc limit 200', [binId, ts(since)]);
      return rows.map((r) => ({ t: ms(r.t), compartment: r.compartment, before: r.before, weight_g: r.weight_g, items: r.items }));
    },
    async incidents(binId, since) {
      const rows = await q('select * from incidents where bin_id = $1 and (t_end is null or t_end >= $2) order by t_start desc limit 100', [binId, ts(since)]);
      return rows.map((r) => ({ device: r.device, state: r.state, message: r.message, t_start: ms(r.t_start), t_end: ms(r.t_end) }));
    },
    async prune(before) {
      await q('delete from telemetry where t < $1', [ts(before)]);
      await q('delete from items where t < $1', [ts(before)]);
    },
    close: () => pool.end(),
  };
}

// ---------------- หน่วยความจำ ----------------
function createMemoryStore() {
  const db = { states: {}, telemetry: [], items: [], events: [], pickups: [], incidents: [] };
  const byBin = (arr, id, since, key = 't') => arr.filter((r) => r.bin_id === id && r[key] >= since);
  const newest = (a, b) => b.t - a.t;
  return {
    kind: 'memory',
    async loadStates() { return structuredClone(db.states); },
    async saveState(id, data) { db.states[id] = structuredClone(data); },
    async insertTelemetry(r) { db.telemetry.push(r); },
    async insertItem(r) { db.items.push(r); },
    async insertEvent(r) { db.events.push(r); },
    async insertPickup(r) { db.pickups.push(r); },
    async openIncident(r) { db.incidents.push({ ...r, t_end: null }); },
    async closeIncident(binId, device, t) {
      for (const x of db.incidents) if (x.bin_id === binId && x.device === device && x.t_end == null) x.t_end = t;
    },
    async history(binId, since, bucket) {
      const tele = new Map();
      for (const r of byBin(db.telemetry, binId, since)) {
        const b = bucketOf(r.t, bucket);
        const p = tele.get(b) || { t: b, fills: [null, null, null, null] };
        r.fills.forEach((f, i) => { if (f != null) p.fills[i] = Math.max(p.fills[i] ?? -1, f); });
        tele.set(b, p);
      }
      const items = new Map();
      for (const r of byBin(db.items, binId, since)) {
        if (r.result !== 'sorted') continue;
        const b = bucketOf(r.t, bucket);
        const p = items.get(b) || { t: b, weight_g: 0, recycle: 0, non_recycle: 0 };
        p.weight_g += r.weight_g || 0;
        if (r.recyclable) p.recycle++; else p.non_recycle++;
        items.set(b, p);
      }
      return mergeHistory([...tele.values()], [...items.values()]);
    },
    async items(binId, since, limit = 50) { return byBin(db.items, binId, since).sort(newest).slice(0, limit); },
    async events(binId, since) { return byBin(db.events, binId, since).sort(newest).slice(0, 200); },
    async pickups(binId, since) { return byBin(db.pickups, binId, since).sort(newest).slice(0, 200); },
    async incidents(binId, since) {
      return db.incidents.filter((r) => r.bin_id === binId && (r.t_end == null || r.t_end >= since))
        .sort((a, b) => b.t_start - a.t_start).slice(0, 100);
    },
    async prune(before) {
      db.telemetry = db.telemetry.filter((r) => r.t >= before);
      db.items = db.items.filter((r) => r.t >= before);
    },
    async close() {},
  };
}

export async function createStore(url = process.env.DATABASE_URL) {
  if (url) return createPgStore(url);
  console.warn('ไม่มี DATABASE_URL: เก็บข้อมูลในหน่วยความจำ (รีสตาร์ตแล้วหาย)');
  return createMemoryStore();
}
