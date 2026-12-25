-- Undo for 0030_habit_focus_order.sql. Run by hand, only if you want it gone. The order you have now is first written back
-- to the four lists the older app reads, so habits stay where they are. Which habits were focus habits is lost.
insert into ui_state (key, value, updated_at)
  select 'order:habits-' || time_of_day, jsonb_agg(id::text order by sort_order, created_at, id), now() from habits group by time_of_day
  on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at;
drop index if exists habits_sort_idx;
alter table habits drop column if exists sort_order;
alter table habits drop column if exists is_focus;
