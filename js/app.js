import { CONFIG } from './config.js';
import { createStore, applyOps } from './store.js';
import { toKey, todayKey, addDays, diffDays, weekStart, fmtShort, fmtLong, fmtDate, fmtMonth, fmtTime, relDay } from './dates.js';
import {
  GOAL, MILESTONES, TOTAL_DAYS, DAILY_PACE, PACE_REPS, ACHIEVEMENTS, ACHIEVEMENT_COUNT,
  challengePhase, playerStats, unlockedAchievements,
} from './stats.js';
import { confetti, floatText, haptic } from './fx.js';

const LS_ME = 'pu.me';
const LS_LAST = 'pu.lastSet';
const LS_SEEN = 'pu.seen.v1';
const MAX_SET = 2000;
const CELEBRATE_WITHIN_DAYS = 30; // show milestones reached in the last month that this device hasn't seen
const QUICK = [10, 15, 20, 25, 30, 50];
const COLORS = ['#E3141B', '#3B82F6', '#10B981', '#8B5CF6', '#F59E0B', '#06B6D4', '#EC4899', '#64748B'];

const clampReps = (v) => Math.max(1, Math.min(MAX_SET, Math.round(v) || 1));

const state = {
  players: [],
  entries: [],
  loaded: false,
  error: null,
  meId: localStorage.getItem(LS_ME),
  route: { name: 'today', id: null },
  logDay: null, // null → today
  pending: clampReps(Number(localStorage.getItem(LS_LAST)) || 20),
  crewPeriod: 'all',
  historyDays: 21,
  sheet: null,
};
let store;
let inflight = [];

const view = document.getElementById('view');
const tabbar = document.getElementById('tabbar');
const fab = document.getElementById('fab');
const sheetRoot = document.getElementById('sheet-root');
const toastRoot = document.getElementById('toast-root');
const bannerRoot = document.getElementById('banner-root');
const celebrateRoot = document.getElementById('celebrate');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

// ── helpers ────────────────────────────────────────────────
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const nf = new Intl.NumberFormat();
const n = (v) => nf.format(Math.round(v));
const pct = (a, b) => (b > 0 ? Math.max(0, Math.min(100, (a / b) * 100)) : 0);
const uuid = () =>
  crypto.randomUUID?.() ??
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 3) | 8).toString(16);
  });
const me = () => state.players.find((p) => p.id === state.meId) || null;
const playerById = (id) => state.players.find((p) => p.id === id) || null;
const byNewest = (a, b) => (a.created_at < b.created_at ? 1 : -1);
const byOldest = (a, b) => (a.created_at < b.created_at ? -1 : 1);
const plural = (v, word) => `${n(v)} ${word}${v === 1 ? '' : 's'}`;
const signed = (v) => `${v >= 0 ? '+' : '−'}${n(Math.abs(v))}`;

const ICON = {
  calendar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="3" y="4.5" width="18" height="16.5" rx="3"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/></svg>',
  chevron: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>',
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
};

let statsCache = null;
function allStats() {
  const t = todayKey();
  if (!statsCache || statsCache.t !== t) {
    statsCache = { t, map: new Map(state.players.map((p) => [p.id, playerStats(p.id, state.entries, t)])) };
  }
  return statsCache.map;
}
const statsOf = (id) => allStats().get(id) || playerStats(id, [], todayKey());
const invalidate = () => (statsCache = null);

function status(s) {
  if (s.lastDay === null) return { cls: 'idle', label: 'Not started' };
  if (s.dailyGoal > 0 && s.todayReps >= s.dailyGoal) return { cls: 'done', label: 'Target hit' };
  if (s.todayReps > 0) return { cls: 'active', label: 'Logged today' };
  if (s.missed === 0) return { cls: 'pending', label: 'Not yet today' };
  if (s.missed === 1) return { cls: 'warn', label: 'Missed yesterday' };
  return { cls: 'absent', label: `Absent ${s.missed} days` };
}
const statusHTML = (s) => {
  const st = status(s);
  return `<span class="status st-${st.cls}">${st.label}</span>`;
};

function phaseLabel(ph) {
  if (ph.phase === 'pre') return `Starts in ${plural(ph.daysToStart, 'day')}`;
  if (ph.phase === 'over') return 'Challenge complete';
  return `Day ${ph.dayNum} of ${TOTAL_DAYS}`;
}

const initials = (name) =>
  String(name || '?')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => [...w][0] || '')
    .join('')
    .toUpperCase();

// Photos are small square JPEG data URLs; anything else falls back to initials.
const isPhoto = (s) => typeof s === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(s);
const avatar = (p, size = '') =>
  `<span class="avatar ${size}" style="--c:${esc(p.color)}" aria-hidden="true">${
    isPhoto(p.avatar) ? `<img src="${p.avatar}" alt="">` : esc(initials(p.name))
  }</span>`;

/** Crop to a centred square and shrink to a small JPEG data URL. */
async function resizePhoto(file, size = 128) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = rej;
      i.src = url;
    });
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
    let q = 0.85;
    let out = c.toDataURL('image/jpeg', q);
    while (out.length > 40000 && q > 0.4) out = c.toDataURL('image/jpeg', (q -= 0.15));
    return out;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Show a newly picked (or removed) photo in the form without re-rendering it. */
function setPhoto(form, url) {
  state.photo = url;
  const f = form.querySelector('.photo-field');
  f.querySelector('input[name=avatar]').value = url;
  const name = form.elements.name.value.trim() || '?';
  const color = form.querySelector('input[name=color]:checked')?.value || COLORS[0];
  f.querySelector('.photo-preview').innerHTML = avatar({ name, color, avatar: url }, 'lg');
  f.querySelector('.photo-pick-label').textContent = url ? 'Change photo' : 'Add photo';
  f.querySelector('.photo-remove').hidden = !url;
}

function ring(value, key, size = 140, stroke = 12) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const off = c * (1 - Math.max(0, Math.min(1, value)));
  const mid = size / 2;
  return `<svg class="ring" viewBox="0 0 ${size} ${size}" aria-hidden="true">
    <circle class="ring-track" cx="${mid}" cy="${mid}" r="${r}" fill="none" stroke-width="${stroke}"/>
    <circle class="ring-fill" data-ring="${key}" data-off="${off}" data-max="${c}" cx="${mid}" cy="${mid}" r="${r}" fill="none"
      stroke-width="${stroke}" stroke-dasharray="${c}" stroke-dashoffset="${off}" transform="rotate(-90 ${mid} ${mid})"/>
  </svg>`;
}

const bar = (value, key, cls = '') => `<div class="bar ${cls}"><i data-bar="${key}" style="width:${value}%"></i></div>`;

// ── views ──────────────────────────────────────────────────
function crewRank(pid) {
  const st = allStats();
  const order = state.players.map((p) => ({ id: p.id, total: st.get(p.id).total })).sort((a, b) => b.total - a.total);
  return { pos: order.findIndex((x) => x.id === pid) + 1, of: order.length };
}

