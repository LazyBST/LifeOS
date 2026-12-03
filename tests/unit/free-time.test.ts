import { describe, expect, it } from 'vitest';
import { freeSlots, mergeSpans, planDay, toHHMM, toMin } from '@/lib/domain/free-time';

const h = toMin;
describe('free time', () => {
  it('merges overlapping busy spans and finds the gaps that are long enough', () => {
    expect(mergeSpans([{ start: 60, end: 120 }, { start: 100, end: 180 }, { start: 300, end: 330 }])).toEqual([{ start: 60, end: 180 }, { start: 300, end: 330 }]);
    const slots = freeSlots([{ start: h('10:00'), end: h('11:00') }, { start: h('13:00'), end: h('14:00') }], h('09:00'), h('15:00'), 60);
    expect(slots.map((s) => `${toHHMM(s.start)}-${toHHMM(s.end)}`)).toEqual(['09:00-10:00', '11:00-13:00', '14:00-15:00']);
    expect(freeSlots([{ start: h('10:00'), end: h('10:30') }], h('09:50'), h('11:00'), 30).map((s) => toHHMM(s.start))).toEqual(['10:30']);
  });
});

describe('plan a day', () => {
  const items = ['A', 'B', 'C', 'D'].map((t) => ({ title: t, minutes: 50 }));
  it('fits 50 on / 10 off cycles from the start, with a break after each', () => {
    const { blocks, unplaced } = planDay(items, [], h('11:00'), h('16:30'), 50, 10);
    expect(blocks.map((b) => `${b.kind[0]} ${toHHMM(b.start)}-${toHHMM(b.end)}`)).toEqual(['w 11:00-11:50', 'b 11:50-12:00', 'w 12:00-12:50', 'b 12:50-13:00', 'w 13:00-13:50', 'b 13:50-14:00', 'w 14:00-14:50']);
    expect(unplaced).toEqual([]);
  });
  it('goes around a fixed commitment and restarts the cycle after it', () => {
    const { blocks } = planDay(items, [{ start: h('11:50'), end: h('13:00') }], h('11:00'), h('18:00'), 50, 10);
    expect(blocks.filter((b) => b.kind === 'work').map((b) => toHHMM(b.start))).toEqual(['11:00', '13:00', '14:00', '15:00']);
    expect(blocks.some((b) => b.start < h('13:00') && b.end > h('11:50') && b.start >= h('11:50'))).toBe(false);
  });
  it('reports what does not fit before the end of the day', () => {
    const { unplaced } = planDay(items, [], h('11:00'), h('12:30'), 50, 10);
    expect(unplaced.map((u) => u.title)).toEqual(['B', 'C', 'D']);
  });
});
