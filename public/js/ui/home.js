// หน้าหลัก: ปริมาณ % ของแต่ละช่องเป็นพระเอก + น้ำหนัก / ประเภทขยะ / สถานะอุปกรณ์
import { STATUS_META, DEVICE_META, DEVICE_LIST, CFG, classLabel } from '../data/status.js';
import { ago, dayLabel, fmtTime, fmtDateTime, fmtKg, dur, esc } from './format.js';
import { openSheet, updateSheet, isSheetOpen } from './sheet.js';

const DEVICES = Object.fromEntries(DEVICE_LIST.map((d) => [d.key, d]));

const FIX_HINT = {
  camera: {
    error: 'รีสตาร์ตบอร์ด ESP32-CAM แล้วตรวจสาย UART (TX/RX) ระหว่างกล้องกับ gateway และสายแพกล้อง',
    warn: 'ตรวจ WiFi ของ gateway และค่า YOLO URL / API key ใน YoloSecrets.h',
    unresponsive: 'ไม่ได้รับข้อมูลจาก gateway ตรวจไฟและ WiFi ของบอร์ด gateway',
  },
  servo: {
    error: 'เอาขยะที่ค้างออกจากถาด ถ้ายังไม่หาย ตรวจไฟเลี้ยง servo (แยกจาก ESP32) และกดทดสอบด้วยคำสั่ง 1 / 3',
    warn: 'ตรวจว่าถาดไม่ติดขัด และชั่งตาชั่งใหม่ด้วยคำสั่ง z (tare)',
    unresponsive: 'บอร์ดเซนเซอร์ไม่ตอบ ตรวจไฟเลี้ยงบอร์ดเซนเซอร์และช่อง WiFi ให้ตรงกับ gateway',
  },
  sensor_node: {
    error: 'รีสตาร์ตบอร์ดเซนเซอร์',
    warn: 'รีสตาร์ตบอร์ดเซนเซอร์',
    unresponsive: 'ตรวจไฟเลี้ยงบอร์ดเซนเซอร์ และ MAC ใน EspNowPeer.h ของทั้งสองบอร์ด (ต้องใช้ WiFi ช่องเดียวกัน)',
  },
};

function forecastText(c) {
  if (c.status === 'offline' || c.status === 'nodata' || !c.forecast) return 'พยากรณ์ไม่ได้';
  if (c.forecast.reached) return `ถึง ${CFG.full}% แล้ว`;
  if (c.forecast.beyond) return 'ยังไม่เต็มใน 3 วัน';
  return `เต็มราว <b>${dayLabel(c.forecast.t)} ${fmtTime(c.forecast.t)}</b>`;
}

function headline(vm) {
  const bad = vm.compartments.filter((c) => c.status === vm.status);
  const names = bad.map((c) => `ช่อง${c.name}`).join(' และ ');
  switch (vm.status) {
    case 'full': return `${names} เต็มแล้ว ควรเทขยะทันที`;
    case 'near': return `${names} ใกล้เต็ม ควรเตรียมเทเร็วๆ นี้`;
    case 'emptied': return `${names} เพิ่งเทเรียบร้อย ขอบคุณครับ!`;
    case 'offline': return STATUS_META.offline.advice;
    default: return 'ทุกช่องยังมีที่ว่าง ใช้งานได้ตามปกติ';
  }
}

function compartmentBox(c) {
  const fill = c.fill == null ? null : Math.max(0, Math.min(100, c.fill));
  const meta = STATUS_META[c.status];
  return `
    <div class="comp st-${c.status}">
      <h3 class="comp-name">ช่อง${esc(c.name)}</h3>
      <div class="pct"><span class="pct-n">${fill == null ? '--' : Math.round(fill)}</span><span class="pct-u">%</span></div>
      <span class="badge st-${c.status}">${meta.label}</span>
      <div class="gauge" role="meter" aria-label="ปริมาณขยะช่อง${esc(c.name)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${fill == null ? 0 : Math.round(fill)}">
        <div class="gauge-fill" style="width:${fill ?? 0}%"></div>
        <i class="gauge-tick" style="left:${CFG.near}%"></i><i class="gauge-tick" style="left:${CFG.full}%"></i>
      </div>
      <p class="comp-fc"><span class="ico-clock" aria-hidden="true"></span><span>${forecastText(c)}</span></p>
    </div>`;
}