function renderToday() {
  const m = me();
  const s = statsOf(m.id);
  const t = todayKey();
  const yest = addDays(t, -1);
  const ph = challengePhase(t);
  const logDay = state.logDay && state.logDay <= t ? state.logDay : t;
  const custom = logDay !== t && logDay !== yest;
  const sets = state.entries.filter((e) => e.player_id === m.id && e.day === logDay).sort(byNewest);
  const dayTotal = sets.reduce((a, e) => a + e.reps, 0);
  const goal = s.dailyGoal;
  const left = Math.max(0, goal - s.todayReps);
  const rank = crewRank(m.id);
  const paceCell =
    s.phase === 'pre'
      ? `<div><dt>Remaining</dt><dd class="num">${n(s.remaining)}</dd></div>`
      : `<div><dt>${s.ahead >= 0 ? 'Ahead of pace' : 'Behind pace'}</dt><dd class="num ${s.ahead >= 0 ? 'pos' : 'neg'}">${signed(s.ahead)}</dd></div>`;
  const fourth =
    rank.of > 1
      ? `<div><dt>Rank</dt><dd class="num">${rank.pos}<small>of ${rank.of}</small></dd></div>`
      : `<div><dt>Days left</dt><dd class="num">${n(s.daysLeft)}</dd></div>`;

  return `
  <header class="topbar">
    <div class="brand" aria-label="${esc(CONFIG.CREW_NAME)}">100<span>K</span></div>
    <p class="topbar-meta"><span>${fmtShort(t)}</span><span>${phaseLabel(ph)}</span></p>
    <a href="#/me" class="topbar-av" aria-label="Your profile">${avatar(m, 'sm')}</a>
  </header>

  <section class="dash" aria-label="Your progress">
    <div class="dash-top">
      <div class="dash-ring">
        ${ring(goal ? s.todayReps / goal : 1, 'today', 116, 9)}
        <div class="ring-center">
          <strong class="num" data-count="${s.todayReps}" data-key="today">${n(s.todayReps)}</strong>
          <span class="num">of ${n(goal)}</span>
        </div>
      </div>
      <dl class="dash-grid">
        <div><dt>Total</dt><dd class="num" data-count="${s.total}" data-key="total">${n(s.total)}</dd></div>
        ${paceCell}
        <div><dt>Streak</dt><dd class="num">${n(s.streak)}<small>${s.streak === 1 ? 'day' : 'days'}</small></dd></div>
        ${fourth}
      </dl>
    </div>
    <div class="dash-foot">
      <span class="dash-today ${left ? '' : 'hit'}">${s.total >= GOAL ? 'Challenge complete' : left ? `<b class="num">${n(left)}</b> to go today` : 'Daily target hit'}</span>
      <span class="dash-pct num">${pct(s.total, GOAL).toFixed(1)}% of ${n(GOAL)}</span>
    </div>
    ${bar(pct(s.total, GOAL), 'goal', 'thin')}
  </section>

  <section class="card logger" id="logger" aria-label="Log push-ups">
    <div class="logger-head">
      <h2 class="label">Log a set</h2>
      <div class="seg" role="group" aria-label="Which day">
        <button type="button" data-action="set-day" data-day="${t}" class="${logDay === t ? 'on' : ''}" aria-pressed="${logDay === t}">Today</button>
        <button type="button" data-action="set-day" data-day="${yest}" class="${logDay === yest ? 'on' : ''}" aria-pressed="${logDay === yest}">Yesterday</button>
        <label class="seg-date ${custom ? 'on' : ''}">${custom ? `<span>${fmtShort(logDay)}</span>` : ICON.calendar}
          <input type="date" id="log-date" max="${t}" value="${logDay}" aria-label="Pick another day"></label>
      </div>
    </div>
    <div class="stepper">
      <button type="button" class="step" data-action="step" data-delta="-1" aria-label="One fewer">−</button>
      <input id="log-amount" class="amount num" type="number" inputmode="numeric" pattern="[0-9]*" min="1" max="${MAX_SET}" value="${state.pending}" aria-label="Push-ups in this set" enterkeyhint="done">
      <button type="button" class="step" data-action="step" data-delta="1" aria-label="One more">+</button>
    </div>
    <div class="chips" role="group" aria-label="Quick amounts">
      ${QUICK.map((v) => `<button type="button" class="chip num ${v === state.pending ? 'on' : ''}" data-action="set-pending" data-value="${v}">${v}</button>`).join('')}
    </div>
    <button type="button" class="btn-primary btn-xl" data-action="log" id="log-btn">
      Log <span id="log-btn-n" class="num">${n(state.pending)}</span> push-ups${logDay !== t ? ` · ${logDay === yest ? 'yesterday' : fmtShort(logDay)}` : ''}
    </button>
  </section>

  <section class="card">
    <div class="card-head">
      <h3>${logDay === t ? 'Today’s sets' : `Sets · ${fmtShort(logDay)}`}</h3>
      <span class="muted num">${sets.length ? `${plural(sets.length, 'set')} · ${n(dayTotal)}` : ''}</span>
    </div>
    ${sets.length
      ? `<ul class="sets">${sets.map((e) => setRow(e, true)).join('')}</ul>`
      : `<p class="empty">No sets ${logDay === t ? 'yet today' : 'on this day'}.</p>`}
  </section>

  ${crewStrip()}`;
}

function setRow(e, editable) {
  const inner = `<span class="set-reps num">${n(e.reps)}</span><span class="set-time">${fmtTime(e.created_at)}</span>`;
  return editable
    ? `<li><button type="button" class="set-row" data-action="edit-entry" data-id="${e.id}" aria-label="Edit set of ${e.reps}">${inner}<span class="set-edit">Edit</span></button></li>`
    : `<li><div class="set-row">${inner}</div></li>`;
}

function crewStrip() {
  const others = state.players.filter((p) => p.id !== state.meId);
  if (!others.length) {
    return `<section class="card invite">
      <div><h3>Homies</h3><p class="muted">No one else yet.</p></div>
      <button type="button" class="btn-secondary" data-action="invite">Invite</button>
    </section>`;
  }
  const st = allStats();
  const items = others.map((p) => ({ p, s: st.get(p.id) })).sort((a, b) => b.s.todayReps - a.s.todayReps);
  return `<section class="card">
    <div class="card-head"><h3>Homies today</h3><a class="link" href="#/homies">Leaderboard</a></div>
    <ul class="crew-list">${items
      .map(({ p, s }) => `<li><a class="crew-row" href="#/player/${p.id}">
          ${avatar(p, 'sm')}<span class="crew-main"><b>${esc(p.name)}</b>${statusHTML(s)}</span>
          <span class="crew-val num">${n(s.todayReps)}</span></a></li>`)
      .join('')}</ul>
  </section>`;
}

