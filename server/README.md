# CEDT SmartBin server

รับข้อมูลจาก Gateway ของ BinGO, แจ้งเตือน LINE ทีละช่อง, เก็บประวัติลง Postgres และเปิด API ให้ Dashboard อ่าน

## Deploy บน Render

เซิร์ฟเวอร์อยู่ใน repo เดียวกับ Dashboard (โฟลเดอร์ `server/`)
- New → Web Service → เลือก repo นี้
- Root Directory = `server`
- Build Command = `npm install`
- Start Command = `node server.js`

Vercel ไม่สนโฟลเดอร์นี้ (deploy แค่ `public/`)

## ตั้งค่า (Render → Environment)

| ตัวแปร | ใช้ทำอะไร |
|---|---|
| `LINE_CHANNEL_ACCESS_TOKEN`, `LINE_CHANNEL_SECRET` | แจ้งเตือน LINE (เหมือนเดิม) |
| `DEVICE_KEY` | รหัสที่ ESP32 ส่งมาใน header `x-device-key` ต้องตรงกับ `cloudDeviceKey` ใน `CloudSecrets.h` |
| `DATABASE_URL` | Postgres เช่น Neon หรือ Supabase แพ็กเกจฟรี ไม่ใส่ = เก็บในหน่วยความจำ (Render รีสตาร์ตแล้วหาย) |
| `DASHBOARD_ORIGIN` | โดเมน Vercel ของ Dashboard (คั่นด้วย `,` ได้) ไม่ใส่ = ทุกโดเมนอ่านได้ |
| `BINS_JSON` | ชื่อช่อง, เซนเซอร์ที่ใช้, ระยะตอนว่าง/เต็ม ดูตัวอย่างใน `.env.example` |
| `RETENTION_DAYS` | เก็บประวัติกี่วัน (ค่าเริ่มต้น 90) |

ตารางใน Postgres สร้างเองตอนเริ่มเซิร์ฟเวอร์

## ปรับเซนเซอร์ให้ตรงถังจริง

ค่าเริ่มต้นใน `config.js`: ช่อง 0 = พลาสติก (`sortBin 1`, เซนเซอร์ 0), ช่อง 1 = ทั่วไป (`sortBin 3`, เซนเซอร์ 1), `emptyMm 350`, `fullMm 60`

1. ถังว่าง: ดู `distance_mm` ใน `GET /api/bins/bingo1` → ใส่เป็น `emptyMm`
2. ใส่ขยะถึงระดับที่ถือว่าเต็ม → ใส่ค่านั้นเป็น `fullMm`
3. บังมือที่เซนเซอร์ทีละตัว ดูว่าค่าในช่องไหนเปลี่ยน ถ้าสลับกัน ให้แก้ `sensor` ใน `BINS_JSON`

## API

ESP32 (ต้องมี `x-device-key`):
- `POST /api/telemetry` `{ bin_id, distance_mm:[4], tray_g, dump_status, node_online, camera_ok, camera_error?, yolo_error?, env:{temp_c,humidity,lux}, rssi, uptime_s }` ทุก 30 วิ
- `POST /api/items` `{ bin_id, class, confidence, sort_bin, weight_g, result, age_ms }` ทุกชิ้นที่คัดแยก
- `POST /api/update` แบบเดิม (ถังเดียว) ยังใช้ได้

Dashboard (อ่านอย่างเดียว, CORS): `GET /api/bins/:id`, `/history?range=24h|7d|30d`, `/pickups`, `/events`, `/items?limit=`, `/devices`
รูปแบบข้อมูลอยู่ใน [README.md](../README.md) ที่รากของ repo

## ทดสอบบนเครื่อง

```bash
npm install
bash ../test/bingo_test.sh        # เปิดเซิร์ฟเวอร์จำลองที่พอร์ต 3112 ให้เอง
```
