// ข้อความ Flex ของ LINE: การ์ดสถานะ/แจ้งเตือน, ประวัติการเก็บ, แจ้งปัญหา
import { CFG } from './logic.js';

const THEME = {
  ok:      { color: '#43A047', label: 'ปกติ',     img: 'normal', head: 'สถานะช่องขยะ' },
  near:    { color: '#FB8C00', label: 'ใกล้เต็ม', img: 'alert',  head: 'ใกล้เต็มแล้ว!' },
  full:    { color: '#E53935', label: 'เต็มแล้ว', img: 'full',   head: 'เต็มแล้ว! กรุณาเก็บขยะ' },
  emptied: { color: '#1E88E5', label: 'ว่างแล้ว', img: 'happy',  head: 'เทแล้ว ขอบคุณครับ' },
  offline: { color: '#9E9E9E', label: 'ออฟไลน์',  img: 'sleep',  head: 'ไม่ได้รับสัญญาณจากถัง' },
};

// สีประจำช่อง: พลาสติก = ฟ้า (รีไซเคิล), ทั่วไป = น้ำตาล (ไม่รีไซเคิล)
export const COMP_STYLE = {
  plastic: { icon: '♻️', title: 'ขยะพลาสติก', tag: 'รีไซเคิลได้', color: '#1565C0', soft: '#E3F0FF', ink: '#0D47A1' },
  general: { icon: '🗑️', title: 'ขยะทั่วไป', tag: 'ไม่รีไซเคิล', color: '#6D4C41', soft: '#F6EDE6', ink: '#4E342E' },
};
export const compKind = (cc) => (cc?.sortBin === 1 || /พลาสติก/.test(cc?.name || '') ? 'plastic' : 'general');

const BKK = 7 * 3600e3;
const pad = (n) => String(n).padStart(2, '0');
const MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
function when(t) {
  const d = new Date(t + BKK);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} น.`;
}

function ago(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} วินาทีที่แล้ว`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} นาทีที่แล้ว`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} ชั่วโมงที่แล้ว`;
  return `${Math.round(h / 24)} วันที่แล้ว`;
}

const pill = (text, color) => ({
  type: 'box', layout: 'vertical', backgroundColor: color, cornerRadius: '12px', paddingAll: '4px',
  paddingStart: '10px', paddingEnd: '10px', flex: 0,
  contents: [{ type: 'text', text, size: 'xxs', color: '#FFFFFF', weight: 'bold' }],
});

/** การ์ดของ 1 ช่อง
 *  @param bin {name, binName, kind:'plastic'|'general', fill, level, updatedAt}
 *  @param kind 'status'|'near'|'full'|'emptied' */
export function binBubble(bin, kind = 'status', publicUrl = '') {
  const now = Date.now();
  const offline = !bin.updatedAt || now - bin.updatedAt > CFG.offlineMs;
  const key = kind === 'status' ? (offline ? 'offline' : bin.level) : kind;
  const t = THEME[key];
  const c = COMP_STYLE[bin.kind] || COMP_STYLE.general;
  const pct = Math.max(0, Math.min(100, Math.round(bin.fill ?? 0)));
  const noData = offline && kind === 'status';

  const bubble = {
    type: 'bubble',
    size: 'kilo',
    header: {
      type: 'box', layout: 'vertical', backgroundColor: c.color, paddingAll: '14px', spacing: 'xs',
      contents: [
        {
          type: 'box', layout: 'horizontal', alignItems: 'center', contents: [
            { type: 'text', text: `${c.icon} ${c.title}`, color: '#FFFFFF', weight: 'bold', size: 'lg', flex: 1 },
            {
              type: 'box', layout: 'vertical', backgroundColor: '#FFFFFF33', cornerRadius: '10px', paddingAll: '3px',
              paddingStart: '8px', paddingEnd: '8px', flex: 0,
              contents: [{ type: 'text', text: c.tag, size: 'xxs', color: '#FFFFFF' }],
            },
          ],
        },
        { type: 'text', text: kind === 'status' ? (bin.binName || bin.name) : t.head, color: '#FFFFFFDD', size: 'xs', wrap: true },
      ],
    },
    body: {
      type: 'box', layout: 'vertical', spacing: 'md', paddingAll: '16px', backgroundColor: '#FFFFFF',
      contents: [
        {
          type: 'box', layout: 'horizontal', alignItems: 'center', contents: [
            {
              type: 'box', layout: 'baseline', flex: 1, contents: [
                { type: 'text', text: noData ? '--' : String(pct), size: '4xl', weight: 'bold', color: noData ? '#BDBDBD' : t.color, flex: 0 },
                { type: 'text', text: '%', size: 'lg', color: noData ? '#BDBDBD' : t.color, flex: 0, margin: 'xs' },
              ],
            },
            pill(t.label, t.color),
          ],
        },
        {
          type: 'box', layout: 'vertical', backgroundColor: c.soft, height: '12px', cornerRadius: '6px',
          contents: [{
            type: 'box', layout: 'vertical', backgroundColor: noData ? '#BDBDBD' : t.color, cornerRadius: '6px',
            width: `${Math.max(noData ? 0 : pct, 2)}%`, height: '12px', contents: [{ type: 'filler' }],
          }],
        },
        {
          type: 'text', size: 'xs', color: '#999999', wrap: true,
          text: bin.updatedAt ? `อัปเดตล่าสุด ${ago(now - bin.updatedAt)}` : 'ยังไม่เคยได้รับข้อมูล',
        },
      ],
    },
    footer: {
      type: 'box', layout: 'vertical', paddingAll: '10px', backgroundColor: c.soft,
      contents: [{
        type: 'button', style: 'link', height: 'sm', color: c.ink,
        action: { type: 'message', label: 'รีเฟรชสถานะ', text: 'สถานะถัง' },
      }],
    },
  };
  if (publicUrl) {
    bubble.hero = {
      type: 'image', url: `${publicUrl}/static/bin_${t.img}_512.png`,
      size: 'full', aspectRatio: '2:1', aspectMode: 'fit', backgroundColor: c.soft,
    };
  }
  return bubble;
}

