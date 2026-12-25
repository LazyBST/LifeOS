-- LifeOS 0030: focus habits, and one saved order for all habits. Safe to run twice; the undo script is
-- supabase/rollbacks/0030_habit_focus_order_down.sql.
--  * is_focus: the habits that matter most right now (no limit on how many)
--  * sort_order: 1 is the top. Until now the order was four separate lists in ui_state, one per time of day. They are
--    joined here in the order the screen shows them (morning, afternoon, evening, no type), so nothing moves. The old
--    lists stay in ui_state, untouched.

alter table habits add column if not exists is_focus boolean not null default false;
alter table habits add column if not exists sort_order double precision;

with saved as (
  select substr(u.key, length('order:habits-') + 1) as time_of_day, x.id, min(x.pos) as pos
  from ui_state u
  cross join lateral jsonb_array_elements_text(case when jsonb_typeof(u.value) = 'array' then u.value else '[]'::jsonb end) with ordinality as x(id, pos)
  where u.key in ('order:habits-morning', 'order:habits-afternoon', 'order:habits-evening', 'order:habits-any')
  group by 1, 2
), ranked as (
  select h.id, row_number() over (
    order by case h.time_of_day when 'morning' then 1 when 'afternoon' then 2 when 'evening' then 3 else 4 end,
             s.pos nulls last, h.created_at, h.id) as n
  from habits h
  left join saved s on s.time_of_day = h.time_of_day and s.id = h.id::text
)
update habits h set sort_order = r.n from ranked r where r.id = h.id and h.sort_order is null;

-- a habit added without an order (a script, the seed) goes to the end
alter table habits alter column sort_order set default extract(epoch from clock_timestamp());
alter table habits alter column sort_order set not null;
create index if not exists habits_sort_idx on habits (sort_order) where archived_at is null;