function renderCrew() {
  const st = allStats();
  const P = state.crewPeriod;
  const val = (s) => (P === 'today' ? s.todayReps : P === 'week' ? s.week : P === 'month' ? s.month : s.total);
  const rows = state.players.map((p) => ({ p, s: st.get(p.id) })).sort((a, b) => val(b.s) - val(a.s) || b.s.total - a.s.total);
  const crewTotal = rows.reduce((a, r) => a + r.s.total, 0);
  const crewGoal = GOAL * rows.length;
  const crewToday = rows.reduce((a, r) => a + r.s.todayReps, 0);
  const active = rows.filter((r) => r.s.todayReps > 0).length;
  const absent = rows.filter((r) => (r.s.missed ?? 0) >= 2);
  const periods = [['today', 'Today'], ['week', 'Week'], ['month', 'Month'], ['all', 'All time']];
  const unit = { today: 'today', week: 'this week', month: 'this month', all: 'total' }[P];

  return `
  <header class="page-head"><h1>Homies</h1></header>

  <section class="dash">
    <dl class="dash-grid three">
      <div><dt>Total</dt><dd class="num" data-count="${crewTotal}" data-key="crew">${n(crewTotal)}</dd></div>
      <div><dt>Today</dt><dd class="num">${n(crewToday)}</dd></div>
      <div><dt>Active today</dt><dd class="num">${active}<small>of ${rows.length}</small></dd></div>
    </dl>
    <div class="dash-foot"><span>Combined goal</span><span class="dash-pct num">${pct(crewTotal, crewGoal).toFixed(1)}% of ${n(crewGoal)}</span></div>
    ${bar(pct(crewTotal, crewGoal), 'crew', 'thin')}
  </section>

  ${absent.length ? `<section class="card notice">
      <div><b>Gone quiet</b><p>${absent.map((r) => `${esc(r.p.name)} hasn't logged in ${r.s.missed} days`).join('. ')}.</p></div>
      <button type="button" class="btn-secondary" data-action="nudge">Nudge</button>
    </section>` : ''}

  <div class="seg seg-wide" role="group" aria-label="Leaderboard period">
    ${periods.map(([k, l]) => `<button type="button" data-action="crew-period" data-period="${k}" class="${P === k ? 'on' : ''}" aria-pressed="${P === k}">${l}</button>`).join('')}
  </div>

  <ol class="card leaderboard">
    ${rows.map(({ p, s }, i) => `<li><a class="lb-row ${p.id === state.meId ? 'is-me' : ''}" href="#/player/${p.id}">
        <span class="rank num ${i === 0 && val(s) > 0 ? 'first' : ''}">${i + 1}</span>
        ${avatar(p)}
        <span class="lb-main">
          <span class="lb-name">${esc(p.name)}${p.id === state.meId ? '<em>You</em>' : ''}</span>
          <span class="lb-sub">${statusHTML(s)}${s.streak >= 2 ? `<span class="lb-streak">${s.streak}-day streak</span>` : ''}</span>
          <span class="mini-bar"><i style="width:${pct(s.total, GOAL)}%"></i></span>
        </span>
        <span class="lb-val"><strong class="num">${n(val(s))}</strong><small>${unit}</small></span>
      </a></li>`).join('')}
  </ol>
  <button type="button" class="btn-secondary wide" data-action="invite">Invite more friends</button>`;
}

function heatmap(pid, weeks = 18) {
  const s = statsOf(pid);
  const t = todayKey();
  const start = addDays(weekStart(t), -(weeks - 1) * 7);
  const lvl = (v) => (!v ? 0 : v < DAILY_PACE * 0.5 ? 1 : v < DAILY_PACE ? 2 : v < DAILY_PACE * 1.5 ? 3 : 4);
  let months = '';
  let cells = '';
  let lastMonth = '';
  for (let w = 0; w < weeks; w++) {
    const first = addDays(start, w * 7);
    const mk = first.slice(0, 7);
    months += `<span>${mk !== lastMonth ? fmtMonth(first) : ''}</span>`;
    lastMonth = mk;
    for (let d = 0; d < 7; d++) {
      const k = addDays(start, w * 7 + d);
      if (k > t) { cells += '<span class="future"></span>'; continue; }
      const v = s.byDay.get(k) || 0;
      cells += `<button type="button" class="l${lvl(v)} ${k === t ? 'today' : ''}" data-action="open-day" data-day="${k}" data-pid="${pid}" aria-label="${fmtShort(k)}: ${n(v)} push-ups"></button>`;
    }
  }
  return `<div class="heat-wrap" style="--weeks:${weeks}">
    <div class="heat-months">${months}</div>
    <div class="heat">${cells}</div>
    <div class="heat-legend"><span>Less</span><i class="l0"></i><i class="l1"></i><i class="l2"></i><i class="l3"></i><i class="l4"></i><span>More</span></div>
  </div>`;
}

function renderHistory() {
  const m = me();
  const s = statsOf(m.id);
  const t = todayKey();
  const limit = addDays(t, -(state.historyDays - 1));
  const floor = !s.firstDay || s.firstDay > t ? t : s.firstDay < limit ? limit : s.firstDay;
  const days = [];
  for (let k = t; k >= floor; k = addDays(k, -1)) days.push(k);
  const more = s.firstDay && s.firstDay < limit;
  const activeDays = s.byDay.size;
  const totalSets = [...s.setsByDay.values()].reduce((a, b) => a + b, 0);

  return `
  <header class="page-head"><h1>History</h1></header>

  <section class="stat-grid three">
    <div class="stat"><small>Active days</small><strong class="num">${n(activeDays)}</strong></div>
    <div class="stat"><small>Sets</small><strong class="num">${n(totalSets)}</strong></div>
    <div class="stat"><small>Avg per day</small><strong class="num">${n(activeDays ? s.total / activeDays : 0)}</strong></div>
  </section>

  <section class="card">
    <div class="card-head"><h3>Activity</h3><span class="muted">${PACE_REPS} a day is on pace</span></div>
    ${heatmap(m.id)}
  </section>

  <section class="card">
    <div class="card-head"><h3>Day by day</h3><span class="muted">Best streak ${plural(s.longest, 'day')}</span></div>
    <ul class="days">
      ${days.map((k) => {
        const v = s.byDay.get(k) || 0;
        const sets = s.setsByDay.get(k) || 0;
        const sub = [diffDays(k, t) < 7 ? fmtShort(k) : '', sets ? plural(sets, 'set') : ''].filter(Boolean).join(' · ');
        return `<li><button type="button" class="day-row" data-action="open-day" data-day="${k}" data-pid="${m.id}">
          <span class="day-date"><b>${relDay(k, t)}</b><small>${sub}</small></span>
          <span class="day-bar"><i style="width:${pct(v, DAILY_PACE)}%" class="${v >= DAILY_PACE ? 'hit' : ''}"></i></span>
          <span class="day-val num">${v ? n(v) : k === t ? '–' : '<em>Missed</em>'}</span>
          <span class="chev">${ICON.chevron}</span>
        </button></li>`;
      }).join('')}
    </ul>
    ${more ? '<button type="button" class="btn-secondary wide" data-action="more-history">Show older days</button>' : ''}
  </section>`;
}

