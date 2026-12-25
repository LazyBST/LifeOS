import type { GoalForecast } from './analytics';
import type { ProjectProgressRow } from '@/lib/types/db';
import type { WProgress } from '@/lib/page/widget-data';

const pctOf = (r: { done_min: number; total_min: number }) => (r.total_min ? Math.round((r.done_min / r.total_min) * 100) : 0);
const hrs = (m: number) => Math.round((m / 60) * 10) / 10;

/** Overall progress of an area, and one bar per goal with its projects beneath. Used by the old area page and the widget. */
export function areaProgress(forecasts: GoalForecast[], projects: ProjectProgressRow[], areaId: string): Pick<WProgress, 'pct' | 'rows'> {
  const mine = forecasts.filter((f) => f.area_id === areaId);
  return {
    pct: pctOf({ done_min: mine.reduce((s, f) => s + f.done_min, 0), total_min: mine.reduce((s, f) => s + f.total_min, 0) }),
    rows: mine.flatMap((g) => [
      { id: g.goal_id, name: g.title, kind: 'goal' as const, pct: pctOf(g), doneH: hrs(g.done_min), totalH: hrs(g.total_min) },
      ...projects.filter((p) => p.goal_id === g.goal_id).map((p) => ({ id: p.project_id, name: `  ${p.title}`, kind: 'project' as const, pct: pctOf(p), doneH: hrs(p.done_min), totalH: hrs(p.total_min) })),
    ]),
  };
}
