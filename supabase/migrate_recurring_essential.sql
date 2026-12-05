-- Essential flag for monthly estimates that count toward the Emergency Fund Goal.
-- Lines left false stay in the month plan and are excluded from the goal.
-- Existing rows default to essential so the goal does not drop until marked otherwise.
-- Jalankan sekali di Supabase SQL Editor.

alter table recurring_bills
  add column if not exists essential boolean not null default true;

comment on column recurring_bills.essential is
  'When false, the estimate stays in Planned but is excluded from the Emergency Fund Goal';
