import { describe, expect, it } from 'vitest';
import { forTitles, grand, NO_TASK, owners, totalsByTask, type Seg } from '@/lib/domain/pomodoro-report';

let n = 0;
const seg = (o: Partial<Seg> & Pick<Seg, 'kind' | 'run_id' | 'started_at'>): Seg => ({ id: 's' + ++n, label: null, planned_sec: 1500, actual_sec: 1500, completed: true, ended_at: o.started_at, day: '2026-12-04', ...o });

const segs: Seg[] = [
  seg({ run_id: 'r1', kind: 'work', label: 'Sandbox', started_at: '2026-12-04T05:00:00Z', actual_sec: 1500 }),
  seg({ run_id: 'r1', kind: 'break', label: 'Break', started_at: '2026-12-04T05:25:00Z', actual_sec: 300 }),
  seg({ run_id: 'r1', kind: 'work', label: 'sandbox ', started_at: '2026-12-04T05:30:00Z', actual_sec: 1200, completed: false }),
  seg({ run_id: 'r1', kind: 'break', label: 'Break', started_at: '2026-12-04T05:50:00Z', actual_sec: 600 }),
  seg({ run_id: 'r2', kind: 'work', label: 'Write report', started_at: '2026-12-04T08:00:00Z', actual_sec: 3000 }),
  seg({ run_id: 'r3', kind: 'work', label: 'Focus time', started_at: '2026-12-04T10:00:00Z', actual_sec: 600 }),
  seg({ run_id: 'r3', kind: 'break', label: 'Break', started_at: '2026-12-04T10:10:00Z', actual_sec: 300 }),
  seg({ run_id: 'r4', kind: 'break', label: 'Sandbox', started_at: '2026-12-04T12:00:00Z', actual_sec: 600 }), // a break logged by hand for a task
  seg({ run_id: 'r5', kind: 'break', label: 'Break', started_at: '2026-12-04T13:00:00Z', actual_sec: 300 }), // a lone break
];

describe('reading the focus-session log', () => {
  it('a break belongs to the focus session before it; generic labels and lone breaks belong to no task', () => {
    const o = owners(segs);
    expect([...o.values()]).toEqual(['Sandbox', 'Sandbox', 'Sandbox', 'Sandbox', 'Write report', NO_TASK, NO_TASK, 'Sandbox', NO_TASK]);
  });
  it('totals per task: focus and break minutes, breaks, sessions, finished sessions; names compared ignoring capitals', () => {
    const t = totalsByTask(segs, owners(segs));
    expect(t.find((x) => x.task === 'Sandbox')).toEqual({ task: 'Sandbox', focus_min: 45, break_min: 25, breaks: 3, sessions: 2, completed_sessions: 1 });
    expect(t.find((x) => x.task === 'Write report')).toMatchObject({ focus_min: 50, breaks: 0 });
    expect(t.find((x) => x.task === NO_TASK)).toMatchObject({ focus_min: 10, break_min: 10, breaks: 2 });
    expect(t[0].task).toBe('Write report'); // most focus first
    expect(grand(t)).toEqual({ focus_min: 105, break_min: 35, breaks: 5, sessions: 4 });
  });
  it('picking a task by title keeps its focus sessions and its breaks, never other tasks or generic ones', () => {
    const mine = forTitles(segs, ['SANDBOX']);
    expect(mine).toHaveLength(5);
    expect(forTitles(segs, ['Focus time', 'Break', ''])).toEqual([]); // a generic label is not a task
    expect(forTitles(segs, ['Write report', 'Sandbox'])).toHaveLength(6);
    expect(forTitles(segs, ['nothing'])).toEqual([]);
  });
});
