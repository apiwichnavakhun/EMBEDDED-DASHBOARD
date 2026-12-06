import express from 'express';
import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import { statusMessage, alertMessage } from './flex.js';
import { createStore } from './store.js';
import { createBinService } from './binService.js';
import { BINS } from './config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;
const LINE_API = env.LINE_API_BASE || 'https://api.line.me';
const TOKEN = env.LINE_CHANNEL_ACCESS_TOKEN || '';
const SECRET = env.LINE_CHANNEL_SECRET || '';
const DEVICE_KEY = env.DEVICE_KEY || '';
const PUBLIC_URL = (env.PUBLIC_URL || '').replace(/\/$/, '');
// โดเมนของ Dashboard ที่อนุญาตให้อ่าน API (คั่นด้วย , ได้) เช่น https://embedded-dashboard.vercel.app
const ALLOWED_ORIGINS = (env.DASHBOARD_ORIGIN || '*').split(',').map((s) => s.trim().replace(/\/$/, ''));

// ---------- LINE ----------
async function line(pathname, body) {
  const r = await fetch(LINE_API + pathname, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify(body),
  });
  if (!r.ok) console.error('LINE error', pathname, r.status, await r.text());
  return r.ok;
}
const reply = (replyToken, messages) => line('/v2/bot/message/reply', { replyToken, messages });
const broadcast = (messages) => line('/v2/bot/message/broadcast', { messages });

// ---------- ข้อมูล ----------
const store = await createStore();
const bins = createBinService({
  store,
  notify: (kind, comp) => (TOKEN ? broadcast([alertMessage(comp, kind, PUBLIC_URL)]) : Promise.resolve(false)),
});
await bins.init();
setInterval(() => bins.checkOffline().catch((e) => console.error('checkOffline', e)), 60e3);
setInterval(() => bins.prune(Number(env.RETENTION_DAYS || 90)).catch((e) => console.error('prune', e)), 6 * 3600e3);

// ---------- app ----------
const app = express();
app.use('/static', express.static(path.join(__dirname, 'public')));

const deviceAuth = (req, res, next) =>
  (DEVICE_KEY && req.get('x-device-key') === DEVICE_KEY ? next() : res.sendStatus(401));
const binIdOf = (body) => String(body?.bin_id || 'bingo1').slice(0, 40);
const wrap = (fn) => (req, res) => fn(req, res).catch((e) => { console.error(req.path, e); res.status(500).json({ error: 'server error' }); });

// ESP32 -> server
app.post('/api/update', deviceAuth, express.json({ limit: '8kb' }), wrap(async (req, res) => {
  const fill = Number(req.body?.fill);
  if (!Number.isFinite(fill) || fill < 0 || fill > 100) return res.status(400).json({ error: 'fill must be 0-100' });
  res.json(await bins.ingestTelemetry(String(req.body.bin_id || 'bin1').slice(0, 40), { fill }));
}));

// BinGO gateway -> server: สถานะทุก ~30 วินาที
app.post('/api/telemetry', deviceAuth, express.json({ limit: '8kb' }), wrap(async (req, res) => {
  if (!Array.isArray(req.body?.distance_mm)) return res.status(400).json({ error: 'distance_mm[] required' });
  res.json(await bins.ingestTelemetry(binIdOf(req.body), req.body));
}));

// BinGO gateway -> server: ขยะ 1 ชิ้นหลังจำแนก
app.post('/api/items', deviceAuth, express.json({ limit: '8kb' }), wrap(async (req, res) => {
  res.json(await bins.ingestItem(binIdOf(req.body), req.body));
}));

// Dashboard -> server (อ่านอย่างเดียว)
const api = express.Router();
api.use((req, res, next) => {
  const origin = (req.get('origin') || '').replace(/\/$/, '');
  if (ALLOWED_ORIGINS.includes('*')) res.set('Access-Control-Allow-Origin', '*');
  else if (ALLOWED_ORIGINS.includes(origin)) res.set({ 'Access-Control-Allow-Origin': origin, Vary: 'Origin' });
  res.set('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
api.param('id', (req, res, next, id) => (BINS[id] || bins.hasBin(id) ? next() : res.status(404).json({ error: 'unknown bin' })));
api.get('/:id', (req, res) => res.json(bins.getBin(req.params.id)));
api.get('/:id/history', wrap(async (req, res) => res.json(await bins.getHistory(req.params.id, String(req.query.range || '24h')))));
api.get('/:id/pickups', wrap(async (req, res) => res.json(await bins.getPickups(req.params.id))));
api.get('/:id/events', wrap(async (req, res) => res.json(await bins.getEvents(req.params.id))));
api.get('/:id/items', wrap(async (req, res) => res.json(await bins.getItems(req.params.id, Math.min(100, Number(req.query.limit) || 30)))));
api.get('/:id/devices', wrap(async (req, res) => res.json(await bins.getDevices(req.params.id))));
app.use('/api/bins', api);

// LINE -> server
app.post('/webhook', express.raw({ type: '*/*' }), async (req, res) => {
  const sig = req.get('x-line-signature') || '';
  const mac = crypto.createHmac('sha256', SECRET).update(req.body).digest('base64');
  if (!SECRET || sig.length !== mac.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(mac))) {
    return res.sendStatus(401);
  }
  res.sendStatus(200); // ตอบ LINE ก่อน แล้วค่อยประมวลผล
  const { events = [] } = JSON.parse(req.body.toString('utf8'));
  for (const ev of events) {
    try {
      if (ev.type === 'follow') {
        await reply(ev.replyToken, [
          { type: 'text', text: 'สวัสดีครับ 🗑️ ผมคือน้อง SmartBin\nจะแจ้งเตือนเมื่อถังใกล้เต็ม เต็ม และว่างแล้ว\nกดเมนู "สถานะถัง" เพื่อดูระดับขยะได้ทุกเมื่อครับ' },
          statusMessage(bins.lineStatus(), PUBLIC_URL),
        ]);
      } else if (ev.type === 'message' && ev.message.type === 'text' && /สถานะ|status|เต็มไหม/i.test(ev.message.text)) {
        await reply(ev.replyToken, [statusMessage(bins.lineStatus(), PUBLIC_URL)]);
      }
    } catch (e) { console.error(e); }
  }
});

app.get('/', (_req, res) => res.send('CEDT SmartBin is running'));
const port = Number(env.PORT || 3000);
app.listen(port, () => console.log(`listening on :${port} (store: ${store.kind})`));
