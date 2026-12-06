// กติกาสถานะ (ตรงกับ server/logic.js และ LINE) — ไม่มี DOM ไม่มีเครือข่าย
export const CFG = {
  near: 70,              // ใกล้เต็ม
  full: 90,              // เต็ม
  emptyAt: 10,           // ถือว่าว่าง (เทแล้ว)
  hyst: 5,               // กันค่ากระพริบ
  offlineMs: 5 * 60e3,   // ไม่ได้รับข้อมูลเกิน 5 นาที = ออฟไลน์
  emptiedShowMs: 30 * 60e3, // แสดงป้าย "เพิ่งเทแล้ว" นานเท่าไรหลังเท
  deviceStaleMs: 2 * 60e3,  // อุปกรณ์ไม่ส่ง heartbeat เกินนี้ = ไม่ตอบสนอง
};

/** ระดับถัดไปแบบมี hysteresis — สำเนาตรรกะจาก server/logic.js */
export function step(prev, fill, armed = false) {
  let level, event = null;
  if (fill >= CFG.full) {
    level = 'full'; if (prev !== 'full') event = 'full';
  } else if (prev === 'full' && fill >= CFG.full - CFG.hyst) {
    level = 'full';
  } else if (fill >= CFG.near) {
    level = 'near'; if (prev === 'ok') event = 'near';
  } else if (prev === 'near' && fill >= CFG.near - CFG.hyst) {
    level = 'near';
  } else {
    level = 'ok';
  }
  if (level !== 'ok') armed = true;
  if (armed && fill <= CFG.emptyAt) { event = 'emptied'; armed = false; level = 'ok'; }
  return { level, event, armed };
}

export function levelOf(fill) {
  return fill >= CFG.full ? 'full' : fill >= CFG.near ? 'near' : 'ok';
}

/** เล่นค่าย้อนหลังผ่าน step() เพื่อหาระดับปัจจุบันและเหตุการณ์ */
export function replay(readings) {
  let level = readings.length ? levelOf(readings[0].fill) : 'ok';
  let armed = level !== 'ok';
  const events = [];
  for (const r of readings) {
    const s = step(level, r.fill, armed);
    if (s.event) events.push({ t: r.t, type: s.event, fill: r.fill });
    level = s.level; armed = s.armed;
  }
  return { level, armed, events };
}

/** สถานะที่โชว์บนหน้าจอ: ok | near | full | emptied | offline */
export function deriveStatus({ level, fill, lastSeen, lastEmptiedAt, now }) {
  if (now - lastSeen > CFG.offlineMs) return 'offline';
  if (lastEmptiedAt && now - lastEmptiedAt < CFG.emptiedShowMs && fill <= CFG.emptyAt + CFG.hyst) return 'emptied';
  return level;
}

/** สถานะอุปกรณ์: ok | warn | error | unresponsive
 *  เซิร์ฟเวอร์ส่ง d.state มาให้แล้ว แต่ถ้าถังออฟไลน์ ทุกอุปกรณ์ถือว่าไม่ตอบสนอง */
export function deriveDevice(d, binOffline) {
  if (binOffline || !d) return 'unresponsive';
  return DEVICE_META[d.state] ? d.state : 'unresponsive';
}

const STATUS_RANK = { full: 4, near: 3, emptied: 1, ok: 0, nodata: -1 };
/** สถานะรวมของถัง = ช่องที่แย่ที่สุด */
export function worstStatus(list) {
  if (list.includes('offline')) return 'offline';
  return list.reduce((w, s) => ((STATUS_RANK[s] ?? 0) > (STATUS_RANK[w] ?? 0) ? s : w), 'ok');
}

// class จาก YOLO (ตรงกับ BinClasses.h และ server/config.js)
export const CLASS_META = {
  plastic: { label: 'พลาสติก', recyclable: true },
  metal:   { label: 'โลหะ', recyclable: true },
  paper:   { label: 'กระดาษ', recyclable: true },
  general: { label: 'ทั่วไป', recyclable: false },
  organic: { label: 'เศษอาหาร', recyclable: false },
};
export const classLabel = (c) => CLASS_META[c]?.label || c || 'ไม่ทราบ';
export const isRecyclable = (c) => !!CLASS_META[c]?.recyclable;

export const DEVICE_LIST = [
  { key: 'camera', name: 'กล้อง', icon: 'cam' },
  { key: 'servo', name: 'ถาดแยกขยะ', icon: 'servo' },
  { key: 'sensor_node', name: 'บอร์ดเซนเซอร์', icon: 'chip' },
];

export const STATUS_META = {
  ok:      { label: 'ปกติ',        mascot: 'normal', advice: 'ยังมีที่ว่างอีกเยอะ ใช้งานได้ตามปกติ' },
  near:    { label: 'ใกล้เต็ม',     mascot: 'alert',  advice: 'ควรเตรียมเทขยะเร็วๆ นี้' },
  full:    { label: 'เต็มแล้ว',     mascot: 'full',   advice: 'ควรเทขยะทันที ก่อนขยะล้นถัง' },
  emptied: { label: 'เพิ่งเทแล้ว',  mascot: 'happy',  advice: 'เทเรียบร้อย ถังพร้อมใช้งาน ขอบคุณครับ!' },
  offline: { label: 'ออฟไลน์',     mascot: 'sleep',  advice: 'ไม่ได้รับข้อมูลจากถังเกิน 5 นาที ลองตรวจไฟและ WiFi ของบอร์ด gateway' },
  nodata:  { label: 'ไม่มีข้อมูล',  mascot: 'sleep',  advice: 'เซนเซอร์วัดระยะของช่องนี้อ่านค่าไม่ได้' },
};

export const DEVICE_META = {
  ok:           { label: 'ปกติ' },
  warn:         { label: 'เตือน' },
  error:        { label: 'ผิดปกติ' },
  unresponsive: { label: 'ไม่ตอบสนอง' },
};

export const EVENT_META = {
  near:    { label: 'ใกล้เต็ม',  status: 'near' },
  full:    { label: 'เต็มแล้ว',  status: 'full' },
  emptied: { label: 'เทแล้ว',    status: 'emptied' },
  offline: { label: 'ออฟไลน์',   status: 'offline' },
  online:  { label: 'กลับมาออนไลน์', status: 'ok' },
  report:  { label: 'ผู้ใช้แจ้งปัญหา', status: 'near' },
};
