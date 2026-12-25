# Life OS connector: every tool

Generated from the code by `scripts/gen-mcp-docs.ts` (123 tools). Times are India time (IST); dates are `YYYY-MM-DD` or plain words like "tomorrow" where a parameter says so; times are `HH:MM`. Amounts are rupees with at most two decimals, handled as exact paise. **No tool deletes or restores anything.** Every change is recorded and can be reversed with `undo_last` or `undo_by_id`. A tool that changes many things at once previews first and only writes when called again with `apply: true`.

## Reading and search

### `search` (read only)

Trigram search for goals, projects, tasks and habits by name.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `query` | string | yes |  |
| `types` | array |  |  |
| `include_done` | boolean |  |  |
| `limit` | integer |  |  |

Example: `search({"query":"text"})`

### `get` (read only)

Fetch a goal, project or task with its breadcrumb and a summary of its children.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `type` | goal \| project \| task | yes |  |
| `id` | string | yes |  |

Example: `get({"type":"goal","id":"text"})`

### `get_today` (read only)

Overview for right now: overdue tasks, due today, the daily plan, habits due, focus habits (in order, with streaks and never_miss_twice), spend today and journal status.

No parameters.

Example: `get_today({})`

### `search_all` (read only)

Search tasks, goals, projects, habits, calendar events, journal entries and reminders by text, with filters for status, goal, project, area and dates. The older search tool still works for names only.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `query` | string | yes | what to look for |
| `types` | array |  | what to search; default everything |
| `status` | string |  | only goals, projects and tasks with this status |
| `goal_ref` | string |  | only tasks and projects under this goal |
| `project_ref` | string |  | only tasks in this project |
| `area` | string |  | only things in this area (name) |
| `date_from` | string |  | for events, journal and reminders: on or after this day |
| `date_to` | string |  | for events, journal and reminders: on or before this day |
| `include_done` | boolean |  | include finished things |
| `limit` | integer |  | at most this many per kind, default 8 |

Example: `search_all({"query":"text"})`

### `undo_history` (read only)

The last changes made through the assistant, newest first, with an id for each so one can be undone with undo_by_id.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `limit` | integer |  | how many recent changes, default 10 |

Example: `undo_history({})`

### `activity_log` (read only)

What changed over a day or a week: tasks completed, and the changes made through the assistant. For end-of-day reviews.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `from` | string |  | first day, YYYY-MM-DD or words; default today |
| `to` | string |  | last day; default the same as from |
| `limit` | integer |  | how many to return, default 20, at most 50 |
| `offset` | integer |  | how many to skip; use the next_offset from the previous answer |

Example: `activity_log({})`

## Habits

### `habit_create`

Create a habit with an optional cadence (days of week), target and reminder time, as a focus habit if asked, at a position in the order (default: the end).

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `name` | string | yes |  |
| `emoji` | string |  |  |
| `time_of_day` | morning \| afternoon \| evening \| any |  |  |
| `kind` | boolean \| count |  |  |
| `target_value` | number |  |  |
| `unit` | string |  |  |
| `days_of_week` | array |  |  |
| `reminder_time` | string |  |  |
| `area` | string |  |  |
| `goal_ref` | string |  |  |
| `task_ref` | string |  | attach as a sub-habit of this task |
| `is_focus` | boolean |  | true = a focus habit: shown first, starred, with a warning the day after a miss. There is no limit on how many. |
| `sort_order` | integer |  | position in the saved order of all habits, 1 = the top; the others shift to make room. To set several at once use habit_reorder. |

Example: `habit_create({"name":"Deel"})`

### `habit_update`

Update a habit found by name: cadence, target, reminder time, Area/goal link, archive it, make it a focus habit or not, move it to a position in the order, its usual start and end time, or move it between morning, afternoon and evening. A change applies from now on: check-ins and the times of days already gone are not touched. (To change one day only, use habit_reschedule_instance.)

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes |  |
| `name` | string |  |  |
| `emoji` | string |  |  |
| `time_of_day` | morning \| afternoon \| evening \| any |  |  |
| `kind` | boolean \| count |  |  |
| `target_value` | number |  |  |
| `unit` | string |  |  |
| `days_of_week` | array |  |  |
| `reminder_time` | string |  |  |
| `area` | string |  |  |
| `goal_ref` | string |  |  |
| `archived` | boolean |  |  |
| `is_focus` | boolean |  | true = a focus habit: shown first, starred, with a warning the day after a miss. There is no limit on how many. |
| `sort_order` | integer |  | position in the saved order of all habits, 1 = the top; the others shift to make room. To set several at once use habit_reorder. |
| `start_time` | string |  | the habit's usual start time from now on, HH:MM. Days already gone keep the time they had. |
| `end_time` | string |  | the habit's usual end time from now on, HH:MM |
| `clear_times` | boolean |  | true = the habit no longer has a usual start and end time (past days keep theirs) |
| `time_of_day_from_start` | boolean |  | true = also put the habit in morning (before 12:00), afternoon (12:00 to 17:00) or evening (after) according to start_time |

Example: `habit_update({"ref":"Deel"})`

### `habit_checkin`

Check in a habit for today (or a given date) and report the current streak.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes |  |
| `date` | string |  |  |
| `value` | number |  |  |

Example: `habit_checkin({"ref":"Deel"})`

### `habit_status` (read only)

Today's (or a given date's) habit statuses: due, done, current and best streak, is_focus, sort_order, linked_tasks (tasks that count for it that day), and never_miss_twice (a focus habit whose last scheduled day, missed_on, was missed and that is not done yet today).

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `date` | string |  | the day, YYYY-MM-DD or words; default today |
| `time_of_day` | morning \| afternoon \| evening \| any |  | only habits at that time of day |
| `area` | string |  | only habits in this area (by name) |
| `due_only` | boolean |  | only habits due that day |
| `focus_only` | boolean |  | only focus habits, in the saved order (1 at the top) |

Example: `habit_status({})`

### `habit_reorder`

Put habits in a given order, for example the focus habits. The habits named swap places among themselves; all the others stay where they are. To move just one habit, use habit_update with sort_order.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `habits` | array | yes | habit ids or names in the order they should appear, first at the top. Habits you leave out keep their places. |

Example: `habit_reorder({"habits":["text"]})`

### `habit_skip`

Mark one habit as skipped on a day: it does not count as a miss and the streak is kept.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the habit: its id or name |
| `date` | string |  | the day, YYYY-MM-DD or words like "yesterday"; default today. Cannot be in the future. |

