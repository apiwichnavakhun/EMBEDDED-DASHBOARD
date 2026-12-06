// ตั้งค่าหน้า Dashboard
// ข้อมูลจริงจากเซิร์ฟเวอร์บน Render — ดูข้อมูลจำลองได้ด้วย ?source=mock
const params = new URLSearchParams(location.search);

export const CONFIG = {
  dataSource: params.get('source') || 'api',  // 'mock' | 'api'
  apiBase: params.get('api') || 'https://embedded-dashboard.onrender.com',
  binId: params.get('bin') || 'bingo1',
  refreshMs: 30_000,                            // ตามรอบส่งข้อมูลของ ESP32
};
