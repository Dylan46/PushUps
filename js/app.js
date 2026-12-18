import { CONFIG } from './config.js';
import { createStore, applyOps } from './store.js';
import { toKey, todayKey, addDays, diffDays, weekStart, fmtShort, fmtLong, fmtDate, fmtMonth, fmtTime, relDay } from './dates.js';
import { GOAL, TOTAL_DAYS, DAILY_PACE, PACE_REPS, BADGES, challengePhase, levelFor, playerStats } from './stats.js';
import { confetti, floatText, haptic } from './fx.js';

const LS_ME = 'pu.me';
const LS_LAST = 'pu.lastSet';
const MAX_SET = 2000;
const QUICK = [10, 15, 20, 25, 30, 50];
const AVATARS = ['💪', '🦍', '🐻', '🦁', '🐯', '🐺', '🦊', '🐸', '🐼', '🦖', '🐙', '🦅', '🔥', '⚡', '🚀', '👾', '🤖', '🥷', '🐐', '🦈'];
const COLORS = ['#FF5A36', '#FF2E7E', '#B43CFF', '#7357FF', '#3BA7FF', '#12C79A', '#FFB020', '#151827'];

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

function greeting() {
  const h = new Date().getHours();
  if (h < 5) return 'Up late,';
  if (h < 12) return 'Good morning,';
  if (h < 17) return 'Good afternoon,';
  return 'Good evening,';
}

function status(s) {
  if (s.lastDay === null) return { cls: 'idle', icon: '🥚', label: 'Yet to start', short: 'New' };
  if (s.dailyGoal > 0 && s.todayReps >= s.dailyGoal) return { cls: 'done', icon: '🎯', label: 'Daily target hit', short: 'Target hit' };
  if (s.todayReps > 0) return { cls: 'active', icon: '✅', label: 'Logged today', short: 'On it' };
  if (s.missed === 0) return { cls: 'pending', icon: '⏳', label: 'Not logged yet today', short: 'Not yet' };
  if (s.missed === 1) return { cls: 'warn', icon: '😴', label: 'Missed yesterday', short: 'Missed 1d' };
  return { cls: 'awol', icon: '👻', label: `AWOL · ${s.missed} days missed`, short: `AWOL ${s.missed}d` };
}

function phaseLabel(ph) {
  if (ph.phase === 'pre') return `Pre-season · ${plural(ph.daysToStart, 'day')} to kick-off`;
  if (ph.phase === 'over') return 'Season complete';
  return `Day ${ph.dayNum} of ${TOTAL_DAYS}`;
}

const avatar = (p, size = '') =>
  `<span class="avatar ${size}" style="--c:${esc(p.color)}" aria-hidden="true">${esc(p.avatar)}</span>`;

