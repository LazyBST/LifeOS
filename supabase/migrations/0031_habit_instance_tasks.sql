-- LifeOS 0031: a task can count for a habit on one day. Safe to run twice; the undo script is
-- supabase/rollbacks/0031_habit_instance_tasks_down.sql. Only adds: no existing row is read or changed.
--  * habit_instance_tasks: which tasks count for which habit on which day. Several tasks may count for the same habit on
--    the same day; a task counts for one habit. (habit_links stays what it is: a habit's standing goals, projects and tasks.)
--  * habit_checkins.source_task_id: the finished task that made this check-in. Empty = made by hand, and then no task may
--    ever change or remove it. There is no other record of "done": streaks read check-ins as before.

create table if not exists habit_instance_tasks (
  habit_id uuid not null references habits(id) on delete cascade,
  date date not null,                                          -- the habit's own day, India time
  task_id uuid not null references tasks(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (habit_id, date, task_id),
  unique (task_id)
);
create index if not exists habit_instance_tasks_date_idx on habit_instance_tasks (date);
alter table habit_instance_tasks enable row level security;
do $$ begin
  create policy owner_all on habit_instance_tasks for all to authenticated using (is_owner()) with check (is_owner());
exception when duplicate_object then null; end $$;

alter table habit_checkins add column if not exists source_task_id uuid references tasks(id) on delete set null;

-- Any later write that does not name a new source task is a change by hand (the app, a Google Task, the assistant), and
-- turns the check-in into a manual one. Enforced here so that no code path can forget it.
create or replace function habit_checkin_by_hand() returns trigger language plpgsql as $$
begin
  if new.source_task_id is not distinct from old.source_task_id then new.source_task_id := null; end if;
  return new;
end $$;
drop trigger if exists habit_checkin_by_hand_bu on habit_checkins;
create trigger habit_checkin_by_hand_bu before update on habit_checkins for each row execute function habit_checkin_by_hand();
