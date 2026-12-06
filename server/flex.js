import { CFG } from './logic.js';

const THEME = {
  ok:      { color: '#43A047', label: 'ปกติ',       img: 'normal', head: 'สถานะถังขยะ' },
  near:    { color: '#FB8C00', label: 'ใกล้เต็ม',   img: 'alert',  head: 'ถังใกล้เต็มแล้ว!' },
  full:    { color: '#E53935', label: 'เต็มแล้ว',   img: 'full',   head: 'ถังขยะเต็มแล้ว!' },
  emptied: { color: '#1E88E5', label: 'ว่างแล้ว',   img: 'happy',  head: 'ถังว่างแล้ว ขอบคุณครับ' },
  offline: { color: '#9E9E9E', label: 'ออฟไลน์',    img: 'sleep',  head: 'ไม่ได้รับสัญญาณจากถัง' },
};

function ago(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} วินาทีที่แล้ว`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} นาทีที่แล้ว`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} ชั่วโมงที่แล้ว`;
  return `${Math.round(h / 24)} วันที่แล้ว`;
}

/** @param bin {id,name,fill,level,updatedAt} @param kind 'status'|'near'|'full'|'emptied' */
export function binBubble(bin, kind = 'status', publicUrl = '') {
  const now = Date.now();
  const offline = !bin.updatedAt || now - bin.updatedAt > CFG.offlineMs;
  let key = kind === 'status' ? (offline ? 'offline' : bin.level) : kind;
  const t = THEME[key];
  const pct = Math.max(0, Math.min(100, Math.round(bin.fill ?? 0)));

  const bubble = {
    type: 'bubble',
    size: 'kilo',
    header: {
      type: 'box', layout: 'vertical', backgroundColor: t.color, paddingAll: '14px',
      contents: [
        { type: 'text', text: t.head, color: '#FFFFFF', weight: 'bold', size: 'md', wrap: true },
        { type: 'text', text: bin.name, color: '#FFFFFFCC', size: 'xs' },
      ],
    },
    body: {
      type: 'box', layout: 'vertical', spacing: 'md', paddingAll: '16px',
      contents: [
        {
          type: 'box', layout: 'baseline', contents: [
            { type: 'text', text: offline && kind === 'status' ? '--' : String(pct), size: '4xl', weight: 'bold', color: t.color, flex: 0 },
            { type: 'text', text: '%', size: 'lg', color: t.color, flex: 0, margin: 'xs' },
            { type: 'text', text: t.label, size: 'sm', color: '#666666', align: 'end' },
          ],
        },
        {
          type: 'box', layout: 'vertical', backgroundColor: '#E0E0E0', height: '12px', cornerRadius: '6px',
          contents: [{
            type: 'box', layout: 'vertical', backgroundColor: t.color, cornerRadius: '6px',
            width: `${Math.max(pct, 2)}%`, height: '12px', contents: [{ type: 'filler' }],
          }],
        },
        {
          type: 'text', size: 'xs', color: '#999999',
          text: bin.updatedAt ? `อัปเดตล่าสุด ${ago(now - bin.updatedAt)}` : 'ยังไม่เคยได้รับข้อมูล',
        },
      ],
    },
    footer: {
      type: 'box', layout: 'vertical', paddingAll: '10px',
      contents: [{
        type: 'button', style: 'secondary', height: 'sm',
        action: { type: 'message', label: 'รีเฟรชสถานะ', text: 'สถานะถัง' },
      }],
    },
  };
  if (publicUrl) {
    bubble.hero = {
      type: 'image', url: `${publicUrl}/static/bin_${t.img}_512.png`,
      size: 'full', aspectRatio: '2:1', aspectMode: 'fit', backgroundColor: '#D6F0C8',
    };
  }
  return bubble;
}

export function statusMessage(bins, publicUrl) {
  const list = bins.slice(0, 10);
  const bubbles = list.map((b) => binBubble(b, 'status', publicUrl));
  const alt = list.map((b) => `${b.name} ${Math.round(b.fill ?? 0)}%`).join(' | ') || 'ยังไม่มีข้อมูลถัง';
  return {
    type: 'flex', altText: `สถานะถังขยะ: ${alt}`,
    contents: bubbles.length === 1 ? bubbles[0] : { type: 'carousel', contents: bubbles },
  };
}

export function alertMessage(bin, kind, publicUrl) {
  const pct = Math.round(bin.fill);
  const alt = {
    near: `⚠️ ${bin.name} ใกล้เต็มแล้ว (${pct}%)`,
    full: `🚨 ${bin.name} เต็มแล้ว (${pct}%) กรุณาเก็บขยะ`,
    emptied: `✅ ${bin.name} ถูกเทแล้ว (${pct}%)`,
  }[kind];
  return { type: 'flex', altText: alt, contents: binBubble(bin, kind, publicUrl) };
}