Example: `habit_skip({"ref":"Deel"})`

### `habit_miss`

Mark one habit as missed on a day, so it stops showing as pending and the streak ends there.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the habit: its id or name |
| `date` | string |  | the day, YYYY-MM-DD or words like "yesterday"; default today. Cannot be in the future. |

Example: `habit_miss({"ref":"Deel"})`

### `habit_bulk_update`

Set several habits at once for one day, for example "skip all morning habits today". Preview first (default), then call again with apply: true.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `habits` | array |  | habit ids or names; leave out to use the filters instead |
| `time_of_day` | morning \| afternoon \| evening \| any |  | filter: only habits at that time of day |
| `area` | string |  | filter: only habits in this area (by name) |
| `due_only` | boolean |  | filter: only habits due that day. Default true. |
| `action` | done \| skip \| miss \| clear | yes | what to set: done = check in, skip, miss, or clear back to undecided |
| `date` | string |  | the day, YYYY-MM-DD or words like "yesterday"; default today. Cannot be in the future. |
| `apply` | boolean |  | false or missing = preview only, nothing changes. true = do it. Set true only after the user agreed to the preview. |

Example: `habit_bulk_update({"action":"done"})`

### `habit_reschedule_instance`

Move one habit's time on one day to a new start and end, without changing its usual time or any other day.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the habit: its id or name |
| `date` | string | yes | the day whose time changes, YYYY-MM-DD or words |
| `start` | string | yes | new start time that day |
| `end` | string |  | new end time that day; leave out for no end |

Example: `habit_reschedule_instance({"ref":"Deel","date":"2026-12-05","start":"16:00"})`

### `habit_unarchive`

Bring back a habit that was archived.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `name` | string | yes | name (or part of the name) of the archived habit, or its id |

Example: `habit_unarchive({"name":"Deel"})`

### `habit_history` (read only)

How habits went over a date range (at most 120 days): done, missed, skipped and not-decided days, completion rate and streaks. For one habit it also lists each day.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string |  | one habit (id or name); leave out for all active habits |
| `from` | string | yes | first day, YYYY-MM-DD or words like "7 days ago" |
| `to` | string |  | last day; default today |

Example: `habit_history({"from":"2026-12-05"})`

### `habit_link_task`

Make one task count for a habit on one day: finishing the task ticks the habit for that day, and moving the task takes the link along. Several tasks can count for the same habit on the same day. (For a standing link between a habit and a goal, project or task use habit_link.)

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `habit_ref` | string | yes | the habit: its id or name |
| `task_ref` | string | yes | the task: its id or name |
| `date` | string |  | the day it counts for, YYYY-MM-DD or words; default the task's own day. A task without a date gets this day (today if left out). |

Example: `habit_link_task({"habit_ref":"Deel","task_ref":"Deel"})`

### `habit_unlink_task`

Stop a task counting for its habit. The task and the habit both stay. A tick the task made is taken back, unless another finished task counts for the same day; a tick made by hand stays.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `task_ref` | string | yes | the task to unlink: its id or name |

Example: `habit_unlink_task({"task_ref":"Deel"})`

### `habit_link`

Attach a habit to a goal, project or task.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `habit_ref` | string | yes | the habit: its id or name |
| `entity_type` | goal \| project \| task | yes | what to link it to |
| `ref` | string | yes | the goal, project or task: its id or name |

Example: `habit_link({"habit_ref":"Deel","entity_type":"goal","ref":"Deel"})`

### `habit_unlink`

Detach a habit from a goal, project or task (the habit itself stays).

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `habit_ref` | string | yes | the habit: its id or name |
| `entity_type` | goal \| project \| task | yes | what to link it to |
| `ref` | string | yes | the goal, project or task: its id or name |

Example: `habit_unlink({"habit_ref":"Deel","entity_type":"goal","ref":"Deel"})`

## Tasks

### `task_list` (read only)

List tasks by view (today, overdue, week, inbox) optionally scoped to a project, goal or area.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `view` | today \| overdue \| week \| inbox |  |  |
| `project_ref` | string |  |  |
| `goal_ref` | string |  |  |
| `area` | string |  |  |
| `status` | todo \| doing \| review \| done |  |  |
| `priority` | P0 \| P1 \| P2 \| P3 |  |  |
| `limit` | integer |  |  |
| `tag` | string |  | only tasks with this tag |
| `due_from` | string |  | only tasks due on or after this date, YYYY-MM-DD |
| `due_to` | string |  | only tasks due on or before this date, YYYY-MM-DD |
| `no_project` | boolean |  | only tasks that belong to no project |
| `no_goal` | boolean |  | only tasks that belong to no goal |
| `parent_task_ref` | string |  | only the subtasks of this task (id or name) |
| `q` | string |  | only tasks whose title contains this text |
| `sort` | sort_order \| due_date \| priority \| title \| updated_at |  | order of the results; default the app order |
| `offset` | integer |  | how many to skip, to read the next page |

Example: `task_list({})`

### `task_create`

Create a task (or subtask). With no project/goal/parent named, it attaches to whatever page the user is on.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `title` | string | yes |  |
| `project_ref` | string |  |  |
| `goal_ref` | string |  |  |
| `parent_task_ref` | string |  |  |
| `area` | string |  |  |
| `priority` | P0 \| P1 \| P2 \| P3 |  |  |
| `due_date` | string |  |  |
| `due_at` | string |  |  |
| `duration_min` | integer |  |  |
| `estimate_min` | integer |  |  |
| `tags` | array |  |  |
| `notes_md` | string |  |  |
| `remind` | boolean |  |  |

Example: `task_create({"title":"Deel"})`

### `task_update`

Update a task found by id or name: title, linkage, priority, status, dates, effort, tags, or notes.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes |  |
| `title` | string |  |  |
| `project_ref` | string |  |  |
| `goal_ref` | string |  |  |
| `parent_task_ref` | string |  |  |
| `area` | string |  |  |
| `priority` | P0 \| P1 \| P2 \| P3 |  |  |
| `status` | todo \| doing \| review \| done |  |  |
| `due_date` | string |  |  |
| `due_at` | string |  |  |
| `duration_min` | integer |  |  |
| `estimate_min` | integer |  |  |
| `tags` | array |  |  |
| `notes_md` | string |  |  |

Example: `task_update({"ref":"Deel"})`

### `task_complete`

Mark a task done, optionally with a specific completion time.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes |  |
| `completed_at` | string |  |  |
| `complete_parent_if_last` | boolean |  | if this was the last open subtask, also complete its parent task |