function ring(value, key, size = 150, stroke = 14) {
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
function renderToday() {
  const m = me();
  const s = statsOf(m.id);
  const t = todayKey();
  const yest = addDays(t, -1);
  const ph = challengePhase(t);
  const lv = levelFor(s.total);
  const logDay = state.logDay && state.logDay <= t ? state.logDay : t;
  const custom = logDay !== t && logDay !== yest;
  const sets = state.entries.filter((e) => e.player_id === m.id && e.day === logDay).sort(byNewest);
  const dayTotal = sets.reduce((a, e) => a + e.reps, 0);
  const goal = s.dailyGoal;
  const hit = goal > 0 && s.todayReps >= goal;
  const msg =
    s.total >= GOAL ? '👑 100K done. Absolute legend.'
    : hit ? `🎯 Target smashed${s.todayReps > goal ? ` · +${n(s.todayReps - goal)} banked` : ''}`
    : s.todayReps ? `${n(goal - s.todayReps)} more today keeps you on pace`
    : `${n(goal)} today keeps you on track for 100K`;

  return `
  <header class="topbar">
    <a href="#/me" class="me-chip">${avatar(m)}<span><small>${greeting()}</small><strong>${esc(m.name)}</strong></span></a>
    <a href="#/me" class="lvl-chip" aria-label="Level ${lv.level}, ${esc(lv.rank)}"><b>Lv ${lv.level}</b>${esc(lv.rank)}</a>
  </header>

  <section class="hero card-grad" aria-label="Today's progress">
    <div class="hero-top">
      <span class="pill pill-glass">${phaseLabel(ph)}</span>
      <span class="pill pill-glass" title="Current streak">🔥 ${plural(s.streak, 'day')}</span>
    </div>
    <div class="hero-main">
      <div class="ring-wrap">
        ${ring(goal ? s.todayReps / goal : 1, 'today')}
        <div class="ring-center"><strong data-count="${s.todayReps}" data-key="today">${n(s.todayReps)}</strong><span>of ${n(goal)} today</span></div>
      </div>
      <div class="hero-stats">
        <div><small>Total</small><strong data-count="${s.total}" data-key="total">${n(s.total)}</strong><em>${pct(s.total, GOAL).toFixed(1)}% of 100K</em></div>
        <div><small>${s.ahead >= 0 ? 'Ahead of pace' : 'Behind pace'}</small><strong>${s.ahead >= 0 ? '+' : '−'}${n(Math.abs(s.ahead))}</strong></div>
      </div>
    </div>
    <p class="hero-msg">${msg}</p>
    <div class="xp">
      <div class="xp-head"><span>${lv.max ? 'MAX LEVEL' : `Lv ${lv.level} → ${lv.level + 1} · ${esc(lv.next)}`}</span><span>${n(lv.into)} / ${n(lv.size)} XP</span></div>
      ${bar(lv.pct * 100, 'xp', 'xp-bar')}
    </div>
  </section>

  <section class="card logger" id="logger" aria-label="Log push-ups">
    <div class="logger-head">
      <h2>Log a set</h2>
      <div class="seg" role="group" aria-label="Which day">
        <button type="button" data-action="set-day" data-day="${t}" class="${logDay === t ? 'on' : ''}" aria-pressed="${logDay === t}">Today</button>
        <button type="button" data-action="set-day" data-day="${yest}" class="${logDay === yest ? 'on' : ''}" aria-pressed="${logDay === yest}">Yesterday</button>
        <label class="seg-date ${custom ? 'on' : ''}"><span>${custom ? fmtShort(logDay) : '📅'}</span>
          <input type="date" id="log-date" max="${t}" value="${logDay}" aria-label="Pick another day"></label>
      </div>
    </div>
    <div class="stepper">
      <button type="button" class="step" data-action="step" data-delta="-1" aria-label="One fewer">−</button>
      <input id="log-amount" class="amount" type="number" inputmode="numeric" pattern="[0-9]*" min="1" max="${MAX_SET}" value="${state.pending}" aria-label="Push-ups in this set" enterkeyhint="done">
      <button type="button" class="step" data-action="step" data-delta="1" aria-label="One more">+</button>
    </div>
    <div class="chips" role="group" aria-label="Quick amounts">
      ${QUICK.map((v) => `<button type="button" class="chip ${v === state.pending ? 'on' : ''}" data-action="set-pending" data-value="${v}">${v}</button>`).join('')}
    </div>
    <button type="button" class="btn-primary btn-xl" data-action="log" id="log-btn">
      Log <span id="log-btn-n">${n(state.pending)}</span> push-ups${logDay !== t ? ` · ${logDay === yest ? 'yesterday' : fmtShort(logDay)}` : ''}
    </button>
  </section>

  <section class="card">
    <div class="card-head">
      <h3>${logDay === t ? "Today's sets" : `Sets · ${fmtShort(logDay)}`}</h3>
      <span class="muted">${n(dayTotal)} total</span>
    </div>
    ${sets.length
      ? `<ul class="sets">${sets.map((e) => setRow(e, true)).join('')}</ul><p class="fine center">Tap a set to fix or delete it.</p>`
      : `<div class="empty">No sets ${logDay === t ? 'yet today' : 'on this day'}. Drop and give me ${n(state.pending)}! 🫡</div>`}
  </section>

  ${crewStrip()}`;
}

function setRow(e, editable) {
  const inner = `<span class="set-reps">${n(e.reps)}</span><span class="set-meta">push-ups<small>${fmtTime(e.created_at)}</small></span>`;
  return editable
    ? `<li><button type="button" class="set-row" data-action="edit-entry" data-id="${e.id}" aria-label="Edit set of ${e.reps}">${inner}<span class="set-edit" aria-hidden="true">✎</span></button></li>`
    : `<li><div class="set-row">${inner}</div></li>`;
}

function crewStrip() {
  const others = state.players.filter((p) => p.id !== state.meId);
  if (!others.length) {
    return `<section class="card invite">
      <div class="invite-art" aria-hidden="true">🤝</div>
      <div><h3>Bring your crew</h3><p class="muted">Push-ups are better with a bit of peer pressure. Share the link so friends can join.</p></div>
      <button type="button" class="btn-soft" data-action="invite">Invite</button>
    </section>`;
  }
  const st = allStats();
  const items = others.map((p) => ({ p, s: st.get(p.id) })).sort((a, b) => b.s.todayReps - a.s.todayReps);
  return `<section class="card">
    <div class="card-head"><h3>Crew today</h3><a class="link" href="#/crew">Leaderboard →</a></div>
    <div class="strip">${items
      .map(({ p, s }) => {
        const so = status(s);
        return `<a class="strip-item" href="#/player/${p.id}">
          <span class="strip-av">${avatar(p)}<span class="dot dot-${so.cls}"></span></span>
          <b>${esc(p.name)}</b><strong>${n(s.todayReps)}</strong><small class="st-${so.cls}">${so.icon} ${so.short}</small></a>`;
      })
      .join('')}</div>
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
  const slackers = rows.filter((r) => (r.s.missed ?? 0) >= 2);
  const periods = [['today', 'Today'], ['week', 'Week'], ['month', 'Month'], ['all', 'All-time']];
  const unit = { today: 'today', week: 'this week', month: 'this month', all: 'total' }[P];

  return `
  <header class="page-head"><h1>The Crew</h1><p>${plural(rows.length, 'player')} · 100K each by ${fmtDate(CONFIG.END)}</p></header>

  <section class="hero card-grad violet">
    <div class="hero-top"><span class="pill pill-glass">Crew total</span><span class="pill pill-glass">${active}/${rows.length} active today</span></div>
    <div class="big-num" data-count="${crewTotal}" data-key="crew">${n(crewTotal)}</div>
    <p class="sub">of ${n(crewGoal)} combined · <b>${n(crewToday)}</b> today</p>
    ${bar(pct(crewTotal, crewGoal), 'crew', 'xp-bar')}
  </section>

  ${slackers.length ? `<section class="card alert">
      <div class="alert-icon" aria-hidden="true">👻</div>
      <div><b>Slacker alert</b><p>${slackers.map((r) => `<b>${esc(r.p.name)}</b> hasn't logged in ${r.s.missed} days`).join(' · ')}</p></div>
      <button type="button" class="btn-soft" data-action="nudge">Nudge</button>
    </section>` : ''}

  <div class="seg seg-wide" role="group" aria-label="Leaderboard period">
    ${periods.map(([k, l]) => `<button type="button" data-action="crew-period" data-period="${k}" class="${P === k ? 'on' : ''}" aria-pressed="${P === k}">${l}</button>`).join('')}
  </div>

  <ol class="leaderboard">
    ${rows.map(({ p, s }, i) => {
      const so = status(s);
      const lv = levelFor(s.total);
      return `<li><a class="lb-row ${p.id === state.meId ? 'is-me' : ''}" href="#/player/${p.id}">
        <span class="rank">${i < 3 && val(s) > 0 ? ['🥇', '🥈', '🥉'][i] : i + 1}</span>
        ${avatar(p)}
        <span class="lb-main">
          <span class="lb-name">${esc(p.name)}${p.id === state.meId ? ' <em>you</em>' : ''}</span>
          <span class="lb-tags"><span class="tag">Lv ${lv.level}</span>${s.streak >= 2 ? `<span class="tag tag-fire">🔥 ${s.streak}</span>` : ''}<span class="tag st-${so.cls}">${so.icon} ${so.short}</span></span>
          <span class="mini-bar"><i style="width:${pct(s.total, GOAL)}%;background:${esc(p.color)}"></i></span>
        </span>
        <span class="lb-val"><strong>${n(val(s))}</strong><small>${unit}</small></span>
      </a></li>`;
    }).join('')}
  </ol>
  <p class="fine center">Bars show progress to 100K. Tap anyone to see their stats.</p>
  <button type="button" class="btn-soft wide" data-action="invite">📣 Invite more friends</button>`;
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
  <header class="page-head"><h1>History</h1><p>Tap any day to add a forgotten set, fix a typo, or delete.</p></header>

  <section class="stat-grid three">
    <div class="stat"><small>Active days</small><strong>${n(activeDays)}</strong></div>
    <div class="stat"><small>Sets</small><strong>${n(totalSets)}</strong></div>
    <div class="stat"><small>Avg / day</small><strong>${n(activeDays ? s.total / activeDays : 0)}</strong></div>
  </section>

  <section class="card">
    <div class="card-head"><h3>Activity</h3><span class="muted">${PACE_REPS}/day = on pace</span></div>
    ${heatmap(m.id)}
  </section>

  <section class="card">
    <div class="card-head"><h3>Day by day</h3><span class="muted">${plural(s.longest, 'day')} best streak</span></div>
    <ul class="days">
      ${days.map((k) => {
        const v = s.byDay.get(k) || 0;
        const sets = s.setsByDay.get(k) || 0;
        return `<li><button type="button" class="day-row ${v ? '' : k === t ? 'empty-day' : 'missed'}" data-action="open-day" data-day="${k}" data-pid="${m.id}">
          <span class="day-date"><b>${relDay(k, t)}</b><small>${[diffDays(k, t) < 7 ? fmtShort(k) : '', sets ? plural(sets, 'set') : ''].filter(Boolean).join(' · ')}</small></span>
          <span class="day-bar"><i style="width:${pct(v, DAILY_PACE)}%" class="${v >= DAILY_PACE ? 'hit' : ''}"></i></span>
          <span class="day-val">${v ? n(v) : k === t ? '—' : '<em>Missed</em>'}</span>
          <span class="chev" aria-hidden="true">›</span>
        </button></li>`;
      }).join('')}
    </ul>
    ${more ? '<button type="button" class="btn-soft wide" data-action="more-history">Show older days</button>' : ''}
  </section>`;
}

function renderProfile(pid) {
  const p = playerById(pid);
  if (!p) return `<div class="card empty">Player not found. <a class="link" href="#/crew">Back to crew</a></div>`;
  const isMe = pid === state.meId;
  const s = statsOf(pid);
  const lv = levelFor(s.total);
  const so = status(s);
  const earned = BADGES.filter((b) => b.test(s));
  const onTrack = s.forecastDay && s.forecastDay <= CONFIG.END;
  const stat = (label, value, sub = '') => `<div class="stat"><small>${label}</small><strong>${value}</strong>${sub ? `<em>${sub}</em>` : ''}</div>`;

  return `
  <header class="page-head ${isMe ? '' : 'row'}">
    ${isMe ? '<h1>You</h1>' : `<a href="#/crew" class="back" aria-label="Back to crew">←</a><h1>${esc(p.name)}</h1>`}
  </header>

  <section class="card profile-hero" style="--c:${esc(p.color)}">
    ${avatar(p, 'xl')}
    <h2>${esc(p.name)}</h2>
    <div class="rank-line">Lv ${lv.level} · ${esc(lv.rank)}</div>
    <span class="status-pill st-${so.cls}">${so.icon} ${so.label}</span>
    <div class="goal">
      <div class="goal-head"><strong data-count="${s.total}" data-key="p-${pid}">${n(s.total)}</strong><span>/ ${n(GOAL)}</span><em>${pct(s.total, GOAL).toFixed(1)}%</em></div>
      ${bar(pct(s.total, GOAL), `goal-${pid}`, 'big grad')}
      <div class="goal-foot"><span>${lv.max ? 'Max level reached 👑' : `${n(lv.size - lv.into)} XP to Lv ${lv.level + 1}`}</span><span>${n(s.remaining)} to go</span></div>
    </div>
  </section>

  <section class="stat-grid">
    ${stat('Today', n(s.todayReps), `target ${n(s.dailyGoal)}`)}
    ${stat('Streak', `🔥 ${s.streak}`, `best ${plural(s.longest, 'day')}`)}
    ${stat('Best day', n(s.bestDay), s.bestDayKey ? fmtShort(s.bestDayKey) : '—')}
    ${stat('7-day avg', n(s.last7 / 7), 'per day')}
    ${stat('This week', n(s.week), `this month ${n(s.month)}`)}
    ${stat(s.ahead >= 0 ? 'Ahead of pace' : 'Behind pace', `${s.ahead >= 0 ? '+' : '−'}${n(Math.abs(s.ahead))}`, s.phase === 'pre' ? 'pace starts 1 Jan' : 'vs 100K pace')}
    ${stat('Forecast 100K', s.forecastDay ? fmtDate(s.forecastDay) : '—', s.total >= GOAL ? 'done 👑' : s.forecastDay ? (onTrack ? 'on track ✅' : 'needs a push ⚠️') : 'log to forecast')}
    ${stat('Days left', n(s.daysLeft), `to ${fmtDate(CONFIG.END)}`)}
  </section>

  <section class="card">
    <div class="card-head"><h3>Badges</h3><span class="muted">${earned.length}/${BADGES.length} unlocked</span></div>
    <div class="badges">
      ${BADGES.map((b) => {
        const got = b.test(s);
        const prog = !got && b.progress ? Math.min(99, b.progress(s) * 100) : 0;
        return `<div class="badge ${got ? '' : 'locked'}" title="${esc(b.desc)}">
          <span class="b-icon">${b.icon}</span><b>${esc(b.name)}</b><small>${esc(b.desc)}</small>
          ${prog > 0 ? `<span class="b-prog"><i style="width:${prog}%"></i></span>` : ''}
        </div>`;
      }).join('')}
    </div>
  </section>

  <section class="card">
    <div class="card-head"><h3>Activity</h3><span class="muted">last 18 weeks</span></div>
    ${heatmap(pid)}
  </section>

  ${isMe ? settingsCard() : ''}`;
}

function settingsCard() {
  const sync =
    store.mode === 'cloud'
      ? store.offline ? '📡 Offline — your sets are saved and will sync automatically.' : '☁️ Synced live with your crew.'
      : '📱 Demo mode: data is saved on this device only. Connect Supabase (see README) to share with friends.';
  return `<section class="card settings">
    <h3>Settings</h3>
    <button type="button" class="set-item" data-action="edit-profile"><span>✏️</span>Edit name, avatar &amp; colour<span class="chev">›</span></button>
    <button type="button" class="set-item" data-action="invite"><span>📣</span>Invite friends<span class="chev">›</span></button>
    <button type="button" class="set-item" data-action="export"><span>⬇️</span>Export my sets (CSV)<span class="chev">›</span></button>
    <button type="button" class="set-item" data-action="switch-player"><span>🔁</span>Switch player<span class="chev">›</span></button>
    <p class="fine">${sync}</p>
    <p class="fine">Tip: use your browser's “Add to Home Screen” to get a full-screen app icon.</p>
  </section>`;
}

function profileFields(p = {}) {
  const av = p.avatar || AVATARS[0];
  const col = p.color || COLORS[0];
  return `
    <label class="field"><span>Name</span><input name="name" maxlength="24" required placeholder="e.g. Dylan" value="${esc(p.name || '')}" autocomplete="nickname"></label>
    <fieldset class="field"><legend>Avatar</legend><div class="emoji-grid">
      ${AVATARS.map((a) => `<label class="emoji-opt"><input type="radio" name="avatar" value="${a}" ${a === av ? 'checked' : ''}><span>${a}</span></label>`).join('')}
    </div></fieldset>
    <fieldset class="field"><legend>Colour</legend><div class="color-row">
      ${COLORS.map((c) => `<label class="color-opt" style="--c:${c}"><input type="radio" name="color" value="${c}" ${c === col ? 'checked' : ''} aria-label="Colour ${c}"><span></span></label>`).join('')}
    </div></fieldset>`;
}

function renderOnboarding() {
  const ph = challengePhase(todayKey());
  const st = allStats();
  return `
  <section class="onb-hero">
    <div class="logo-big" aria-hidden="true">100K</div>
    <h1>One hundred thousand push-ups.<br><span class="grad-text">One year. One crew.</span></h1>
    <p>Log every set in two taps, keep your streak alive, climb 20 levels, and don't be the one who goes AWOL.</p>
    <div class="countdown">${ph.phase === 'pre' ? `<b>${ph.daysToStart}</b> days until kick-off` : `<b>${n(ph.daysLeft)}</b> days left in the challenge`}</div>
  </section>

  ${state.players.length ? `<section class="card">
    <h3>Who are you?</h3>
    <div class="pick-list">
      ${state.players.map((p) => `<button type="button" class="pick" data-action="pick-player" data-id="${p.id}">${avatar(p)}<span><b>${esc(p.name)}</b><small>Lv ${levelFor(st.get(p.id).total).level} · ${n(st.get(p.id).total)} push-ups</small></span><span class="chev">›</span></button>`).join('')}
    </div>
  </section>` : ''}

  <form class="card" data-form="create-player">
    <h3>${state.players.length ? 'New here? Join the crew' : 'Create your player'}</h3>
    ${profileFields()}
    <button class="btn-primary btn-xl">Let's go 💪</button>
  </form>

  ${store.mode === 'local' ? `<p class="fine center">Running in <b>solo demo mode</b> — data stays on this device. Connect Supabase (see README) to share with your crew.<br>
    <button type="button" class="link" data-action="load-demo">Preview with a demo crew →</button></p>` : ''}`;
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
      <p class="sheet-sub">${editable ? 'Your' : `${esc(p.name)}'s`} sets · <b>${n(total)}</b> push-ups</p>
      ${sets.length ? `<ul class="sets">${sets.map((e) => setRow(e, editable)).join('')}</ul>`
        : `<div class="empty">${editable ? 'Nothing logged this day. Forgot? Add it below 👇' : 'Nothing logged this day.'}</div>`}
      ${editable && day <= todayKey() ? `<form class="add-row" data-form="add-to-day" data-day="${day}">
          <input name="reps" class="amount-sm" type="number" inputmode="numeric" min="1" max="${MAX_SET}" value="${state.pending}" aria-label="Push-ups to add">
          <button class="btn-primary">+ Add set</button>
        </form>` : ''}`;
  },
  edit({ id }) {
    const e = state.entries.find((x) => x.id === id);
    if (!e) return null;
    return `
      <h3 class="sheet-title">Fix this set</h3>
      <p class="sheet-sub">Logged ${fmtShort(toKey(new Date(e.created_at)))} at ${fmtTime(e.created_at)}</p>
      <form data-form="edit-entry" data-id="${e.id}">
        <div class="stepper">
          <button type="button" class="step" data-action="step" data-delta="-1" aria-label="One fewer">−</button>
          <input name="reps" class="amount" type="number" inputmode="numeric" min="1" max="${MAX_SET}" value="${e.reps}" required aria-label="Push-ups">
          <button type="button" class="step" data-action="step" data-delta="1" aria-label="One more">+</button>
        </div>
        <label class="field"><span>Day</span><input type="date" name="day" value="${e.day}" max="${todayKey()}" required></label>
        <div class="btn-row">
          <button type="button" class="btn-ghost danger" data-action="delete-entry" data-id="${e.id}">🗑 Delete</button>
          <button class="btn-primary">Save changes</button>
        </div>
      </form>`;
  },
  profile() {
    return `<h3 class="sheet-title">Edit profile</h3>
      <form data-form="edit-profile">${profileFields(me())}<button class="btn-primary btn-xl">Save</button></form>`;
  },
};

function drawSheet() {
  if (!state.sheet) return;
  const html = sheets[state.sheet.type]?.(state.sheet);
  if (html == null) return closeSheet();
  sheetRoot.innerHTML = `<div class="sheet-backdrop" data-action="close-sheet"></div>
    <div class="sheet" tabindex="-1" role="dialog" aria-modal="true" aria-label="Details">
      <div class="sheet-grip" aria-hidden="true"></div>
      <button type="button" class="sheet-x" data-action="close-sheet" aria-label="Close">✕</button>
      ${html}
    </div>`;
}

function openSheet(spec) {
  const wasOpen = !!state.sheet;
  state.sheet = spec;
  drawSheet();
  document.body.classList.add('locked');
  if (!wasOpen) {
    void sheetRoot.offsetHeight;
    sheetRoot.classList.add('open');
  }
  sheetRoot.querySelector('.sheet')?.focus?.();
}

function closeSheet() {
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

// ── toast ──────────────────────────────────────────────────
let toastTimer = 0;
let toastAction = null;
function toast(html, { icon = '', action, onAction, type = '' } = {}) {
  toastAction = onAction || null;
  toastRoot.innerHTML = `<div class="toast ${type}" role="status">
    ${icon ? `<span class="toast-icon" aria-hidden="true">${icon}</span>` : ''}<span class="toast-msg">${html}</span>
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
    html = state.error ? errorHTML() : '<div class="loading"><div class="spinner"></div><p>Warming up…</p></div>';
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
    <div class="big-emoji">📡</div>
    <h3>Couldn't reach the crew database</h3>
    <p class="muted">${esc(state.error?.message || 'Check your connection and try again.')}</p>
    <button type="button" class="btn-primary" data-action="retry">Try again</button>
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
      const p = Math.min(1, (now - t0) / 800);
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
      if (state.loaded) toast("Couldn't refresh — showing what we had", { icon: '📡' });
    } finally {
      refreshing = null;
    }
    invalidate();
    if (isTyping()) pendingRender = true;
    else {
      render();
      refreshSheet();
    }
  })();
  return refreshing;
}

