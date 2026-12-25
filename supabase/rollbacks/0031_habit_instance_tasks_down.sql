-- Undo for 0031_habit_instance_tasks.sql. Run by hand, only if you want it gone. Every check-in stays, including those made
-- by finishing a task; which task counted for which habit is lost.
drop trigger if exists habit_checkin_by_hand_bu on habit_checkins;
drop function if exists habit_checkin_by_hand();
alter table habit_checkins drop column if exists source_task_id;
drop table if exists habit_instance_tasks;
