'use strict';

// All dates are local calendar dates as 'YYYY-MM-DD' strings.
// Internally we convert them to UTC-midnight Date objects so day arithmetic
// never drifts because of DST.

const DAY_MS = 24 * 60 * 60 * 1000;

function parseDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function fmtDate(dt) {
  return dt.toISOString().slice(0, 10);
}

function addDays(s, n) {
  return fmtDate(new Date(parseDate(s).getTime() + n * DAY_MS));
}

function diffDays(a, b) {
  return Math.round((parseDate(b) - parseDate(a)) / DAY_MS);
}

/** Monday of the week containing date s. */
function weekStart(s) {
  const dow = (parseDate(s).getUTCDay() + 6) % 7; // Mon=0..Sun=6
  return addDays(s, -dow);
}

function isValidDate(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && fmtDate(parseDate(s)) === s;
}

const dow = (s) => (parseDate(s).getUTCDay() + 6) % 7; // Mon=0..Sun=6

/** Daily habits can be limited to certain weekdays (schedule_days, 7 chars Mon..Sun).
 *  Weekly habits are "scheduled" every day (any day counts toward the target). */
function isScheduled(habit, date) {
  if (habit.frequency === 'weekly') return true;
  const mask = habit.schedule_days || '1111111';
  return mask[dow(date)] === '1';
}

function firstDay(habit, doneSet) {
  let earliest = habit.created_at.slice(0, 10);
  for (const d of doneSet) if (d < earliest) earliest = d;
  return earliest;
}

function countInWeek(doneSet, ws) {
  let n = 0;
  for (let i = 0; i < 7; i++) if (doneSet.has(addDays(ws, i))) n++;
  return n;
}

/**
 * Current streak as of `today`.
 * daily:  consecutive completed days ending today (or yesterday if today isn't done yet).
 * weekly: consecutive weeks meeting target, ending with the current week if met,
 *         otherwise ending last week (current week is still in progress).
 */
function computeStreak(habit, doneSet, today) {
  if (habit.frequency === 'weekly') {
    const target = Math.max(1, habit.target_per_week || 1);
    let ws = weekStart(today);
    let streak = 0;
    if (countInWeek(doneSet, ws) >= target) streak++;
    ws = addDays(ws, -7);
    while (countInWeek(doneSet, ws) >= target) {
      streak++;
      ws = addDays(ws, -7);
    }
    return { streak, unit: streak === 1 ? 'week' : 'weeks' };
  }

  // Walk back over scheduled days; unscheduled days neither count nor break the streak.
  // Today only counts once done (it isn't over yet).
  const start = firstDay(habit, doneSet);
  let d = isScheduled(habit, today) && !doneSet.has(today) ? addDays(today, -1) : today;
  let streak = 0;
  while (d >= start) {
    if (isScheduled(habit, d)) {
      if (!doneSet.has(d)) break;
      streak++;
    }
    d = addDays(d, -1);
  }
  return { streak, unit: streak === 1 ? 'day' : 'days' };
}

/** Whether a habit still needs action on `date`. */
function isDue(habit, doneSet, date) {
  if (habit.frequency === 'weekly') {
    const target = Math.max(1, habit.target_per_week || 1);
    return !doneSet.has(date) && countInWeek(doneSet, weekStart(date)) < target;
  }
  return isScheduled(habit, date) && !doneSet.has(date);
}

/**
 * Heatmap: `weeks` columns × 7 rows (Mon..Sun), the last column being the week of `endDate`.
 * Returns array of columns, each an array of 7 cells { date, done, future, beforeStart }.
 */
function buildHeatmap(doneSet, endDate, today, createdDate, weeks = 25, habit = null) {
  const lastWs = weekStart(endDate);
  const firstWs = addDays(lastWs, -7 * (weeks - 1));
  const cols = [];
  for (let w = 0; w < weeks; w++) {
    const ws = addDays(firstWs, w * 7);
    const col = [];
    for (let i = 0; i < 7; i++) {
      const date = addDays(ws, i);
      col.push({
        date,
        done: doneSet.has(date),
        future: date > today,
        beforeStart: date < createdDate,
        off: habit ? !isScheduled(habit, date) : false,
      });
    }
    cols.push(col);
  }
  return cols;
}