Example: `task_complete({"ref":"Deel"})`

### `task_reopen`

Reopen a completed task (sets it back to not started).

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes |  |

Example: `task_reopen({"ref":"Deel"})`

### `task_move`

Move a task to another project, goal or parent task, or detach it to stand alone. Its subtasks move with it.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the task: its id or (part of) its name |
| `project_ref` | string |  | move it into this project (id or name); it follows the project's goal |
| `goal_ref` | string |  | move it directly under this goal, with no project |
| `parent_task_ref` | string |  | make it a subtask of this task |
| `detach` | boolean |  | true = take it out of its project, goal and parent so it stands alone |

Example: `task_move({"ref":"Deel"})`

### `task_schedule`

Set or clear a task's day, start time, end time and length in one call.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the task: its id or (part of) its name |
| `date` | string |  | the day, YYYY-MM-DD or words like "friday"; leave out to keep the task's current day |
| `start` | string |  | start time that day, India time; leave out for a date with no time |
| `end` | string |  | end time; sets the length together with start |
| `duration_min` | integer |  | length in minutes (ignored when end is given) |
| `clear` | boolean |  | true = remove the date, time and length from the task |

Example: `task_schedule({"ref":"Deel"})`

### `task_bulk_update`

Change status, priority, due day or tags on many tasks at once, chosen by name or by a filter (for example every overdue task in a project). Preview first, then apply.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `tasks` | array |  | task ids or names; leave out to select by the filters below |
| `project_ref` | string |  | filter: tasks in this project |
| `goal_ref` | string |  | filter: tasks under this goal |
| `overdue` | boolean |  | filter: only overdue tasks |
| `status` | string |  | filter: only this status, for example todo or doing |
| `tag` | string |  | filter: only tasks with this tag |
| `due_from` | string |  | filter: due on or after |
| `due_to` | string |  | filter: due on or before |
| `q` | string |  | filter: title contains this text |
| `set_status` | string |  | new status, for example todo, doing or done |
| `set_priority` | P0 \| P1 \| P2 \| P3 |  | new priority |
| `set_due_date` | string \| string |  | new due day YYYY-MM-DD, or "none" to clear it |
| `add_tag` | string |  | a tag to add |
| `apply` | boolean |  | false or missing = preview only, nothing changes. true = do it. Set true only after the user agreed to the preview. |

Example: `task_bulk_update({})`

### `task_bulk_complete`

Mark many tasks done at once, chosen by name or by a filter. Preview first, then apply.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `tasks` | array |  | task ids or names; leave out to select by the filters below |
| `project_ref` | string |  | filter: tasks in this project |
| `goal_ref` | string |  | filter: tasks under this goal |
| `overdue` | boolean |  | filter: only overdue tasks |
| `status` | string |  | filter: only this status, for example todo or doing |
| `tag` | string |  | filter: only tasks with this tag |
| `due_from` | string |  | filter: due on or after |
| `due_to` | string |  | filter: due on or before |
| `q` | string |  | filter: title contains this text |
| `apply` | boolean |  | false or missing = preview only, nothing changes. true = do it. Set true only after the user agreed to the preview. |

Example: `task_bulk_complete({})`

### `task_reorder`

Put tasks in a given order (the order they show in a project or on a day).

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `tasks` | array | yes | task ids or names in the order they should appear, first at the top |

Example: `task_reorder({"tasks":["text"]})`

### `task_tree` (read only)

A task with all of its subtasks, as a tree, with how many are done.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the task: its id or (part of) its name |
| `include_done` | boolean |  | also show finished subtasks; default true |

Example: `task_tree({"ref":"Deel"})`

### `task_duplicate`

Copy a task (not started, optionally with its subtasks) next to the original.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the task: its id or (part of) its name |
| `title` | string |  | title of the copy; default "<name> (copy)" |
| `due_date` | string |  | due day for the copy; default none |
| `with_subtasks` | boolean |  | copy the subtasks too |

Example: `task_duplicate({"ref":"Deel"})`

### `task_add_note`

Add text to the end of a task's notes without overwriting what is already there.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the task: its id or (part of) its name |
| `text` | string | yes | text to add at the end of the task's notes; what is there stays |

Example: `task_add_note({"ref":"Deel","text":"text"})`

### `task_get_full` (read only)

One task in full: its details, place in goal and project, subtasks, and a summary of its focus sessions (focus minutes so far against the estimate, number of breaks).

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the task: its id or (part of) its name |

Example: `task_get_full({"ref":"Deel"})`

## Projects

### `project_create`

Create a new project under a goal.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `goal_ref` | string | yes |  |
| `title` | string | yes |  |
| `emoji` | string |  |  |
| `area` | string |  |  |
| `priority` | P0 \| P1 \| P2 \| P3 |  |  |
| `start_date` | string |  |  |
| `target_date` | string |  |  |
| `status` | active \| review \| paused \| done \| dropped |  |  |
| `notes_md` | string |  |  |

Example: `project_create({"goal_ref":"Deel","title":"Deel"})`

### `project_update`

Update a project; changing goal_ref moves the project (and its tasks) to another goal.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes |  |
| `goal_ref` | string |  |  |
| `title` | string |  |  |
| `emoji` | string |  |  |
| `area` | string |  |  |
| `priority` | P0 \| P1 \| P2 \| P3 |  |  |
| `start_date` | string |  |  |
| `target_date` | string |  |  |
| `status` | active \| review \| paused \| done \| dropped |  |  |
| `notes_md` | string |  |  |

Example: `project_update({"ref":"Deel"})`

### `project_list` (read only)

List projects with task counts, progress and overdue counts. Filter by goal, area or status.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `goal_ref` | string |  | only projects under this goal (id or name) |
| `area` | string |  | only projects in this area (name) |
| `status` | string |  | only this status: a status key such as active, paused, done or dropped |
| `q` | string |  | title contains this text |
| `limit` | integer |  | how many to return, default 20, at most 50 |
| `offset` | integer |  | how many to skip; use the next_offset from the previous answer |

Example: `project_list({})`

### `project_get_full` (read only)

One project in full: notes, all its tasks as a tree, progress, the next due task and how many are overdue.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the project: its id or (part of) its name |

Example: `project_get_full({"ref":"Deel"})`

### `project_pause`

Pause a project (it stays, nothing is deleted).

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the project: its id or (part of) its name |

Example: `project_pause({"ref":"Deel"})`

### `project_drop`