async function commit(op) {
  inflight.push(op);
  Object.assign(state, applyOps(state, [op]));
  invalidate();
  render();
  refreshSheet();
  try {
    const res = await store.exec(op);
    if (res?.queued) toast("You're offline — saved on this phone, will sync automatically", { icon: '📡' });
  } catch (err) {
    console.error(err);
    toast(`Couldn't save: ${esc(err.message || 'unknown error')}`, { icon: '⚠️', type: 'error' });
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
    toast(`Enter a whole number from 1 to ${n(MAX_SET)}`, { icon: '⚠️', type: 'error' });
    input?.focus();
    return null;
  }
  if (v > 300 && !confirm(`${n(v)} push-ups in a single set? Tap OK if that's legit.`)) return null;
  return v;
}

function addSet(reps, day, origin) {
  const m = me();
  const t = todayKey();
  const before = statsOf(m.id);
  const hadBadge = new Set(BADGES.filter((b) => b.test(before)).map((b) => b.id));
  const entry = { id: uuid(), player_id: m.id, day, reps, created_at: new Date().toISOString() };
  state.pending = reps;
  localStorage.setItem(LS_LAST, String(reps));
  commit({ t: 'addEntry', v: entry });

  const after = statsOf(m.id);
  const lvA = levelFor(after.total);
  const newBadge = BADGES.find((b) => !hadBadge.has(b.id) && b.test(after));
  const ox = origin?.x ?? innerWidth / 2;
  const oy = origin?.y ?? innerHeight / 2;
  haptic(15);
  floatText(`+${reps}`, ox, oy);

  let msg = `Logged <b>${n(reps)}</b> push-ups${day !== t ? ` for ${relDay(day, t).toLowerCase()}` : ''}`;
  let icon = '💪';
  if (lvA.level > levelFor(before.total).level) {
    confetti({ y: innerHeight / 3, count: 200, spread: 1.6 });
    msg = `<b>LEVEL UP!</b> Lv ${lvA.level} · ${esc(lvA.rank)}`;
    icon = '⭐';
  } else if (day === t && before.dailyGoal > 0 && before.todayReps < before.dailyGoal && after.todayReps >= before.dailyGoal) {
    confetti({ y: innerHeight / 3, count: 160, spread: 1.4 });
    msg = '<b>Daily target smashed!</b> You\'re on pace.';
    icon = '🎯';
  } else if (newBadge) {
    confetti({ x: ox, y: oy, count: 100, spread: 1.2 });
    msg = `Badge unlocked: <b>${newBadge.icon} ${esc(newBadge.name)}</b>`;
    icon = '🏅';
  } else {
    confetti({ x: ox, y: oy, count: 36, spread: 0.7 });
  }
  toast(msg, {
    icon,
    action: 'Undo',
    onAction: () => {
      commit({ t: 'deleteEntry', id: entry.id });
      toast('Set removed', { icon: '↩️' });
    },
  });
}