export function statusMessage(bins, publicUrl) {
  const list = bins.slice(0, 10);
  const bubbles = list.map((b) => binBubble(b, 'status', publicUrl));
  const alt = list.map((b) => `${b.name} ${b.fill == null ? '--' : Math.round(b.fill)}%`).join(' | ') || 'ยังไม่มีข้อมูลถัง';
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

// ---------- ประวัติการเก็บ ----------
const sep = () => ({ type: 'separator', margin: 'md', color: '#EEEEEE' });

/** @param h {binName, compartments:[{name, kind, count, lastEmptied}], pickups:[{t, compartment, before, weight_g, items}]} */
export function historyMessage(h, dashboardUrl = '') {
  const comp = (i) => h.compartments[i] || { kind: 'general', name: '?' };
  const summary = h.compartments.map((c) => {
    const s = COMP_STYLE[c.kind];
    return {
      type: 'box', layout: 'vertical', flex: 1, backgroundColor: s.soft, cornerRadius: '8px', paddingAll: '10px', spacing: 'xs',
      contents: [
        { type: 'text', text: `${s.icon} ${c.name}`, size: 'xs', color: s.ink, weight: 'bold' },
        { type: 'text', text: `${c.count} ครั้ง`, size: 'lg', weight: 'bold', color: s.color },
        { type: 'text', text: c.lastEmptied ? `ล่าสุด ${ago(Date.now() - c.lastEmptied)}` : 'ยังไม่เคยเท', size: 'xxs', color: '#888888', wrap: true },
      ],
    };
  });
  const rows = h.pickups.slice(0, 6).flatMap((p, n) => {
    const c = comp(p.compartment), s = COMP_STYLE[c.kind];
    const before = Math.round(p.before ?? 0);
    const color = before >= CFG.full ? '#E53935' : before >= CFG.near ? '#FB8C00' : '#43A047';
    const detail = [p.weight_g ? `${(p.weight_g / 1000).toFixed(2)} กก.` : null, p.items ? `${p.items} ชิ้น` : null].filter(Boolean).join(' · ');
    return [
      ...(n ? [sep()] : []),
      {
        type: 'box', layout: 'horizontal', margin: 'md', spacing: 'md', alignItems: 'center',
        contents: [
          { type: 'box', layout: 'vertical', flex: 0, width: '6px', height: '32px', backgroundColor: s.color, cornerRadius: '3px', contents: [{ type: 'filler' }] },
          {
            type: 'box', layout: 'vertical', flex: 1, contents: [
              { type: 'text', text: `${s.icon} ช่อง${c.name}`, size: 'sm', weight: 'bold', color: '#333333' },
              { type: 'text', text: `${when(p.t)}${detail ? ` · ${detail}` : ''}`, size: 'xxs', color: '#888888', wrap: true },
            ],
          },
          { type: 'text', text: `${before}%`, size: 'sm', weight: 'bold', color, flex: 0 },
        ],
      },
    ];
  });

  const bubble = {
    type: 'bubble', size: 'mega',
    header: {
      type: 'box', layout: 'vertical', backgroundColor: '#2E7D32', paddingAll: '14px',
      contents: [
        { type: 'text', text: '📋 ประวัติการเก็บขยะ', color: '#FFFFFF', weight: 'bold', size: 'lg' },
        { type: 'text', text: `${h.binName} · 30 วันล่าสุด`, color: '#FFFFFFCC', size: 'xs' },
      ],
    },
    body: {
      type: 'box', layout: 'vertical', paddingAll: '16px', spacing: 'md',
      contents: [
        { type: 'box', layout: 'horizontal', spacing: 'sm', contents: summary },
        { type: 'text', text: 'การเทล่าสุด', size: 'sm', weight: 'bold', color: '#333333', margin: 'lg' },
        ...(rows.length ? rows : [{ type: 'text', text: 'ยังไม่มีการเทใน 30 วัน', size: 'sm', color: '#999999' }]),
        { type: 'text', text: 'ตัวเลขด้านขวา = ระดับขยะก่อนเท', size: 'xxs', color: '#AAAAAA', margin: 'lg' },
      ],
    },
  };
  if (dashboardUrl) {
    bubble.footer = {
      type: 'box', layout: 'vertical', paddingAll: '10px',
      contents: [{ type: 'button', style: 'primary', color: '#2E7D32', height: 'sm',
        action: { type: 'uri', label: 'ดูกราฟบน Dashboard', uri: `${dashboardUrl}/#/history` } }],
    };
  }
  const last = h.pickups[0];
  return {
    type: 'flex',
    altText: last ? `ประวัติการเก็บ: เทล่าสุดช่อง${comp(last.compartment).name} ${when(last.t)}` : 'ประวัติการเก็บ: ยังไม่มีการเทใน 30 วัน',
    contents: bubble,
  };
}

// ---------- แจ้งปัญหา ----------
export const REPORT_TYPES = {
  stuck:   { icon: '🧱', label: 'ขยะติด เทไม่ลง' },
  full:    { icon: '🚮', label: 'ถังเต็ม ยังไม่เก็บ' },
  broken:  { icon: '⚡', label: 'เครื่องไม่ทำงาน' },
  wrong:   { icon: '🔀', label: 'แยกขยะผิดช่อง' },
  dirty:   { icon: '🦟', label: 'มีกลิ่น สกปรก' },
};
const DEVICE_LABEL = { camera: '📷 กล้อง / AI', servo: '⚙️ ถาดเท (servo)', sensor_node: '📡 บอร์ดเซนเซอร์' };
const DEVICE_STATE = {
  ok: ['ปกติ', '#43A047'], warn: ['มีปัญหาเล็กน้อย', '#FB8C00'], error: ['เสีย', '#E53935'], unresponsive: ['ไม่ตอบสนอง', '#9E9E9E'],
};

/** @param devices {camera:{state,message}, ...} */
export function reportMenuMessage(binName, devices = {}) {
  const deviceRows = Object.entries(DEVICE_LABEL).map(([k, label]) => {
    const d = devices[k] || {};
    const [text, color] = DEVICE_STATE[d.state] || ['ยังไม่มีข้อมูล', '#BDBDBD'];
    return {
      type: 'box', layout: 'vertical', spacing: 'xs', contents: [
        { type: 'box', layout: 'horizontal', contents: [
          { type: 'text', text: label, size: 'sm', color: '#333333', flex: 1 },
          { type: 'text', text, size: 'sm', weight: 'bold', color, align: 'end', flex: 0 },
        ] },
        ...(d.message && d.state !== 'ok' ? [{ type: 'text', text: d.message, size: 'xxs', color: '#888888', wrap: true }] : []),
      ],
    };
  });
  const buttons = Object.entries(REPORT_TYPES).map(([code, r]) => ({
    type: 'button', style: 'secondary', height: 'sm', margin: 'sm',
    action: { type: 'postback', label: `${r.icon} ${r.label}`, data: `report=${code}`, displayText: `แจ้งปัญหา: ${r.label}` },
  }));
  return {
    type: 'flex', altText: 'แจ้งปัญหาถังขยะ: เลือกหัวข้อที่พบ',
    contents: {
      type: 'bubble', size: 'mega',
      header: {
        type: 'box', layout: 'vertical', backgroundColor: '#E65100', paddingAll: '14px',
        contents: [
          { type: 'text', text: '🛠️ แจ้งปัญหา', color: '#FFFFFF', weight: 'bold', size: 'lg' },
          { type: 'text', text: binName, color: '#FFFFFFCC', size: 'xs' },
        ],
      },
      body: {
        type: 'box', layout: 'vertical', paddingAll: '16px', spacing: 'md',
        contents: [
          { type: 'text', text: 'ระบบตรวจพบตอนนี้', size: 'sm', weight: 'bold', color: '#333333' },
          ...deviceRows,
          sep(),
          { type: 'text', text: 'พบปัญหาอะไร? กดเลือกได้เลย', size: 'sm', weight: 'bold', color: '#333333', margin: 'md' },
          ...buttons,
          { type: 'text', text: 'เรื่องอื่น พิมพ์ "แจ้งปัญหา: รายละเอียด" เช่น แจ้งปัญหา: ฝาถังหัก', size: 'xxs', color: '#888888', wrap: true, margin: 'md' },
        ],
      },
    },
  };
}

export function reportThanksMessage(text) {
  return {
    type: 'text',
    text: `✅ รับเรื่องแล้วครับ\n"${text}"\nทีมดูแลถังจะเห็นในหน้า Dashboard และเข้าไปตรวจสอบ ขอบคุณที่ช่วยแจ้งครับ`,
  };
}