Mark a project as dropped (abandoned). It is not deleted; you can delete it by hand in the app.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the project: its id or (part of) its name |

Example: `project_drop({"ref":"Deel"})`

### `project_reopen`

Reopen a project that was done, paused or dropped.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the project: its id or (part of) its name |

Example: `project_reopen({"ref":"Deel"})`

### `project_complete`

Mark a project done, optionally completing all its open tasks. With close_open_tasks it previews first; call again with apply: true.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the project: its id or name |
| `close_open_tasks` | boolean |  | also mark every open task in it done |
| `apply` | boolean |  | false or missing = preview only, nothing changes. true = do it. Set true only after the user agreed to the preview. |

Example: `project_complete({"ref":"Deel"})`

### `project_move`

Move a project under a different goal. Its tasks move with it; says how many.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the project: its id or name |
| `goal_ref` | string | yes | the goal to move it under: its id or name |

Example: `project_move({"ref":"Deel","goal_ref":"Deel"})`

### `project_merge`

Merge a duplicate project into another: all its tasks and its notes move to the target, and the source is left as a dropped project for you to delete by hand. Preview first, then apply.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `source_ref` | string | yes | the duplicate project to empty: id or name |
| `target_ref` | string | yes | the project to keep: id or name |
| `apply` | boolean |  | false or missing = preview only, nothing changes. true = do it. Set true only after the user agreed to the preview. |

Example: `project_merge({"source_ref":"Deel","target_ref":"Deel"})`

## Goals

### `goal_create`

Create a new goal, optionally under an Area, with a priority and dates.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `title` | string | yes |  |
| `emoji` | string |  |  |
| `area` | string |  |  |
| `priority` | P0 \| P1 \| P2 \| P3 |  |  |
| `start_date` | string |  |  |
| `target_date` | string |  |  |
| `status` | active \| review \| paused \| done \| dropped |  |  |
| `notes_md` | string |  |  |

Example: `goal_create({"title":"Deel"})`

### `goal_update`

Update a goal (title, Area, priority, dates, status, or notes) found by id or name.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes |  |
| `title` | string |  |  |
| `emoji` | string |  |  |
| `area` | string |  |  |
| `priority` | P0 \| P1 \| P2 \| P3 |  |  |
| `start_date` | string |  |  |
| `target_date` | string |  |  |
| `status` | active \| review \| paused \| done \| dropped |  |  |
| `notes_md` | string |  |  |

Example: `goal_update({"ref":"Deel"})`

### `goal_list` (read only)

List goals with their number of projects, open tasks and progress.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `area` | string |  | only goals in this area (name) |
| `status` | string |  | only this status: a status key such as active, paused, done or dropped |
| `q` | string |  | title contains this text |
| `limit` | integer |  | how many to return, default 20, at most 50 |
| `offset` | integer |  | how many to skip; use the next_offset from the previous answer |

Example: `goal_list({})`

### `goal_get_full` (read only)

One goal in full: its projects with progress, its own tasks, overall progress and the habits linked to it.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the goal: its id or (part of) its name |

Example: `goal_get_full({"ref":"Deel"})`

### `goal_complete`

Mark a goal as done.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the goal: its id or (part of) its name |

Example: `goal_complete({"ref":"Deel"})`

### `goal_reopen`

Reopen a goal that was done, paused or dropped.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the goal: its id or (part of) its name |

Example: `goal_reopen({"ref":"Deel"})`

### `goal_drop`

Mark a goal as dropped (abandoned). It is not deleted; you can delete it by hand in the app.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the goal: its id or (part of) its name |

Example: `goal_drop({"ref":"Deel"})`

### `goal_link_habit`

Attach a habit to a goal.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `habit_ref` | string | yes | the habit: its id or name |
| `ref` | string | yes | the goal: its id or name |

Example: `goal_link_habit({"habit_ref":"Deel","ref":"Deel"})`

### `goal_unlink_habit`

Detach a habit from a goal (the habit itself stays).

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `habit_ref` | string | yes | the habit: its id or name |
| `ref` | string | yes | the goal: its id or name |

Example: `goal_unlink_habit({"habit_ref":"Deel","ref":"Deel"})`

## Areas

### `area_list` (read only)

All areas of life with how many goals, projects, open tasks and habits each has.

No parameters.

Example: `area_list({})`

### `area_create`

Create a new area of life.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `name` | string | yes | name of the new area |
| `color` | string |  | colour like #22c55e |

Example: `area_create({"name":"Deel"})`

### `area_update`

Rename an area or change its colour.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the area: its name |
| `name` | string |  | new name |
| `color` | string |  | new colour like #22c55e |

Example: `area_update({"ref":"Deel"})`

### `area_overview` (read only)

Everything in one area: its goals, projects, open tasks and habits.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the area: its name |

Example: `area_overview({"ref":"Deel"})`

## Focus sessions (Pomodoro)

### `pomodoro_sessions` (read only)

Focus sessions and breaks over a day or range, each with its task, start and end time, type and minutes, plus totals per task (focus minutes, break minutes, number of breaks). A break counts for the task whose focus session came just before it.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `task` | string |  | only this task (id or name); matched by the task's name |
| `project` | string |  | only the tasks of this project (id or name) |
| `from` | string |  | first day, YYYY-MM-DD or words; default today |
| `to` | string |  | last day; default the same as from (at most 92 days) |
| `kind` | focus \| break |  | list only focus sessions or only breaks (totals still cover both) |
| `limit` | integer |  | how many to return, default 20, at most 50 |
| `offset` | integer |  | how many to skip; use the next_offset from the previous answer |

Example: `pomodoro_sessions({})`

### `pomodoro_start`

Start the shared timer: a focus session (25 minutes by default) on a task. It is refused if a timer is already running. The timer runs for every device; the finished parts are written to history when an app is open, so keep the app open or reopen it.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `task` | string |  | the task to focus on (id or name); leave out for plain "Focus time" |
| `focus_min` | integer |  | length of each focus session in minutes, default 25 |
| `break_min` | integer |  | length of the break after each session, default 5 |
| `sessions` | integer |  | how many focus sessions, default 1 |

Example: `pomodoro_start({})`

### `pomodoro_stop`

Stop the running timer and save what was done so far in the current focus session or break.

No parameters.

Example: `pomodoro_stop({})`

### `pomodoro_log_break`

Log a break that already happened (for example "log a 10-minute break"). It ends now unless you give a start time.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `minutes` | integer | yes | how long the break was, in minutes |
| `task` | string |  | the task it belongs to (id or name); leave out for a plain break |
| `date` | string |  | the day it happened; default today (India time) |
| `start` | string |  | when it started; default: it just ended |