function achievementsCard(s) {
  const got = unlockedAchievements(s).length;
  return `<section class="card">
    <div class="card-head"><h3>Achievements</h3><span class="muted">${got} of ${ACHIEVEMENT_COUNT}</span></div>
    <div class="ach">
      ${ACHIEVEMENTS.map((a) => {
        const v = a.value(s);
        const next = a.steps.find((x) => v < x);
        return `<div class="ach-row">
          <div class="ach-label"><b>${a.title}</b><small>${a.unit}${v ? ` · best ${n(v)}` : ''}</small></div>
          <div class="ach-steps">${a.steps.map((x) => {
            if (v >= x) return `<span class="ach-step on num" title="Unlocked">${n(x)}</span>`;
            if (x === next) return `<span class="ach-step next num" style="--p:${pct(v, x)}%" title="${n(v)} of ${n(x)}">${n(x)}</span>`;
            return `<span class="ach-step num">${n(x)}</span>`;
          }).join('')}</div>
        </div>`;
      }).join('')}
    </div>
  </section>`;
}

function milestonesCard(s) {
  // Milestones stay hidden until they're reached.
  const reached = MILESTONES.filter((m) => s.crossed.has(m));
  if (!reached.length) return '';
  return `<section class="card">
    <div class="card-head"><h3>Milestones</h3></div>
    <ul class="milestones">
      ${reached.map((m) => `<li><strong class="num">${n(m)}</strong><span>Reached ${fmtDate(s.crossed.get(m))}</span></li>`).join('')}
    </ul>
  </section>`;
}

function renderProfile(pid) {
  const p = playerById(pid);
  if (!p) return `<div class="card empty">Player not found. <a class="link" href="#/homies">Back to homies</a></div>`;
  const isMe = pid === state.meId;
  const s = statsOf(pid);
  const onTrack = s.forecastDay && s.forecastDay <= CONFIG.END;
  const stat = (label, value, sub = '') => `<div class="stat"><small>${label}</small><strong class="num">${value}</strong>${sub ? `<em>${sub}</em>` : ''}</div>`;

  return `
  <header class="page-head ${isMe ? '' : 'row'}">
    ${isMe ? '<h1>Profile</h1>' : `<a href="#/homies" class="back" aria-label="Back to homies">${ICON.back}</a><h1>${esc(p.name)}</h1>`}
  </header>

  <section class="card profile-head">
    <div class="profile-id">
      ${isMe ? `<button type="button" class="av-btn" data-action="edit-profile" aria-label="Edit profile">${avatar(p, 'lg')}</button>` : avatar(p, 'lg')}
      <div><h2>${esc(p.name)}</h2>${statusHTML(s)}</div>
      ${isMe ? '<button type="button" class="btn-secondary" data-action="edit-profile">Edit</button>' : ''}
    </div>
    <div class="goal">
      <div class="goal-head"><strong class="num" data-count="${s.total}" data-key="p-${pid}">${n(s.total)}</strong><span>of ${n(GOAL)}</span><em class="num">${pct(s.total, GOAL).toFixed(1)}%</em></div>
      ${bar(pct(s.total, GOAL), `goal-${pid}`)}
      <div class="goal-foot"><span>${n(s.remaining)} to go</span><span>${plural(s.daysLeft, 'day')} left</span></div>
    </div>
  </section>

  <section class="stat-grid">
    ${stat('Today', n(s.todayReps), `Target ${n(s.dailyGoal)}`)}
    ${stat('Streak', plural(s.streak, 'day'), `Best ${plural(s.longest, 'day')}`)}
    ${stat('Best day', n(s.bestDay), s.bestDayKey ? fmtShort(s.bestDayKey) : 'None yet')}
    ${stat('7-day average', n(s.last7 / 7), 'per day')}
    ${stat('This week', n(s.week), `This month ${n(s.month)}`)}
    ${s.phase === 'pre' ? stat('Pace', 'Not started', `Tracking from ${fmtDate(CONFIG.START)}`) : stat(s.ahead >= 0 ? 'Ahead of pace' : 'Behind pace', signed(s.ahead), `vs ${PACE_REPS} a day`)}
    ${stat('Forecast', s.total >= GOAL ? 'Done' : s.forecastDay ? fmtDate(s.forecastDay) : '–', s.total >= GOAL ? 'Goal reached' : s.forecastDay ? (onTrack ? 'On track' : 'Behind schedule') : 'Log sets to forecast')}
    ${stat('Days left', n(s.daysLeft), `Until ${fmtDate(CONFIG.END)}`)}
  </section>

  ${milestonesCard(s)}
  ${achievementsCard(s)}

  <section class="card">
    <div class="card-head"><h3>Activity</h3><span class="muted">Last 18 weeks</span></div>
    ${heatmap(pid)}
  </section>

  ${isMe ? settingsCard() : ''}`;
}

function settingsCard() {
  const sync =
    store.mode === 'cloud'
      ? store.offline ? 'Offline. Will sync when you reconnect.' : 'Synced'
      : 'Demo mode. Saved on this device only.';
  const row = (action, label) => `<button type="button" class="set-item" data-action="${action}">${label}<span class="chev">${ICON.chevron}</span></button>`;
  return `<section class="card settings">
    <h3>Settings</h3>
    ${row('edit-profile', 'Edit name, photo and colour')}
    ${row('invite', 'Invite friends')}
    ${row('export', 'Export my sets (CSV)')}
    ${row('switch-player', 'Switch player')}
    <p class="fine">${sync}</p>
  </section>`;
}

function profileFields(p = {}) {
  const col = p.color || COLORS[0];
  const photo = state.photo !== undefined ? state.photo : isPhoto(p.avatar) ? p.avatar : '';
  return `
    <div class="field photo-field"><span>Photo</span>
      <div class="photo-row">
        <span class="photo-preview">${avatar({ name: p.name || '?', color: col, avatar: photo }, 'lg')}</span>
        <label class="btn-secondary photo-pick"><span class="photo-pick-label">${photo ? 'Change photo' : 'Add photo'}</span><input type="file" accept="image/*" data-photo class="vh"></label>
        <button type="button" class="link photo-remove" data-action="remove-photo" ${photo ? '' : 'hidden'}>Remove</button>
      </div>
      <input type="hidden" name="avatar" value="${photo}">
    </div>
    <label class="field"><span>Name</span><input name="name" maxlength="24" required placeholder="Your name" value="${esc(p.name || '')}" autocomplete="nickname"></label>
    <fieldset class="field"><legend>Colour</legend><div class="color-row">
      ${COLORS.map((c) => `<label class="color-opt" style="--c:${c}"><input type="radio" name="color" value="${c}" ${c === col ? 'checked' : ''} aria-label="Colour ${c}"><span></span></label>`).join('')}
    </div></fieldset>`;
}

function renderOnboarding() {
  const ph = challengePhase(todayKey());
  const st = allStats();
  return `
  <section class="onb">
    <div class="brand brand-xl">100<span>K</span></div>
    <p class="onb-count"><strong class="num">${ph.phase === 'pre' ? ph.daysToStart : n(ph.daysLeft)}</strong> ${ph.phase === 'pre' ? 'days to kick-off' : 'days left'}</p>
  </section>

  ${state.players.length ? `<section class="card">
    <h3>Who are you?</h3>
    <div class="pick-list">
      ${state.players.map((p) => `<button type="button" class="pick" data-action="pick-player" data-id="${p.id}">${avatar(p)}<span><b>${esc(p.name)}</b><small class="num">${n(st.get(p.id).total)} push-ups</small></span><span class="chev">${ICON.chevron}</span></button>`).join('')}
    </div>
  </section>` : ''}

  <form class="card" data-form="create-player">
    <h3>${state.players.length ? 'New player' : 'Create your player'}</h3>
    ${profileFields()}
    <button class="btn-primary btn-xl">Join</button>
  </form>

  ${store.mode === 'local' ? '<p class="center"><button type="button" class="link" data-action="load-demo">Try the demo</button></p>' : ''}`;
}

