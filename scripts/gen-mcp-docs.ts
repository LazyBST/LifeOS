// Writes docs/mcp-tools.md from the tool registry, so the table can never drift from the code.
// Run:  npx tsx --conditions=react-server scripts/gen-mcp-docs.ts
import { writeFileSync } from 'node:fs';
import { listTools } from '../lib/mcp/server';

type Prop = { type?: string | string[]; description?: string; enum?: unknown[]; anyOf?: { type?: string; enum?: unknown[] }[] };
const kind = (p: Prop): string => (p.enum ? p.enum.map(String).join(' \\| ') : p.anyOf ? p.anyOf.map((a) => (a.enum ? a.enum.join(' \\| ') : a.type)).join(' \\| ') : Array.isArray(p.type) ? p.type.join(' \\| ') : (p.type ?? 'any'));

type Full = Prop & { items?: Prop };
const sample = (k: string, p: Full): unknown => {
  if (p.enum) return p.enum[0];
  if (p.anyOf) return p.anyOf[0].enum ? p.anyOf[0].enum[0] : p.anyOf[0].type === 'number' ? 450 : 'text';
  const t = Array.isArray(p.type) ? p.type[0] : p.type;
  if (t === 'integer' || t === 'number') return /minute|min$/.test(k) ? 60 : 1;
  if (t === 'boolean') return true;
  if (t === 'array') return [sample(k, p.items ?? { type: 'string' })];
  if (/date|from|^to$/.test(k)) return '2026-12-05';
  if (/start|end|time|earliest|latest|after/.test(k)) return '16:00';
  if (/ref$|^ref$|name|title/.test(k)) return 'Deel';
  return 'text';
};
const GROUPS: [string, RegExp][] = [
  ['Reading and search', /^(get|get_today|search|search_all|activity_log|undo_history)$/],
  ['Habits', /^habit_/], ['Tasks', /^task_/], ['Projects', /^project_/], ['Goals', /^goal_/], ['Areas', /^area_/],
  ['Focus sessions (Pomodoro)', /^pomodoro_/], ['Calendar and schedule', /^(calendar_|schedule_|overdue_)/], ['Reminders, journal, top 3', /^(reminder_|journal_|top3_)/],
  ['Money', /^(expense_|income_|category_|account_|transfer_|budget_|recurring_|bills_|spend_|cash_|savings_)/], ['Reviews', /_review$/], ['Undo', /^undo_/],
];
const tools = listTools();
const used = new Set<string>();
let md = `# Life OS connector: every tool\n\nGenerated from the code by \`scripts/gen-mcp-docs.ts\` (${tools.length} tools). Times are India time (IST); dates are \`YYYY-MM-DD\` or plain words like "tomorrow" where a parameter says so; times are \`HH:MM\`. Amounts are rupees with at most two decimals, handled as exact paise. **No tool deletes or restores anything.** Every change is recorded and can be reversed with \`undo_last\` or \`undo_by_id\`. A tool that changes many things at once previews first and only writes when called again with \`apply: true\`.\n\n`;
for (const [title, re] of GROUPS) {
  const rows = tools.filter((t) => !used.has(t.name) && re.test(t.name));
  if (!rows.length) continue;
  md += `## ${title}\n\n`;
  for (const t of rows) {
    used.add(t.name);
    const props = (t.inputSchema.properties ?? {}) as Record<string, Prop>;
    const req = new Set((t.inputSchema.required ?? []) as string[]);
    md += `### \`${t.name}\`${t.annotations.readOnlyHint ? ' (read only)' : ''}\n\n${t.description}\n\n`;
    const keys = Object.keys(props);
    if (keys.length) {
      md += '| Parameter | Type | Required | Meaning |\n|---|---|---|---|\n';
      for (const k of keys) md += `| \`${k}\` | ${kind(props[k])} | ${req.has(k) ? 'yes' : ''} | ${(props[k].description ?? '').replace(/\|/g, '\\|')} |\n`;
      md += '\n';
    } else md += 'No parameters.\n\n';
    const args = Object.fromEntries([...req].map((k) => [k, sample(k, props[k] as Full)]));
    md += `Example: \`${t.name}(${JSON.stringify(args)})\`\n\n`;
  }
}
const rest = tools.filter((t) => !used.has(t.name));
if (rest.length) md += `## Other\n\n${rest.map((t) => `- \`${t.name}\`: ${t.description}`).join('\n')}\n`;
writeFileSync('docs/mcp-tools.md', md);
console.log(`wrote docs/mcp-tools.md with ${tools.length} tools`);