/**
 * Score for a single habit: completions / expected occurrences since creation, capped at 1.
 * daily:  expected = days elapsed (inclusive of today).
 * weekly: expected = target × weeks elapsed (current week counted pro-rata by what's possible).
 * Returns null if nothing is expected yet.
 */
function habitScore(habit, doneSet, today) {
  const start = habit.created_at.slice(0, 10);
  if (start > today) return null;
  let earliest = start;
  for (const d of doneSet) if (d < earliest) earliest = d;

  const doneCount = [...doneSet].filter((d) => d >= earliest && d <= today).length;

  if (habit.frequency === 'weekly') {
    const target = Math.max(1, habit.target_per_week || 1);
    const weeks = Math.floor(diffDays(weekStart(earliest), weekStart(today)) / 7);
    // Completed weeks count fully; current week only counts what has been achieved
    // (so an in-progress week never lowers the score).
    let expected = 0;
    let achieved = 0;
    for (let w = 0; w <= weeks; w++) {
      const ws = addDays(weekStart(earliest), w * 7);
      const got = Math.min(target, countInWeek(doneSet, ws));
      if (w === weeks) {
        expected += got;
      } else {
        expected += target;
      }
      achieved += got;
    }
    if (expected === 0) return null;
    return Math.min(1, achieved / expected);
  }

  // Only scheduled days are expected. Today isn't over yet: don't penalise if it's not done.
  let expected = 0;
  let got = 0;
  for (let d = earliest; d <= today; d = addDays(d, 1)) {
    if (!isScheduled(habit, d)) continue;
    if (doneSet.has(d)) { expected++; got++; } else if (d < today) expected++;
  }
  if (expected <= 0) return null;
  return Math.min(1, got / expected);
}

function overallScore(habitsWithSets, today) {
  const scores = habitsWithSets
    .map(({ habit, doneSet }) => habitScore(habit, doneSet, today))
    .filter((s) => s !== null);
  if (scores.length === 0) return null;
  return scores.reduce((a, b) => a + b, 0) / scores.length;
}

/** Ratio of (done) / (applicable habits) for a given date — drives week-strip rings. */
function dayProgress(habitsWithSets, date) {
  let applicable = 0;
  let done = 0;
  for (const { habit, doneSet } of habitsWithSets) {
    if (habit.created_at.slice(0, 10) > date && !doneSet.has(date)) continue;
    if (habit.frequency === 'weekly') {
      const target = Math.max(1, habit.target_per_week || 1);
      const ws = weekStart(date);
      // A weekly habit counts as satisfied on a day if done that day, or the week target was
      // already reached by that day.
      let byDay = 0;
      for (let d = ws; d <= date; d = addDays(d, 1)) if (doneSet.has(d)) byDay++;
      applicable++;
      if (doneSet.has(date) || byDay >= target) done++;
    } else if (isScheduled(habit, date) || doneSet.has(date)) {
      applicable++;
      if (doneSet.has(date)) done++;
    }
  }
  return applicable === 0 ? 0 : done / applicable;
}


/** Longest run ever: consecutive days (daily) or consecutive target-meeting weeks (weekly). */
function computeBestStreak(habit, doneSet, today = null) {
  if (doneSet.size === 0) return 0;
  const dates = [...doneSet].sort();
  if (habit.frequency === 'weekly') {
    const target = Math.max(1, habit.target_per_week || 1);
    let ws = weekStart(dates[0]);
    const last = weekStart(dates[dates.length - 1]);
    let best = 0;
    let run = 0;
    while (ws <= last) {
      if (countInWeek(doneSet, ws) >= target) {
        run++;
        if (run > best) best = run;
      } else {
        run = 0;
      }
      ws = addDays(ws, 7);
    }
    return best;
  }
  // Scan scheduled days; a missed scheduled day resets the run (today never does).
  const end = today && today > dates[dates.length - 1] ? today : dates[dates.length - 1];
  let best = 0;
  let run = 0;
  for (let d = dates[0]; d <= end; d = addDays(d, 1)) {
    if (!isScheduled(habit, d)) continue;
    if (doneSet.has(d)) { run++; if (run > best) best = run; } else if (d !== today) run = 0;
  }
  return best;
}