// ── sheets ─────────────────────────────────────────────────
const sheets = {
  day({ day, pid }) {
    const p = playerById(pid);
    if (!p) return null;
    const editable = pid === state.meId;
    const sets = state.entries.filter((e) => e.player_id === pid && e.day === day).sort(byOldest);
    const total = sets.reduce((a, e) => a + e.reps, 0);
    return `
      <h3 class="sheet-title">${fmtLong(day)}</h3>
      <p class="sheet-sub">${editable ? 'Your' : `${esc(p.name)}'s`} sets: <b class="num">${n(total)}</b> push-ups</p>
      ${sets.length ? `<ul class="sets">${sets.map((e) => setRow(e, editable)).join('')}</ul>`
        : '<p class="empty">Nothing logged.</p>'}
      ${editable && day <= todayKey() ? `<form class="add-row" data-form="add-to-day" data-day="${day}">
          <input name="reps" class="amount-sm num" type="number" inputmode="numeric" min="1" max="${MAX_SET}" value="${state.pending}" aria-label="Push-ups to add">
          <button class="btn-primary">Add set</button>
        </form>` : ''}`;
  },
  edit({ id }) {
    const e = state.entries.find((x) => x.id === id);
    if (!e) return null;
    return `
      <h3 class="sheet-title">Edit set</h3>
      <p class="sheet-sub">Logged ${fmtShort(toKey(new Date(e.created_at)))} at ${fmtTime(e.created_at)}</p>
      <form data-form="edit-entry" data-id="${e.id}">
        <div class="stepper">
          <button type="button" class="step" data-action="step" data-delta="-1" aria-label="One fewer">−</button>
          <input name="reps" class="amount num" type="number" inputmode="numeric" min="1" max="${MAX_SET}" value="${e.reps}" required aria-label="Push-ups">
          <button type="button" class="step" data-action="step" data-delta="1" aria-label="One more">+</button>
        </div>
        <label class="field"><span>Day</span><input type="date" name="day" value="${e.day}" max="${todayKey()}" required></label>
        <div class="btn-row">
          <button type="button" class="btn-danger" data-action="delete-entry" data-id="${e.id}">Delete</button>
          <button class="btn-dark">Save changes</button>
        </div>
      </form>`;
  },
  profile() {
    return `<h3 class="sheet-title">Edit profile</h3>
      <form data-form="edit-profile">${profileFields(me())}<button class="btn-dark btn-xl">Save</button></form>`;
  },
};

function drawSheet() {
  if (!state.sheet) return;
  const html = sheets[state.sheet.type]?.(state.sheet);
  if (html == null) return closeSheet();
  sheetRoot.innerHTML = `<div class="sheet-backdrop" data-action="close-sheet"></div>
    <div class="sheet" tabindex="-1" role="dialog" aria-modal="true" aria-label="Details">
      <div class="sheet-grip" aria-hidden="true"></div>
      <button type="button" class="sheet-x" data-action="close-sheet" aria-label="Close">${ICON.close}</button>
      ${html}
    </div>`;
}

function openSheet(spec) {
  const wasOpen = !!state.sheet;
  if (spec.type === 'profile') state.photo = undefined;
  state.sheet = spec;
  drawSheet();
  document.body.classList.add('locked');
  if (!wasOpen) {
    void sheetRoot.offsetHeight;
    sheetRoot.classList.add('open');
  }
  sheetRoot.querySelector('.sheet')?.focus();
}

function closeSheet() {
  if (state.sheet?.type === 'profile') state.photo = undefined;
  state.sheet = null;
  sheetRoot.classList.remove('open');
  document.body.classList.remove('locked');
  setTimeout(() => !state.sheet && (sheetRoot.innerHTML = ''), 300);
}

function refreshSheet() {
  if (state.sheet?.type !== 'day') return;
  const a = document.activeElement;
  if (a && sheetRoot.contains(a) && a.matches('input')) return;
  drawSheet();
}

// ── feedback: toast (actions, with undo) and banner (rewards, no buttons) ──
let toastTimer = 0;
let toastAction = null;
function toast(html, { action, onAction, type = '' } = {}) {
  toastAction = onAction || null;
  toastRoot.innerHTML = `<div class="toast ${type}" role="status"><span class="toast-msg">${html}</span>
    ${action ? `<button type="button" class="toast-btn" data-action="toast-action">${action}</button>` : ''}</div>`;
  const el = toastRoot.firstElementChild;
  requestAnimationFrame(() => el.classList.add('show'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, action ? 6000 : 3500);
}
function hideToast() {
  const el = toastRoot.firstElementChild;
  if (!el) return;
  el.classList.remove('show');
  setTimeout(() => el.isConnected && el.remove(), 300);
  toastAction = null;
}

let bannerTimer = 0;
function banner(title, sub = '') {
  bannerRoot.innerHTML = `<div class="banner" role="status" data-action="hide-banner">
    <span class="banner-mark" aria-hidden="true"></span>
    <span><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</span></div>`;
  const el = bannerRoot.firstElementChild;
  requestAnimationFrame(() => el.classList.add('show'));
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(hideBanner, 4200);
}
function hideBanner() {
  const el = bannerRoot.firstElementChild;
  if (!el) return;
  el.classList.remove('show');
  setTimeout(() => el.isConnected && el.remove(), 300);
}

// ── milestone celebrations ─────────────────────────────────
// Each device remembers which milestones it has shown. When anyone crosses 10K / 50K / 100K,
// every crew member sees the celebration the next time they open the app (or live, if it's open).
const readSeen = () => {
  try {
    return new Set(JSON.parse(localStorage.getItem(LS_SEEN)) || []);
  } catch {
    return new Set();
  }
};
const seen = readSeen();
const celebration = { queue: [], showing: null };

function checkCelebrations() {
  if (!state.loaded || !me()) return;
  const since = addDays(todayKey(), -CELEBRATE_WITHIN_DAYS);
  const st = allStats();
  const found = [];
  for (const p of state.players) {
    for (const [m, day] of st.get(p.id).crossed) if (day >= since) found.push({ key: `${p.id}:${m}`, type: 'player', pid: p.id, m, day });
  }
  if (state.players.length >= 2) {
    for (const m of MILESTONES) {
      const days = state.players.map((p) => st.get(p.id).crossed.get(m));
      if (!days.every(Boolean)) continue;
      const day = days.sort().at(-1);
      if (day >= since) found.push({ key: `crew:${m}`, type: 'crew', m, day });
    }
  }
  found.sort((a, b) => a.m - b.m || a.day.localeCompare(b.day) || (a.type === 'crew') - (b.type === 'crew'));
  for (const c of found) {
    if (seen.has(c.key) || celebration.showing?.key === c.key || celebration.queue.some((q) => q.key === c.key)) continue;
    celebration.queue.push(c);
  }
  if (!celebration.showing) showNextCelebration();
}

function celebrationCopy(c) {
  const p = playerById(c.pid);
  const mine = c.pid === state.meId;
  const share = c.m / GOAL;
  if (c.type === 'crew') {
    return {
      kicker: 'Homies milestone',
      title: c.m >= GOAL ? `Everyone has done ${n(c.m)}` : `Everyone is past ${n(c.m)}`,
      sub: c.m >= GOAL ? 'All the homies finished the challenge.' : `Every homie has passed ${n(c.m)} push-ups.`,
      who: `<div class="cel-avatars">${state.players.map((x) => avatar(x)).join('')}</div>`,
    };
  }
  return {
    kicker: 'Milestone',
    title: `${mine ? 'You' : esc(p?.name || 'Someone')} hit ${n(c.m)} push\u2011ups`,
    sub: share >= 1 ? 'The full 100,000. Challenge complete.' : share === 0.5 ? 'Halfway to 100,000.' : `${Math.round(share * 100)}% of the way to 100,000.`,
    who: p ? avatar(p, 'lg') : '',
  };
}

function showNextCelebration() {
  const c = celebration.queue.shift();
  if (!c) {
    celebration.showing = null;
    celebrateRoot.classList.remove('show');
    setTimeout(() => {
      if (celebration.showing) return;
      celebrateRoot.hidden = true;
      celebrateRoot.innerHTML = '';
    }, 350);
    return;
  }
  celebration.showing = c;
  seen.add(c.key);
  localStorage.setItem(LS_SEEN, JSON.stringify([...seen]));
  const copy = celebrationCopy(c);
  const left = celebration.queue.length;
  const r = 100;
  const circ = 2 * Math.PI * r;
  celebrateRoot.innerHTML = `<div class="cel" role="dialog" aria-modal="true" aria-labelledby="cel-title">
    <p class="cel-kicker">${copy.kicker} · ${fmtDate(c.day)}</p>
    <div class="cel-ring">
      <svg viewBox="0 0 220 220" aria-hidden="true">
        <circle cx="110" cy="110" r="${r}" class="cel-track"/>
        <circle cx="110" cy="110" r="${r}" class="cel-arc" style="--c:${circ}" stroke-dasharray="${circ}" stroke-dashoffset="${circ}" transform="rotate(-90 110 110)"/>
      </svg>
      <div class="cel-num num">0</div>
    </div>
    <div class="cel-who">${copy.who}</div>
    <h2 id="cel-title">${copy.title}</h2>
    <p class="cel-sub">${copy.sub}</p>
    <button type="button" class="btn-light" data-action="cel-next">${left ? `Next (${left} more)` : 'Continue'}</button>
  </div>`;
  celebrateRoot.hidden = false;
  void celebrateRoot.offsetHeight;
  celebrateRoot.classList.add('show');
  hideToast();
  hideBanner();

  const num = celebrateRoot.querySelector('.cel-num');
  const ringEl = celebrateRoot.querySelector('.cel-ring');
  if (reducedMotion.matches) {
    num.textContent = n(c.m);
    return;
  }
  const t0 = performance.now();
  const dur = 1600;
  const tick = (now) => {
    if (!num.isConnected) return;
    const p = Math.min(1, (now - t0) / dur);
    num.textContent = n(c.m * (1 - (1 - p) ** 4));
    if (p < 1) return requestAnimationFrame(tick);
    const b = ringEl.getBoundingClientRect();
    confetti({ x: b.left + b.width / 2, y: b.top + b.height / 2, count: c.m >= GOAL ? 260 : 170, spread: 1.7 });
    haptic([20, 40, 30]);
  };
  requestAnimationFrame(tick);
}

// ── render + animation ─────────────────────────────────────
const prev = new Map();
let lastRouteKey = '';
let pendingRender = false;

const isTyping = () => {
  const a = document.activeElement;
  return !!a && view.contains(a) && a.matches('input:not([type=radio]):not([type=date])');
};

function render() {
  pendingRender = false;
  const m = me();
  let html;
  let key;
  if (!state.loaded) {
    html = state.error ? errorHTML() : '<div class="loading"><div class="spinner"></div></div>';
    key = 'loading';
  } else if (!m) {
    html = renderOnboarding();
    key = 'onboarding';
  } else {
    const r = state.route;
    key = r.name + (r.id || '');
    html =
      r.name === 'crew' ? renderCrew()
      : r.name === 'history' ? renderHistory()
      : r.name === 'me' ? renderProfile(m.id)
      : r.name === 'player' ? renderProfile(r.id)
      : renderToday();
  }
  view.innerHTML = html;
  if (key !== lastRouteKey) {
    view.classList.remove('enter');
    void view.offsetWidth;
    view.classList.add('enter');
    if (lastRouteKey) window.scrollTo({ top: 0 });
    lastRouteKey = key;
  }
  const showNav = state.loaded && !!m;
  tabbar.hidden = !showNav;
  const active = state.route.name === 'player' ? (state.route.id === state.meId ? 'me' : 'crew') : state.route.name;
  tabbar.querySelectorAll('a').forEach((a) => {
    const on = a.dataset.tab === active;
    a.classList.toggle('on', on);
    on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
  });
  fab.hidden = !showNav || state.route.name === 'today';
  animate();
}

function errorHTML() {
  return `<div class="card empty error-card">
    <h3>Couldn't reach the database</h3>
    <p class="muted">${esc(state.error?.message || 'Check your connection and try again.')}</p>
    <button type="button" class="btn-dark" data-action="retry">Try again</button>
  </div>`;
}

function animate() {
  const still = reducedMotion.matches;
  view.querySelectorAll('[data-ring]').forEach((el) => {
    const key = `ring:${el.dataset.ring}`;
    const to = Number(el.dataset.off);
    const from = prev.has(key) ? prev.get(key) : Number(el.dataset.max);
    prev.set(key, to);
    if (still || from === to) return;
    el.style.transition = 'none';
    el.style.strokeDashoffset = from;
    el.getBoundingClientRect();
    el.style.transition = '';
    el.style.strokeDashoffset = to;
  });
  view.querySelectorAll('[data-bar]').forEach((el) => {
    const key = `bar:${el.dataset.bar}`;
    const to = el.style.width;
    const from = prev.has(key) ? prev.get(key) : '0%';
    prev.set(key, to);
    if (still || from === to) return;
    el.style.transition = 'none';
    el.style.width = from;
    el.getBoundingClientRect();
    el.style.transition = '';
    el.style.width = to;
  });
  view.querySelectorAll('[data-count]').forEach((el) => {
    const key = `count:${el.dataset.key}`;
    const to = Number(el.dataset.count);
    const from = prev.has(key) ? prev.get(key) : 0;
    prev.set(key, to);
    if (still || from === to) return;
    const t0 = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - t0) / 700);
      el.textContent = n(from + (to - from) * (1 - (1 - p) ** 3));
      if (p < 1 && el.isConnected) requestAnimationFrame(step);
    };
    el.textContent = n(from);
    requestAnimationFrame(step);
  });
}

// ── data ───────────────────────────────────────────────────
let refreshing = null;
function refresh() {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    try {
      const data = await store.load();
      Object.assign(state, applyOps(data, inflight));
      state.loaded = true;
      state.error = null;
    } catch (err) {
      console.error(err);
      state.error = err;
      if (state.loaded) toast("Couldn't refresh. Showing the last data we had.");
    } finally {
      refreshing = null;
    }
    invalidate();
    if (isTyping()) pendingRender = true;
    else {
      render();
      refreshSheet();
    }
    checkCelebrations();
  })();
  return refreshing;
}

async function commit(op) {
  inflight.push(op);
  Object.assign(state, applyOps(state, [op]));
  invalidate();
  render();
  refreshSheet();
  checkCelebrations();
  try {
    const res = await store.exec(op);
    if (res?.queued) toast("You're offline. Saved on this device and will sync automatically.");
  } catch (err) {
    console.error(err);
    toast(`Couldn't save: ${esc(err.message || 'unknown error')}`, { type: 'error' });
    inflight = inflight.filter((o) => o !== op);
    return refresh();
  }
  inflight = inflight.filter((o) => o !== op);
}

