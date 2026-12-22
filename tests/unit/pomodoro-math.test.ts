import { describe, expect, it } from 'vitest';
import { extendWork, plannedEnd, planDuration, runStart, advance, breakNow, celebrationFor, extendBreak, phaseMs, planConfig, clock, elapsedMs, endInstant, pause, remainingMs, resume, segmentOf, startRun, summariseDay } from '@/lib/domain/pomodoro-math';

const MIN = 60_000;
const cfg = { workMin: 25, breakMin: 5, repeats: 2 };

describe('pomodoro timer', () => {
  it('counts down from timestamps and ignores time spent paused', () => {
    let t = startRun(cfg, 0, 'r', 'Write');
    expect(remainingMs(t, 10 * MIN)).toBe(15 * MIN);
    t = pause(t, 10 * MIN);
    expect(t.pauses).toBe(1);
    expect(remainingMs(t, 40 * MIN)).toBe(15 * MIN); // frozen while paused
    t = resume(t, 40 * MIN);
    expect(remainingMs(t, 45 * MIN)).toBe(10 * MIN);
    expect(endInstant(t)).toBe(55 * MIN);
    expect(elapsedMs(t, 45 * MIN)).toBe(15 * MIN);
  });
  it('goes work, break, work, then stops after the last session without a final break', () => {
    let t = startRun(cfg, 0, 'r', 'a');
    let r = advance(t, endInstant(t), 'b');
    expect(r.segment).toMatchObject({ kind: 'work', planned_sec: 1500, actual_sec: 1500, completed: true });
    expect(r.next).toMatchObject({ phase: 'break', cycle: 1, status: 'running' });
    t = r.next; r = advance(t, endInstant(t), 'c');
    expect(r.next).toMatchObject({ phase: 'work', cycle: 2 });
    t = r.next; r = advance(t, endInstant(t), 'd');
    expect(r.next.status).toBe('done');
  });
  it('repeats forever when no count is given, and skips breaks of zero minutes', () => {
    let t = startRun({ workMin: 10, breakMin: 0, repeats: null }, 0, 'r', 'a');
    for (let i = 1; i <= 5; i++) { const r = advance(t, endInstant(t), 'a'); expect(r.next).toMatchObject({ phase: 'work', cycle: i + 1, status: 'running' }); t = r.next; }
  });
  it('records a skipped phase as not completed, with its pauses', () => {
    let t = startRun(cfg, 0, 'r', 'a');
    t = pause(t, 5 * MIN); t = resume(t, 8 * MIN);
    const s = segmentOf(t, 12 * MIN, false);
    expect(s).toMatchObject({ actual_sec: 9 * 60, paused_sec: 3 * 60, pauses: 1, completed: false });
  });
  it('formats the clock', () => { expect(clock(25 * MIN)).toBe('25:00'); expect(clock(61_001)).toBe('01:02'); expect(clock(-5)).toBe('00:00'); });
  it('shows hours once a timer is an hour or longer', () => { expect(clock(178 * MIN + 29_000)).toBe('2:58:29'); expect(clock(60 * MIN)).toBe('1:00:00'); expect(clock(59 * MIN + 59_001)).toBe('1:00:00'); expect(clock(3599_000)).toBe('59:59'); expect(clock(10 * 3600_000 + 5_000)).toBe('10:00:05'); });
});

describe('day summary', () => {
  it('compares focus time with what the calendar planned', () => {
    const s = summariseDay([
      { kind: 'work', planned_sec: 1500, actual_sec: 1500, paused_sec: 0, pauses: 0, completed: true },
      { kind: 'break', planned_sec: 300, actual_sec: 300, paused_sec: 0, pauses: 0, completed: true },
      { kind: 'work', planned_sec: 1500, actual_sec: 600, paused_sec: 120, pauses: 2, completed: false },
    ], 100);
    expect(s).toMatchObject({ workSessions: 1, workStarted: 2, pauses: 2, pausedSec: 120, workSec: 2100, breakSec: 300, allottedSec: 3300 });
    expect(s.coverage).toBeCloseTo(0.35);
    expect(s.focusShare).toBeCloseTo(2100 / 2400);
    expect(summariseDay([], 0)).toMatchObject({ coverage: null, focusShare: null });
  });
});