Example: `pomodoro_log_break({"minutes":60})`

## Calendar and schedule

### `schedule_range` (read only)

Everything scheduled over one or more days: tasks (with time, length, status, when they were completed, and counts_for: the habit they count for that day) and calendar events. Use it for a morning briefing, to find free time, and to look back at a pattern (for example query "sleep" over the last 7 days to see when sleep tasks were done). Times are India time.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `from` | string | yes | first day, YYYY-MM-DD (India time) |
| `to` | string |  | last day, inclusive; defaults to `from` |
| `query` | string |  | only items whose title contains this, e.g. "sleep" |

Example: `schedule_range({"from":"2026-12-05"})`

### `schedule_shift`

Move the timed tasks and editable calendar events on one day later or earlier by the same amount, from a given time onwards ("I overslept, push everything after 10:00 back two hours"). Always call it first without apply to get a preview, read the preview to the user, and call again with apply: true only once they agree. Anything that would run past midnight is not moved; it is listed so the user can decide (move to tomorrow, shorten, or drop). Undo with undo_last.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `date` | string | yes | the day to move, YYYY-MM-DD (India time) |
| `after` | string |  | only things starting at or after this time move; default is the whole day |
| `to` | string |  | only things starting before this time move; default is the rest of the day |
| `kinds` | array |  | which kinds to move; default tasks and events. Add habit to move habit times too. |
| `minutes` | integer | yes | how far to move: +120 is two hours later, -30 is half an hour earlier |
| `skip` | array |  | ids (from the preview) to leave where they are |
| `apply` | boolean |  | false or missing = only preview. Set true only after the user has agreed to the preview. |

Example: `schedule_shift({"date":"2026-12-05","minutes":60})`

### `calendar_event_create`

Add an event to your Google Calendar.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `title` | string | yes | event title |
| `date` | string | yes | the day, YYYY-MM-DD or words like "tomorrow" |
| `start` | string |  | start time; leave out (with no end) for an all-day event |
| `end` | string |  | end time; default one hour after start |
| `description` | string |  | notes for the event |
| `location` | string |  | where it is |

Example: `calendar_event_create({"title":"Deel","date":"2026-12-05"})`

### `calendar_event_update`

Change an event you can edit: title, day, times, notes or location.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the event: its id or (part of) its title |
| `title` | string |  | new title |
| `date` | string |  | new day |
| `start` | string |  | new start time |
| `end` | string |  | new end time |
| `description` | string |  | new notes |
| `location` | string |  | new location |

Example: `calendar_event_update({"ref":"Deel"})`

### `schedule_move_item`

Move one task or calendar event to an exact new day and time without touching the rest of the day (for "move my 1 pm task to 4 pm").

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `kind` | task \| event | yes | what to move |
| `ref` | string | yes | the task or event: its id or (part of) its name |
| `date` | string |  | the day to move it to; leave out to keep its day |
| `start` | string | yes | the new start time |
| `end` | string |  | the new end time; leave out to keep its length |

Example: `schedule_move_item({"kind":"task","ref":"Deel","start":"16:00"})`

### `schedule_find_free_time` (read only)

Open slots of at least a given length over a date range, around tasks, events and habit times.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `from` | string | yes | first day |
| `to` | string |  | last day, inclusive; default the same day (at most 14 days) |
| `duration_min` | integer | yes | how long a slot must be, in minutes |
| `earliest` | string |  | do not offer slots before this time; default 07:00 |
| `latest` | string |  | do not offer slots after this time; default 22:00 |

Example: `schedule_find_free_time({"from":"2026-12-05","duration_min":60})`

### `schedule_plan_day`

Propose a layout for part of a day: work items back to back with a break after every work_min, going around what is already scheduled, with habits placed in the breaks. ignore_events lets it plan over calendar events (all, or just some); the preview lists which events the plan overlaps. Events are never changed. Preview first; with apply: true it schedules the tasks (creating new ones) and the habit times.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `date` | string | yes | the day to plan |
| `items` | array | yes | the things to fit in, in the order to do them |
| `start` | string | yes | earliest start, for example 11:00 |
| `end` | string |  | latest finish; default 22:00 |
| `work_min` | integer |  | minutes of work before a break; default 50 |
| `break_min` | integer |  | length of each break; default 10 |
| `habits_in_breaks` | array |  | habits (ids or names) to slot into the breaks, one per break in order |
| `ignore_events` | string \| string \| array |  | calendar events the plan may overlap. "none" (default): events block time. "all": every event is ignored and planned over. A list of event ids or parts of titles ignores only those. Events are never moved, edited or removed. |
| `apply` | boolean |  | false or missing = preview only, nothing changes. true = do it. Set true only after the user agreed to the preview. |

Example: `schedule_plan_day({"date":"2026-12-05","items":["text"],"start":"16:00"})`

### `overdue_reschedule`

Take every overdue task and spread it over the coming days: most important first, only into days with free time. It sets a day, not a time. Preview first, then apply.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `days` | integer |  | spread them over this many days starting today; default 7 |
| `earliest` | string |  | count free time from this time of day; default 09:00 |
| `latest` | string |  | until this time; default 20:00 |
| `max_minutes_per_day` | integer |  | do not load a day with more than this many minutes of moved tasks; default 240 |
| `apply` | boolean |  | false or missing = preview only, nothing changes. true = do it. Set true only after the user agreed to the preview. |

Example: `overdue_reschedule({})`

## Reminders, journal, top 3

### `reminder_create`

Create a reminder for a time, optionally tied to a task and recurring.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `text` | string | yes |  |
| `at` | string | yes |  |
| `task_ref` | string |  |  |
| `recurrence` | daily \| weekdays \| weekly |  |  |

Example: `reminder_create({"text":"text","at":"text"})`

### `reminder_list` (read only)

List reminders, pending ones by default.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `pending` | boolean |  |  |

Example: `reminder_list({})`

### `reminder_cancel`

Cancel a pending reminder, found by id or by matching its text.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `id` | string |  |  |
| `text` | string |  |  |

Example: `reminder_cancel({})`

### `journal_get` (read only)

Read today's (or a given date's) journal entry.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `date` | string |  |  |

Example: `journal_get({})`

### `top3_set`

Set the user's top priorities (up to 3) for today or tomorrow. Replaces that day's list.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `priorities` | array | yes | 1-3 priorities, most important first |
| `day` | today \| tomorrow | yes |  |

