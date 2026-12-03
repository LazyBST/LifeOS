-- Undo for 0029_connector_money.sql. Run by hand, only if you want it gone. Data in these columns/tables is lost.
drop table if exists savings_goals;
drop table if exists expected_income;
alter table accounts drop constraint if exists accounts_kind_check;
alter table accounts drop column if exists kind;
drop index if exists transactions_voided_idx;
alter table transactions drop column if exists void_reason;
alter table transactions drop column if exists voided_at;
alter table transactions drop column if exists area_id;
alter table transactions drop column if exists project_id;
alter table transactions drop column if exists goal_id;
alter table transactions drop column if exists payment_method;
alter table transactions drop column if exists merchant;
