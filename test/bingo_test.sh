#!/usr/bin/env bash
# ทดสอบ BinGO: จำลอง gateway ส่ง telemetry + items แล้วอ่าน API แบบที่ Dashboard ใช้
# ใช้ Postgres: DATABASE_URL=postgres://... bash test/bingo_test.sh
cd "$(dirname "$0")/.."
export LINE_API_BASE=http://localhost:9999 LINE_CHANNEL_ACCESS_TOKEN=t LINE_CHANNEL_SECRET=s \
       DEVICE_KEY=k PUBLIC_URL=https://example.com PORT=3112
node test/mock_line.js & M=$!
(cd server && exec node server.js) & S=$!
sleep 2
H=(-H 'content-type: application/json' -H 'x-device-key: k')
tele(){ printf "dist=%-9s dump=%-12s -> " "$1,$2" "$3"; curl -s -XPOST localhost:3112/api/telemetry "${H[@]}" \
  -d "{\"bin_id\":\"bingo1\",\"distance_mm\":[$1,$2,65535,65535],\"tray_g\":0,\"dump_status\":\"$3\",\"node_online\":true,\"camera_ok\":${4:-true},\"env\":{\"temp_c\":29.5,\"humidity\":61,\"lux\":240},\"rssi\":-58}"; echo; }
item(){ curl -s -XPOST localhost:3112/api/items "${H[@]}" -d "{\"bin_id\":\"bingo1\",\"class\":\"$1\",\"confidence\":0.91,\"sort_bin\":$2,\"weight_g\":$3,\"result\":\"sorted\"}"; echo; }
# ช่องพลาสติก: 290→100→80→70→80(ค้าง)→330(เท)  ช่องทั่วไป คงที่
for d in 290 290 290 120 110 100 90 80 75 70 70 330 335 330; do tele $d 250 normal; done
item plastic 1 32; item metal 3 45; item organic 3 120; item plastic 1 28
tele 330 250 item_stuck; tele 330 250 normal false
echo "--- ไม่มี key ต้องได้ 401:"; curl -s -o /dev/null -w "%{http_code}\n" -XPOST localhost:3112/api/telemetry -H 'content-type: application/json' -d '{"distance_mm":[1]}'
echo "--- ถังที่ไม่รู้จัก ต้องได้ 404:"; curl -s -o /dev/null -w "%{http_code}\n" localhost:3112/api/bins/nope
echo "--- GET bin:"; curl -s localhost:3112/api/bins/bingo1; echo
echo "--- history 24h:"; curl -s "localhost:3112/api/bins/bingo1/history?range=24h"; echo
echo "--- pickups:"; curl -s localhost:3112/api/bins/bingo1/pickups; echo
echo "--- events:"; curl -s localhost:3112/api/bins/bingo1/events; echo
echo "--- items:"; curl -s localhost:3112/api/bins/bingo1/items; echo
echo "--- devices:"; curl -s localhost:3112/api/bins/bingo1/devices; echo
echo "--- legacy /api/update:"; curl -s -XPOST localhost:3112/api/update "${H[@]}" -d '{"fill":40}'; echo
sleep 0.5; kill $S $M 2>/dev/null