function setPending(v) {
  state.pending = v;
  const input = document.getElementById('log-amount');
  if (input && Number(input.value) !== v) input.value = v;
  const label = document.getElementById('log-btn-n');
  if (label) label.textContent = n(v);
  document.querySelectorAll('.logger .chip').forEach((c) => c.classList.toggle('on', Number(c.dataset.value) === v));
}

function readReps(input) {
  const v = Number(input?.value);
  if (!Number.isInteger(v) || v < 1 || v > MAX_SET) {
    toast(`Enter a whole number from 1 to ${n(MAX_SET)}.`, { type: 'error' });
    input?.focus();
    return null;
  }
  if (v > 300 && !confirm(`Log ${n(v)} push-ups as a single set?`)) return null;
  return v;
}

function addSet(reps, day, origin) {
  const m = me();
  const t = todayKey();
  const before = statsOf(m.id);
  const had = new Set(unlockedAchievements(before).map((u) => u.key));
  const entry = { id: uuid(), player_id: m.id, day, reps, created_at: new Date().toISOString() };
  state.pending = reps;
  localStorage.setItem(LS_LAST, String(reps));
  haptic(12);
  if (origin) floatText(`+${n(reps)}`, origin.x, origin.y);
  commit({ t: 'addEntry', v: entry });

  // The action gets a receipt with Undo …
  toast(`Logged <b>${n(reps)}</b> push-ups${day !== t ? ` for ${relDay(day, t).toLowerCase()}` : ''}`, {
    action: 'Undo',
    onAction: () => {
      commit({ t: 'deleteEntry', id: entry.id });
      toast('Set removed');
    },
  });

  // … rewards get their own banner without one. Milestones are handled by the celebration screen.
  if (celebration.showing) return;
  const after = statsOf(m.id);
  const fresh = unlockedAchievements(after).filter((u) => !had.has(u.key));
  if (fresh.length) {
    const top = fresh.at(-1);
    banner('Achievement unlocked', `${top.a.title}: ${n(top.step)} ${top.a.unit}`);
  } else if (day === t && before.dailyGoal > 0 && before.todayReps < before.dailyGoal && after.todayReps >= before.dailyGoal) {
    banner('Daily target reached', `${n(after.todayReps)} today`);
  }
}

