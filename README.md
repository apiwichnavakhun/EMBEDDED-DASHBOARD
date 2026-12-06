# CEDT SmartBin – Dashboard (ต้นแบบ v2)

หน้า Dashboard สำหรับเจ้าของถังขยะ ทำตาม `DASHBOARD_SPEC.md`
- เป็นเว็บแบบ static ล้วน (HTML + CSS + JavaScript modules) **ไม่ต้อง build**
- กราฟใช้ Chart.js 4.4.1 (ไฟล์อยู่ใน `public/vendor/`)
- ฟอนต์ Unifont (`public/fonts/`)
- รอบนี้ใช้ **ข้อมูลจำลอง (mock)** ทั้งหมด ยังไม่ต่อ ESP32

## โครงสร้าง

```
dashboard/
├─ vercel.json            ตั้งค่า Vercel (เสิร์ฟโฟลเดอร์ public/, cache ฟอนต์/รูป)
├─ package.json           สคริปต์ dev / deploy (ไม่มี dependency)
└─ public/
   ├─ index.html
   ├─ css/style.css       ธีม pixel (สว่าง/มืดตามเครื่อง), mobile-first
   ├─ img/                น้องถังขยะ 5 อารมณ์ (normal/alert/full/happy/sleep)
   ├─ js/
   │  ├─ config.js        เลือกแหล่งข้อมูล mock / api
   │  ├─ app.js           สลับหน้า (#/history), รีเฟรชทุก 30 วิ, pull-to-refresh
   │  ├─ data/            ← ชั้นข้อมูล (แยกจาก UI)
   │  │  ├─ status.js     กติกาสถานะ 70/90/10%, hysteresis 5%, ออฟไลน์ 5 นาที (ตรงกับ server/logic.js)
   │  │  ├─ mockSource.js ข้อมูลจำลอง 30 วัน + 7 สถานการณ์
   │  │  ├─ apiSource.js  เรียก API จริง (รอบหน้า)
   │  │  └─ repository.js รวมข้อมูล + คำนวณสถานะ / พยากรณ์ / สถิติ (UI เรียกเฉพาะไฟล์นี้)
   │  └─ ui/              home.js, history.js, charts.js, sheet.js, format.js
   └─ vendor/chart.umd.min.js
```

## รันบนเครื่อง

```bash
cd dashboard && npm run dev
```
แล้วเปิด http://localhost:5173 (ใช้ `python3 -m http.server 5173 -d public` แทนก็ได้)
ห้ามเปิดไฟล์ index.html ตรงๆ เพราะ ES modules ต้องเสิร์ฟผ่าน http

## Deploy ขึ้น Vercel

**วิธี A: ผ่าน Git (แนะนำ)**
1. push โปรเจกต์ขึ้น GitHub
2. ที่ vercel.com → Add New → Project → เลือก repo
3. **Root Directory ปล่อยว่าง** (repo นี้มีแค่โฟลเดอร์ dashboard อยู่ที่ราก)
4. Framework Preset = **Other** และไม่ต้องใส่ Build Command (vercel.json ตั้ง Output Directory = `public` ไว้แล้ว)
5. Deploy

**วิธี B: ใช้ CLI**
```bash
npx vercel --prod
```
ครั้งแรกจะถามให้ล็อกอินและตั้งชื่อโปรเจกต์ ให้ตอบตามค่าเริ่มต้นได้เลย

## โหมดตัวอย่างสถานะ

หน้าหลักมีแถว "ดูตัวอย่างสถานะ" สลับได้ 7 แบบ: ปกติ / ใกล้เต็ม / เต็ม / เทแล้ว / ออฟไลน์ / กล้องเสีย / servo เสีย
- เบราว์เซอร์จะจำแบบที่เลือกไว้
- แถวนี้จะซ่อนเองเมื่อเปลี่ยนเป็น API จริง

## ใช้ข้อมูลจริงจากถัง BinGO

ข้อมูลไหลแบบนี้: **Gateway ESP32 → เซิร์ฟเวอร์ (Render) → Postgres → Dashboard นี้**
ดูวิธีตั้งเซิร์ฟเวอร์ที่ `smartbin_function1/server/README.md`

1. ทดลองก่อนแก้ไฟล์ด้วย URL `?source=api&api=https://<server>.onrender.com`
2. ใช้ได้แล้วค่อยแก้ `public/js/config.js`:
   - `dataSource: 'api'`
   - `apiBase: 'https://<server>.onrender.com'`
3. เซิร์ฟเวอร์ต้องตั้ง `DASHBOARD_ORIGIN` เป็นโดเมน Vercel นี้ (CORS)

ไม่ต้องแก้ไฟล์ UI เลย

### Data contract (เซิร์ฟเวอร์ส่งให้)

เวลาเป็น unix ms หรือ seconds ก็ได้ (apiSource แปลงให้) · ถังมี 2 ช่อง (`compartments[0..1]`)

| Endpoint | คืนค่า |
|---|---|
| `GET /api/bins/:id` | `{ bin_id, name, last_seen, tray_g, dump_status, env:{temp_c,humidity,lux}, rssi, compartments:[{ index, name, sort_bin, fill, level, sensor_ok, distance_mm, weight_g, items, classes:{plastic:n,…}, last_emptied }], devices:{ camera, servo, sensor_node } }` |
| `GET /api/bins/:id/history?range=24h\|7d\|30d` | `[{ t, fills:[ช่อง0, ช่อง1], weight_g, recycle, non_recycle }]` |
| `GET /api/bins/:id/pickups` | `[{ t, compartment, before, weight_g, items }]` ใหม่สุดก่อน |
| `GET /api/bins/:id/events` | `[{ t, type:'near'\|'full'\|'emptied'\|'offline'\|'online', compartment, fill, notified }]` ใหม่สุดก่อน |
| `GET /api/bins/:id/items?limit=30` | `[{ t, class, confidence, compartment, weight_g, result }]` ใหม่สุดก่อน |
| `GET /api/bins/:id/devices` | `{ camera, servo, sensor_node, incidents:[{ device, state, t_start, t_end, message }] }` |

- device: `{ state:'ok'|'warning'|'error', message, last_seen, last_ok, info }` — ถังออฟไลน์เกิน 5 นาที หน้าเว็บแสดง "ไม่ตอบสนอง"
- history: 24h = ทุกจุด, 7d = รายชั่วโมง, 30d = ราย 3 ชม. (`fills` = ค่าสูงสุดในช่วง, recycle/non_recycle/weight_g = ที่เพิ่มขึ้นในช่วง)
