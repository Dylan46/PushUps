import { CONFIG } from './config.js';
import { addDays, diffDays, weekStart, monthStart } from './dates.js';

export const GOAL = CONFIG.GOAL;
export const LEVEL_SIZE = GOAL / 20;
export const TOTAL_DAYS = diffDays(CONFIG.START, CONFIG.END) + 1;
export const DAILY_PACE = GOAL / TOTAL_DAYS;
export const PACE_REPS = Math.ceil(DAILY_PACE);

export const RANKS = [
  'Rookie', 'Recruit', 'Grinder', 'Pumper', 'Iron Arms',
  'Floor Fighter', 'Chest Crusher', 'Plank Captain', 'Gravity Hater', 'Rep Machine',
  'Halfway Hero', 'Steel Core', 'Titan', 'Juggernaut', 'Warlord',
  'Mythic', 'Demigod', 'Immortal', 'Grandmaster', 'Final Boss',
  '100K Legend',
];

export function challengePhase(today) {
  const daysLeft = Math.max(1, diffDays(today, CONFIG.END) + 1);
  if (today < CONFIG.START) return { phase: 'pre', daysToStart: diffDays(today, CONFIG.START), dayNum: 0, daysLeft };
  if (today > CONFIG.END) return { phase: 'over', dayNum: TOTAL_DAYS, daysLeft: 1 };
  return { phase: 'on', dayNum: diffDays(CONFIG.START, today) + 1, daysLeft };
}

export function levelFor(total) {
  if (total >= GOAL) return { level: 21, rank: RANKS[20], into: LEVEL_SIZE, size: LEVEL_SIZE, pct: 1, max: true };
  const level = Math.min(20, Math.floor(total / LEVEL_SIZE) + 1);
  const into = total - (level - 1) * LEVEL_SIZE;
  return { level, rank: RANKS[level - 1], next: RANKS[level], into, size: LEVEL_SIZE, pct: into / LEVEL_SIZE, max: false };
}

export function playerStats(pid, entries, today) {
  const byDay = new Map();
  const setsByDay = new Map();
  let total = 0;
  let early = false;
  let owl = false;
  for (const e of entries) {
    if (e.player_id !== pid) continue;
    total += e.reps;
    byDay.set(e.day, (byDay.get(e.day) || 0) + e.reps);
    setsByDay.set(e.day, (setsByDay.get(e.day) || 0) + 1);
    const h = new Date(e.created_at).getHours();
    if (h >= 4 && h < 7) early = true;
    if (h >= 22) owl = true;
  }
  const days = [...byDay.keys()].sort();
  const todayReps = byDay.get(today) || 0;

  let streak = 0;
  for (let k = todayReps ? today : addDays(today, -1); (byDay.get(k) || 0) > 0; k = addDays(k, -1)) streak++;

  let longest = 0;
  let run = 0;
  let prev = null;
  for (const d of days) {
    run = prev && diffDays(prev, d) === 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = d;
  }

  const past = days.filter((d) => d <= today);
  const firstDay = days[0] ?? null;
  const lastDay = past.at(-1) ?? null;
  // Full days missed since last log (last log yesterday → 0, two days ago → 1 …)
  const missed = lastDay === null ? null : Math.max(0, diffDays(lastDay, today) - 1);

  let bestDay = 0;
  let bestDayKey = null;
  for (const [d, v] of byDay) if (v > bestDay) { bestDay = v; bestDayKey = d; }
  const maxSets = Math.max(0, ...setsByDay.values());

  const sumRange = (from, to) => {
    let s = 0;
    for (const [d, v] of byDay) if (d >= from && d <= to) s += v;
    return s;
  };
  const week = sumRange(weekStart(today), today);
  const month = sumRange(monthStart(today), today);
  const last7 = sumRange(addDays(today, -6), today);

  const span = firstDay ? Math.max(1, Math.min(14, diffDays(firstDay, today) + 1)) : 0;
  const rate = span ? sumRange(addDays(today, -(span - 1)), today) / span : 0;

  const daysHit = [...byDay.values()].filter((v) => v >= PACE_REPS).length;

  const ph = challengePhase(today);
  const remaining = Math.max(0, GOAL - total);
  const dailyGoal = Math.max(0, Math.ceil((GOAL - (total - todayReps)) / ph.daysLeft));
  const elapsed = Math.min(TOTAL_DAYS, Math.max(0, diffDays(CONFIG.START, today) + 1));
  const paceTarget = Math.round((GOAL * elapsed) / TOTAL_DAYS);
  const ahead = total - paceTarget;
  const forecastDay = remaining === 0 ? lastDay : rate > 0 ? addDays(today, Math.ceil(remaining / rate)) : null;

  return {
    total, byDay, setsByDay, todayReps, streak, longest, firstDay, lastDay, missed,
    bestDay, bestDayKey, maxSets, week, month, last7, rate, daysHit, early, owl,
    remaining, dailyGoal, daysLeft: ph.daysLeft, paceTarget, ahead, forecastDay, phase: ph.phase,
  };
}