function deleteEntry(id) {
  const e = state.entries.find((x) => x.id === id);
  if (!e) return;
  const back = state.sheet?.back;
  commit({ t: 'deleteEntry', id });
  back ? openSheet(back) : closeSheet();
  toast(`Deleted a set of <b>${n(e.reps)}</b>`, { action: 'Undo', onAction: () => commit({ t: 'addEntry', v: e }) });
}

function selectMe(id) {
  state.meId = id;
  localStorage.setItem(LS_ME, id);
  if (location.hash !== '#/today') location.hash = '#/today';
  render();
  checkCelebrations();
}

async function share(text) {
  const url = location.origin + location.pathname;
  try {
    if (navigator.share) return await navigator.share({ title: CONFIG.CREW_NAME, text, url });
  } catch (err) {
    if (err.name === 'AbortError') return;
  }
  try {
    await navigator.clipboard.writeText(`${text}\n${url}`);
    toast('Copied. Paste it in the group chat.');
  } catch {
    prompt('Copy this and send it to the homies:', `${text} ${url}`);
  }
}

function exportCSV() {
  const m = me();
  const rows = state.entries
    .filter((e) => e.player_id === m.id)
    .sort((a, b) => a.day.localeCompare(b.day) || a.created_at.localeCompare(b.created_at));
  const csv = ['date,reps,logged_at', ...rows.map((e) => `${e.day},${e.reps},${e.created_at}`)].join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = `pushups-${m.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function loadDemo() {
  if (store.mode !== 'local') return;
  const t = todayKey();
  const crew = [
    ['Dylan', '#E3141B', 1, 0],
    ['Sam Carter', '#3B82F6', 1.25, 0],
    ['Alex', '#10B981', 0.9, 0],
    ['Jordan Lee', '#F59E0B', 0.7, 4],
    ['Riley', '#8B5CF6', 1.05, 2],
  ];
  const players = crew.map(([name, color]) => ({ id: uuid(), name, color, created_at: new Date(Date.now() - 50 * 864e5).toISOString() }));
  const entries = [];
  crew.forEach(([, , skill, gap], i) => {
    for (let d = 48; d >= gap; d--) {
      if (d > 1 && Math.random() < 0.08) continue;
      if (i === 0 && d === 0) continue;
      const day = addDays(t, -d);
      const sets = 2 + Math.floor(Math.random() * 4);
      for (let k = 0; k < sets; k++) {
        const at = new Date(`${day}T00:00:00`);
        at.setHours(6 + k * 3, Math.floor(Math.random() * 60));
        entries.push({ id: uuid(), player_id: players[i].id, day, reps: Math.round((45 + Math.random() * 45) * skill), created_at: at.toISOString() });
      }
    }
  });
  await store.seed({ players, entries });
  localStorage.setItem(LS_ME, players[0].id);
  state.meId = players[0].id;
  await refresh();
}

// ── events ─────────────────────────────────────────────────
const actions = {
  'set-pending': (el) => setPending(Number(el.dataset.value)),
  step(el) {
    const input = el.closest('.stepper').querySelector('input');
    const v = clampReps((Number(input.value) || 0) + Number(el.dataset.delta));
    input.value = v;
    if (input.id === 'log-amount') setPending(v);
    haptic(5);
  },
  log(el) {
    const reps = readReps(document.getElementById('log-amount'));
    if (reps == null) return;
    const t = todayKey();
    const day = state.logDay && state.logDay <= t ? state.logDay : t;
    const r = el.getBoundingClientRect();
    document.activeElement?.blur?.();
    addSet(reps, day, { x: r.left + r.width / 2, y: r.top });
  },
  'set-day': (el) => {
    state.logDay = el.dataset.day === todayKey() ? null : el.dataset.day;
    render();
  },
  'edit-entry': (el) => openSheet({ type: 'edit', id: el.dataset.id, back: state.sheet?.type === 'day' ? { ...state.sheet } : null }),
  'delete-entry': (el) => deleteEntry(el.dataset.id),
  'open-day': (el) => openSheet({ type: 'day', day: el.dataset.day, pid: el.dataset.pid }),
  'close-sheet': () => closeSheet(),
  'crew-period': (el) => {
    state.crewPeriod = el.dataset.period;
    render();
  },
  'pick-player': (el) => selectMe(el.dataset.id),
  'edit-profile': () => openSheet({ type: 'profile' }),
  'remove-photo': (el) => setPhoto(el.closest('form'), ''),
  'switch-player': () => {
    if (!confirm('Switch to a different player on this device?')) return;
    state.meId = null;
    localStorage.removeItem(LS_ME);
    render();
  },
  export: exportCSV,
  invite: () => share(`Join our ${CONFIG.CREW_NAME}: ${n(GOAL)} push-ups each by the end of 2027. Log your sets here:`),
  nudge: () => {
    const names = state.players.filter((p) => (statsOf(p.id).missed ?? 0) >= 2).map((p) => p.name);
    share(`${names.join(', ')}: you haven't logged any push-ups for a few days. ${PACE_REPS} a day keeps you on pace for 100,000.`);
  },
  'more-history': () => {
    state.historyDays += 30;
    render();
  },
  'load-demo': loadDemo,
  'toast-action': () => {
    const fn = toastAction;
    hideToast();
    fn?.();
  },
  'hide-banner': () => hideBanner(),
  'cel-next': () => {
    celebrateRoot.classList.remove('show');
    setTimeout(showNextCelebration, celebration.queue.length ? 200 : 0);
  },
  retry: () => {
    state.error = null;
    render();
    boot();
  },
};