function deviceRow(key, d) {
  const meta = DEVICES[key];
  const state = d?.state || 'unresponsive';
  const msg = state === 'ok' ? 'ทำงานปกติ' : (d?.message || DEVICE_META[state].label);
  return `
    <button class="dev-row" data-device="${key}" aria-label="${meta.name}: ${DEVICE_META[state].label} แตะเพื่อดูรายละเอียด">
      <span class="dot dev-${state}" aria-hidden="true"></span>
      <span class="dev-name">${meta.name}</span>
      <span class="dev-msg">${esc(msg)}</span>
      <span class="dev-state dev-${state}-text">${DEVICE_META[state].label}</span>
      <span class="chev" aria-hidden="true">›</span>
    </button>`;
}

function deviceSheet(key, d, incidents) {
  const meta = DEVICES[key];
  const state = d?.state || 'unresponsive';
  const now = Date.now();
  const rows = [
    ['สถานะ', `<span class="dot dev-${state}"></span> ${DEVICE_META[state].label}`],
    ['ตอบกลับล่าสุด', d?.last_seen ? `${ago(now - d.last_seen)} <small>(${fmtTime(d.last_seen)} น.)</small>` : '—'],
  ];
  if (d?.last_ok && state !== 'ok') rows.push(['ปกติครั้งล่าสุด', `${fmtDateTime(d.last_ok)} น.`]);
  rows.push(['ปัญหาล่าสุด', state !== 'ok' && d?.message ? `<span class="err">${esc(d.message)}</span>` : 'ไม่มี']);
  if (key === 'camera' && d?.info?.last_result) rows.push(['ผลจำแนกล่าสุด', esc(d.info.last_result)]);
  if (key === 'servo' && d?.info?.last_action) rows.push(['สั่งงานล่าสุด', esc(d.info.last_action)]);
  if (key === 'servo' && d?.info?.sorted_today != null) rows.push(['แยกขยะวันนี้', `${d.info.sorted_today} ชิ้น`]);

  const list = (incidents || []).filter((x) => x.device === key);
  return `
    <h2 id="sheet-title" class="sheet-title"><span class="dev-ico ico-${meta.icon}" aria-hidden="true"></span>${meta.name}</h2>
    <dl class="kv">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
    ${state !== 'ok' ? `<p class="hint"><b>วิธีแก้เบื้องต้น:</b> ${FIX_HINT[key][state] || FIX_HINT[key].error}</p>` : ''}
    <h3 class="sub-h">ประวัติปัญหา 30 วัน</h3>
    ${incidents == null ? '<p class="muted">กำลังโหลด…</p>' : list.length ? `<ul class="inc-list">${list.map((x) => `
      <li><span class="dot dev-${x.state}"></span>
        <div><b>${DEVICE_META[x.state]?.label || esc(x.state)}</b> · ${esc(x.message)}
        <small>${fmtDateTime(x.t_start)} · ${x.t_end ? `นาน ${dur(x.t_end - x.t_start)}` : '<b class="err">ยังไม่หาย</b>'}</small></div></li>`).join('')}</ul>`
      : '<p class="muted">ไม่มีปัญหาใน 30 วัน</p>'}`;
}

const fmtNum = (v, d = 0) => (v == null || !Number.isFinite(v) ? '--' : v.toFixed(d));

