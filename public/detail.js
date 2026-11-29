import { HABIT_ICONS, UI_ICONS } from './icons.js';

const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const shortDate = (k) => { const [, m, d] = k.split('-').map(Number); return `${d} ${MONTHS[m - 1]}`; };
const unitWord = (n, unit) => (n === 1 ? unit.replace(/s$/, '') : unit);

/** Human description of a habit's schedule, e.g. "Every day", "Mon–Fri", "5× a week". */
export function scheduleLabel(h) {
  if (h.frequency === 'weekly') return `${h.target_per_week}× a week`;
  const m = h.schedule_days || '1111111';
  if (m === '1111111') return 'Every day';
  if (m === '1111100') return 'Mon–Fri';
  if (m === '0000011') return 'Weekends';
  return DAYS.filter((_, i) => m[i] === '1').map((d) => d.slice(0, 2)).join(', ');
}

// ---------- original badge artwork ----------
const TIERS = [
  ['#C98A4B', '#8A5523'], ['#B9C3CC', '#6E7C88'], ['#F2C230', '#B8860B'], ['#3CCB8B', '#17845A'],
  ['#4CA9F0', '#1F6FB2'], ['#A879F2', '#6A3CC1'], ['#F2667A', '#B32740'], ['#2EC4B6', '#127A71'],
  ['#FF9F1C', '#C46A00'], ['#E5E5E5', '#9A9A9A'], ['#FFD60A', '#C9A300'], ['#F72585', '#A0105A'],
];
export function badgeSVG(threshold, index, locked = false) {
  const [a, b] = TIERS[index % TIERS.length];
  const sides = 5 + (index % 4); // pentagon → octagon as you climb
  const pts = Array.from({ length: sides }, (_, i) => {
    const ang = -Math.PI / 2 + (i * 2 * Math.PI) / sides;
    return `${50 + 30 * Math.cos(ang)},${46 + 30 * Math.sin(ang)}`;
  }).join(' ');
  const id = `g${threshold}${index}`;
  return `<svg viewBox="0 0 100 100" class="badge${locked ? ' locked' : ''}" aria-hidden="true">
    <defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>
    <path d="M36 66 L28 94 L40 88 L46 98 L50 72 Z" fill="${b}"/><path d="M64 66 L72 94 L60 88 L54 98 L50 72 Z" fill="${a}"/>
    <polygon points="${pts}" fill="url(#${id})" stroke="rgba(255,255,255,.35)" stroke-width="2"/>
    <circle cx="50" cy="46" r="18" fill="rgba(0,0,0,.18)"/>
    <text x="50" y="${threshold >= 100 ? 52 : 53}" text-anchor="middle" font-size="${threshold >= 100 ? 15 : 19}" font-weight="800" fill="#fff" font-family="system-ui,sans-serif">${threshold}</text>
    ${locked ? '<circle cx="50" cy="46" r="19" fill="#2a2a2a"/><path d="M43 46v-5a7 7 0 0 1 14 0v5" stroke="#ddd" stroke-width="3.5" fill="none"/><rect x="39" y="45" width="22" height="15" rx="3.5" fill="#ddd"/>' : ''}
  </svg>`;
}

// ---------- media helpers ----------
function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1]);
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

