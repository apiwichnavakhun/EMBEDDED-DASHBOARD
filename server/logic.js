// ตรรกะล้วน (ไม่ยุ่งกับเครือข่าย) เพื่อให้ทดสอบง่าย
export const CFG = {
  near: Number(process.env.NEAR_PERCENT || 70),   // ใกล้เต็ม
  full: Number(process.env.FULL_PERCENT || 90),   // เต็ม
  emptyAt: Number(process.env.EMPTY_PERCENT || 10), // ถือว่าว่าง
  hyst: Number(process.env.HYSTERESIS || 5),      // กันค่าแกว่งแล้วแจ้งซ้ำ
  offlineMs: Number(process.env.OFFLINE_MS || 5 * 60 * 1000),
};

/**
 * @param {'ok'|'near'|'full'} prev ระดับเดิม
 * @param {number} fill เปอร์เซ็นต์ใหม่ 0-100
 * @param {boolean} armed true = เคยใกล้เต็ม/เต็ม และยังไม่ได้แจ้ง "ว่างแล้ว"
 * @returns {{level:'ok'|'near'|'full', event:null|'near'|'full'|'emptied', armed:boolean}}
 */
export function step(prev, fill, armed = false) {
  let level, event = null;
  if (fill >= CFG.full) {
    level = 'full'; if (prev !== 'full') event = 'full';
  } else if (prev === 'full' && fill >= CFG.full - CFG.hyst) {
    level = 'full';                                   // ยังอยู่ในช่วงกันแกว่ง
  } else if (fill >= CFG.near) {
    level = 'near'; if (prev === 'ok') event = 'near';
  } else if (prev === 'near' && fill >= CFG.near - CFG.hyst) {
    level = 'near';
  } else {
    level = 'ok';
  }
  if (level !== 'ok') armed = true;
  // ถูกเทแล้ว: เคยใกล้เต็ม/เต็ม (แม้ระดับจะค่อยๆ ลดผ่านโซนปกติมาแล้ว) แล้วลดลงถึงระดับว่าง
  if (armed && fill <= CFG.emptyAt) { event = 'emptied'; armed = false; level = 'ok'; }
  return { level, event, armed };
}

/** แปลงระยะจาก HC-SR04 (mm) เป็น % ความเต็ม; คืน null ถ้าค่าใช้ไม่ได้ */
export function fillFromDistance(mm, emptyMm, fullMm) {
  if (!Number.isFinite(mm) || mm <= 0 || mm >= 65535 || !(emptyMm > fullMm)) return null;
  const pct = ((emptyMm - mm) / (emptyMm - fullMm)) * 100;
  return Math.round(Math.max(0, Math.min(100, pct)) * 10) / 10;
}

/** ค่ากลางของ 3 ค่าล่าสุด กันค่ากระโดดจากเสียงสะท้อนผิด */
export function median3(values) {
  const v = values.filter(Number.isFinite).slice(-3).sort((a, b) => a - b);
  return v.length ? v[Math.floor(v.length / 2)] : null;
}

export function levelOf(fill) {
  return fill >= CFG.full ? 'full' : fill >= CFG.near ? 'near' : 'ok';
}