const k = (v) => (v >= 1000 ? `${v / 1000}K` : String(v));
const totalBadge = (id, icon, name, goal) => ({ id, icon, name, desc: `${k(goal)} push-ups total`, test: (s) => s.total >= goal, progress: (s) => s.total / goal });
const dayBadge = (id, icon, name, goal) => ({ id, icon, name, desc: `${goal.toLocaleString()} in one day`, test: (s) => s.bestDay >= goal, progress: (s) => s.bestDay / goal });
const streakBadge = (id, icon, name, goal) => ({ id, icon, name, desc: `${goal}-day streak`, test: (s) => s.longest >= goal, progress: (s) => s.longest / goal });

export const BADGES = [
  { id: 'first', icon: '🐣', name: 'First Rep', desc: 'Log your first set', test: (s) => s.total > 0 },
  dayBadge('d100', '💯', 'Century', 100),
  dayBadge('d250', '⚡', 'Power Day', 250),
  dayBadge('d500', '🦍', 'Beast Mode', 500),
  dayBadge('d1000', '🌋', 'Volcano', 1000),
  streakBadge('s3', '🔥', 'On Fire', 3),
  streakBadge('s7', '📆', 'Full Week', 7),
  streakBadge('s30', '🗓️', 'Iron Month', 30),
  streakBadge('s100', '💎', 'Unbreakable', 100),
  streakBadge('s365', '🛡️', 'Every Single Day', 365),
  totalBadge('t1k', '🥉', '1K Club', 1000),
  totalBadge('t10k', '🥈', '10K Club', 10000),
  totalBadge('t25k', '🥇', 'Quarter Way', 25000),
  totalBadge('t50k', '🏔️', 'Halfway Hero', 50000),
  totalBadge('t75k', '🚀', 'Final Stretch', 75000),
  totalBadge('t100k', '👑', '100K Legend', 100000),
  { id: 'pace1', icon: '🎯', name: 'Bullseye', desc: `Hit ${PACE_REPS}+ in a day`, test: (s) => s.daysHit >= 1 },
  { id: 'pace30', icon: '🏅', name: 'Metronome', desc: `${PACE_REPS}+ on 30 days`, test: (s) => s.daysHit >= 30, progress: (s) => s.daysHit / 30 },
  { id: 'sets10', icon: '🧱', name: 'Set Stacker', desc: '10 sets in one day', test: (s) => s.maxSets >= 10, progress: (s) => s.maxSets / 10 },
  { id: 'early', icon: '🌅', name: 'Early Bird', desc: 'Log a set before 7am', test: (s) => s.early },
  { id: 'owl', icon: '🦉', name: 'Night Owl', desc: 'Log a set after 10pm', test: (s) => s.owl },
];
