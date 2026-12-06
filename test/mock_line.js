// LINE จำลอง: รับ request แล้วพิมพ์ข้อความที่ "จะส่งถึงผู้ใช้"
import http from 'http';
http.createServer((req, res) => {
  let b = ''; req.on('data', c => b += c); req.on('end', () => {
    const j = JSON.parse(b || '{}');
    for (const m of j.messages || []) console.log(`[LINE ${req.url}] ${m.altText || m.text}`);
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{}');
  });
}).listen(9999);