/** Share of days in the `days`-long window ending on `today` that were completed
 *  (daily), or share of the weekly target achieved over that window (weekly).
 *  Days before the habit started are excluded. Returns null if no days apply. */
function rateInRange(habit, doneSet, today, days) {
  const created = habit.created_at.slice(0, 10);
  let start = addDays(today, -(days - 1));
  let earliest = created;
  for (const d of doneSet) if (d < earliest) earliest = d;
  if (start < earliest) start = earliest;
  if (start > today) return null;
  const span = diffDays(start, today) + 1;
  let done = 0;
  let scheduled = 0;
  for (let d = start; d <= today; d = addDays(d, 1)) {
    if (doneSet.has(d)) done++;
    if (isScheduled(habit, d)) scheduled++;
  }
  if (habit.frequency === 'weekly') {
    const target = Math.max(1, habit.target_per_week || 1);
    const expected = (span / 7) * target;
    return Math.min(1, done / Math.max(1, expected));
  }
  if (scheduled === 0) return null;
  let doneScheduled = 0;
  for (let d = start; d <= today; d = addDays(d, 1)) if (doneSet.has(d) && isScheduled(habit, d)) doneScheduled++;
  return Math.min(1, doneScheduled / scheduled);
}

/** Completion counts per weekday, Mon=0..Sun=6, over dates <= today. */
function byWeekday(doneSet, today) {
  const counts = [0, 0, 0, 0, 0, 0, 0];
  for (const d of doneSet) {
    if (d > today) continue;
    counts[(parseDate(d).getUTCDay() + 6) % 7]++;
  }
  return counts;
}

/** Completions per week for the `weeks` weeks ending with today's week. */
function weeklyCounts(doneSet, today, weeks = 12) {
  const lastWs = weekStart(today);
  const out = [];
  for (let w = weeks - 1; w >= 0; w--) {
    const ws = addDays(lastWs, -7 * w);
    out.push({ weekStart: ws, count: countInWeek(doneSet, ws) });
  }
  return out;
}

const MILESTONES = {
  days: [3, 7, 14, 21, 30, 50, 75, 100, 150, 200, 365, 500],
  weeks: [1, 2, 4, 6, 8, 12, 20, 26, 52, 104],
};

/**
 * Streak achievements: for each milestone, the date it was first reached (or null).
 * Daily habits count scheduled days in a row; weekly habits count weeks that met the target,
 * dated by the check-in that completed the week.
 */
function streakMilestones(habit, doneSet, today) {
  const weekly = habit.frequency === 'weekly';
  const thresholds = weekly ? MILESTONES.weeks : MILESTONES.days;
  const reached = new Map();
  const note = (run, date) => {
    for (const t of thresholds) if (run >= t && !reached.has(t)) reached.set(t, date);
  };
  if (doneSet.size) {
    const start = [...doneSet].sort()[0];
    if (weekly) {
      const target = Math.max(1, habit.target_per_week || 1);
      let run = 0;
      for (let ws = weekStart(start); ws <= weekStart(today); ws = addDays(ws, 7)) {
        let n = 0;
        let metOn = null;
        for (let i = 0; i < 7; i++) {
          const d = addDays(ws, i);
          if (doneSet.has(d) && d <= today) { n++; if (n === target) metOn = d; }
        }
        if (metOn) { run++; note(run, metOn); } else if (ws < weekStart(today)) run = 0;
      }
    } else {
      let run = 0;
      for (let d = start; d <= today; d = addDays(d, 1)) {
        if (!isScheduled(habit, d)) continue;
        if (doneSet.has(d)) { run++; note(run, d); } else if (d !== today) run = 0;
      }
    }
  }
  return thresholds.map((t) => ({ threshold: t, unit: weekly ? 'weeks' : 'days', date: reached.get(t) || null }));
}

module.exports = {
  isScheduled,
  streakMilestones,
  MILESTONES,
  computeBestStreak,
  rateInRange,
  byWeekday,
  weeklyCounts,
  countInWeek,
  parseDate,
  fmtDate,
  addDays,
  diffDays,
  weekStart,
  isValidDate,
  computeStreak,
  isDue,
  buildHeatmap,
  habitScore,
  overallScore,
  dayProgress,
};