Example: `top3_set({"priorities":["text"],"day":"today"})`

### `top3_get` (read only)

Read the user's top priorities (up to 3) for today or tomorrow, and whether each is done. Use for "what are my top three today?".

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `day` | today \| tomorrow | yes |  |

Example: `top3_get({"day":"today"})`

### `top3_toggle`

Tick (or untick) today's top-3 priority at a position 1-3. A priority linked to a task completes that task.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `position` | integer | yes |  |

Example: `top3_toggle({"position":1})`

### `reminder_update`

Change a pending reminder: its text, day, time or repeat.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the reminder: its id or (part of) its text |
| `text` | string |  | new text |
| `date` | string |  | new day, YYYY-MM-DD or words |
| `time` | string |  | new time, India time |
| `repeat` | none \| daily \| weekdays \| weekly |  | how often it repeats; none = once |

Example: `reminder_update({"ref":"Deel"})`

### `reminder_snooze`

Push a pending reminder later by some minutes (default 10), counted from now.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the reminder: its id or (part of) its text |
| `minutes` | integer |  | how long to snooze, default 10 minutes |

Example: `reminder_snooze({"ref":"Deel"})`

### `journal_create_or_update`

Write to a day's journal (adds to the end by default) and optionally set the mood.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `text` | string | yes | what to write |
| `date` | string |  | the day; default today |
| `mood` | integer |  | mood 1 (low) to 5 (great) |
| `mode` | append \| replace |  | append (default) keeps what is there; replace overwrites the day's entry |

Example: `journal_create_or_update({"text":"text"})`

### `journal_list` (read only)

Journal entries over a date range, newest first, with the start of each.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `from` | string | yes | first day, YYYY-MM-DD or words |
| `to` | string |  | last day; default today |
| `limit` | integer |  | how many to return, default 20, at most 50 |
| `offset` | integer |  | how many to skip; use the next_offset from the previous answer |

Example: `journal_list({"from":"2026-12-05"})`

### `top3_clear`

Empty the top-3 list for a day.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `day` | today \| tomorrow |  | which day; default today |

Example: `top3_clear({})`

### `top3_link_task`

Link a top-3 slot to a task, so ticking one completes the other. An empty slot takes the task's title.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `position` | integer | yes | which slot, 1 to 3 |
| `task_ref` | string | yes | the task to link: its id or name |
| `day` | today \| tomorrow |  | which day; default today |

Example: `top3_link_task({"position":1,"task_ref":"Deel"})`

## Money

### `expense_create`

Record an expense. Say an amount, or give quick text like "spent 450 on lunch". It also checks in the "Track Wallet and Expenses" habit for that day.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `amount` | string \| number |  | amount paid, in rupees, at most 2 decimals, for example 450 or "1,200.50" |
| `text` | string |  | quick entry instead of amount, for example "spent 450 on lunch" |
| `description` | string |  | what it was for |
| `category` | string |  | category name; guessed from the description if left out |
| `date` | string |  | the day, YYYY-MM-DD or words like "yesterday"; default today |
| `account` | string |  | account name; the default account if left out |
| `my_share` | string \| number |  | your own part when the bill was split, in rupees, at most 2 decimals, for example 450 or "1,200.50" |
| `counterparty` | string |  | who else was involved when it was split |
| `merchant` | string |  | who was paid, for example Zomato |
| `payment_method` | upi \| card \| cash \| netbanking \| wallet \| other |  | how it was paid |
| `tags` | array |  | tags, for example Necessity or Luxury |
| `goal_ref` | string |  | link it to a goal (id or name) |
| `project_ref` | string |  | link it to a project (id or name) |
| `area` | string |  | link it to an area (name) |

Example: `expense_create({})`

### `expense_none_today`

Confirm that nothing was spent on a day (default today). It checks in the "Track Wallet and Expenses" habit.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `date` | string |  | the day, YYYY-MM-DD or words like "yesterday"; default today |

Example: `expense_none_today({})`

### `expense_list` (read only)

Expenses over a date range with filters, newest first, with the total (your share when split).

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `from` | string |  | first day, YYYY-MM-DD or words; default the start of this month |
| `to` | string |  | last day; default today |
| `category` | string |  | only this category |
| `account` | string |  | only this account |
| `tag` | string |  | only this tag |
| `q` | string |  | description or merchant contains this text |
| `min` | string \| number |  | smallest amount, in rupees, at most 2 decimals, for example 450 or "1,200.50" |
| `max` | string \| number |  | largest amount, in rupees, at most 2 decimals, for example 450 or "1,200.50" |
| `include_void` | boolean |  | also show voided entries (marked as such) |
| `limit` | integer |  | how many to return, default 20, at most 50 |
| `offset` | integer |  | how many to skip; use the next_offset from the previous answer |

Example: `expense_list({})`

### `expense_update`

Correct an expense: amount, description, category, day, account, merchant, payment method, tags, links.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the expense: its id or (part of) its description |
| `my_share` | string \| number |  | your share, in rupees, at most 2 decimals, for example 450 or "1,200.50" |
| `note` | string |  | a note |
| `amount` | string \| number |  | new amount, in rupees, at most 2 decimals, for example 450 or "1,200.50" |
| `description` | string |  | new description |
| `category` | string |  | new category name |
| `date` | string |  | new day |
| `account` | string |  | new account name |
| `merchant` | string |  | who was paid, for example Zomato |
| `payment_method` | upi \| card \| cash \| netbanking \| wallet \| other |  | how it was paid |
| `tags` | array |  | tags, for example Necessity or Luxury |
| `goal_ref` | string |  | link it to a goal (id or name) |
| `project_ref` | string |  | link it to a project (id or name) |
| `area` | string |  | link it to an area (name) |

Example: `expense_update({"ref":"Deel"})`

### `expense_void`

Mark a wrong expense as void: it drops out of balances and totals but stays in history (expense_list/income_list with include_void). It is not deleted.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the entry: its id or (part of) its description |
| `reason` | string |  | why it is void, for example "entered twice" |

Example: `expense_void({"ref":"Deel"})`

### `income_create`

