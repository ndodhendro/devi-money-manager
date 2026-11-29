-- Remove Needs/Wants (budget_group) and record the v2 close model.
-- Safe to re-run. Does not rewrite month_closes numeric snapshots.

-- Merge active categories that share type + name + parent and differ only by budget_group.
-- Keep the oldest created_at row. Repoint references, then delete the duplicates.
do $$
declare
  grp record;
  keeper uuid;
  dup_ids uuid[];
  keep_bucket uuid;
begin
  if not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'categories'
      and column_name = 'budget_group'
  ) then
    return;
  end if;

  loop
    select c.type, c.name, c.parent_id
      into grp
    from categories c
    where c.is_active
    group by c.type, c.name, c.parent_id
    having count(*) > 1
    limit 1;

    exit when not found;

    select c.id
      into keeper
    from categories c
    where c.is_active
      and c.type = grp.type
      and c.name = grp.name
      and c.parent_id is not distinct from grp.parent_id
    order by c.created_at asc, c.id asc
    limit 1;

    select array_agg(c.id)
      into dup_ids
    from categories c
    where c.is_active
      and c.type = grp.type
      and c.name = grp.name
      and c.parent_id is not distinct from grp.parent_id
      and c.id <> keeper;

    if dup_ids is null then
      exit;
    end if;

    update transactions
      set category_id = keeper
    where category_id = any (dup_ids);

    update recurring_bills
      set category_id = keeper
    where category_id = any (dup_ids);

    select b.id
      into keep_bucket
    from buckets b
    where b.is_active
      and (
        b.category_id = keeper
        or b.category_id = any (dup_ids)
      )
    order by (b.category_id = keeper) desc, b.created_at asc, b.id asc
    limit 1;

    if keep_bucket is not null then
      update buckets
        set category_id = keeper
      where id = keep_bucket
        and category_id is distinct from keeper;

      update buckets
        set is_active = false
      where is_active
        and category_id = any (dup_ids)
        and id <> keep_bucket;
    end if;

    update buckets
      set category_id = keeper
    where category_id = any (dup_ids);

    update categories
      set parent_id = keeper
    where parent_id = any (dup_ids);

    delete from categories
    where id = any (dup_ids);
  end loop;
end $$;

drop index if exists categories_name_parent_budget_active_uidx;
drop index if exists categories_name_parent_active_null_budget_uidx;
drop index if exists categories_name_parent_uidx;

create unique index if not exists categories_name_parent_active_uidx
  on categories (
    type,
    name,
    (coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid))
  )
  where is_active = true;

alter table categories drop column if exists budget_group;
alter table buckets drop column if exists budget_group;
alter table transactions drop column if exists budget_group;
alter table recurring_bills drop column if exists budget_group;

alter table month_closes
  add column if not exists close_model text;

alter table month_closes
  add column if not exists opening_unplanned_next numeric(14, 2) not null default 0;

comment on column month_closes.close_model is
  'v2 = one leftover allocated to Emergency Fund, Investment, or Unplanned. Null keeps a legacy snapshot.';
comment on column month_closes.opening_unplanned_next is
  'v2 amount of the leftover carried into the next month Unplanned allowance.';