export function mountHome(el, repo, { onOpenHistory, onScenarioChange }) {
  let vm = null;
  let wasteMode = 'pct'; // 'pct' | 'count'
  let openDevice = null;
  let loading = false;
  let error = null;

  function render() {
    if (!vm) {
      el.innerHTML = error
        ? `<div class="banner" role="alert">โหลดข้อมูลไม่สำเร็จ · ${esc(error)} <button class="btn" data-refresh>ลองใหม่</button></div>`
        : `<div class="skeleton-wrap"><div class="skel skel-hero"></div><div class="skel skel-chip"></div><div class="skel skel-chip"></div></div>`;
      return;
    }
    const st = vm.status;
    const meta = STATUS_META[st];
    const w = vm.waste;
    const pctR = w.pctRecycle, pctN = w.total ? 100 - pctR : 0;
    const showR = wasteMode === 'pct' ? `${pctR}%` : `${w.recycle} ชิ้น`;
    const showN = wasteMode === 'pct' ? `${pctN}%` : `${w.non_recycle} ชิ้น`;
    const env = vm.env;

    el.innerHTML = `
      <header class="topbar">
        <div class="tb-text">
          <div class="tb-row"><h1 class="tb-title">${esc(vm.name)}</h1>${repo.isMock ? '<span class="tag">ข้อมูลตัวอย่าง</span>' : ''}</div>
          <p class="tb-sub"><span class="dot ${vm.online ? 'dev-ok' : 'dev-unresponsive'}" aria-hidden="true"></span>${vm.online ? 'ออนไลน์' : 'ออฟไลน์'} · <span data-ago>อัปเดต ${vm.lastSeen ? ago(Date.now() - vm.lastSeen) : 'ยังไม่เคย'}</span></p>
        </div>
        <button class="icon-btn ${loading ? 'spin' : ''}" data-refresh aria-label="รีเฟรชข้อมูล" title="รีเฟรช">↻</button>
      </header>

      ${error ? `<div class="banner" role="alert">โหลดข้อมูลไม่สำเร็จ แสดงค่าล่าสุดที่มี · ${esc(error)}</div>` : ''}

      ${repo.isMock ? `
      <nav class="scenarios" aria-label="ดูตัวอย่างสถานะ">
        <span class="sc-label">ดูตัวอย่างสถานะ (ต้นแบบ)</span>
        <div class="sc-row">${repo.scenarios.map((s) => `<button class="chip" data-scenario="${s.id}" aria-pressed="${repo.getScenario() === s.id}">${s.label}</button>`).join('')}</div>
      </nav>` : ''}

      <section class="card hero st-${st}" aria-label="ปริมาณขยะในแต่ละช่อง">
        <div class="hero-top">
          <img class="mascot" src="img/bin_${meta.mascot}_512.png" width="96" height="96" alt="น้องถังขยะ หน้า${meta.label}">
          <div class="hero-head">
            <span class="badge st-${st}">${meta.label}</span>
            <p class="advice">${headline(vm)}</p>
            ${st === 'offline' && vm.lastSeen ? `<small class="muted">ค่าล่าสุดเมื่อ ${fmtDateTime(vm.lastSeen)} น.</small>` : ''}
          </div>
        </div>
        <div class="comps">${vm.compartments.map(compartmentBox).join('')}</div>
        <p class="gauge-note muted">ขีดบนแถบ: ${CFG.near}% ใกล้เต็ม · ${CFG.full}% เต็ม</p>
      </section>

      <div class="minis">
        <section class="card mini" aria-label="น้ำหนัก">
          <h2 class="mini-h">น้ำหนักในถัง</h2>
          <div class="mini-val"><b>${fmtKg(vm.weight.g)}</b> กก.</div>
          <ul class="mini-list">${vm.compartments.map((c) => `<li><span>${esc(c.name)}</span><span>${fmtKg(c.weight_g || 0)} กก.</span></li>`).join('')}</ul>
          <p class="mini-sub">นับจากที่ชั่งทีละชิ้น ตั้งแต่เทครั้งล่าสุด</p>
        </section>

        <button class="card mini waste" data-waste aria-label="ประเภทขยะ รีไซเคิล ${pctR}% ${w.recycle} ชิ้น ไม่รีไซเคิล ${pctN}% ${w.non_recycle} ชิ้น แตะเพื่อสลับการแสดงผล">
          <h2 class="mini-h">ประเภทขยะ <small class="muted">แตะดู ${wasteMode === 'pct' ? 'ชิ้น' : '%'}</small></h2>
          <div class="split" aria-hidden="true">
            ${w.total ? `<i class="seg-r" style="flex:${w.recycle}"></i><i class="seg-n" style="flex:${w.non_recycle}"></i>` : '<i class="seg-empty"></i>'}
          </div>
          <div class="split-legend">
            <span><i class="sw sw-r"></i>รีไซเคิล <b>${showR}</b></span>
            <span><i class="sw sw-n"></i>ไม่รีไซเคิล <b>${showN}</b></span>
          </div>
          <ul class="mini-list">${w.classes.slice(0, 5).map(([k, v]) => `<li><span>${classLabel(k)}</span><span>${wasteMode === 'pct' ? `${Math.round((v / w.total) * 100)}%` : `${v} ชิ้น`}</span></li>`).join('') || '<li><span class="muted">ยังไม่มีขยะ</span></li>'}</ul>
        </button>

        <section class="card mini devices" aria-label="สถานะอุปกรณ์">
          <h2 class="mini-h">สถานะอุปกรณ์</h2>
          ${DEVICE_LIST.map((d) => deviceRow(d.key, vm.devices[d.key])).join('')}
          <p class="env" aria-label="สภาพแวดล้อม">
            <span>อุณหภูมิ <b>${fmtNum(env.temp_c, 1)}°C</b></span>
            <span>ความชื้น <b>${fmtNum(env.humidity)}%</b></span>
            <span>แสง <b>${fmtNum(env.lux)} lx</b></span>
          </p>
        </section>
      </div>

      <button class="btn btn-big" data-history>
        <span class="ico-chart" aria-hidden="true"></span>
        <span>ข้อมูลย้อนหลัง<small>กราฟ · ประวัติการเท · ขยะที่ทิ้ง</small></span>
        <span class="chev" aria-hidden="true">▶</span>
      </button>
      <p class="foot muted">${repo.isMock ? 'ต้นแบบ: ตัวเลขทั้งหมดเป็นข้อมูลจำลอง' : 'อัปเดตอัตโนมัติทุก 30 วินาที'}</p>`;
  }

  async function showDevice(key) {
    openDevice = key;
    openSheet(deviceSheet(key, vm.devices[key], null), () => { openDevice = null; });
    try {
      const d = await repo.getDevices();
      if (openDevice === key) updateSheet(deviceSheet(key, d[key], d.incidents));
    } catch { if (openDevice === key) updateSheet(deviceSheet(key, vm.devices[key], [])); }
  }

  el.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.hasAttribute('data-refresh')) refresh();
    else if (t.hasAttribute('data-history')) onOpenHistory();
    else if (t.hasAttribute('data-waste')) { wasteMode = wasteMode === 'pct' ? 'count' : 'pct'; render(); el.querySelector('[data-waste]')?.focus(); }
    else if (t.dataset.device) showDevice(t.dataset.device);
    else if (t.dataset.scenario) { repo.setScenario(t.dataset.scenario); onScenarioChange?.(t.dataset.scenario); refresh(); }
  });

  async function refresh() {
    if (loading) return;
    loading = true;
    el.querySelector('[data-refresh]')?.classList.add('spin');
    try {
      vm = await repo.getHome();
      error = null;
    } catch (err) {
      error = err.message;
    } finally {
      loading = false;
      render();
      if (openDevice && vm && isSheetOpen()) {
        repo.getDevices().then((d) => openDevice && updateSheet(deviceSheet(openDevice, d[openDevice], d.incidents))).catch(() => {});
      }
    }
  }

  function tickClock() {
    const a = el.querySelector('[data-ago]');
    if (a && vm?.lastSeen) a.textContent = `อัปเดต ${ago(Date.now() - vm.lastSeen)}`;
  }

  render();
  return { refresh, tickClock };
}