Record income you received, or money you are still owed (pending) with an expected day and TDS.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `amount` | string \| number | yes | amount (the gross amount when pending with TDS), in rupees, at most 2 decimals, for example 450 or "1,200.50" |
| `source` | string | yes | who it is from, for example Deel |
| `description` | string |  | what it was for |
| `status` | received \| pending |  | received (default) adds it to your balance now; pending only records that you are owed it |
| `date` | string |  | received: the day it arrived. pending: the day it is expected |
| `account` | string |  | account it lands in; the default account if left out |
| `category` | string |  | category, for example Salary |
| `tds_deducted` | boolean |  | tax (TDS) is or will be deducted from it |
| `tds_amount` | string \| number |  | the TDS amount, in rupees, at most 2 decimals, for example 450 or "1,200.50" |
| `recurring` | boolean |  | it comes regularly (use recurring_create for the schedule itself) |
| `goal_ref` | string |  | link it to a goal (id or name) |
| `note` | string |  | a note |

Example: `income_create({"amount":"text","source":"text"})`

### `income_list` (read only)

Income over a date range. With status pending it lists what you are still owed, with expected days and TDS, and the total.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `status` | received \| pending \| all |  | received (default), pending (still owed to you) or all |
| `from` | string |  | first day, YYYY-MM-DD or words; default the start of this month |
| `to` | string |  | last day; default today |
| `category` | string |  | only this category |
| `account` | string |  | only this account |
| `tag` | string |  | only this tag |
| `q` | string |  | description or merchant contains this text |
| `min` | string \| number |  | smallest amount, in rupees, at most 2 decimals, for example 450 or "1,200.50" |
| `max` | string \| number |  | largest amount, in rupees, at most 2 decimals, for example 450 or "1,200.50" |
| `include_void` | boolean |  | also show voided entries (marked as such) |
| `limit` | integer |  | how many to return, default 20, at most 50 |
| `offset` | integer |  | how many to skip; use the next_offset from the previous answer |

Example: `income_list({})`

### `income_update`

Correct an income entry, or a pending one (expected day, amount, TDS).

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the income: its id or (part of) its description or source; for pending income its source |
| `amount` | string \| number |  | new amount, in rupees, at most 2 decimals, for example 450 or "1,200.50" |
| `description` | string |  | new description |
| `category` | string |  | new category |
| `date` | string |  | new day (for pending: the expected day) |
| `account` | string |  | new account |
| `tds_amount` | string \| number |  | new TDS amount (pending income only), in rupees, at most 2 decimals, for example 450 or "1,200.50" |
| `tds_deducted` | boolean |  | TDS applies (pending income only) |
| `note` | string |  | a note |
| `goal_ref` | string |  | link it to a goal |

Example: `income_update({"ref":"Deel"})`

### `income_mark_received`

Mark pending income as received: it becomes real income in an account and leaves the "owed to you" list.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the pending income: its id or (part of) its source |
| `amount` | string \| number |  | what actually arrived; default the expected amount minus TDS, in rupees, at most 2 decimals, for example 450 or "1,200.50" |
| `date` | string |  | the day, YYYY-MM-DD or words like "yesterday"; default today |
| `account` | string |  | account it landed in; default the one on the pending entry or the default account |

Example: `income_mark_received({"ref":"Deel"})`

### `income_void`

Mark a wrong income entry as void: it drops out of balances and totals but stays in history (expense_list/income_list with include_void). It is not deleted.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the entry: its id or (part of) its description |
| `reason` | string |  | why it is void, for example "entered twice" |

Example: `income_void({"ref":"Deel"})`

### `income_void_pending`

Mark pending income as void (for example it will never be paid). It is not deleted.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the entry: its id or (part of) its description |
| `reason` | string |  | why it is void, for example "entered twice" |

Example: `income_void_pending({"ref":"Deel"})`

### `category_list` (read only)

All expense categories.

No parameters.

Example: `category_list({})`

### `category_create`

Create a new category.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `name` | string | yes | name of the new category |

Example: `category_create({"name":"Deel"})`

### `category_update`

Rename a category. Everything in it keeps its entries.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the category to rename |
| `name` | string | yes | the new name |

Example: `category_update({"ref":"Deel","name":"Deel"})`

### `account_list` (read only)

Your wallets, banks and cards with their current balances.

No parameters.

Example: `account_list({})`

### `account_create`

Add a wallet, bank account or card by name (last four digits at most).

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `name` | string | yes | account name, for example HDFC or GPay |
| `kind` | wallet \| bank \| card \| other |  | what it is; default bank |
| `last4` | string |  | the last four digits at most, for example 4521. Never a full number. |
| `opening_balance` | string \| number |  | balance it starts with, in rupees, at most 2 decimals, for example 450 or "1,200.50" |
| `is_default` | boolean |  | use it when no account is named |

Example: `account_create({"name":"Deel"})`

### `account_update`

Rename an account or change its kind, last four digits, default flag, or archive it (never deleted).

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the account: its name |
| `name` | string |  | new name |
| `kind` | wallet \| bank \| card \| other |  | what it is |
| `last4` | string |  | the last four digits at most, for example 4521. Never a full number. |
| `archived` | boolean |  | true hides the account from lists; false brings it back |
| `is_default` | boolean |  | make it the default account |

Example: `account_update({"ref":"Deel"})`

### `transfer_create`

Move money between two of your own accounts. It is not counted as spending or income.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `amount` | string \| number | yes | amount moved, in rupees, at most 2 decimals, for example 450 or "1,200.50" |
| `from` | string | yes | the account it leaves (name) |
| `to` | string | yes | the account it goes to (name) |
| `date` | string |  | the day, YYYY-MM-DD or words like "yesterday"; default today |
| `note` | string |  | what it was for |

Example: `transfer_create({"amount":"text","from":"2026-12-05","to":"2026-12-05"})`

### `transfer_list` (read only)

Transfers between your accounts over a date range.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `from` | string |  | first day, YYYY-MM-DD or words; default the start of this month |
| `to` | string |  | last day; default today |
| `category` | string |  | only this category |
| `account` | string |  | only this account |
| `tag` | string |  | only this tag |
| `q` | string |  | description or merchant contains this text |
| `min` | string \| number |  | smallest amount, in rupees, at most 2 decimals, for example 450 or "1,200.50" |
| `max` | string \| number |  | largest amount, in rupees, at most 2 decimals, for example 450 or "1,200.50" |
| `include_void` | boolean |  | also show voided entries (marked as such) |
| `limit` | integer |  | how many to return, default 20, at most 50 |
| `offset` | integer |  | how many to skip; use the next_offset from the previous answer |

Example: `transfer_list({})`

### `budget_set`

Set the monthly budget for one category.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `category` | string | yes | the category |
| `monthly_amount` | string \| number | yes | the budget for each month, in rupees, at most 2 decimals, for example 450 or "1,200.50" |

