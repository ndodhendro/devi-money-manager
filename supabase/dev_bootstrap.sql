-- Dev database bootstrap.
-- Run once in the SQL Editor of a new, empty Supabase project.
-- Creates the current schema, then copies Categories and Sub-categories only.
-- Transactions, buckets, cashflow estimates, month closes, and other rows are not copied.
-- Emergency Fund and Investment system buckets are created by the app on first load.

create extension if not exists "pgcrypto";

do $$ begin
  create type transaction_type as enum ('income', 'expense', 'transfer');
exception when duplicate_object then null; end $$;

do $$ begin
  create type owner_type as enum ('suami', 'istri');
exception when duplicate_object then null; end $$;

do $$ begin
  create type circle_type as enum ('hd_family', 'extended_family', 'friends');
exception when duplicate_object then null; end $$;

do $$ begin
  create type bucket_kind as enum ('checking', 'emergency', 'investment', 'sinking');
exception when duplicate_object then null; end $$;

do $$ begin
  create type ef_loan_source as enum ('buffer', 'guilt_free', 'sinking_fund');
exception when duplicate_object then null; end $$;

do $$ begin
  create type ef_loan_status as enum ('open', 'repaid');
exception when duplicate_object then null; end $$;

-- ============================================================
-- categories (parents + sub-categories)
-- ============================================================
create table if not exists categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  type transaction_type not null,
  icon text not null default '🏷️',
  sort_order integer not null default 0,
  is_active boolean not null default true,
  parent_id uuid references categories(id) on delete cascade,
  created_at timestamptz not null default now()
);

create unique index if not exists categories_name_parent_active_uidx
  on categories (
    type,
    name,
    (coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid))
  )
  where is_active = true;

create index if not exists categories_parent_id_idx on categories (parent_id);
create index if not exists categories_type_active_idx on categories (type, is_active);

-- ============================================================
-- buckets
-- ============================================================
create table if not exists buckets (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind bucket_kind not null,
  icon text not null default '🏦',
  target_amount numeric(14, 2),
  opening_balance numeric(14, 2) not null default 0,
  opening_transfers integer not null default 0,
  funding_source text not null default 'monthly_estimate',
  parent_id uuid references buckets(id) on delete restrict,
  category_id uuid references categories(id) on delete restrict,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  is_system boolean not null default false,
  created_at timestamptz not null default now(),
  constraint buckets_funding_source_check
    check (funding_source in ('monthly_estimate', 'bonus'))
);

create unique index if not exists buckets_system_kind_uidx
  on buckets (kind)
  where is_system = true and kind in ('emergency', 'investment');

create unique index if not exists buckets_system_checking_name_uidx
  on buckets (name)
  where is_system = true and kind = 'checking';

create index if not exists buckets_active_sort_idx
  on buckets (is_active, sort_order);

create index if not exists buckets_parent_id_idx on buckets (parent_id);
create index if not exists buckets_category_id_idx on buckets (category_id);

create or replace function buckets_validate_parent()
returns trigger
language plpgsql
as $$
declare
  parent_row buckets%rowtype;
begin
  if new.parent_id is null then
    return new;
  end if;

  if new.kind <> 'sinking' then
    raise exception 'Only sinking funds may have a parent';
  end if;

  if new.is_system then
    raise exception 'System buckets cannot be children';
  end if;

  if new.parent_id = new.id then
    raise exception 'Bucket cannot be its own parent';
  end if;

  select * into parent_row from buckets where id = new.parent_id;
  if not found then
    raise exception 'Parent bucket not found';
  end if;

  if parent_row.kind <> 'sinking' then
    raise exception 'Parent must be a sinking fund';
  end if;

  if parent_row.is_system then
    raise exception 'System buckets cannot be parents';
  end if;

  if parent_row.parent_id is not null then
    raise exception 'Bucket hierarchy is limited to 2 levels';
  end if;

  return new;
end;
$$;

drop trigger if exists buckets_validate_parent_trg on buckets;
create trigger buckets_validate_parent_trg
  before insert or update of parent_id, kind, is_system
  on buckets
  for each row
  execute function buckets_validate_parent();

-- ============================================================
-- recurring bills (before transactions: transactions.recurring_bill_id)
-- ============================================================
create table if not exists recurring_bills (
  id uuid primary key default gen_random_uuid(),
  name text not null default '',
  amount numeric(14, 2) not null check (amount > 0),
  type transaction_type not null default 'expense',
  category_id uuid references categories(id) on delete set null,
  from_bucket_id uuid references buckets(id) on delete set null,
  to_bucket_id uuid references buckets(id) on delete set null,
  circle circle_type not null default 'hd_family',
  owner owner_type not null default 'suami',
  due_day smallint not null default 1 check (due_day >= 1 and due_day <= 31),
  interval_unit text not null default 'month' check (interval_unit in ('week', 'month')),
  interval_months smallint not null default 1,
  starts_year_month text,
  ends_year_month text,
  starts_on date,
  variable_amount boolean not null default false,
  is_recurring boolean not null default true,
  essential boolean not null default true,
  icon text not null default '📌',
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint recurring_bills_interval_months_check check (
    (interval_unit = 'month' and interval_months >= 1 and interval_months <= 120)
    or (interval_unit = 'week' and interval_months in (1, 2))
  )
);

create index if not exists recurring_bills_active_sort_idx
  on recurring_bills (is_active, sort_order);

-- ============================================================
-- transactions
-- ============================================================
create table if not exists transactions (
  id uuid primary key default gen_random_uuid(),
  type transaction_type not null,
  category_id uuid references categories(id) on delete set null,
  from_bucket_id uuid references buckets(id) on delete restrict,
  to_bucket_id uuid references buckets(id) on delete restrict,
  amount numeric(14, 2) not null,
  description text,
  owner owner_type not null,
  circle circle_type not null default 'hd_family',
  occurred_on date not null default current_date,
  is_recurring boolean not null default false,
  recurring_bill_id uuid references recurring_bills(id) on delete set null,
  complete_later boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint transactions_amount_check check (amount > 0 or complete_later = true)
);

create index if not exists transactions_occurred_on_idx on transactions (occurred_on desc);
create index if not exists transactions_occurred_on_sort_idx
  on transactions (occurred_on, sort_order);
create index if not exists transactions_category_id_idx on transactions (category_id);
create index if not exists transactions_circle_idx on transactions (circle);
create index if not exists transactions_from_bucket_idx on transactions (from_bucket_id);
create index if not exists transactions_to_bucket_idx on transactions (to_bucket_id);
create index if not exists transactions_complete_later_idx
  on transactions (complete_later)
  where complete_later = true;
create index if not exists transactions_recurring_bill_id_idx
  on transactions (recurring_bill_id)
  where recurring_bill_id is not null;

create or replace function set_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

drop trigger if exists transactions_set_updated_at on transactions;
create trigger transactions_set_updated_at
before update on transactions
for each row execute function set_updated_at();

-- ============================================================
-- placeholders
-- ============================================================
create table if not exists pyf_settings (
  id uuid primary key default gen_random_uuid(),
  emergency_fund_pct numeric(12, 6) not null default 10,
  investment_pct numeric(12, 6) not null default 15,
  buffer_pct numeric(12, 6) not null default 10,
  planned_needs_amount numeric(14, 2) not null default 0,
  emergency_fund_target_multiplier numeric(4, 1) not null default 3,
  effective_from date not null default current_date,
  created_at timestamptz not null default now()
);

