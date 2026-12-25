import { describe, expect, it } from 'vitest';
import { bySortOrder, missedDay, moveToPosition, neverMissTwice, reorderWithin } from '@/lib/domain/habit-focus';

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

describe('was yesterday missed?', () => {
  const day = { date: '2026-12-24', due: true, createdAt: '2026-10-01T00:00:00Z', value: undefined as number | undefined, target: 1 };
  it('yes when it was due and nothing was done, or it was marked missed, or only part of the target was met', () => {
    expect(missedDay(day)).toBe(true);
    expect(missedDay({ ...day, value: -1 })).toBe(true);
    expect(missedDay({ ...day, value: 0 })).toBe(true); // cleared
    expect(missedDay({ ...day, value: 5, target: 20 })).toBe(true);
  });
  it('no when it was done, skipped on purpose, not due, or the habit did not exist yet (India time)', () => {
    expect(missedDay({ ...day, value: 1 })).toBe(false);
    expect(missedDay({ ...day, value: -2 })).toBe(false);
    expect(missedDay({ ...day, due: false })).toBe(false);
    expect(missedDay({ ...day, createdAt: '2026-12-24T19:00:00Z' })).toBe(false); // 00:30 on the 25th in India
    expect(missedDay({ ...day, createdAt: '2026-12-24T17:00:00Z' })).toBe(true); // 22:30 on the 24th
  });
});

describe('never miss twice', () => {
  const o = { focus: true, missedYesterday: true, dueToday: true, doneToday: false, skippedToday: false };
  it('warns only for a focus habit missed yesterday that is due today and not done yet', () => {
    expect(neverMissTwice(o)).toBe(true);
    expect(neverMissTwice({ ...o, focus: false })).toBe(false);
    expect(neverMissTwice({ ...o, missedYesterday: false })).toBe(false);
    expect(neverMissTwice({ ...o, doneToday: true })).toBe(false);
    expect(neverMissTwice({ ...o, dueToday: false })).toBe(false);
    expect(neverMissTwice({ ...o, skippedToday: true })).toBe(false);
  });
});