Example: `budget_set({"category":"text","monthly_amount":"text"})`

### `budget_status` (read only)

Each budgeted category for a month: spent, left, percent used, and a warning when near (80%) or over.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `month` | string |  | the month, YYYY-MM; default this month |

Example: `budget_status({})`

### `recurring_create`

Add a recurring payment or subscription (or recurring income).

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `name` | string | yes | what it is, for example Netflix or Rent |
| `amount` | string \| number | yes | amount each time, in rupees, at most 2 decimals, for example 450 or "1,200.50" |
| `kind` | expense \| income |  | expense (default) or income |
| `frequency` | once \| weekly \| biweekly \| monthly \| quarterly \| yearly |  | how often; default monthly |
| `next_due` | string | yes | the next day it falls on |
| `end_date` | string |  | the last day it can fall on |
| `category` | string |  | category |
| `account` | string |  | account |
| `note` | string |  | a note |

Example: `recurring_create({"name":"Deel","amount":"text","next_due":"text"})`

### `recurring_update`

Change a recurring payment: name, amount, frequency, next day, end day, category, account.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the recurring payment: its name |
| `name` | string |  | new name |
| `amount` | string \| number |  | new amount, in rupees, at most 2 decimals, for example 450 or "1,200.50" |
| `frequency` | once \| weekly \| biweekly \| monthly \| quarterly \| yearly |  | new frequency |
| `next_due` | string |  | new next day |
| `end_date` | string |  | new last day |
| `category` | string |  | new category |
| `account` | string |  | new account |
| `note` | string |  | new note |

Example: `recurring_update({"ref":"Deel"})`

### `recurring_pause`

Pause a recurring payment (it keeps its details and stops showing as upcoming), or resume it.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the recurring payment: its name |
| `paused` | boolean |  | true (default) pauses it; false resumes it |

Example: `recurring_pause({"ref":"Deel"})`

### `recurring_list` (read only)

Recurring payments and subscriptions with amounts, how often and the next day, and what they add up to per month.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `include_paused` | boolean |  | also show paused ones |

Example: `recurring_list({})`

### `bills_upcoming` (read only)

Payments due in the next 7 or 30 days (overdue ones included), and what leaves your account.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `days` | number \| number |  | look ahead 7 or 30 days; default 7 |

Example: `bills_upcoming({})`

### `spend_summary` (read only)

What you spent (your share) over a day, week, month or any range, split by category, account or tag, compared with the period before. Transfers and income are not spending.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `period` | day \| week \| month |  | a whole day, week (Mon-Sun) or month containing `date`; or give from and to instead |
| `date` | string |  | a day in that period; default today |
| `from` | string |  | first day of a custom range |
| `to` | string |  | last day of a custom range |
| `group_by` | category \| account \| tag \| none |  | how to split it; default category |
| `compare` | boolean |  | compare with the period just before (default true) |

Example: `spend_summary({})`

### `cash_flow_report` (read only)

Money in, money out and the net over a range, with the pending income still owed to you. Transfers between your accounts are shown separately and are not income or spending.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `from` | string |  | first day; default the start of this month |
| `to` | string |  | last day; default today |
| `compare` | boolean |  | compare with the period before (default true) |

Example: `cash_flow_report({})`

### `savings_goal_create`

Start a savings goal with a target amount and date.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `name` | string | yes | what you are saving for |
| `target_amount` | string \| number | yes | how much you want to reach, in rupees, at most 2 decimals, for example 450 or "1,200.50" |
| `target_date` | string |  | by when |
| `saved_amount` | string \| number |  | what you already have, in rupees, at most 2 decimals, for example 450 or "1,200.50" |
| `goal_ref` | string |  | link it to a goal (id or name) |

Example: `savings_goal_create({"name":"Deel","target_amount":"text"})`

### `savings_goal_add`

Add money you have put aside to a savings goal and show the progress.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the savings goal: its name |
| `amount` | string \| number | yes | amount put aside now (use a minus sign to take some out is not allowed; use savings_goal_update), in rupees, at most 2 decimals, for example 450 or "1,200.50" |

Example: `savings_goal_add({"ref":"Deel","amount":"text"})`

### `savings_goal_update`

Change a savings goal: name, target, amount saved, date, link, or mark it done or dropped.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `ref` | string | yes | the savings goal: its name |
| `name` | string |  | new name |
| `target_amount` | string \| number |  | new target, in rupees, at most 2 decimals, for example 450 or "1,200.50" |
| `saved_amount` | string \| number |  | set what you have saved so far, in rupees, at most 2 decimals, for example 450 or "1,200.50" |
| `target_date` | string |  | new target day |
| `goal_ref` | string |  | link it to a goal |
| `status` | active \| done \| dropped |  | active, done or dropped (never deleted) |

Example: `savings_goal_update({"ref":"Deel"})`

### `savings_goal_list` (read only)

Savings goals with target, saved so far, progress and what is needed per month.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `include_done` | boolean |  | also show finished goals |

Example: `savings_goal_list({})`

## Reviews

### `daily_review` (read only)

End-of-day review: tasks done, still overdue, habits done / missed / skipped / pending, top 3, and the money side (spent today, budget left, bills coming, income received).

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `date` | string |  | the day to review; default today |

Example: `daily_review({})`

### `weekly_review` (read only)

Weekly review: tasks completed and overdue, how each habit went with streaks, goal progress, and the money side (spent this week vs last, income received, budget left, bills coming).

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `date` | string |  | any day in the week to review (Monday to Sunday); default this week |

Example: `weekly_review({})`

## Undo

### `undo_last`

Reverts the most recent action(s) the agent took, using the audit trail.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `count` | integer |  |  |

Example: `undo_last({})`

### `undo_by_id`

Undo one specific change from undo_history, even if newer changes exist.

| Parameter | Type | Required | Meaning |
|---|---|---|---|
| `id` | integer | yes | the id from undo_history |

Example: `undo_by_id({"id":1})`

## Other

- `book_add`: Add a book to the shelf (status to_read by default), optionally with its author, page count, Area, a finish-by date, and a goal or project it serves.
- `book_update`: Change a book: status (to_read, reading, finished, dropped), rating 1-5, page count, current page, finish-by date, author, title or Area. Finishing fills the pages and stamps the date.
- `book_log_reading`: Log pages read today (or on a date) for a book. Moves the bookmark, starts a to-read book, and finishes it at the last page.
- `book_list`: List books, optionally by status or Area. Use for "what am I reading" or "what is on my shelf".