const forms = {
  'create-player'(f) {
    const d = new FormData(f);
    const name = String(d.get('name') || '').trim();
    if (!name) return;
    if (state.players.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
      toast(`There's already a player called <b>${esc(name)}</b>. If that's you, pick it from the list.`, { type: 'error' });
      return;
    }
    const p = { id: uuid(), name, color: d.get('color') || COLORS[0], created_at: new Date().toISOString() };
    const photo = d.get('avatar');
    if (isPhoto(photo)) p.avatar = photo;
    state.photo = undefined;
    state.meId = p.id;
    localStorage.setItem(LS_ME, p.id);
    document.activeElement?.blur?.();
    location.hash = '#/today';
    commit({ t: 'addPlayer', v: p });
    banner(`Welcome, ${esc(name)}`);
  },
  'edit-profile'(f) {
    const d = new FormData(f);
    const name = String(d.get('name') || '').trim();
    if (!name) return;
    const patch = { name, color: d.get('color') };
    const photo = String(d.get('avatar') || '');
    if (photo !== (me().avatar || '')) patch.avatar = isPhoto(photo) ? photo : null;
    commit({ t: 'updatePlayer', id: state.meId, patch });
    closeSheet();
    toast('Profile updated');
  },
  'edit-entry'(f) {
    const reps = readReps(f.elements.reps);
    if (reps == null) return;
    const day = f.elements.day.value;
    if (!day || day > todayKey()) return toast("Pick a day that isn't in the future.", { type: 'error' });
    const id = f.dataset.id;
    const old = state.entries.find((e) => e.id === id);
    const back = state.sheet?.back;
    document.activeElement?.blur?.();
    commit({ t: 'updateEntry', id, patch: { reps, day } });
    back ? openSheet(back) : closeSheet();
    if (old) {
      toast(`Set changed from <b>${n(old.reps)}</b> to <b>${n(reps)}</b>${old.day !== day ? `, moved to ${fmtShort(day)}` : ''}`, {
        action: 'Undo',
        onAction: () => commit({ t: 'updateEntry', id, patch: { reps: old.reps, day: old.day } }),
      });
    }
  },
  'add-to-day'(f) {
    const reps = readReps(f.elements.reps);
    if (reps == null) return;
    document.activeElement?.blur?.();
    addSet(reps, f.dataset.day);
  },
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled) return;
  const fn = actions[el.dataset.action];
  if (fn) {
    e.preventDefault();
    fn(el, e);
  }
});

document.addEventListener('submit', (e) => {
  const f = e.target.closest('form[data-form]');
  if (!f) return;
  e.preventDefault();
  forms[f.dataset.form]?.(f);
});

document.addEventListener('input', (e) => {
  if (e.target.id === 'log-amount') {
    const v = Number(e.target.value);
    if (Number.isInteger(v) && v >= 1) setPending(Math.min(v, MAX_SET));
  }
});

document.addEventListener('change', (e) => {
  if (e.target.matches('input[data-photo]')) {
    const input = e.target;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    resizePhoto(file)
      .then((url) => setPhoto(input.closest('form'), url))
      .catch(() => toast("Couldn't read that image. Try a JPG or PNG.", { type: 'error' }));
    return;
  }
  if (e.target.id === 'log-date') {
    const t = todayKey();
    const v = e.target.value;
    state.logDay = !v || v >= t ? null : v;
    e.target.blur();
    render();
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.id === 'log-amount') {
    e.preventDefault();
    actions.log(document.getElementById('log-btn'));
  }
  if (e.key === 'Escape') {
    if (celebration.showing) actions['cel-next']();
    else if (state.sheet) closeSheet();
  }
});

// Desktop browsers only open the date picker from the tiny icon; open it from anywhere on the control.
document.addEventListener('click', (e) => {
  if (e.target.matches?.('input[type=date]')) {
    try {
      e.target.showPicker?.();
    } catch {}
  }
});

document.addEventListener('focusout', () =>
  setTimeout(() => {
    if (pendingRender && !isTyping()) {
      render();
      refreshSheet();
    }
  }, 0),
);

function onRoute() {
  let [, name = 'today', id = null] = (location.hash || '#/today').split('/');
  if (name === 'homies') name = 'crew';
  state.route = { name: ['today', 'crew', 'history', 'me', 'player'].includes(name) ? name : 'today', id };
  if (state.sheet) closeSheet();
  render();
}

window.addEventListener('hashchange', onRoute);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && store) refresh();
});

// ── boot ───────────────────────────────────────────────────
let subscribed = false;
async function boot() {
  onRoute();
  try {
    store ??= await createStore(CONFIG);
  } catch (err) {
    console.error(err);
    state.error = err;
    return render();
  }
  await refresh();
  if (!subscribed) {
    let t = 0;
    store.subscribe(() => {
      clearTimeout(t);
      t = setTimeout(refresh, 300);
    });
    subscribed = true;
  }
  if (store.mode === 'local' && new URLSearchParams(location.search).has('demo')) {
    history.replaceState(null, '', location.pathname + location.hash);
    localStorage.removeItem(LS_SEEN);
    seen.clear();
    await loadDemo();
  }
}

boot();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
