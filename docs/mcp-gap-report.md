# Life OS connector: audit, what was added, what was skipped

## Before this work
The connector exposed 26 tools: reading and search, create and update for goals, projects, tasks, habits, reminders, the top 3, a day shift, and undo. There was no way to skip or miss a habit, move one item to an exact time, edit an event, bulk-edit, see progress rollups, or touch money at all, and `task_delete` was exposed.

## Added (120 tools in total, see [mcp-tools.md](mcp-tools.md))
- **Habits:** skip, miss, bulk update, move one occurrence, history with streaks, unarchive, filters on `habit_status`.
- **Tasks:** move/detach, schedule in one call, bulk update and complete (preview first), reorder, subtree view, duplicate, add a note, richer `task_list` (tag, date range, no project/goal, parent, text, sort, paging), complete the parent with its last subtask.
- **Projects and goals:** lists with progress, full views, pause/drop/complete/reopen (never delete), move, merge, habit links.
- **Areas:** list, create, rename/recolour, overview.
- **Calendar and schedule:** create and edit events, move one item to an exact time, free time, plan a day with work/break cycles, `schedule_shift` with a time window, kinds and habits.
- **Reminders, journal, top 3:** edit and snooze reminders, write and list the journal, clear the top 3, link a slot to a task.
- **Search and history:** `search_all` across tasks, goals, projects, habits, events, journal and reminders with filters; undo history, undo by id, activity log.
- **Reviews:** `daily_review`, `weekly_review` with spent, budget left, bills coming and income received; `overdue_reschedule`.
- **Money:** expenses (quick entry), income (received and pending with TDS), void, categories, accounts (last four digits only), transfers, monthly category budgets with warnings, recurring payments and subscriptions, upcoming bills, spending summaries with comparison, cash flow, savings goals, and the "Track Wallet and Expenses" habit check-in.
- **Books:** list, add, update, log reading.
- **Safety:** `task_delete` removed; no delete or restore tool exists (a test enforces it); every write records how to put it back; a limit of 90 calls a minute; the key is checked in constant time.

## Focus sessions (added later)
`pomodoro_sessions`, `task_get_full`, `pomodoro_start`, `pomodoro_stop`, `pomodoro_log_break`. Sessions are stored with a text label only (no task id), so they are matched to a task **by name**. That is approximate: a renamed task loses its older sessions, and two tasks with the same name are counted together (the tools say so). A starting timer is only recorded in history when an app is open to observe each phase ending; stopping it from the connector saves the current part straight away. Smallest change that would make this exact: a nullable `task_id` on `pomodoro_segments`, set by the timer when it starts from a task.

## Needs a database change (migration 0029, reversible)
[supabase/migrations/0029_connector_money.sql](../supabase/migrations/0029_connector_money.sql) adds: merchant, payment method, goal/project/area links and void fields on transactions; an account kind; a table for expected (pending) income; a table for savings goals. The undo script is [supabase/rollbacks/0029_connector_money_down.sql](../supabase/rollbacks/0029_connector_money_down.sql). Until it is run, the money tools that need these still work for the basics and say "run migration 0029" where they cannot.

## Skipped, and why
| Item | Why | Smallest change to unblock |
|---|---|---|
| Recurring task rules (daily, weekly, custom) | Tasks have no recurrence in the schema, and something has to create the next one on a schedule | A `task_recurrences` table plus a step in the existing tick job that creates the next task |
| `goal_reorder` and parent goals | Goals have no sort order or parent column | `goals.sort_order` and `goals.parent_goal_id` |
| A single overall monthly budget | `budgets` is keyed by category | Make `category_id` nullable with a separate unique row for "overall" |
| Un-void and restore tools | You asked that nothing can be restored; undo is the only way back | none |
| Notes tools, journal overwrite of old days | Left out of scope | none |

## Open questions
1. **Undo of a create removes the thing.** `undo_last` on a created task or expense soft-deletes it (a hidden marker, the row stays). That is the one place the assistant can make something disappear. Keep it, or make undo of a create only mark it as dropped or void?
2. **Voided entries are hidden in the app.** A void sets the deleted marker so totals and balances ignore it, so the Transactions page does not list it; only `expense_list` with `include_void` shows it. Do you want a "show voided" switch in the app?
3. **Budgets are per category only** (see above). Do you want an overall budget?
4. **Overdue spreading sets a day, not a time.** Is that right, or should it also pick a time slot?
5. **Rate limit** is per server instance (serverless instances are not shared), so it is a brake, not a guarantee.