describe('celebrations', () => {
  const run = { workMin: 25, breakMin: 5, repeats: null };
  it('gives a short surprise after a session and the big one on the 4th in a row of an open-ended run', () => {
    let t = startRun(run, 0, 'r', 'a');
    const seen: (string | null)[] = [];
    for (let i = 0; i < 4; i++) {
      const w = advance(t, endInstant(t), 'a');
      seen.push(celebrationFor(t, w.next, () => 0));
      const b = advance(w.next, endInstant(w.next), 'a');
      seen.push(celebrationFor(w.next, b.next, () => 0)); // a break never celebrates
      t = b.next;
    }
    expect(seen).toEqual(['sparkle', null, 'sparkle', null, 'sparkle', null, 'mega', null]);
  });
  it('picks the other surprises too', () => {
    const t = startRun(run, 0, 'r', 'a');
    const next = advance(t, endInstant(t), 'a').next;
    const got = new Set([0, 0.25, 0.45, 0.65, 0.85].map((r) => celebrationFor(t, next, () => r)));
    expect([...got].sort()).toEqual(['funny', 'motivate', 'productive', 'rocket', 'sparkle']);
  });
  it('is big exactly when the set you chose is finished, and not before', () => {
    let t = startRun({ workMin: 25, breakMin: 5, repeats: 4 }, 0, 'r', 'a');
    const seen: (string | null)[] = [];
    for (let i = 0; i < 4; i++) {
      const w = advance(t, endInstant(t), 'a');
      seen.push(celebrationFor(t, w.next, () => 0));
      if (w.next.status === 'done') break;
      t = advance(w.next, endInstant(w.next), 'a').next;
    }
    expect(seen).toEqual(['sparkle', 'sparkle', 'sparkle', 'mega']);
  });
  it('can be limited to sparkles or turned off', () => {
    const t = startRun({ workMin: 25, breakMin: 5, repeats: 1 }, 0, 'r', 'a');
    const done = advance(t, endInstant(t), 'a').next;
    expect(celebrationFor(t, done, () => 0.9, 'sparkle')).toBe('sparkle');
    expect(celebrationFor(t, done, () => 0.9, 'off')).toBeNull();
  });
});

describe('mixed sessions and breaks on demand', () => {
  const plan = planConfig([{ workMin: 50, breakMin: 10 }, { workMin: 25, breakMin: 5 }, { workMin: 35, breakMin: 0 }]);
  it('runs each step of the plan in order, then finishes without a last break', () => {
    let t = startRun(plan, 0, 'r', 'a');
    const lens: [string, number][] = [];
    for (let i = 0; i < 10 && t.status !== 'done'; i++) {
      lens.push([t.phase, phaseMs(t) / MIN]);
      t = advance(t, endInstant(t), 'a').next;
    }
    expect(lens).toEqual([['work', 50], ['break', 10], ['work', 25], ['break', 5], ['work', 35]]);
    expect(t.status).toBe('done');
  });
  it('extends the running break by 5/10/15/20 minutes and the next phase starts clean', () => {
    let t = advance(startRun(plan, 0, 'r', 'a'), 50 * MIN, 'a').next;
    t = extendBreak(extendBreak(t, 10), 5);
    expect(phaseMs(t) / MIN).toBe(25);
    expect(extendBreak(t, 7)).toBe(t);
    const w = advance(t, endInstant(t), 'a').next;
    expect(w.phase).toBe('work');
    expect(phaseMs(w) / MIN).toBe(25);
    expect(extendBreak(w, 5)).toBe(w); // only a break can be extended
  });
  it('takes a break right now and returns to the same session with the time that was left', () => {
    const t = startRun(plan, 0, 'r', 'a');
    const r = breakNow(t, 20 * MIN, 10)!;
    expect(r.segment.completed).toBe(false);
    expect(r.segment.actual_sec).toBe(20 * 60);
    expect(r.next.phase).toBe('break');
    expect(phaseMs(r.next) / MIN).toBe(10);
    const back = advance(r.next, endInstant(r.next), 'a').next;
    expect(back.phase).toBe('work');
    expect(back.cycle).toBe(1);
    expect(phaseMs(back) / MIN).toBe(30); // 50 minus the 20 already done
    const after = advance(back, endInstant(back), 'a').next;
    expect(after.phase).toBe('break');
    expect(phaseMs(after) / MIN).toBe(10); // the planned break, not the early one
    expect(breakNow(r.next, 0, 5)).toBeNull();
  });
});

describe('extend focus', () => {
  it('lengthens the running session and the break after it starts later', () => {
    const t = startRun(planConfig([{ workMin: 25, breakMin: 5 }, { workMin: 25, breakMin: 5 }]), 0, 'r', 'x');
    const e = extendWork(extendWork(t, 10), 5);
    expect(phaseMs(e)).toBe(40 * 60_000);
    expect(extendWork(t, 7)).toBe(t);
    const r = advance(e, 40 * 60_000, 'Break');
    expect(r.next.phase).toBe('break');
    expect(phaseMs(r.next)).toBe(5 * 60_000);
    expect(phaseMs(advance(r.next, 45 * 60_000, 'x').next)).toBe(25 * 60_000);
  });
});