function deleteEntry(id) {
  const e = state.entries.find((x) => x.id === id);
  if (!e) return;
  const back = state.sheet?.back;
  commit({ t: 'deleteEntry', id });
  back ? openSheet(back) : closeSheet();
  toast(`Deleted a set of <b>${n(e.reps)}</b>`, { icon: '🗑️', action: 'Undo', onAction: () => commit({ t: 'addEntry', v: e }) });
}

function selectMe(id) {
  state.meId = id;
  localStorage.setItem(LS_ME, id);
  if (location.hash !== '#/today') location.hash = '#/today';
  render();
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
    toast('Copied! Paste it in the group chat', { icon: '📋' });
  } catch {
    prompt('Copy this and send it to your crew:', `${text} ${url}`);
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
    ['You', '💪', '#FF5A36', 1, 0],
    ['Sam', '🦍', '#7357FF', 1.25, 0],
    ['Alex', '🐯', '#12C79A', 0.9, 0],
    ['Jordan', '🦊', '#FFB020', 0.7, 4],
    ['Riley', '👾', '#3BA7FF', 1.05, 2],
  ];
  const players = crew.map(([name, av, color]) => ({ id: uuid(), name, avatar: av, color, created_at: new Date(Date.now() - 50 * 864e5).toISOString() }));
  const entries = [];
  crew.forEach(([, , , skill, gap], i) => {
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
  confetti({ count: 120, spread: 1.4 });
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
  'switch-player': () => {
    if (!confirm('Switch to a different player on this device?')) return;
    state.meId = null;
    localStorage.removeItem(LS_ME);
    render();
  },
  export: exportCSV,
  invite: () => share(`💪 Join our ${CONFIG.CREW_NAME}: ${n(GOAL)} push-ups each by the end of 2027. Log your sets here:`),
  nudge: () => {
    const names = state.players.filter((p) => (statsOf(p.id).missed ?? 0) >= 2).map((p) => p.name);
    share(`👻 ${names.join(', ')} — you've gone AWOL on the 100K push-up challenge. Drop and give me ${PACE_REPS}! 💪`);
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
      toast(`There's already a <b>${esc(name)}</b>. If that's you, pick it from the list above.`, { icon: '🤔', type: 'error' });
      return;
    }
    const p = { id: uuid(), name, avatar: d.get('avatar') || AVATARS[0], color: d.get('color') || COLORS[0], created_at: new Date().toISOString() };
    state.meId = p.id;
    localStorage.setItem(LS_ME, p.id);
    document.activeElement?.blur?.();
    location.hash = '#/today';
    commit({ t: 'addPlayer', v: p });
    confetti({ count: 140, spread: 1.4, y: innerHeight / 3 });
    toast(`Welcome to the crew, <b>${esc(name)}</b>! Log your first set 👇`, { icon: '🎉' });
  },
  'edit-profile'(f) {
    const d = new FormData(f);
    const name = String(d.get('name') || '').trim();
    if (!name) return;
    commit({ t: 'updatePlayer', id: state.meId, patch: { name, avatar: d.get('avatar'), color: d.get('color') } });
    closeSheet();
    toast('Profile updated', { icon: '✨' });
  },
  'edit-entry'(f) {
    const reps = readReps(f.elements.reps);
    if (reps == null) return;
    const day = f.elements.day.value;
    if (!day || day > todayKey()) return toast("Pick a day that isn't in the future", { icon: '⚠️', type: 'error' });
    const id = f.dataset.id;
    const old = state.entries.find((e) => e.id === id);
    const back = state.sheet?.back;
    document.activeElement?.blur?.();
    commit({ t: 'updateEntry', id, patch: { reps, day } });
    back ? openSheet(back) : closeSheet();
    if (old) {
      toast(`Set updated: <b>${n(old.reps)} → ${n(reps)}</b>${old.day !== day ? ` · moved to ${fmtShort(day)}` : ''}`, {
        icon: '✏️',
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
  if (e.key === 'Escape' && state.sheet) closeSheet();
});

// Desktop browsers only open the date picker from the tiny icon; open it from anywhere on the chip.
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
  const [, name = 'today', id = null] = (location.hash || '#/today').split('/');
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
  if (store.mode === 'local' && new URLSearchParams(location.search).has('demo') && !state.players.length) await loadDemo();
}

boot();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
