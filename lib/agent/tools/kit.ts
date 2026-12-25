// Shared helpers for the connector tools: reference lookup that asks instead of guessing, paging, date checks, and the
// "inverse" record every write leaves behind so undo_last / undo_by_id can reverse it without tool-specific code.
import 'server-only';
import { z } from 'zod';
import { resolveRef, type RefType } from '../resolver';
import type { ToolContext, ToolOutcome } from '../types';
import { parseDateIST, istDate } from '@/lib/time';

export const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD, India time');
export const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM, 24-hour, India time');
export const apply = z.boolean().optional().describe('false or missing = preview only, nothing changes. true = do it. Set true only after the user agreed to the preview.');
export const cursor = {
  limit: z.number().int().min(1).max(50).optional().describe('how many to return, default 20, at most 50'),
  offset: z.number().int().min(0).optional().describe('how many to skip; use the next_offset from the previous answer'),
};

/** What it takes to put one thing back. Stored in agent_actions.before as { inverse: Inverse[] }. */
export type Inverse =
  | { op: 'task_patch'; id: string; patch: Record<string, unknown> }
  | { op: 'task_remove'; id: string }
  | { op: 'project_patch'; id: string; patch: Record<string, unknown> }
  | { op: 'goal_patch'; id: string; patch: Record<string, unknown> }
  | { op: 'habit_patch'; id: string; patch: Record<string, unknown> }
  | { op: 'habit_order'; ids: string[] }
  | { op: 'habit_day'; habit_id: string; date: string; value: number | null; note?: string | null }
  | { op: 'habit_day_time'; habit_id: string; day: string; row: Record<string, unknown> | null }
  | { op: 'habit_link'; habit_id: string; type: 'goal' | 'project' | 'task'; entity_id: string; linked: boolean }
  | { op: 'pomodoro_clear'; run_id: string }
  | { op: 'pomodoro_restore'; timer: Record<string, unknown> }
  | { op: 'budget'; category_id: string; amount: number | null }
  | { op: 'event_remove'; id: string }
  | { op: 'event_update'; id: string; input: Record<string, unknown> }
  | { op: 'row_patch'; table: string; id: string; patch: Record<string, unknown> }
  | { op: 'row_remove'; table: string; id: string };

export const inverse = (ops: Inverse[]) => ({ inverse: ops });

type Pick = { id: string; title: string; path?: string };

/** Resolve a reference to one entity, or stop with a short question listing the candidates (with ids). */
export async function pick(type: RefType, ref: string, ctx: ToolContext, label: string = type): Promise<{ id: string; title: string; path?: string } | { stop: ToolOutcome }> {
  const res = await resolveRef(ref, { types: [type], ctx });
  if (res.kind === 'auto') return { id: res.pick.id, title: res.pick.title, path: res.pick.path };
  if (res.kind === 'ask') {
    const options: Pick[] = res.options.slice(0, 5).map((o) => ({ id: o.id, title: o.title, path: o.path }));
    return { stop: { message: `Which ${label}? ${options.map((o, i) => `${i + 1}. ${o.path ?? o.title}`).join('; ')}. Ask the user, then repeat the call with the id.`, data: { choose_one: options } } };
  }
  return { stop: { message: `No ${label} matches "${ref}". Nothing was created automatically.` } };
}

export const isStop = (x: unknown): x is { stop: ToolOutcome } => !!x && typeof x === 'object' && 'stop' in x;

/** A date typed as text ("tomorrow", "friday", "2026-12-05") to YYYY-MM-DD, or null. */
export function toDate(text: string | undefined, ctx: ToolContext): string | null {
  if (!text) return istDate(ctx.now);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  return parseDateIST(text, ctx.now)?.date ?? null;
}

export function paged<T>(rows: T[], limit = 20, offset = 0): { items: T[]; total: number; next_offset: number | null } {
  const items = rows.slice(offset, offset + limit);
  return { items, total: rows.length, next_offset: offset + limit < rows.length ? offset + limit : null };
}

export const bad = (m: string): ToolOutcome => ({ message: m });