describe('the predicted end of a run', () => {
  const H = 3_600_000;
  it('3 sessions of 50 with 10-minute breaks takes 2 h 50 min: no break after the last one', () => {
    expect(planDuration({ workMin: 50, breakMin: 10, repeats: 3 })).toBe(3 * 50 * MIN + 2 * 10 * MIN);
    expect(planDuration({ workMin: 25, breakMin: 5, repeats: 1 })).toBe(25 * MIN);
    expect(planDuration({ workMin: 25, breakMin: 5, repeats: null })).toBeNull(); // until stopped: no end
    expect(planDuration(planConfig([{ workMin: 50, breakMin: 10 }, { workMin: 25, breakMin: 5 }, { workMin: 50, breakMin: 10 }]))).toBe((50 + 10 + 25 + 5 + 50) * MIN);
  });
  it('a running timer counts what is left of this phase and every phase to come', () => {
    const t = startRun({ workMin: 50, breakMin: 10, repeats: 3 }, 0, 'r', 'x');
    expect(plannedEnd(t, 0)).toBe(170 * MIN);
    expect(plannedEnd(t, 20 * MIN)).toBe(170 * MIN); // time passing does not move the end
    const second = advance(t, 50 * MIN, 'Break').next; // now in the break
    expect(plannedEnd(second, 55 * MIN)).toBe(170 * MIN);
  });
  it('extending focus or a break moves the end by exactly that much', () => {
    const t = startRun({ workMin: 50, breakMin: 10, repeats: 3 }, 0, 'r', 'x');
    expect(plannedEnd(extendWork(t, 15), 0)).toBe(185 * MIN);
    const brk = advance(t, 50 * MIN, 'Break').next;
    expect(plannedEnd(extendBreak(brk, 10), 50 * MIN)).toBe(180 * MIN);
  });
  it('an early break pushes the end later by the break, and the focus time left is picked up again', () => {
    const t = startRun({ workMin: 50, breakMin: 10, repeats: 1 }, 0, 'r', 'x');
    const r = breakNow(t, 20 * MIN, 10)!;
    expect(plannedEnd(r.next, 20 * MIN)).toBe(60 * MIN); // 20 worked + 10 break + 30 still to do
  });
  it('a pause moves the end along with the clock, and resuming stops it moving', () => {
    const t = startRun({ workMin: 50, breakMin: 10, repeats: 2 }, 0, 'r', 'x');
    const p = pause(t, 10 * MIN);
    expect(plannedEnd(p, 10 * MIN)).toBe(110 * MIN);
    expect(plannedEnd(p, 25 * MIN)).toBe(125 * MIN); // still paused 15 minutes later
    const r = resume(p, 25 * MIN);
    expect(plannedEnd(r, 40 * MIN)).toBe(125 * MIN);
  });
  it('a run that is done, or a phase that is overdue, behaves sensibly', () => {
    const t = startRun({ workMin: 25, breakMin: 5, repeats: 1 }, 0, 'r', 'x');
    expect(plannedEnd({ ...t, status: 'done' }, 0)).toBeNull();
    expect(plannedEnd(t, 30 * MIN)).toBe(30 * MIN); // past its end: it ends now
    expect(H).toBe(60 * MIN);
  });
  it('remembers when the run began', () => {
    expect(startRun({ workMin: 25, breakMin: 5, repeats: 1 }, 123, 'r', 'x').startedAt).toBe(123);
    const next = advance(startRun({ workMin: 25, breakMin: 5, repeats: 2 }, 123, 'r', 'x'), 25 * MIN, 'Break').next;
    expect(next.startedAt).toBe(123);
  });
});

describe('when a run started', () => {
  it('is exact for a timer that remembers it, and for the first focus session of any timer', () => {
    const t = startRun({ workMin: 25, breakMin: 5, repeats: 3 }, 1000, 'r', 'x');
    expect(runStart(t)).toEqual({ at: 1000, exact: true });
    const old = { ...t, startedAt: undefined, phaseStartedAt: 5000 };
    expect(runStart(old)).toEqual({ at: 5000, exact: true });
  });
  it('is worked out from the sessions before for an older timer that is further along, and says it is an estimate', () => {
    const t = startRun({ workMin: 50, breakMin: 10, repeats: 3 }, 0, 'r', 'x');
    const old = { ...t, startedAt: undefined };
    const third = { ...old, cycle: 3, phaseStartedAt: 120 * MIN }; // two full sessions of 50 + 10 behind it
    expect(runStart(third)).toEqual({ at: 0, exact: false });
    const inBreak = { ...old, cycle: 2, phase: 'break' as const, phaseStartedAt: 110 * MIN };
    expect(runStart(inBreak)).toEqual({ at: 0, exact: false }); // 50+10 before, plus this session's 50 work
  });
});
