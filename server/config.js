// การตั้งค่าถัง BinGO: ช่องขยะ, เซนเซอร์วัดระยะ และประเภทขยะ
// แก้ผ่าน env BINS_JSON ได้ (รูปแบบเดียวกับ DEFAULT_BINS) โดยไม่ต้องแก้โค้ด
import fs from 'fs';

/**
 * compartments: ช่องขยะจริงของถัง
 *  - sortBin  : หมายเลขช่องที่ gateway สั่ง servo (BinClasses.h ใช้ 1 = plastic, 3 = อย่างอื่น)
 *  - sensor   : ตำแหน่งใน distance_mm[] (0 = HC-SR04 ตัวแรก ที่ TRIG 18 / ECHO 34)
 *  - emptyMm  : ระยะที่วัดได้ตอนช่องว่าง (mm)   ← ต้องวัดจากเครื่องจริง
 *  - fullMm   : ระยะที่ถือว่าเต็ม 100% (mm)     ← ต้องวัดจากเครื่องจริง
 */
export const DEFAULT_BINS = {
  bingo1: {
    name: 'BinGO CEDT',
    compartments: [
      { name: 'พลาสติก', sortBin: 1, sensor: 0, emptyMm: 350, fullMm: 60 },
      { name: 'ทั่วไป', sortBin: 3, sensor: 1, emptyMm: 350, fullMm: 60 },
    ],
  },
};

function loadBins() {
  const raw = process.env.BINS_JSON || (process.env.BINS_FILE && fs.readFileSync(process.env.BINS_FILE, 'utf8'));
  if (!raw) return DEFAULT_BINS;
  try { return JSON.parse(raw); } catch (e) {
    console.error('BINS_JSON ไม่ถูกต้อง ใช้ค่าเริ่มต้นแทน:', e.message);
    return DEFAULT_BINS;
  }
}
export const BINS = loadBins();

/** ถังที่ไม่อยู่ในรายการ (เช่น ESP32 รุ่นเก่าที่ส่ง fill ตรงๆ) ถือว่ามี 1 ช่อง */
export function binConfig(id) {
  return BINS[id] || { name: 'ถังขยะ CEDT', compartments: [{ name: 'ช่องหลัก', sortBin: 1, sensor: 0 }] };
}

// class ที่ YOLO ส่งมา (ชื่อตรงกับ BinClasses.h)
export const CLASSES = {
  plastic: { label: 'พลาสติก', recyclable: true },
  metal:   { label: 'โลหะ', recyclable: true },
  paper:   { label: 'กระดาษ', recyclable: true },
  general: { label: 'ทั่วไป', recyclable: false },
  organic: { label: 'เศษอาหาร', recyclable: false },
};
export const isRecyclable = (cls) => !!CLASSES[cls]?.recyclable;

export const DUMP_STATUS = ['normal', 'retrying', 'item_stuck', 'check_scale', 'servo_error'];
