-- LifeOS 0029: what the Claude connector needs for money. Safe to run twice; the undo script is
-- supabase/rollbacks/0029_connector_money_down.sql (it only drops what this file added).
--  * transactions: merchant, payment method, links to a goal / project / area, and "void" (a wrong entry is voided:
--    it drops out of every total because deleted_at is set too, but stays in the table with voided_at and a reason)
--  * accounts: what kind of account it is (wallet, bank, card)
--  * expected_income: money you are owed but has not arrived (pending), with TDS; marking it received creates the income
--  * savings_goals: a target amount and date with progress

alter table transactions add column if not exists merchant text;
alter table transactions add column if not exists payment_method text;
alter table transactions add column if not exists goal_id uuid references goals(id) on delete set null;
alter table transactions add column if not exists project_id uuid references projects(id) on delete set null;
alter table transactions add column if not exists area_id uuid references areas(id) on delete set null;
alter table transactions add column if not exists voided_at timestamptz;
alter table transactions add column if not exists void_reason text;
create index if not exists transactions_voided_idx on transactions (voided_at) where voided_at is not null;

alter table accounts add column if not exists kind text not null default 'bank';
do $$ begin
  alter table accounts add constraint accounts_kind_check check (kind in ('wallet','bank','card','other'));
exception when duplicate_object then null; end $$;

create table if not exists expected_income (
  id uuid primary key default gen_random_uuid(),
  source text not null,
  amount numeric(12,2) not null check (amount > 0),        -- the gross amount invoiced
  expected_on date,
  tds_deducted boolean not null default false,
  tds_amount numeric(12,2) check (tds_amount is null or tds_amount >= 0),
  status text not null default 'pending' check (status in ('pending','received','void')),
  recurring boolean not null default false,
  goal_id uuid references goals(id) on delete set null,
  account_id uuid references accounts(id) on delete set null,
  note text,
  received_transaction_id uuid references transactions(id) on delete set null,
  void_reason text,
  created_at timestamptz not null default now()
);
create index if not exists expected_income_status_idx on expected_income (status, expected_on);

create table if not exists savings_goals (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  target_amount numeric(12,2) not null check (target_amount > 0),
  saved_amount numeric(12,2) not null default 0 check (saved_amount >= 0),
  target_date date,
  goal_id uuid references goals(id) on delete set null,
  status text not null default 'active' check (status in ('active','done','dropped')),
  created_at timestamptz not null default now()
);

alter table expected_income enable row level security;
alter table savings_goals enable row level security;
do $$ begin
  create policy owner_all on expected_income for all to authenticated using (is_owner()) with check (is_owner());
exception when duplicate_object then null; end $$;
do $$ begin
  create policy owner_all on savings_goals for all to authenticated using (is_owner()) with check (is_owner());
exception when duplicate_object then null; end $$;
