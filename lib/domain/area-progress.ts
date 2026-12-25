import type { GoalForecast } from './analytics';
import type { ProjectProgressRow } from '@/lib/types/db';
import type { WProgress } from '@/lib/page/widget-data';

const pctOf = (r: { done_min: number; total_min: number }) => (r.total_min ? Math.round((r.done_min / r.total_min) * 100) : 0);
const hrs = (m: number) => Math.round((m / 60) * 10) / 10;

type Rows = WProgress['rows'];
const projectRow = (p: ProjectProgressRow, indent = ''): Rows[number] => ({ id: p.project_id, name: `${indent}${p.title}`, kind: 'project', pct: pctOf(p), doneH: hrs(p.done_min), totalH: hrs(p.total_min) });
/** Overall progress of an area (or, with null, of every goal given), and one bar per goal with its projects beneath. */
export function areaProgress(forecasts: GoalForecast[], projects: ProjectProgressRow[], areaId: string | null): Pick<WProgress, 'pct' | 'rows'> & { projects: Rows } {
  const mine = areaId === null ? forecasts : forecasts.filter((f) => f.area_id === areaId);
  return {
    pct: pctOf({ done_min: mine.reduce((s, f) => s + f.done_min, 0), total_min: mine.reduce((s, f) => s + f.total_min, 0) }),
    rows: mine.flatMap((g) => [
      { id: g.goal_id, name: g.title, kind: 'goal' as const, pct: pctOf(g), doneH: hrs(g.done_min), totalH: hrs(g.total_min) },
      ...projects.filter((p) => p.goal_id === g.goal_id).map((p) => projectRow(p, '  ')),
    ]),
    projects: projects.map((p) => projectRow(p)),
  };
}
