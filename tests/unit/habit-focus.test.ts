import { describe, expect, it } from 'vitest';
import { bySortOrder, lastMissed, missedWhen, moveToPosition, neverMissTwice, reorderWithin } from '@/lib/domain/habit-focus';

describe('habit order', () => {
  it('sorts top first; ties go to the older habit, and one without a place goes last', () => {
    const h = (id: string, sort_order: number | null, created_at = '2026-01-01') => ({ id, sort_order, created_at });
    expect([h('c', null), h('b', 2), h('z', 1, '2026-02-01'), h('a', 1, '2026-01-01')].sort(bySortOrder).map((x) => x.id)).toEqual(['a', 'z', 'b', 'c']);
  });
  it('reordering some habits only swaps the places they already held', () => {
    // b, d and e are in the Focus section; e is dragged to its top
    expect(reorderWithin(['a', 'b', 'c', 'd', 'e'], ['e', 'b', 'd'])).toEqual(['a', 'e', 'c', 'b', 'd']);
    expect(reorderWithin(['a', 'b', 'c'], ['c', 'b', 'a'])).toEqual(['c', 'b', 'a']);
  });
  it('ignores unknown and repeated ids and never loses or doubles a habit', () => {
    expect(reorderWithin(['a', 'b', 'c'], ['c', 'gone', 'a', 'c'])).toEqual(['c', 'b', 'a']);
    expect(reorderWithin(['a', 'b'], [])).toEqual(['a', 'b']);
  });
  it('moves one habit to a position, 1 being the top, and the others close up', () => {
    expect(moveToPosition(['a', 'b', 'c', 'd'], 'd', 1)).toEqual(['d', 'a', 'b', 'c']);
    expect(moveToPosition(['a', 'b', 'c', 'd'], 'a', 3)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveToPosition(['a', 'b', 'c'], 'a', 99)).toEqual(['b', 'c', 'a']);
    expect(moveToPosition(['a', 'b'], 'zzz', 1)).toEqual(['a', 'b']);
  });
});

describe('was the last scheduled day missed?', () => {
  const weekly = (...days: number[]) => (d: string) => days.includes(((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7) + 1);
  // Friday 25 December 2026
  const o = { today: '2026-12-25', dueOn: () => true, createdAt: '2026-10-01T00:00:00Z', checkins: {} as Record<string, number>, target: 1 };
  it('for a daily habit that is yesterday: nothing done, marked missed, cleared, or only part of the target', () => {
    expect(lastMissed(o)).toBe('2026-12-24');
    expect(lastMissed({ ...o, checkins: { '2026-12-24': -1 } })).toBe('2026-12-24');
    expect(lastMissed({ ...o, checkins: { '2026-12-24': 0 } })).toBe('2026-12-24');
    expect(lastMissed({ ...o, target: 20, checkins: { '2026-12-24': 5 } })).toBe('2026-12-24');
    expect(lastMissed({ ...o, checkins: { '2026-12-24': 1 } })).toBeNull(); // an older miss no longer matters
    expect(lastMissed({ ...o, checkins: { '2026-12-24': -2 } })).toBeNull(); // skipped on purpose
  });
  it('for other schedules it looks back past the days off', () => {
    const mwf = { ...o, dueOn: weekly(1, 3, 5) };
    expect(lastMissed({ ...mwf, today: '2026-12-23' })).toBe('2026-12-21'); // Wednesday looks back to Monday
    expect(lastMissed({ ...mwf, checkins: { '2026-12-23': 1 } })).toBeNull(); // Friday, Wednesday was done
    expect(lastMissed({ ...mwf, checkins: { '2026-12-23': -2, '2026-12-21': -1 } })).toBeNull(); // Wednesday was skipped
    expect(lastMissed({ ...o, dueOn: weekly(5) })).toBe('2026-12-18'); // once a week: last Friday
  });
  it('doing it on a day off makes up for the miss before it', () => {
    expect(lastMissed({ ...o, dueOn: weekly(1, 3, 5), checkins: { '2026-12-24': 1 } })).toBeNull();
  });
  it('a day before the habit existed is not a miss (India time)', () => {
    expect(lastMissed({ ...o, createdAt: '2026-12-24T19:00:00Z' })).toBeNull(); // 00:30 on the 25th in India
    expect(lastMissed({ ...o, createdAt: '2026-12-24T17:00:00Z' })).toBe('2026-12-24'); // 22:30 on the 24th
    expect(lastMissed({ ...o, dueOn: () => false })).toBeNull();
  });
  it('says when in words', () => {
    expect(missedWhen('2026-12-24', o.today)).toBe('yesterday');
    expect(missedWhen('2026-12-21', o.today)).toBe('on Monday');
  });
});

describe('never miss twice', () => {
  const o = { focus: true, missedOn: '2026-12-21' as string | null, dueToday: true, doneToday: false, skippedToday: false };
  it('warns only for a focus habit missed last time that is due today and not done yet', () => {
    expect(neverMissTwice(o)).toBe(true);
    expect(neverMissTwice({ ...o, focus: false })).toBe(false);
    expect(neverMissTwice({ ...o, missedOn: null })).toBe(false);
    expect(neverMissTwice({ ...o, doneToday: true })).toBe(false);
    expect(neverMissTwice({ ...o, dueToday: false })).toBe(false);
    expect(neverMissTwice({ ...o, skippedToday: true })).toBe(false);
  });
});
