import { CONFIG } from './config.js';
import { addDays, diffDays, weekStart, monthStart } from './dates.js';

export const GOAL = CONFIG.GOAL;
export const MILESTONES = CONFIG.MILESTONES;
export const TOTAL_DAYS = diffDays(CONFIG.START, CONFIG.END) + 1;
export const DAILY_PACE = GOAL / TOTAL_DAYS;
export const PACE_REPS = Math.ceil(DAILY_PACE);

export function challengePhase(today) {
  const daysLeft = Math.max(1, diffDays(today, CONFIG.END) + 1);
  if (today < CONFIG.START) return { phase: 'pre', daysToStart: diffDays(today, CONFIG.START), dayNum: 0, daysLeft };
  if (today > CONFIG.END) return { phase: 'over', dayNum: TOTAL_DAYS, daysLeft: 1 };
  return { phase: 'on', dayNum: diffDays(CONFIG.START, today) + 1, daysLeft };
}

export function playerStats(pid, entries, today) {
  const byDay = new Map();
  const setsByDay = new Map();
  let total = 0;
  for (const e of entries) {
    if (e.player_id !== pid) continue;
    total += e.reps;
    byDay.set(e.day, (byDay.get(e.day) || 0) + e.reps);
    setsByDay.set(e.day, (setsByDay.get(e.day) || 0) + 1);
  }
  const days = [...byDay.keys()].sort();
  const todayReps = byDay.get(today) || 0;

  // The day each milestone was first crossed.
  const crossed = new Map();
  let running = 0;
  for (const d of days) {
    running += byDay.get(d);
    for (const m of MILESTONES) if (!crossed.has(m) && running >= m) crossed.set(m, d);
  }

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

  const firstDay = days[0] ?? null;
  const lastDay = days.filter((d) => d <= today).at(-1) ?? null;
  // Full days missed since the last log (last log yesterday → 0, two days ago → 1 …)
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
  const ahead = total - Math.round((GOAL * elapsed) / TOTAL_DAYS);
  const forecastDay = remaining === 0 ? lastDay : rate > 0 ? addDays(today, Math.ceil(remaining / rate)) : null;

  return {
    total, byDay, setsByDay, todayReps, crossed, streak, longest, firstDay, lastDay, missed,
    bestDay, bestDayKey, maxSets, week, month, last7, rate, daysHit,
    remaining, dailyGoal, daysLeft: ph.daysLeft, ahead, forecastDay, phase: ph.phase,
  };
}

/** Achievement ladders: each step is unlocked once value(stats) reaches it. */
export const ACHIEVEMENTS = [
  { id: 'day', title: 'Best day', unit: 'push-ups in one day', steps: [100, 250, 500, 1000], value: (s) => s.bestDay },
  { id: 'streak', title: 'Streak', unit: 'days in a row', steps: [3, 7, 30, 100, 365], value: (s) => s.longest },
  { id: 'pace', title: 'On-pace days', unit: `days with ${PACE_REPS}+ push-ups`, steps: [1, 10, 30, 100, 200], value: (s) => s.daysHit },
  { id: 'sets', title: 'Sets in a day', unit: 'sets in one day', steps: [5, 10, 20], value: (s) => s.maxSets },
];
export const ACHIEVEMENT_COUNT = ACHIEVEMENTS.reduce((a, x) => a + x.steps.length, 0);

export function unlockedAchievements(s) {
  const out = [];
  for (const a of ACHIEVEMENTS) for (const step of a.steps) if (a.value(s) >= step) out.push({ a, step, key: `${a.id}:${step}` });
  return out;
}