/** Downscale a photo to max 1600px JPEG so uploads stay small. */
async function compressImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.82));
    return { mime: 'image/jpeg', data: await blobToBase64(blob) };
  } catch {
    return { mime: file.type || 'image/jpeg', data: await blobToBase64(file) };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Habit detail screen.
 * deps: { api, getSelected(), getToday(), openNote(h), openEdit(h), deleteHabit(h), showStats(id), onChanged(), toast(msg) }
 */
export function createDetailView(deps) {
  const st = { id: null, data: null, calMonth: null, recorder: null };
  const root = document.createElement('section');
  root.id = 'detail';
  root.className = 'detail';
  root.hidden = true;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  document.body.append(root);

  const sheet = document.createElement('div');
  sheet.className = 'dsheet-wrap';
  sheet.hidden = true;
  sheet.innerHTML = '<div class="dsheet" role="dialog" aria-modal="true"></div>';
  sheet.addEventListener('click', (e) => { if (e.target === sheet) closeSheet(); });
  document.body.append(sheet);

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = 'image/*';
  fileInput.hidden = true;
  document.body.append(fileInput);

  const isOpen = () => !root.hidden;
  const sheetOpen = () => !sheet.hidden;

  async function open(id) {
    st.id = id;
    st.calMonth = null;
    root.hidden = false;
    document.body.classList.add('detail-open');
    root.innerHTML = '<div class="detail-loading muted">Loading…</div>';
    await load();
    root.scrollTop = 0;
  }

  function close() {
    stopRecording(true);
    closeSheet();
    root.hidden = true;
    document.body.classList.remove('detail-open');
    st.id = null;
  }

  async function load() {
    if (!st.id) return;
    st.data = await deps.api('GET', `api/habits/${st.id}/detail?today=${deps.getToday()}&date=${deps.getSelected()}`);
    render();
  }

  async function changed() {
    await deps.onChanged(); // refreshes the main screen, which reloads this view
  }

  // ---------- main render ----------
  function render() {
    const d = st.data;
    const h = d.habit;
    const isToday = d.date === d.today;
    const status = d.done ? 'Completed' : !d.scheduled ? 'Rest day' : 'Not completed';
    root.style.setProperty('--c', h.color);
    root.innerHTML = `
      <div class="detail-inner">
        <header class="d-top">
          <button class="d-round" data-act="back" aria-label="Back">${UI_ICONS.chevL}</button>
          <div class="d-menu-wrap">
            <button class="d-round" data-act="menu" aria-label="More">${UI_ICONS.more}</button>
            <div class="d-menu" hidden>
              <button data-act="edit">${UI_ICONS.edit}Edit habit</button>
              <button data-act="delete" class="danger">${UI_ICONS.close}Delete habit</button>
            </div>
          </div>
        </header>
        <div class="d-hero">
          <div class="d-icon">${HABIT_ICONS[h.icon] || HABIT_ICONS.check}</div>
          <h2>${esc(h.name)}</h2>
          <span class="d-status ${d.done ? 'done' : ''}">${status}${isToday ? '' : ` · ${shortDate(d.date)}`}</span>
        </div>
        <div class="d-row">
          <button class="d-chip" data-act="edit">${UI_ICONS.calendarSmall}<span>${esc(scheduleLabel(h))}</span>${UI_ICONS.chevR}</button>
          <div class="d-tools">
            <button class="d-tool" data-act="achievements" aria-label="Achievements" title="Achievements">${UI_ICONS.trophy}</button>
            <button class="d-tool" data-act="stats" aria-label="Statistics" title="Statistics">${UI_ICONS.stats}</button>
            <button class="d-tool" data-act="calendar" aria-label="Calendar" title="Calendar">${UI_ICONS.today}</button>
          </div>
        </div>
        <div class="d-tiles">
          <div class="d-tile"><b>${d.currentStreak}</b><span>Current streak</span></div>
          <div class="d-tile"><b>${d.bestStreak}</b><span>Best streak</span></div>
          <div class="d-tile"><b>${d.score == null ? '–' : `${Math.round(d.score * 100)}%`}</b><span>Score</span></div>
        </div>
        <div class="d-actions">
          <button class="d-act" data-act="note">${UI_ICONS.note}<span>Note</span></button>
          <button class="d-act" data-act="photo">${UI_ICONS.camera}<span>Photo</span></button>
          <button class="d-act" data-act="audio">${UI_ICONS.mic}<span>Audio</span></button>
        </div>
        ${d.note ? `<button class="d-note" data-act="note"><span class="muted small">Note · ${shortDate(d.date)}</span>${esc(d.note)}</button>` : ''}
        <div class="d-media" id="d-media"></div>
        <button class="d-done ${d.done ? 'is-done' : ''}" data-act="toggle">${UI_ICONS.checkCircle}<span>${d.done ? 'Done' : 'Mark as done'}</span></button>
        <div class="d-timeline">${timelineHTML(d)}</div>
      </div>`;

    root.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', (e) => onAction(e, b.dataset.act)));
    renderMedia();
  }

  function timelineHTML(d) {
    const items = d.timeline;
    if (!items.length) return '';
    let html = '';
    let month = '';
    const idxOf = (t) => d.achievements.findIndex((a) => a.threshold === t);
    for (const it of items) {
      const m = it.date.slice(0, 7);
      if (m !== month) {
        month = m;
        const [y, mm] = m.split('-').map(Number);
        html += `<h4>${MONTHS_LONG[mm - 1]} ${y}</h4>`;
      }
      let icon;
      let text;
      if (it.type === 'ongoing') { icon = `<span class="tl-ico fire">${UI_ICONS.flame}</span>`; text = `${it.streak}-${unitWord(1, it.unit)} streak and counting`; }
      else if (it.type === 'achievement') { icon = `<span class="tl-ico">${badgeSVG(it.threshold, idxOf(it.threshold))}</span>`; text = `Unlocked a ${it.threshold}-${unitWord(1, it.unit)} streak`; }
      else { icon = `<span class="tl-ico flag">${UI_ICONS.flag}</span>`; text = 'Habit started'; }
      html += `<div class="tl-item ${it.type}"><span class="tl-dot">${HABIT_ICONS[d.habit.icon] || HABIT_ICONS.check}</span>
        <div class="tl-card">${icon}<span class="tl-text">${text}</span><span class="tl-date">${shortDate(it.date)}</span></div></div>`;
    }
    return html;
  }

  // ---------- attachments ----------
  function renderMedia() {
    const box = root.querySelector('#d-media');
    if (!box) return;
    const list = st.data.attachments;
    box.hidden = !list.length;
    box.innerHTML = '';
    for (const a of list) {
      const item = document.createElement('div');
      item.className = `d-att ${a.kind}`;
      item.innerHTML = `<div class="d-att-body"><span class="muted small">Loading…</span></div>
        <button class="d-att-del" aria-label="Delete ${a.kind}">${UI_ICONS.close}</button>`;
      box.append(item);
      item.querySelector('.d-att-del').addEventListener('click', async () => {
        if (!confirm(`Delete this ${a.kind}?`)) return;
        await deps.api('DELETE', `api/attachments/${a.id}`);
        await changed();
      });
      deps.api('GET', `api/attachments/${a.id}`).then((full) => {
        const src = `data:${full.mime};base64,${full.data}`;
        const body = item.querySelector('.d-att-body');
        if (a.kind === 'photo') {
          body.innerHTML = `<img alt="Photo" src="${src}">`;
          body.querySelector('img').addEventListener('click', () => openSheet(`<img class="d-photo-full" alt="Photo" src="${src}">`, 'photo'));
        } else {
          body.innerHTML = `<span class="d-att-ico">${UI_ICONS.mic}</span><audio controls preload="metadata" src="${src}"></audio>`;
        }
      }).catch(() => { item.querySelector('.d-att-body').innerHTML = '<span class="muted small">Could not load</span>'; });
    }
  }

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (!file || !st.id) return;
    try {
      deps.toast('Uploading photo…');
      const { mime, data } = await compressImage(file);
      await deps.api('POST', `api/habits/${st.id}/attachments/${st.data.date}`, { kind: 'photo', mime, data });
      deps.toast('Photo added');
      await changed();
    } catch (e) {
      deps.toast(e.message || 'Upload failed');
    }
  });

  // ---------- audio recording ----------
  function audioSheet() {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      deps.toast(window.isSecureContext ? 'Recording is not supported in this browser' : 'Recording needs the app, or http://localhost on this computer');
      return;
    }
    openSheet(`<h3>Voice note</h3>
      <p class="muted small" id="rec-sub">For ${shortDate(st.data.date)}. Up to 5 minutes.</p>
      <div class="rec-time" id="rec-time">0:00</div>
      <button class="rec-btn" id="rec-btn" aria-label="Start recording"><span></span></button>
      <p class="muted small" id="rec-hint">Tap to start recording</p>`, 'audio');
    sheet.querySelector('#rec-btn').addEventListener('click', () => (st.recorder ? stopRecording(false) : startRecording()));
  }

  async function startRecording() {
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      deps.toast('Microphone permission was not granted');
      return;
    }
    const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg'].find((t) => MediaRecorder.isTypeSupported?.(t)) || '';
    const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const chunks = [];
    const started = Date.now();
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      clearInterval(rec._timer);
      if (rec._discard || !chunks.length) return;
      const blob = new Blob(chunks, { type: rec.mimeType || type || 'audio/webm' });
      try {
        sheet.querySelector('#rec-hint') && (sheet.querySelector('#rec-hint').textContent = 'Saving…');
        await deps.api('POST', `api/habits/${st.id}/attachments/${st.data.date}`, { kind: 'audio', mime: blob.type.split(';')[0] || 'audio/webm', data: await blobToBase64(blob) });
        closeSheet();
        deps.toast('Voice note saved');
        await changed();
      } catch (e) {
        deps.toast(e.message || 'Could not save recording');
      }
    };
    rec._timer = setInterval(() => {
      const s = Math.floor((Date.now() - started) / 1000);
      const t = sheet.querySelector('#rec-time');
      if (t) t.textContent = `${Math.floor(s / 60)}:${pad(s % 60)}`;
      if (s >= 300) stopRecording(false);
    }, 250);
    rec.start();
    st.recorder = rec;
    const btn = sheet.querySelector('#rec-btn');
    btn?.classList.add('on');
    btn?.setAttribute('aria-label', 'Stop recording');
    const hint = sheet.querySelector('#rec-hint');
    if (hint) hint.textContent = 'Recording… tap to stop and save';
  }

  function stopRecording(discard) {
    const rec = st.recorder;
    if (!rec) return;
    st.recorder = null;
    rec._discard = discard;
    if (rec.state !== 'inactive') rec.stop();
  }

  // ---------- sheets: achievements, calendar, photo, audio ----------
  function openSheet(html, kind) {
    const box = sheet.querySelector('.dsheet');
    box.className = `dsheet dsheet--${kind}`;
    box.style.setProperty('--c', st.data?.habit.color || 'var(--accent)');
    box.innerHTML = `<div class="dsheet-grip"></div>${html}`;
    sheet.hidden = false;
  }

  function closeSheet() {
    if (sheet.hidden) return;
    stopRecording(true);
    sheet.hidden = true;
  }

  function achievementsSheet() {
    const d = st.data;
    const got = d.achievements.filter((a) => a.date).length;
    openSheet(`<h3>Achievements</h3><p class="muted small">${got} of ${d.achievements.length} unlocked · best streak ${d.bestStreak} ${unitWord(d.bestStreak, d.streakUnit)}</p>
      <div class="ach-grid">${d.achievements.map((a, i) => `
        <div class="ach ${a.date ? '' : 'locked'}" title="${a.date ? `Unlocked ${shortDate(a.date)}` : 'Locked'}">
          ${badgeSVG(a.threshold, i, !a.date)}
          <b>${a.threshold} ${unitWord(a.threshold, a.unit)}</b>
          <span>${a.date ? shortDate(a.date) : `${Math.max(0, a.threshold - d.currentStreak)} to go`}</span>
        </div>`).join('')}</div>`, 'ach');
  }

  function calendarSheet() {
    const d = st.data;
    const month = st.calMonth || d.date.slice(0, 7);
    st.calMonth = month;
    const [y, m] = month.split('-').map(Number);
    const first = new Date(y, m - 1, 1);
    const lead = (first.getDay() + 6) % 7;
    const daysIn = new Date(y, m, 0).getDate();
    const done = new Set(d.completions);
    const mask = d.habit.frequency === 'weekly' ? '1111111' : (d.habit.schedule_days || '1111111');
    let cells = DAYS.map((x) => `<div class="mc-h">${x}</div>`).join('') + '<div></div>'.repeat(lead);
    for (let i = 1; i <= daysIn; i++) {
      const key = `${y}-${pad(m)}-${pad(i)}`;
      const dow = (new Date(y, m - 1, i).getDay() + 6) % 7;
      const cls = ['mc-d'];
      if (done.has(key)) cls.push('done');
      if (key > d.today) cls.push('future');
      if (mask[dow] !== '1') cls.push('off');
      if (key === d.today) cls.push('today');
      cells += `<button class="${cls.join(' ')}" data-date="${key}" ${key > d.today ? 'disabled' : ''}>${i}</button>`;
    }
    const nextDisabled = month >= d.today.slice(0, 7);
    openSheet(`<div class="mc-head"><button class="icon-btn" data-m="-1" aria-label="Previous month">${UI_ICONS.chevL}</button>
      <h3>${MONTHS_LONG[m - 1]} ${y}</h3>
      <button class="icon-btn" data-m="1" aria-label="Next month" ${nextDisabled ? 'disabled' : ''}>${UI_ICONS.chevR}</button></div>
      <div class="mc-grid">${cells}</div>
      <p class="muted small mc-hint">Tap a day to mark it done or not done.</p>`, 'cal');
    const box = sheet.querySelector('.dsheet');
    box.querySelectorAll('[data-m]').forEach((b) => b.addEventListener('click', () => {
      const dt = new Date(y, m - 1 + Number(b.dataset.m), 1);
      st.calMonth = `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}`;
      calendarSheet();
    }));
    box.querySelectorAll('.mc-d:not(.future)').forEach((b) => b.addEventListener('click', async () => {
      const key = b.dataset.date;
      const isDone = b.classList.contains('done');
      b.classList.toggle('done');
      await deps.api(isDone ? 'DELETE' : 'PUT', `api/habits/${st.id}/completions/${key}`);
      await changed();
      calendarSheet();
    }));
  }

  // ---------- actions ----------
  async function onAction(e, act) {
    const d = st.data;
    const menu = root.querySelector('.d-menu');
    if (act !== 'menu' && menu) menu.hidden = true;
    try {
      switch (act) {
        case 'back': close(); break;
        case 'menu': e.stopPropagation(); menu.hidden = !menu.hidden; break;
        case 'edit': deps.openEdit(d.habit); break;
        case 'delete': if (await deps.deleteHabit(d.habit)) close(); break;
        case 'toggle':
          await deps.api(d.done ? 'DELETE' : 'PUT', `api/habits/${st.id}/completions/${d.date}`);
          await changed();
          break;
        case 'note': deps.openNote(d.habit); break;
        case 'photo': fileInput.click(); break;
        case 'audio': audioSheet(); break;
        case 'achievements': achievementsSheet(); break;
        case 'calendar': calendarSheet(); break;
        case 'stats': { const id = st.id; close(); deps.showStats(id); break; }
        default: break;
      }
    } catch (err) {
      deps.toast(err.message || 'Something went wrong');
    }
  }

  // Desktop: clicking the dimmed area beside the panel closes it.
  document.addEventListener('click', (e) => {
    if (isOpen() && !sheetOpen() && e.target === document.body) close();
  });

  document.addEventListener('click', (e) => {
    const menu = root.querySelector('.d-menu');
    if (menu && !menu.hidden && !e.target.closest('.d-menu-wrap')) menu.hidden = true;
  });

  /** Handles Escape / Android back. Returns true if something was closed. */
  function back() {
    if (sheetOpen()) { closeSheet(); return true; }
    if (isOpen()) { close(); return true; }
    return false;
  }

  return { open, close, isOpen, reload: () => (isOpen() ? load() : null), back };
}
