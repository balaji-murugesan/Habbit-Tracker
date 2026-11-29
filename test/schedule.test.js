'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../server/stats');

// Weekdays-only habit (Mon..Fri). 2026-11-16 is a Monday.
const wk = { frequency: 'daily', schedule_days: '1111100', target_per_week: 1, created_at: '2026-11-02' };
const set = (...d) => new Set(d);
const range = (from, to, skipWeekend = true) => {
  const out = [];
  for (let d = from; d <= to; d = S.addDays(d, 1)) {
    const dow = (S.parseDate(d).getUTCDay() + 6) % 7;
    if (!skipWeekend || dow < 5) out.push(d);
  }
  return out;
};

test('isScheduled honours weekday mask', () => {
  assert.equal(S.isScheduled(wk, '2026-11-20'), true); // Fri
  assert.equal(S.isScheduled(wk, '2026-11-21'), false); // Sat
  assert.equal(S.isScheduled({ frequency: 'weekly', schedule_days: '0000000' }, '2026-11-21'), true);
});

test('weekends do not break a weekday streak', () => {
  const done = new Set(range('2026-11-09', '2026-11-20')); // two full work weeks
  assert.equal(S.computeStreak(wk, done, '2026-11-22').streak, 10); // Sunday
  assert.equal(S.computeStreak(wk, done, '2026-11-23').streak, 10); // Monday, not done yet
  done.delete('2026-11-18');
  assert.equal(S.computeStreak(wk, done, '2026-11-22').streak, 2);
});

test('not due on unscheduled days; score ignores them', () => {
  assert.equal(S.isDue(wk, set(), '2026-11-21'), false);
  assert.equal(S.isDue(wk, set(), '2026-11-20'), true);
  const h = { ...wk, created_at: '2026-11-16' };
  const done = new Set(range('2026-11-16', '2026-11-20'));
  assert.equal(S.habitScore(h, done, '2026-11-22'), 1);
  assert.equal(S.rateInRange(h, done, '2026-11-22', 7), 1);
});

test('best streak skips unscheduled days', () => {
  const done = new Set([...range('2026-11-02', '2026-11-13'), '2026-11-17']);
  assert.equal(S.computeBestStreak(wk, done, '2026-11-22'), 10);
});

test('heatmap marks unscheduled days as off', () => {
  const h = S.buildHeatmap(set(), '2026-11-22', '2026-11-22', '2026-11-01', 1, wk);
  assert.deepEqual(h[0].map((c) => c.off), [false, false, false, false, false, true, true]);
});

test('streakMilestones dates daily achievements', () => {
  const done = new Set(range('2026-11-02', '2026-11-20'));
  const m = S.streakMilestones(wk, done, '2026-11-22');
  const get = (t) => m.find((x) => x.threshold === t).date;
  assert.equal(get(3), '2026-11-04');
  assert.equal(get(7), '2026-11-10'); // 7th weekday
  assert.equal(get(14), '2026-11-19');
  assert.equal(get(21), null);
});

test('streakMilestones dates weekly achievements by the completing check-in', () => {
  const h = { frequency: 'weekly', target_per_week: 2, created_at: '2026-11-01' };
  const done = set('2026-11-02', '2026-11-04', '2026-11-10', '2026-11-11', '2026-11-17');
  const m = S.streakMilestones(h, done, '2026-11-22');
  assert.equal(m.find((x) => x.threshold === 1).date, '2026-11-04');
  assert.equal(m.find((x) => x.threshold === 2).date, '2026-11-11');
  assert.equal(m.find((x) => x.threshold === 4).date, null);
});

test('detail and attachment endpoints', async () => {
  const { createApp } = require('../server/index');
  const { openDb } = require('../server/db');
  const server = createApp(openDb(':memory:')).listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const j = (r) => r.json();
  const send = (method, url, body) => fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  try {
    const h = await send('POST', '/habits', { name: 'Journal', schedule_days: '1111100', created_at: '2026-11-16' }).then(j);
    assert.equal(h.schedule_days, '1111100');
    for (const d of ['2026-11-16', '2026-11-17', '2026-11-18']) await send('PUT', `/habits/${h.id}/completions/${d}`);
    const png = Buffer.from('iVBORw0KGgo=', 'base64').toString('base64');
    const att = await send('POST', `/habits/${h.id}/attachments/2026-11-18`, { kind: 'photo', mime: 'image/png', data: png }).then(j);
    assert.ok(att.id);
    assert.equal((await send('POST', `/habits/${h.id}/attachments/2026-11-18`, { kind: 'video', mime: 'video/mp4', data: png })).status, 400);
    const det = await fetch(`${base}/habits/${h.id}/detail?today=2026-11-19&date=2026-11-18`).then(j);
    assert.equal(det.currentStreak, 3);
    assert.equal(det.done, true);
    assert.equal(det.attachments.length, 1);
    assert.deepEqual(det.timeline.map((t) => t.type), ['ongoing', 'achievement', 'start']);
    const got = await fetch(`${base}/attachments/${att.id}`).then(j);
    assert.equal(got.data, png);
    assert.equal((await send('DELETE', `/attachments/${att.id}`)).status, 204);
  } finally {
    server.close();
  }
});
