#!/usr/bin/env bash
# ทดสอบ: จำลองระดับขยะ แล้วดูว่าแจ้งเตือนถูกจังหวะไหม
cd "$(dirname "$0")/.."
export LINE_API_BASE=http://localhost:9999 LINE_CHANNEL_ACCESS_TOKEN=t LINE_CHANNEL_SECRET=s \
       DEVICE_KEY=k PUBLIC_URL=https://example.com PORT=3111 STATE_FILE=/tmp/sb_state.json
rm -f $STATE_FILE
node test/mock_line.js & M=$!
(cd server && exec node server.js) & S=$!
sleep 1.5
post(){ printf "fill=%-5s -> " "$1"; curl -s -XPOST localhost:3111/api/update -H 'content-type: application/json' -H 'x-device-key: k' -d "{\"fill\":$1}"; echo; sleep 0.25; }
for f in 20 50 69 72 75 68 66 71 85 91 95 88 86 84 80 60 30 8 5 15 72; do post $f; done
echo "--- ไม่มี key ต้องได้ 401:"; curl -s -o /dev/null -w "%{http_code}\n" -XPOST localhost:3111/api/update -H 'content-type: application/json' -d '{"fill":50}'
echo "--- webhook ลายเซ็นผิด ต้องได้ 401:"; curl -s -o /dev/null -w "%{http_code}\n" -XPOST localhost:3111/webhook -H 'x-line-signature: bad' -d '{}'
echo "--- webhook ลายเซ็นถูก + พิมพ์ 'สถานะถัง':"
BODY='{"events":[{"type":"message","replyToken":"rt","message":{"type":"text","text":"สถานะถัง"}}]}'
SIG=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac s -binary | base64)
curl -s -o /dev/null -w "%{http_code}\n" -XPOST localhost:3111/webhook -H "x-line-signature: $SIG" -d "$BODY"
sleep 0.5; kill $S $M 2>/dev/null