create table if not exists sinking_funds (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category_id uuid references categories(id) on delete set null,
  target_amount numeric(14, 2) not null,
  target_frequency text not null default 'yearly',
  accumulated_amount numeric(14, 2) not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists debts (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category_id uuid references categories(id) on delete set null,
  monthly_amount numeric(14, 2) not null,
  tenor_months integer not null,
  started_on date not null default current_date,
  created_at timestamptz not null default now()
);

create table if not exists recurring_bill_logs (
  id uuid primary key default gen_random_uuid(),
  bill_id uuid not null references recurring_bills(id) on delete cascade,
  year_month text not null,
  occurred_on date not null,
  transaction_id uuid references transactions(id) on delete set null,
  completed_at timestamptz not null default now(),
  unique (bill_id, occurred_on)
);

create index if not exists recurring_bill_logs_month_idx
  on recurring_bill_logs (year_month);

create index if not exists recurring_bill_logs_occurred_on_idx
  on recurring_bill_logs (occurred_on);

create table if not exists recurring_bill_month_overrides (
  id uuid primary key default gen_random_uuid(),
  bill_id uuid not null references recurring_bills(id) on delete cascade,
  year_month text not null,
  amount numeric(14, 2) check (amount is null or amount > 0),
  due_day smallint check (due_day is null or (due_day >= 1 and due_day <= 31)),
  skipped boolean not null default false,
  unique (bill_id, year_month),
  constraint recurring_bill_month_overrides_value_check
    check (amount is not null or due_day is not null or skipped = true)
);

create index if not exists recurring_bill_month_overrides_month_idx
  on recurring_bill_month_overrides (year_month);

create table if not exists recurring_bill_occurrence_skips (
  id uuid primary key default gen_random_uuid(),
  bill_id uuid not null references recurring_bills(id) on delete cascade,
  year_month text not null,
  occurred_on date not null,
  unique (bill_id, occurred_on)
);

create index if not exists recurring_bill_occurrence_skips_month_idx
  on recurring_bill_occurrence_skips (year_month);

-- ============================================================
-- month closes
-- ============================================================
create table if not exists month_closes (
  id uuid primary key default gen_random_uuid(),
  year_month text not null unique,
  income numeric(14, 2) not null default 0,
  planned_needs numeric(14, 2) not null default 0,
  planned_wants numeric(14, 2) not null default 0,
  buffer_allowance numeric(14, 2) not null default 0,
  buffer_used numeric(14, 2) not null default 0,
  buffer_remaining numeric(14, 2) not null default 0,
  guilt_free_allowance numeric(14, 2) not null default 0,
  guilt_free_used numeric(14, 2) not null default 0,
  guilt_free_remaining numeric(14, 2) not null default 0,
  planned_needs_remaining numeric(14, 2) not null default 0,
  planned_wants_remaining numeric(14, 2) not null default 0,
  needs_side_to_ef numeric(14, 2) not null default 0,
  needs_side_to_investment numeric(14, 2) not null default 0,
  needs_side_to_buffer numeric(14, 2) not null default 0,
  needs_side_to_guilt_free numeric(14, 2) not null default 0,
  wants_side_to_ef numeric(14, 2) not null default 0,
  wants_side_to_investment numeric(14, 2) not null default 0,
  wants_side_to_buffer numeric(14, 2) not null default 0,
  wants_side_to_guilt_free numeric(14, 2) not null default 0,
  buffer_to_ef numeric(14, 2) not null default 0,
  buffer_to_investment numeric(14, 2) not null default 0,
  buffer_to_buffer numeric(14, 2) not null default 0,
  buffer_to_guilt_free numeric(14, 2) not null default 0,
  guilt_free_to_ef numeric(14, 2) not null default 0,
  guilt_free_to_investment numeric(14, 2) not null default 0,
  guilt_free_to_buffer numeric(14, 2) not null default 0,
  guilt_free_to_guilt_free numeric(14, 2) not null default 0,
  opening_buffer_next numeric(14, 2) not null default 0,
  opening_guilt_free_next numeric(14, 2) not null default 0,
  close_model text,
  opening_unplanned_next numeric(14, 2) not null default 0,
  closed_at timestamptz not null default now(),
  reopened_at timestamptz
);

create index if not exists month_closes_closed_at_idx on month_closes (closed_at);

-- ============================================================
-- emergency fund loans
-- ============================================================
create table if not exists ef_loans (
  id uuid primary key default gen_random_uuid(),
  year_month text not null,
  amount numeric(14, 2) not null check (amount >= 0),
  outstanding numeric(14, 2) not null check (outstanding >= 0),
  source ef_loan_source not null,
  source_transaction_id uuid references transactions(id) on delete set null,
  status ef_loan_status not null default 'open',
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists ef_loans_source_tx_uidx
  on ef_loans (source_transaction_id)
  where source_transaction_id is not null;

create index if not exists ef_loans_status_idx on ef_loans (status);
create index if not exists ef_loans_year_month_idx on ef_loans (year_month);

-- ============================================================
-- Row Level Security
-- ============================================================
alter table categories enable row level security;
alter table buckets enable row level security;
alter table transactions enable row level security;
alter table pyf_settings enable row level security;
alter table sinking_funds enable row level security;
alter table debts enable row level security;
alter table recurring_bills enable row level security;
alter table recurring_bill_logs enable row level security;
alter table recurring_bill_month_overrides enable row level security;
alter table recurring_bill_occurrence_skips enable row level security;
alter table month_closes enable row level security;
alter table ef_loans enable row level security;

drop policy if exists "categories_anon_all" on categories;
create policy "categories_anon_all" on categories for all to anon using (true) with check (true);

drop policy if exists "buckets_anon_all" on buckets;
create policy "buckets_anon_all" on buckets for all to anon using (true) with check (true);

drop policy if exists "transactions_anon_all" on transactions;
create policy "transactions_anon_all" on transactions for all to anon using (true) with check (true);

drop policy if exists "pyf_settings_anon_all" on pyf_settings;
create policy "pyf_settings_anon_all" on pyf_settings for all to anon using (true) with check (true);

drop policy if exists "sinking_funds_anon_all" on sinking_funds;
create policy "sinking_funds_anon_all" on sinking_funds for all to anon using (true) with check (true);

drop policy if exists "debts_anon_all" on debts;
create policy "debts_anon_all" on debts for all to anon using (true) with check (true);

drop policy if exists "recurring_bills_anon_all" on recurring_bills;
create policy "recurring_bills_anon_all" on recurring_bills
  for all to anon using (true) with check (true);

drop policy if exists "recurring_bill_logs_anon_all" on recurring_bill_logs;
create policy "recurring_bill_logs_anon_all" on recurring_bill_logs
  for all to anon using (true) with check (true);

drop policy if exists "recurring_bill_month_overrides_anon_all" on recurring_bill_month_overrides;
create policy "recurring_bill_month_overrides_anon_all" on recurring_bill_month_overrides
  for all to anon using (true) with check (true);

drop policy if exists "recurring_bill_occurrence_skips_anon_all" on recurring_bill_occurrence_skips;
create policy "recurring_bill_occurrence_skips_anon_all" on recurring_bill_occurrence_skips
  for all to anon using (true) with check (true);

drop policy if exists "month_closes_anon_all" on month_closes;
create policy "month_closes_anon_all" on month_closes
  for all to anon using (true) with check (true);

drop policy if exists "ef_loans_anon_all" on ef_loans;
create policy "ef_loans_anon_all" on ef_loans
  for all to anon using (true) with check (true);

grant select, insert, update, delete on
  categories,
  buckets,
  transactions,
  pyf_settings,
  sinking_funds,
  debts,
  recurring_bills,
  recurring_bill_logs,
  recurring_bill_month_overrides,
  recurring_bill_occurrence_skips,
  month_closes,
  ef_loans
to anon, authenticated, service_role;

do $$
begin
  alter publication supabase_realtime add table transactions;
exception
  when duplicate_object then null;
  when undefined_object then null;
end $$;

-- ============================================================
-- Categories + sub-categories (live snapshot). IDs preserved.
-- Parents first, then children.
-- ============================================================
insert into categories (id, name, type, icon, sort_order, is_active, parent_id, created_at) values
  ('91d83743-b354-4e7e-930a-dae2750c6144'::uuid, 'Base Salary', 'income'::transaction_type, '💳', 1, true, null, '2026-08-01T07:03:44.987651+00:00'::timestamptz),
  ('de9150ce-ee1d-4a2d-9844-a2a2ea7c9031'::uuid, 'Transportations', 'expense'::transaction_type, '🚗', 1, true, null, '2026-08-01T07:03:44.987651+00:00'::timestamptz),
  ('8c1bc7a3-e340-4256-a789-5072eb47704e'::uuid, 'Bonus', 'income'::transaction_type, '🎁', 2, true, null, '2026-08-01T07:03:44.987651+00:00'::timestamptz),
  ('eee28822-1545-4a30-b034-eb5dd8b3e90e'::uuid, 'Lifestyle', 'expense'::transaction_type, '🎉', 2, true, null, '2026-08-01T07:03:44.987651+00:00'::timestamptz),
  ('72ec2857-07e7-488d-9882-ffd4a7f90c67'::uuid, 'Business', 'expense'::transaction_type, '💵', 3, true, null, '2026-08-04T15:47:51.115512+00:00'::timestamptz),
  ('69f9c43f-1bad-4e81-9446-b4f150cc5b6b'::uuid, 'Business', 'income'::transaction_type, '💵', 3, true, null, '2026-08-01T07:03:44.987651+00:00'::timestamptz),
  ('b56c740e-016e-4a76-a343-9416b70b7049'::uuid, 'Extended Family', 'expense'::transaction_type, '👫🏻', 3, false, null, '2026-08-01T07:03:44.987651+00:00'::timestamptz),
  ('0cfc7d68-5612-4af8-9e92-22c78eda660c'::uuid, 'Gifts', 'expense'::transaction_type, '🎁', 4, true, null, '2026-08-01T07:03:44.987651+00:00'::timestamptz),
  ('21d8eb30-cbb1-4220-82b6-44a73a512e90'::uuid, 'Other Income', 'income'::transaction_type, '🪙', 4, true, null, '2026-08-01T07:03:44.987651+00:00'::timestamptz),
  ('a4748197-d403-4609-9526-62f35a93a960'::uuid, 'Religious Events', 'expense'::transaction_type, '🎎', 5, true, null, '2026-08-22T09:27:53.009693+00:00'::timestamptz),
  ('a3fdf197-be3c-4390-873c-6f4400231982'::uuid, 'Housing', 'expense'::transaction_type, '🏠', 6, true, null, '2026-08-01T07:03:44.987651+00:00'::timestamptz),
  ('679693e4-54e6-4819-84fa-eb067ffc0134'::uuid, 'Healths', 'expense'::transaction_type, '🏥', 7, true, null, '2026-08-01T07:03:44.987651+00:00'::timestamptz),
  ('19974ca7-edde-4716-8bc7-aebd70b710fe'::uuid, 'Phone', 'expense'::transaction_type, '📱', 8, true, null, '2026-08-01T07:03:44.987651+00:00'::timestamptz),
  ('cb0b8884-7594-4c62-91ed-9135541e690f'::uuid, 'Installments', 'expense'::transaction_type, '💳', 9, true, null, '2026-08-01T07:03:44.987651+00:00'::timestamptz),
  ('a23d7a2e-7bf6-4b8f-b098-206ef85bc570'::uuid, 'Friends', 'expense'::transaction_type, '👥', 10, false, null, '2026-08-01T07:03:44.987651+00:00'::timestamptz),
  ('0c387b00-591b-4880-897a-0ce07dcf7655'::uuid, 'Personal Growth', 'expense'::transaction_type, '📚', 10, true, null, '2026-08-01T07:03:44.987651+00:00'::timestamptz),
  ('8c32ee4f-6f83-421f-9d23-baf395a67ecf'::uuid, 'Savings', 'expense'::transaction_type, '🐖', 10, false, null, '2026-08-02T07:35:44.24886+00:00'::timestamptz),
  ('382d238a-1540-45cb-9069-101ca233e889'::uuid, 'Pets', 'expense'::transaction_type, '🐾', 11, true, null, '2026-08-01T07:03:44.987651+00:00'::timestamptz),
  ('61456ba9-64f8-45b0-8943-883ce3bfa364'::uuid, 'Legal Documents', 'expense'::transaction_type, '📃', 12, true, null, '2026-08-06T17:04:24.571937+00:00'::timestamptz),
  ('c24e0037-26e2-475b-b2a6-2e625c5f7ef4'::uuid, 'Lifestyle', 'expense'::transaction_type, '✨', 13, false, null, '2026-08-01T07:03:44.987651+00:00'::timestamptz),
  ('958a65ac-f409-4294-84a1-bc153755cc07'::uuid, 'Other', 'expense'::transaction_type, '📦', 13, true, null, '2026-08-01T07:03:44.987651+00:00'::timestamptz),
  ('00797714-c895-4cd6-a989-a11cae7be401'::uuid, 'Essentials', 'expense'::transaction_type, '🛒', 14, false, null, '2026-08-01T07:03:44.987651+00:00'::timestamptz),
  ('c9c3ae95-5d51-45bc-9ddd-dcbf3c6be18e'::uuid, 'Family D', 'expense'::transaction_type, '👧🏻', 15, false, null, '2026-08-01T07:03:44.987651+00:00'::timestamptz),
  ('0ea1494d-9941-4aa0-9477-0be60b9563ce'::uuid, 'Home Goods', 'expense'::transaction_type, '🛋️', 16, false, null, '2026-08-01T07:03:44.987651+00:00'::timestamptz),
  ('7d4ccccb-ac99-443d-acb0-82705029d5de'::uuid, 'Clothing', 'expense'::transaction_type, '👗', 17, false, null, '2026-08-01T07:03:44.987651+00:00'::timestamptz),
  ('0c1f7425-30de-4cc1-8a3d-549d1c85afd9'::uuid, 't', 'expense'::transaction_type, '🏷️', 22, false, null, '2026-08-07T11:43:56.150186+00:00'::timestamptz)
on conflict (id) do nothing;

insert into categories (id, name, type, icon, sort_order, is_active, parent_id, created_at) values
  ('31df5aba-2263-4d9c-954f-244bae901ae6'::uuid, 'Car Tax', 'expense'::transaction_type, '📋', 1, true, '61456ba9-64f8-45b0-8943-883ce3bfa364'::uuid, '2026-08-06T17:19:23.128209+00:00'::timestamptz),
  ('7038043c-5531-4262-a919-5a8dab431534'::uuid, 'Cashback', 'income'::transaction_type, '🤑', 1, true, '21d8eb30-cbb1-4220-82b6-44a73a512e90'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('3f509d2e-897e-45de-a2b0-9bed72f28911'::uuid, 'Coway Water Filter', 'expense'::transaction_type, '💧', 1, false, 'cb0b8884-7594-4c62-91ed-9135541e690f'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('6181af9a-6d23-40d7-be76-43d986863105'::uuid, 'Dana Paramita', 'expense'::transaction_type, '🧧', 1, false, '0cfc7d68-5612-4af8-9e92-22c78eda660c'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('39bc7be9-e43b-4bee-84f7-7847c3e5b4e2'::uuid, 'Dana Paramita', 'expense'::transaction_type, '🧧', 1, true, 'a4748197-d403-4609-9526-62f35a93a960'::uuid, '2026-08-22T09:33:18.590477+00:00'::timestamptz),
  ('03736e72-c6e7-4817-b139-99aa46e42dda'::uuid, 'Data', 'expense'::transaction_type, '📶', 1, true, '19974ca7-edde-4716-8bc7-aebd70b710fe'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('1136d681-862c-4e46-be6e-9bc6d75d4d08'::uuid, 'Emergency Fund', 'expense'::transaction_type, '💰', 1, true, '8c32ee4f-6f83-421f-9d23-baf395a67ecf'::uuid, '2026-08-02T07:36:13.914201+00:00'::timestamptz),
  ('e6399202-8645-40b2-81c5-bfc5d91bfb0a'::uuid, 'Entertainment', 'expense'::transaction_type, '🎬', 1, true, 'c24e0037-26e2-475b-b2a6-2e625c5f7ef4'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('ebadd8e8-f75e-40ad-aeb3-30e1f0559a9a'::uuid, 'Essentials', 'expense'::transaction_type, '🛒', 1, true, 'a3fdf197-be3c-4390-873c-6f4400231982'::uuid, '2026-08-01T07:31:21.16691+00:00'::timestamptz),
  ('4cee2d3e-a1b0-4955-9047-ed0b4aab47aa'::uuid, 'F&B Omzet', 'income'::transaction_type, '🧀', 1, true, '69f9c43f-1bad-4e81-9446-b4f150cc5b6b'::uuid, '2026-08-04T15:51:36.765999+00:00'::timestamptz),
  ('b92d4c64-7b7c-4ac6-b77f-ccf079f8353b'::uuid, 'Insurance', 'expense'::transaction_type, '📋', 1, true, '679693e4-54e6-4819-84fa-eb067ffc0134'::uuid, '2026-08-01T07:38:13.284836+00:00'::timestamptz),
  ('eae9ba28-5755-446b-ae8c-d5bbe61bda87'::uuid, 'Kitchen', 'expense'::transaction_type, '🍳', 1, true, '0ea1494d-9941-4aa0-9477-0be60b9563ce'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('e3a77ee0-77d6-4ae3-9dd2-c089bb65161b'::uuid, 'Meals', 'expense'::transaction_type, '🍛', 1, true, 'a23d7a2e-7bf6-4b8f-b098-206ef85bc570'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('becfe788-ce16-4b0a-abd0-56eeebe4102b'::uuid, 'Meals', 'expense'::transaction_type, '🍛', 1, true, 'b56c740e-016e-4a76-a343-9416b70b7049'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('4a6d9305-d870-48a1-af26-f8072469cf6e'::uuid, 'Meals', 'expense'::transaction_type, '🍜', 1, true, 'c9c3ae95-5d51-45bc-9ddd-dcbf3c6be18e'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('a8e3c57c-b1ec-454e-9f7f-ca03bf605a44'::uuid, 'Meals', 'expense'::transaction_type, '🍔', 1, true, 'eee28822-1545-4a30-b034-eb5dd8b3e90e'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('b92bffe4-22a2-4671-ad6a-601ff85b220f'::uuid, 'Monthly Salary', 'income'::transaction_type, '💰', 1, true, '91d83743-b354-4e7e-930a-dae2750c6144'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('4d93460a-4d16-44ee-87ed-f28c36762060'::uuid, 'Public Transportation', 'expense'::transaction_type, '🚌', 1, true, 'de9150ce-ee1d-4a2d-9844-a2a2ea7c9031'::uuid, '2026-08-01T07:04:06.638215+00:00'::timestamptz),
  ('5bd70a6b-8689-4167-9a07-bd46ae1b8bd6'::uuid, 'Research', 'expense'::transaction_type, '🧪', 1, true, '0c387b00-591b-4880-897a-0ce07dcf7655'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('7c6e2e57-1cf4-4d19-b8cb-d7b35880f984'::uuid, 'Snacks', 'expense'::transaction_type, '🦴', 1, true, '382d238a-1540-45cb-9069-101ca233e889'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('98efc48e-1338-4200-b84a-3fa3e6951b43'::uuid, 'THR', 'income'::transaction_type, '🧧', 1, true, '8c1bc7a3-e340-4256-a789-5072eb47704e'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('2d8277a8-d8de-4398-aff6-67707fcc72cc'::uuid, 'Tips', 'expense'::transaction_type, '🪙', 1, true, '0cfc7d68-5612-4af8-9e92-22c78eda660c'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('8514efb5-ba0a-47a8-a7d7-1c70445ed3a0'::uuid, 'Tops', 'expense'::transaction_type, '👕', 1, true, '7d4ccccb-ac99-443d-acb0-82705029d5de'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('0f4b95cf-74cd-4255-a278-ff739ddbef0b'::uuid, 'Bedroom', 'expense'::transaction_type, '🛏️', 2, true, '0ea1494d-9941-4aa0-9477-0be60b9563ce'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('473b00fd-24d7-4fe6-b4e7-dcc6b41d02b6'::uuid, 'Books', 'expense'::transaction_type, '📖', 2, true, '0c387b00-591b-4880-897a-0ce07dcf7655'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('96df0111-467a-4796-9c91-6146c09b0faf'::uuid, 'Bottoms', 'expense'::transaction_type, '👖', 2, true, '7d4ccccb-ac99-443d-acb0-82705029d5de'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('2917739f-e8cc-44b9-b688-ba4241977181'::uuid, 'Che 1 & Che 15 Offerings', 'expense'::transaction_type, '🍊', 2, true, 'a4748197-d403-4609-9526-62f35a93a960'::uuid, '2026-08-22T09:28:40.923089+00:00'::timestamptz),
  ('cb7be2d1-14db-4fd3-a567-fe3f377705be'::uuid, 'Credit', 'expense'::transaction_type, '📞', 2, true, '19974ca7-edde-4716-8bc7-aebd70b710fe'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('632b9b4d-830a-451e-932d-d60d954a96b5'::uuid, 'E-Toll & E-Parking', 'expense'::transaction_type, '🛣', 2, true, 'de9150ce-ee1d-4a2d-9844-a2a2ea7c9031'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('5dd37274-d0fe-4f11-9a9f-ba3b343da43f'::uuid, 'Gaming', 'expense'::transaction_type, '🎮', 2, true, 'c24e0037-26e2-475b-b2a6-2e625c5f7ef4'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('36b25a22-eea7-48b1-8560-51f172dd901b'::uuid, 'Haircut Hendro', 'expense'::transaction_type, '💇‍♂', 2, true, '679693e4-54e6-4819-84fa-eb067ffc0134'::uuid, '2026-08-18T10:25:28.407282+00:00'::timestamptz),
  ('7c0d4296-d1cc-4de5-bd2a-dfed1f953748'::uuid, 'Investment', 'expense'::transaction_type, '📈', 2, true, '8c32ee4f-6f83-421f-9d23-baf395a67ecf'::uuid, '2026-08-02T07:36:14.41915+00:00'::timestamptz),
  ('eb73590f-a7a9-440e-9906-3874f0f608d2'::uuid, 'Monthly Parents Allowance', 'expense'::transaction_type, '👩🏻', 2, true, '0cfc7d68-5612-4af8-9e92-22c78eda660c'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('31979a93-a7ed-4f5f-941f-7b73947e48ff'::uuid, 'Motorcycle Tax', 'expense'::transaction_type, '📋', 2, true, '61456ba9-64f8-45b0-8943-883ce3bfa364'::uuid, '2026-08-06T17:19:34.736337+00:00'::timestamptz),
  ('5aa0c91c-90e0-4132-8c57-2d779e8d7049'::uuid, 'Performance Bonus', 'income'::transaction_type, '🎖', 2, true, '8c1bc7a3-e340-4256-a789-5072eb47704e'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('0bb94d69-dfb7-4aad-afa6-517f5923349c'::uuid, 'Phone', 'expense'::transaction_type, '📱', 2, false, 'cb0b8884-7594-4c62-91ed-9135541e690f'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('9b6a2803-101c-4a6e-8494-d564b4b62491'::uuid, 'Project Omzet', 'income'::transaction_type, '💻', 2, true, '69f9c43f-1bad-4e81-9446-b4f150cc5b6b'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('81102e78-3639-4cc7-87dc-441026683a0b'::uuid, 'Religious Offerings', 'expense'::transaction_type, '🙏🏻', 2, false, '0cfc7d68-5612-4af8-9e92-22c78eda660c'::uuid, '2026-08-10T15:34:07.028451+00:00'::timestamptz),
  ('b8896eba-3d7d-4aed-98c8-0be086f8335b'::uuid, 'Snacks', 'expense'::transaction_type, '🧋', 2, true, 'a23d7a2e-7bf6-4b8f-b098-206ef85bc570'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('97f1490a-f363-43b2-bd6b-191852f10ed5'::uuid, 'Snacks', 'expense'::transaction_type, '🧋', 2, true, 'b56c740e-016e-4a76-a343-9416b70b7049'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('5cd28c8f-ba54-4feb-b691-22113144751c'::uuid, 'Snacks', 'expense'::transaction_type, '🍪', 2, true, 'c9c3ae95-5d51-45bc-9ddd-dcbf3c6be18e'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('23247815-5890-4658-aceb-3693663a158b'::uuid, 'Snacks', 'expense'::transaction_type, '🧋', 2, true, 'eee28822-1545-4a30-b034-eb5dd8b3e90e'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('76d67302-6d3c-409e-8902-1410c2ecca05'::uuid, 'Toiletries', 'expense'::transaction_type, '🧴', 2, true, 'a3fdf197-be3c-4390-873c-6f4400231982'::uuid, '2026-10-18T09:28:48.161903+00:00'::timestamptz),
  ('201f243c-4862-46b1-820e-4cefb12d6207'::uuid, 'Toys', 'expense'::transaction_type, '🎾', 2, true, '382d238a-1540-45cb-9069-101ca233e889'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('21774e9b-4338-44e7-9f4e-fcd2d832479e'::uuid, 'Accessories', 'expense'::transaction_type, '🦮', 3, true, '382d238a-1540-45cb-9069-101ca233e889'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('ca083cac-b8f6-48bc-9cef-32d5851646ec'::uuid, 'Bathroom', 'expense'::transaction_type, '🛁', 3, true, '0ea1494d-9941-4aa0-9477-0be60b9563ce'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('33075c33-adb0-497d-aee4-fb7da41cf28a'::uuid, 'Courses', 'expense'::transaction_type, '🎓', 3, true, '0c387b00-591b-4880-897a-0ce07dcf7655'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('e6a21176-4a5e-4756-aa59-aefc65e22c70'::uuid, 'Entertainment', 'expense'::transaction_type, '🎫', 3, true, 'a23d7a2e-7bf6-4b8f-b098-206ef85bc570'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('715bf8bc-a27a-46d4-a35c-568e89cccde5'::uuid, 'Entertainment', 'expense'::transaction_type, '🎫', 3, true, 'b56c740e-016e-4a76-a343-9416b70b7049'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('a47b2cd4-1068-41cd-8838-4e59bf17f58c'::uuid, 'Entertainment', 'expense'::transaction_type, '🎢', 3, true, 'c9c3ae95-5d51-45bc-9ddd-dcbf3c6be18e'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('ee0c0252-3f0b-4019-b835-a95389c207e2'::uuid, 'Essentials', 'expense'::transaction_type, '🛒', 3, false, 'eee28822-1545-4a30-b034-eb5dd8b3e90e'::uuid, '2026-08-01T09:23:25.762085+00:00'::timestamptz),
  ('2822ad0f-9ca6-4f49-9ddc-b36cbf65766e'::uuid, 'Fuel', 'expense'::transaction_type, '⛽', 3, true, 'de9150ce-ee1d-4a2d-9844-a2a2ea7c9031'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('7b6af959-633c-4d51-9a28-83b7c96c360e'::uuid, 'Haircut Devi', 'expense'::transaction_type, '💇🏻', 3, true, '679693e4-54e6-4819-84fa-eb067ffc0134'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('da3b97c8-817b-41bd-b99e-5a88c2cfef87'::uuid, 'Hendro''s Family Meals', 'expense'::transaction_type, '🍱', 3, true, 'eee28822-1545-4a30-b034-eb5dd8b3e90e'::uuid, '2026-09-02T06:36:14.564326+00:00'::timestamptz),
  ('f10bb709-c398-401f-b4f8-08eca86103dd'::uuid, 'Hobbies', 'expense'::transaction_type, '🎨', 3, true, 'c24e0037-26e2-475b-b2a6-2e625c5f7ef4'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('587531a8-9b23-4d1a-894f-20c69073918a'::uuid, 'Parents'' Birthday Gifts', 'expense'::transaction_type, '🎁', 3, true, '0cfc7d68-5612-4af8-9e92-22c78eda660c'::uuid, '2026-09-02T07:04:15.64587+00:00'::timestamptz),
  ('72e163b8-33c4-4084-860e-33e7e2e06e69'::uuid, 'Regular Hio & Kimcua', 'expense'::transaction_type, '🥢', 3, true, 'a4748197-d403-4609-9526-62f35a93a960'::uuid, '2026-08-22T12:17:16.564814+00:00'::timestamptz),
  ('d9e76a85-94fb-4c54-ad0d-4b267940e660'::uuid, 'Roaming', 'expense'::transaction_type, '🌏', 3, true, '19974ca7-edde-4716-8bc7-aebd70b710fe'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('b6df65c8-683c-4cdf-9e0e-a9dfe68c0674'::uuid, 'SIM A', 'expense'::transaction_type, '🅰️', 3, true, '61456ba9-64f8-45b0-8943-883ce3bfa364'::uuid, '2026-08-06T17:05:38.993518+00:00'::timestamptz),
  ('a535651c-ecdd-441a-90ff-3d304f11e5df'::uuid, 'Underwear', 'expense'::transaction_type, '👙', 3, true, '7d4ccccb-ac99-443d-acb0-82705029d5de'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('0c62271d-1a1e-4060-a01e-7c8e4ea7a780'::uuid, 'Utilities', 'expense'::transaction_type, '🛋', 3, true, 'a3fdf197-be3c-4390-873c-6f4400231982'::uuid, '2026-08-01T10:41:34.101156+00:00'::timestamptz),
  ('53daab2a-4f1c-426c-88c3-6a4dd6288bc3'::uuid, 'Accessories', 'expense'::transaction_type, '🎧', 4, true, '19974ca7-edde-4716-8bc7-aebd70b710fe'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('683c83c9-4824-4929-9960-a9a5bee6dc42'::uuid, 'Build Products', 'expense'::transaction_type, '⌨️', 4, true, '0c387b00-591b-4880-897a-0ce07dcf7655'::uuid, '2026-08-26T03:08:59.148185+00:00'::timestamptz),
  ('10eeef56-0bbf-496f-829d-392baa21d9f7'::uuid, 'Car Lic Plate', 'expense'::transaction_type, '🔢', 4, true, '61456ba9-64f8-45b0-8943-883ce3bfa364'::uuid, '2026-08-06T17:18:27.130737+00:00'::timestamptz),
  ('335ac30c-e722-4c5c-ad69-82cf55eedfc1'::uuid, 'Clothing', 'expense'::transaction_type, '👗', 4, true, 'b56c740e-016e-4a76-a343-9416b70b7049'::uuid, '2026-08-01T14:07:05.664911+00:00'::timestamptz),
  ('42cc6f9f-17d7-403a-bf55-96c1c704f34f'::uuid, 'Devi''s Family Meals', 'expense'::transaction_type, '🍱', 4, true, 'eee28822-1545-4a30-b034-eb5dd8b3e90e'::uuid, '2026-09-02T06:36:26.15989+00:00'::timestamptz),
  ('53507067-1938-42bb-922c-6197b2e26044'::uuid, 'Dining Room', 'expense'::transaction_type, '🍽️', 4, true, '0ea1494d-9941-4aa0-9477-0be60b9563ce'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('f1bf03b3-8a0f-45e4-bdce-062137583194'::uuid, 'Footwear', 'expense'::transaction_type, '👟', 4, true, '7d4ccccb-ac99-443d-acb0-82705029d5de'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('d04c2964-4ddf-466b-a0b9-3684baab9cd3'::uuid, 'Imlek Clothes', 'expense'::transaction_type, '👗', 4, true, 'a4748197-d403-4609-9526-62f35a93a960'::uuid, '2026-08-22T10:17:29.213652+00:00'::timestamptz),
  ('3b1fc2a2-5360-4586-ad92-5bd256bc2789'::uuid, 'Imlek''s Clothes', 'expense'::transaction_type, '👚', 4, false, 'eee28822-1545-4a30-b034-eb5dd8b3e90e'::uuid, '2026-08-11T12:31:02.233835+00:00'::timestamptz),
  ('395ef2b2-953c-4e1d-8dd7-27f26c84c035'::uuid, 'Keponakan''s Birthday Gifts', 'expense'::transaction_type, '🎁', 4, true, '0cfc7d68-5612-4af8-9e92-22c78eda660c'::uuid, '2026-08-28T08:12:06.778001+00:00'::timestamptz),
  ('117513db-d6d9-4aae-98ad-07b4703a030f'::uuid, 'KPR', 'expense'::transaction_type, '🏦', 4, true, 'a3fdf197-be3c-4390-873c-6f4400231982'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('274d6440-261c-451b-b8a7-6576aa302358'::uuid, 'Recharge', 'expense'::transaction_type, '⚡', 4, true, 'de9150ce-ee1d-4a2d-9844-a2a2ea7c9031'::uuid, '2026-08-18T04:48:44.132543+00:00'::timestamptz),
  ('4d25eba2-c843-42e0-ae7d-d9c7573b6c85'::uuid, 'Skin Care', 'expense'::transaction_type, '💫', 4, true, '679693e4-54e6-4819-84fa-eb067ffc0134'::uuid, '2026-08-11T12:11:31.247377+00:00'::timestamptz),
  ('0edfff28-1cf7-4cdc-b3ea-d814e20a6fd2'::uuid, 'Tecukong Sejit Offerings', 'expense'::transaction_type, '🍊', 4, false, 'a4748197-d403-4609-9526-62f35a93a960'::uuid, '2026-08-22T12:28:17.90054+00:00'::timestamptz),
  ('e95aaa41-1f1e-4ac7-9e22-7ac715ab9132'::uuid, 'Vacation', 'expense'::transaction_type, '🏖', 4, true, 'a23d7a2e-7bf6-4b8f-b098-206ef85bc570'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('493ba347-627d-4271-84cf-d5fc5a04a6d1'::uuid, 'Vacation', 'expense'::transaction_type, '✈️', 4, true, 'c9c3ae95-5d51-45bc-9ddd-dcbf3c6be18e'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('932cf183-8ff4-48a1-a310-20234cbc218d'::uuid, 'ART', 'expense'::transaction_type, '🧕🏻', 5, true, 'a3fdf197-be3c-4390-873c-6f4400231982'::uuid, '2026-08-04T08:56:28.62081+00:00'::timestamptz),
  ('63a1a26c-ae85-4950-9b5c-427222393f5b'::uuid, 'Bags', 'expense'::transaction_type, '👛', 5, true, '7d4ccccb-ac99-443d-acb0-82705029d5de'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('685b2370-4d16-4a23-9829-69acafa7a415'::uuid, 'Entertainment', 'expense'::transaction_type, '🎫', 5, true, 'eee28822-1545-4a30-b034-eb5dd8b3e90e'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('44a17a74-5172-4beb-bf2d-acb71f1b3442'::uuid, 'Family Gifts', 'expense'::transaction_type, '🎀', 5, true, '0cfc7d68-5612-4af8-9e92-22c78eda660c'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('9606fbd7-2fa5-4a6c-860f-cfa70442748d'::uuid, 'Hair Care', 'expense'::transaction_type, '🪮', 5, true, '679693e4-54e6-4819-84fa-eb067ffc0134'::uuid, '2026-10-18T09:26:10.673297+00:00'::timestamptz),
  ('fd6ab922-adae-4398-8c12-f04c933ada9b'::uuid, 'Motorcycle Lic Plate', 'expense'::transaction_type, '🔢', 5, true, '61456ba9-64f8-45b0-8943-883ce3bfa364'::uuid, '2026-08-06T17:18:42.135202+00:00'::timestamptz),
  ('e01ef9b7-a1c7-486a-9662-27046fb0d49d'::uuid, 'Parents'' Imlek Clothes', 'expense'::transaction_type, '👚', 5, true, 'a4748197-d403-4609-9526-62f35a93a960'::uuid, '2026-08-22T10:18:41.779172+00:00'::timestamptz),
  ('e979bcde-cbda-4117-ade9-896271420aaf'::uuid, 'Patio', 'expense'::transaction_type, '🪴', 5, true, '0ea1494d-9941-4aa0-9477-0be60b9563ce'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('11dcb2d9-8f31-4413-ad0f-02cead35cdb6'::uuid, 'Sports', 'expense'::transaction_type, '🏃', 5, true, 'a23d7a2e-7bf6-4b8f-b098-206ef85bc570'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('b26deca7-417b-4ef5-b4b4-fa2df97aa9b5'::uuid, 'Sports', 'expense'::transaction_type, '🏃', 5, true, 'c9c3ae95-5d51-45bc-9ddd-dcbf3c6be18e'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('1a357759-aa7c-4c06-8a19-2d49a469e057'::uuid, 'Vacation', 'expense'::transaction_type, '🏖', 5, true, 'b56c740e-016e-4a76-a343-9416b70b7049'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('792bf637-42bc-4614-acc0-8c0de8625e3d'::uuid, 'Wash', 'expense'::transaction_type, '🧼', 5, true, 'de9150ce-ee1d-4a2d-9844-a2a2ea7c9031'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('82b63d85-fc9e-4437-8614-2fe5855a72ab'::uuid, 'AC Maintenance', 'expense'::transaction_type, '❄️', 6, true, 'a3fdf197-be3c-4390-873c-6f4400231982'::uuid, '2026-08-11T12:25:21.167482+00:00'::timestamptz),
  ('b676cb87-ac91-49a3-921f-879bbece5daf'::uuid, 'Accessories', 'expense'::transaction_type, '💍', 6, true, '7d4ccccb-ac99-443d-acb0-82705029d5de'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('c5ef4692-8789-4006-a196-ff767f6692e4'::uuid, 'Cia Gwek Lunch', 'expense'::transaction_type, '🍱', 6, false, 'a4748197-d403-4609-9526-62f35a93a960'::uuid, '2026-08-22T11:18:32.555547+00:00'::timestamptz),
  ('c6edaa45-73e7-46f0-a37c-c301b6295373'::uuid, 'Friends Gifts', 'expense'::transaction_type, '🤝', 6, true, '0cfc7d68-5612-4af8-9e92-22c78eda660c'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('b0d1c3be-46ce-4b1d-80a0-3555a6cf393b'::uuid, 'Imlek Offerings', 'expense'::transaction_type, '🥢', 6, true, 'a4748197-d403-4609-9526-62f35a93a960'::uuid, '2026-08-22T12:18:35.131715+00:00'::timestamptz),
  ('6c86113f-4e22-4d3c-9187-f2dfe916f83b'::uuid, 'Maintenances', 'expense'::transaction_type, '🛠️', 6, true, 'de9150ce-ee1d-4a2d-9844-a2a2ea7c9031'::uuid, '2026-08-18T10:10:51.317356+00:00'::timestamptz),
  ('025b84b6-6e02-49cb-8bb1-a9ec16868f45'::uuid, 'Monthly Allowance Mom D', 'expense'::transaction_type, '👵', 6, false, '0cfc7d68-5612-4af8-9e92-22c78eda660c'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('d4e70eb6-51e0-46e0-b09b-202a8d85cb18'::uuid, 'Passport', 'expense'::transaction_type, '📗', 6, true, '61456ba9-64f8-45b0-8943-883ce3bfa364'::uuid, '2026-08-06T17:04:59.271508+00:00'::timestamptz),
  ('54982e1d-6905-43b1-858c-805fd8c364be'::uuid, 'Personal Care', 'expense'::transaction_type, '💅🏻', 6, true, '679693e4-54e6-4819-84fa-eb067ffc0134'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('9ea6e274-f344-40db-bfed-8b1b051c906c'::uuid, 'Sports', 'expense'::transaction_type, '🏃', 6, true, 'b56c740e-016e-4a76-a343-9416b70b7049'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('ca5eb66d-6752-49d9-a5e6-c4aed7191c80'::uuid, 'Subscriptions', 'expense'::transaction_type, '🧾', 6, true, 'eee28822-1545-4a30-b034-eb5dd8b3e90e'::uuid, '2026-08-04T12:52:35.665968+00:00'::timestamptz),
  ('84f8c714-cb5b-4462-aac6-832f0175e485'::uuid, 'Car Tax', 'expense'::transaction_type, '📋', 7, false, 'de9150ce-ee1d-4a2d-9844-a2a2ea7c9031'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('78266d7e-5a5a-4790-be3e-3b67edd34bd2'::uuid, 'Cash Parking', 'expense'::transaction_type, '🅿️', 7, true, 'de9150ce-ee1d-4a2d-9844-a2a2ea7c9031'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('7ecfc17b-2fdb-427c-84ce-550a04ee66ba'::uuid, 'Clothes', 'expense'::transaction_type, '👗', 7, true, 'eee28822-1545-4a30-b034-eb5dd8b3e90e'::uuid, '2026-08-01T14:06:45.754355+00:00'::timestamptz),
  ('1c4718f3-3ca5-4b5c-b95a-08c323eadfd9'::uuid, 'Gift Family D', 'expense'::transaction_type, '🎀', 7, false, '0cfc7d68-5612-4af8-9e92-22c78eda660c'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('0f75fd19-e627-40dc-8ec5-e7ef485d23f7'::uuid, 'Imlek Sangni', 'expense'::transaction_type, '🍊', 7, true, 'a4748197-d403-4609-9526-62f35a93a960'::uuid, '2026-08-23T03:45:22.092625+00:00'::timestamptz),
  ('b7ca5e30-6b18-416f-9ff8-cd2583c34522'::uuid, 'Laundry', 'expense'::transaction_type, '🧺', 7, true, '7d4ccccb-ac99-443d-acb0-82705029d5de'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('df3058b4-b179-4305-89e5-950793d44f6f'::uuid, 'Maintenance', 'expense'::transaction_type, '🔧', 7, true, 'a3fdf197-be3c-4390-873c-6f4400231982'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('b4b1bc3c-98a1-4c15-8db8-a8d8f90d4165'::uuid, 'Parents'' Imlek Clothes', 'expense'::transaction_type, '👚', 7, false, '0cfc7d68-5612-4af8-9e92-22c78eda660c'::uuid, '2026-08-11T12:32:07.252674+00:00'::timestamptz),
  ('53f305d6-47bd-4dad-82b0-ccec17547ecb'::uuid, 'Vitamins', 'expense'::transaction_type, '💊', 7, true, '679693e4-54e6-4819-84fa-eb067ffc0134'::uuid, '2026-08-11T08:56:58.35452+00:00'::timestamptz),
  ('19687955-2892-4ac1-ab93-65e8530b10f5'::uuid, 'Accessories', 'expense'::transaction_type, '✨', 8, true, 'de9150ce-ee1d-4a2d-9844-a2a2ea7c9031'::uuid, '2026-08-18T04:47:16.099645+00:00'::timestamptz),
  ('f3c21491-9c35-45e6-b745-40a6caa3dfe4'::uuid, 'Gift Friends D', 'expense'::transaction_type, '🤝', 8, false, '0cfc7d68-5612-4af8-9e92-22c78eda660c'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('9193f735-cec4-4d6f-81ef-b3eecabcce8c'::uuid, 'Imlek Feast', 'expense'::transaction_type, '🍱', 8, true, 'a4748197-d403-4609-9526-62f35a93a960'::uuid, '2026-08-22T10:21:57.991075+00:00'::timestamptz),
  ('82f286cf-a2a6-4bfd-8b1b-50120cfda32d'::uuid, 'Imlek''s Angpao', 'expense'::transaction_type, '🧧', 8, false, '0cfc7d68-5612-4af8-9e92-22c78eda660c'::uuid, '2026-08-11T12:27:34.648045+00:00'::timestamptz),
  ('16970297-0020-43a6-a9cb-7e7835387213'::uuid, 'Laundry', 'expense'::transaction_type, '🧺', 8, true, 'eee28822-1545-4a30-b034-eb5dd8b3e90e'::uuid, '2026-08-02T09:23:24.435655+00:00'::timestamptz),
  ('3db2efe0-7384-4cc6-802b-b551df27eb47'::uuid, 'Massage', 'expense'::transaction_type, '💆🏻', 8, true, '679693e4-54e6-4819-84fa-eb067ffc0134'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('255ba5ec-c6b8-461f-85b4-fac354e54b7f'::uuid, 'Motorcycle Fuel', 'expense'::transaction_type, '⛽', 8, false, 'de9150ce-ee1d-4a2d-9844-a2a2ea7c9031'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('db53204c-665b-4bd1-8bde-db2bb45933e2'::uuid, 'Renovation', 'expense'::transaction_type, '🔨', 8, true, 'a3fdf197-be3c-4390-873c-6f4400231982'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('3452344a-fe0d-4463-bb65-2ad91c4351fa'::uuid, 'Car Service', 'expense'::transaction_type, '🛠️', 9, true, 'de9150ce-ee1d-4a2d-9844-a2a2ea7c9031'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('f130cdaf-98f4-4fbb-a680-bfbff388a26a'::uuid, 'Hio & Kim Cua', 'expense'::transaction_type, '🎎', 9, false, '0cfc7d68-5612-4af8-9e92-22c78eda660c'::uuid, '2026-08-18T07:46:39.928126+00:00'::timestamptz),
  ('db45e984-46a0-444f-83ec-6f85e3a63402'::uuid, 'Meals', 'expense'::transaction_type, '🍛', 9, false, 'eee28822-1545-4a30-b034-eb5dd8b3e90e'::uuid, '2026-08-08T04:40:32.55033+00:00'::timestamptz),
  ('27d1af3a-a936-41e3-85d5-c197bfab0d33'::uuid, 'Motorcycle Wash', 'expense'::transaction_type, '🧼', 9, false, 'de9150ce-ee1d-4a2d-9844-a2a2ea7c9031'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('da1e2f47-b8ab-498a-8cfc-a98fe49ebb13'::uuid, 'Other', 'expense'::transaction_type, '💳', 9, false, 'cb0b8884-7594-4c62-91ed-9135541e690f'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('aabd7b95-e6a5-4c4b-afdb-ecd7c55bab7e'::uuid, 'Parents'' Imlek Angpao', 'expense'::transaction_type, '🧧', 9, true, 'a4748197-d403-4609-9526-62f35a93a960'::uuid, '2026-08-22T10:19:52.017287+00:00'::timestamptz),
  ('615e44ed-fdfa-46e9-a1f0-4abcacb5192d'::uuid, 'Softlens', 'expense'::transaction_type, '👀', 9, true, '679693e4-54e6-4819-84fa-eb067ffc0134'::uuid, '2026-08-11T12:13:06.074856+00:00'::timestamptz),
  ('e258fcc6-5f6b-4517-a1c0-9570fef47e6b'::uuid, 'Sports', 'expense'::transaction_type, '🏃', 9, true, 'eee28822-1545-4a30-b034-eb5dd8b3e90e'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('2f62e0f7-8fb4-487d-80c1-efaedc8e502b'::uuid, 'Families'' Imlek Angpao', 'expense'::transaction_type, '🧧', 10, true, 'a4748197-d403-4609-9526-62f35a93a960'::uuid, '2026-08-22T10:20:12.199506+00:00'::timestamptz),
  ('e5840d8f-3d84-4a47-825f-1db7b45cbcdb'::uuid, 'Glasses', 'expense'::transaction_type, '👓', 10, true, '679693e4-54e6-4819-84fa-eb067ffc0134'::uuid, '2026-10-10T08:57:38.32879+00:00'::timestamptz),
  ('b1a67f48-8f25-4fa5-b146-80ec2578b02f'::uuid, 'Motorcycle Service', 'expense'::transaction_type, '🛠️', 10, true, 'de9150ce-ee1d-4a2d-9844-a2a2ea7c9031'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('40902d9c-c7eb-472c-bada-da1d61dffccc'::uuid, 'Ulambana', 'expense'::transaction_type, '🎎', 10, false, '0cfc7d68-5612-4af8-9e92-22c78eda660c'::uuid, '2026-08-21T14:35:10.635359+00:00'::timestamptz),
  ('9236f3ce-bdc1-40dc-9f8b-31439e34b093'::uuid, 'Youtube Premium', 'expense'::transaction_type, '▶️', 10, false, 'eee28822-1545-4a30-b034-eb5dd8b3e90e'::uuid, '2026-08-18T08:02:42.691603+00:00'::timestamptz),
  ('efd34015-461a-4155-b1b0-40ee5c511f5f'::uuid, 'Birthday Gift', 'expense'::transaction_type, '🥳', 11, false, '0cfc7d68-5612-4af8-9e92-22c78eda660c'::uuid, '2026-08-18T07:50:29.01647+00:00'::timestamptz),
  ('6cb85859-5472-4f15-93fc-351b2b7d096e'::uuid, 'Birthday Treats', 'expense'::transaction_type, '🎂', 11, false, 'eee28822-1545-4a30-b034-eb5dd8b3e90e'::uuid, '2026-08-23T04:47:16.136829+00:00'::timestamptz),
  ('6f86ac26-1a49-4656-acb3-7cd72662de74'::uuid, 'Ext. Families'' Imlek Angpao', 'expense'::transaction_type, '🧧', 11, true, 'a4748197-d403-4609-9526-62f35a93a960'::uuid, '2026-08-22T12:10:01.132332+00:00'::timestamptz),
  ('94d796e8-823e-4409-ab4c-e0788b106647'::uuid, 'Makeup', 'expense'::transaction_type, '💄', 11, true, '679693e4-54e6-4819-84fa-eb067ffc0134'::uuid, '2026-08-11T12:11:53.324089+00:00'::timestamptz),
  ('75228142-b4cf-4432-9ccf-d97991d57c61'::uuid, 'Motorcycle Tax', 'expense'::transaction_type, '📋', 11, false, 'de9150ce-ee1d-4a2d-9844-a2a2ea7c9031'::uuid, '2026-08-01T07:03:45.131737+00:00'::timestamptz),
  ('34c34202-a8b6-4b97-b63b-afcc0d347511'::uuid, 'Friends'' Imlek Angpao', 'expense'::transaction_type, '🧧', 12, true, 'a4748197-d403-4609-9526-62f35a93a960'::uuid, '2026-08-22T10:20:31.120004+00:00'::timestamptz),
  ('d58ee587-e300-4a0e-8c88-03959d2cbf77'::uuid, 'Medicine', 'expense'::transaction_type, '💊', 12, true, '679693e4-54e6-4819-84fa-eb067ffc0134'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('caa52fb1-7d67-4f2f-993e-a5c39b2e8799'::uuid, 'Vacation', 'expense'::transaction_type, '🏖', 12, true, 'eee28822-1545-4a30-b034-eb5dd8b3e90e'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('ee622c31-c619-4f2b-a430-e9d0dcab5a13'::uuid, 'Chengbeng PKU Plane PP', 'expense'::transaction_type, '✈️', 13, true, 'a4748197-d403-4609-9526-62f35a93a960'::uuid, '2026-08-22T12:20:52.306465+00:00'::timestamptz),
  ('dc40369c-7323-4b0f-bf64-503592da2fb0'::uuid, 'Health Care', 'expense'::transaction_type, '🩹', 13, true, '679693e4-54e6-4819-84fa-eb067ffc0134'::uuid, '2026-10-16T14:22:52.210494+00:00'::timestamptz),
  ('e9f7ba61-0210-4262-bb48-fcfb4d548657'::uuid, 'Check-up', 'expense'::transaction_type, '🩺', 14, true, '679693e4-54e6-4819-84fa-eb067ffc0134'::uuid, '2026-08-03T04:21:33.896045+00:00'::timestamptz),
  ('bfc1c18c-c4e0-49c9-bb25-71a148f925b3'::uuid, 'Chengbeng Offerings', 'expense'::transaction_type, '🥢', 14, true, 'a4748197-d403-4609-9526-62f35a93a960'::uuid, '2026-08-22T12:19:37.729241+00:00'::timestamptz),
  ('140bdaea-4352-4ae4-8131-8bdd173e7e92'::uuid, 'Intimate', 'expense'::transaction_type, '🔒', 15, true, '679693e4-54e6-4819-84fa-eb067ffc0134'::uuid, '2026-08-01T07:03:45.274893+00:00'::timestamptz),
  ('7cfec0e7-1744-4180-a474-9a6e96b411a9'::uuid, 'Waisak Offerings', 'expense'::transaction_type, '🪷', 15, true, 'a4748197-d403-4609-9526-62f35a93a960'::uuid, '2026-08-22T12:36:42.712758+00:00'::timestamptz),
  ('50431c8e-6b81-4f00-82e4-cd92ae6bf764'::uuid, 'Ulambana Offerings', 'expense'::transaction_type, '🥢', 16, true, 'a4748197-d403-4609-9526-62f35a93a960'::uuid, '2026-08-22T12:22:02.588089+00:00'::timestamptz),
  ('c917c0cf-5138-446c-aaad-eb74bebd7252'::uuid, 'Ulambana Dana Paramita', 'expense'::transaction_type, '🧧', 17, true, 'a4748197-d403-4609-9526-62f35a93a960'::uuid, '2026-08-22T12:24:13.194827+00:00'::timestamptz),
  ('2ed4108f-bfe6-4fd8-a213-8dc7946ccb78'::uuid, 'g', 'expense'::transaction_type, '🏷️', 18, false, 'eee28822-1545-4a30-b034-eb5dd8b3e90e'::uuid, '2026-08-04T11:43:42.048085+00:00'::timestamptz),
  ('b666ddff-9093-4b9b-bac0-e0800ac7b169'::uuid, 'Mooncake Festival', 'expense'::transaction_type, '🥮', 18, true, 'a4748197-d403-4609-9526-62f35a93a960'::uuid, '2026-08-22T12:23:21.222872+00:00'::timestamptz),
  ('b79a76a2-f2be-4a1e-8859-c7c0c3c02d63'::uuid, 'F&B Supplies', 'expense'::transaction_type, '🧀', 19, true, '72ec2857-07e7-488d-9882-ffd4a7f90c67'::uuid, '2026-08-04T15:49:01.267477+00:00'::timestamptz),
  ('29814d99-cac5-452e-b47b-260525c2a232'::uuid, 'Papa Coki Offerings', 'expense'::transaction_type, '🥢', 19, true, 'a4748197-d403-4609-9526-62f35a93a960'::uuid, '2026-08-22T12:24:57.130069+00:00'::timestamptz),
  ('53bcc1a0-b521-48de-a2f2-dc1f28ade8f3'::uuid, 'Installments', 'expense'::transaction_type, '💳', 20, true, 'cb0b8884-7594-4c62-91ed-9135541e690f'::uuid, '2026-08-04T17:14:02.059036+00:00'::timestamptz),
  ('2dc4177c-b66c-4dd7-946a-9ea9138795c0'::uuid, 'Wants', 'expense'::transaction_type, '✌🏻', 21, false, 'cb0b8884-7594-4c62-91ed-9135541e690f'::uuid, '2026-08-04T17:14:19.487942+00:00'::timestamptz),
  ('467b85ed-96e1-427c-93c2-2f101f59eb21'::uuid, 'Needs', 'expense'::transaction_type, '📦', 24, false, '958a65ac-f409-4294-84a1-bc153755cc07'::uuid, '2026-08-11T09:45:52.901627+00:00'::timestamptz),
  ('52cde057-f77e-4bbb-b9d3-10e3624836e5'::uuid, 'Wants', 'expense'::transaction_type, '📦', 25, false, '958a65ac-f409-4294-84a1-bc153755cc07'::uuid, '2026-08-11T09:46:04.992253+00:00'::timestamptz),
  ('387dea24-5b6e-4c88-8f74-3d513321d90c'::uuid, 'Hio & Kimcua', 'expense'::transaction_type, '🏷️', 26, false, '0cfc7d68-5612-4af8-9e92-22c78eda660c'::uuid, '2026-08-24T07:02:56.560743+00:00'::timestamptz),
  ('c7c79a3e-27ae-4fa3-b179-44d313fc21bb'::uuid, 'Hio & Kimcua', 'expense'::transaction_type, '🎎', 28, false, '0cfc7d68-5612-4af8-9e92-22c78eda660c'::uuid, '2026-08-24T07:06:55.519266+00:00'::timestamptz),
  ('607b0e24-5d3d-40bf-9899-3ee57c11b3d7'::uuid, 'Kas Jajan Kantor Devi', 'expense'::transaction_type, '🍦', 29, true, 'eee28822-1545-4a30-b034-eb5dd8b3e90e'::uuid, '2026-09-10T03:44:39.805121+00:00'::timestamptz),
  ('3c4312b0-b6f4-4cde-aab0-752740fa1237'::uuid, 'BigBang Cosmos', 'expense'::transaction_type, '🥳', 30, true, 'eee28822-1545-4a30-b034-eb5dd8b3e90e'::uuid, '2026-09-20T15:03:27.115101+00:00'::timestamptz),
  ('221e3957-9862-4838-b588-c34f95e0a889'::uuid, 'Jajan Kantor Devi', 'expense'::transaction_type, '🧋', 31, false, 'eee28822-1545-4a30-b034-eb5dd8b3e90e'::uuid, '2026-10-20T08:55:27.065663+00:00'::timestamptz),
  ('08512540-f558-4017-a0c4-b6efb3cd85e6'::uuid, 'To be Reimbursed', 'expense'::transaction_type, '📜', 32, true, '958a65ac-f409-4294-84a1-bc153755cc07'::uuid, '2026-11-02T16:10:54.483537+00:00'::timestamptz),
  ('96647cd0-8fdf-41f6-a213-753b0f2503e3'::uuid, 'Supplies', 'expense'::transaction_type, '🏷️', 33, true, '72ec2857-07e7-488d-9882-ffd4a7f90c67'::uuid, '2026-11-24T04:16:50.989472+00:00'::timestamptz),
  ('d82c72be-5a0e-4842-a40b-f22b884a44d3'::uuid, 'Pre-loved Outfit', 'income'::transaction_type, '👕', 34, true, '21d8eb30-cbb1-4220-82b6-44a73a512e90'::uuid, '2026-11-26T08:31:05.565959+00:00'::timestamptz),
  ('7bd713b6-e7d2-4a2c-8417-180c9a7ecd80'::uuid, 'Other', 'expense'::transaction_type, '📦', 35, true, '958a65ac-f409-4294-84a1-bc153755cc07'::uuid, '2026-12-05T04:29:04.626261+00:00'::timestamptz)
on conflict (id) do nothing;
