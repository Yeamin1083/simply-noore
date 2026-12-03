-- ════════════════════════════════════════════════════════════════════════════
-- Simply Nooré · migration 002 · data retention for the free plan
--
-- Run after 001, in the SQL Editor. Safe to re-run.
--
-- The free plan allows 500 MB of database. Orders themselves are small
-- (~2 KB each with lines and history); the thing that grows is the audit log,
-- which keeps a full copy of a row on every change. This migration keeps the
-- database small and holds personal data only as long as it's useful:
--
--   what                                    after       action
--   ─────────────────────────────────────── ─────────── ──────────────────────────────
--   audit log: full row snapshots           90 days     drop snapshots, keep the
--                                                        who/when/what-changed summary
--   audit log entries                       3 years     delete
--   archived (soft-deleted) orders          1 year      delete permanently
--   finished orders (delivered, cancelled,  2 years     remove address, email, notes,
--     returned): customer personal data                 payer phone; keep order number,
--                                                        name, district, items, totals,
--                                                        dates (for accounts)
--   spam-limit counters                     2 days      delete
--
-- Periods live in private.retention_settings and can be changed with an UPDATE.
-- The job runs daily: via pg_cron when available, and also from the daily
-- keep-awake call (public.ping), so it runs even without pg_cron.
-- ════════════════════════════════════════════════════════════════════════════

-- ─── Settings ───────────────────────────────────────────────────────────────
create table if not exists private.retention_settings (
  id                         boolean primary key default true check (id),
  audit_snapshot_days        integer not null default 90   check (audit_snapshot_days  >= 7),
  audit_keep_days            integer not null default 1095 check (audit_keep_days      >= 90),
  archived_order_purge_days  integer not null default 365  check (archived_order_purge_days >= 30),
  personal_data_days         integer not null default 730  check (personal_data_days   >= 180),
  rate_limit_keep_days       integer not null default 2    check (rate_limit_keep_days >= 1),
  batch_size                 integer not null default 5000 check (batch_size between 100 and 50000),
  last_run_at                timestamptz,
  last_run_result            jsonb
);
insert into private.retention_settings (id) values (true) on conflict (id) do nothing;
alter table private.retention_settings enable row level security;

alter table public.orders add column if not exists personal_data_removed_at timestamptz;
comment on column public.orders.personal_data_removed_at is
  'Set when the retention job removed the address, email, notes and payer phone from a finished order.';

-- ─── The audit log is append-only, except for this maintenance job ──────────
create or replace function audit.block_changes()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_setting('simplynoore.retention', true) = 'on' then
    return coalesce(new, old);   -- the retention job is compacting old entries
  end if;
  raise exception 'The audit log is append-only.' using errcode = '42501';
end;
$$;

-- Personal-data removal must not copy the removed values back into the audit log
create or replace function audit.capture()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_j jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  new_j jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  diff  jsonb;
  pii   text[] := array['address', 'email', 'customer_note', 'payer_phone', 'internal_note'];
begin
  if current_setting('simplynoore.retention', true) = 'on' then
    -- maintenance: record that it happened, without any personal data
    insert into audit.log (table_name, record_id, action, actor_role, changed)
    values (tg_table_schema || '.' || tg_table_name, coalesce(new_j, old_j) ->> tg_argv[0], tg_op, 'retention',
            case when tg_op = 'DELETE' then jsonb_build_object('reason', 'retention policy')
                 else jsonb_build_object('personal_data_removed', true) end);
    return coalesce(new, old);
  end if;

  if tg_op = 'UPDATE' then
    select jsonb_object_agg(k, jsonb_build_array(old_j -> k, new_j -> k))
      into diff
    from jsonb_object_keys(new_j) k
    where k not in ('updated_at', 'updated_by', 'version')
      and (old_j -> k) is distinct from (new_j -> k);
    if diff is null then
      return new;
    end if;
  end if;

  insert into audit.log (table_name, record_id, action, actor_id, actor_email, actor_role, changed, old_row, new_row)
  values (
    tg_table_schema || '.' || tg_table_name,
    coalesce(new_j, old_j) ->> tg_argv[0],
    tg_op,
    auth.uid(),
    private.actor_email(),
    coalesce(private.current_staff_role(), case when auth.uid() is null then 'anon' else 'authenticated' end),
    diff,
    old_j,
    new_j
  );
  return coalesce(new, old);
end;
$$;

-- Maintenance must not bump versions or stamp a user on old orders
create or replace function private.stamp_row()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := now();
    new.updated_at := now();
    new.created_by := coalesce(new.created_by, auth.uid());
    new.updated_by := auth.uid();
  elsif current_setting('simplynoore.retention', true) = 'on' then
    new.created_at := old.created_at;
    new.created_by := old.created_by;
    new.updated_at := old.updated_at;
    new.updated_by := old.updated_by;
  else
    new.created_at := old.created_at;
    new.created_by := old.created_by;
    new.updated_at := now();
    new.updated_by := auth.uid();
  end if;
  return new;
end;
$$;

create or replace function private.bump_version()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.version := 1;
  elsif current_setting('simplynoore.retention', true) = 'on' then
    new.version := old.version;
  else
    new.version := old.version + 1;
  end if;
  return new;
end;
$$;

-- ─── The job ────────────────────────────────────────────────────────────────
create or replace function private.apply_retention()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  cfg        private.retention_settings;
  n_snap     int := 0;
  n_audit    int := 0;
  n_archived int := 0;
  n_pii      int := 0;
  n_rate     int := 0;
  result     jsonb;
begin
  -- one run at a time
  if not pg_try_advisory_xact_lock(hashtext('simplynoore.retention')) then
    return jsonb_build_object('skipped', 'already running');
  end if;
  select * into cfg from private.retention_settings where id;
  perform set_config('simplynoore.retention', 'on', true);   -- this transaction only

  -- 1. Audit log: drop full snapshots after N days (keep the what-changed summary)
  with old_rows as (
    select id from audit.log
    where occurred_at < now() - make_interval(days => cfg.audit_snapshot_days)
      and (old_row is not null or new_row is not null)
    order by id
    limit cfg.batch_size
  )
  update audit.log a set old_row = null, new_row = null
  from old_rows where a.id = old_rows.id;
  get diagnostics n_snap = row_count;

  -- 2. Audit log: delete entries older than the keep period
  with old_rows as (
    select id from audit.log
    where occurred_at < now() - make_interval(days => cfg.audit_keep_days)
    order by id
    limit cfg.batch_size
  )
  delete from audit.log a using old_rows where a.id = old_rows.id;
  get diagnostics n_audit = row_count;

  -- 3. Archived orders: delete permanently after the purge period
  with doomed as (
    select id from public.orders
    where deleted_at is not null
      and deleted_at < now() - make_interval(days => cfg.archived_order_purge_days)
    order by deleted_at
    limit least(cfg.batch_size, 1000)
  ), e as (
    delete from public.order_events ev using doomed where ev.order_id = doomed.id
  ), i as (
    delete from public.order_items it using doomed where it.order_id = doomed.id
  )
  select count(*) into n_archived from doomed;
  delete from public.orders o
  where o.deleted_at is not null
    and o.deleted_at < now() - make_interval(days => cfg.archived_order_purge_days)
    and not exists (select 1 from public.order_items it where it.order_id = o.id)
    and not exists (select 1 from public.order_events ev where ev.order_id = o.id);

  -- 4. Finished orders: remove personal data after the retention period
  with finished as (
    select id from public.orders
    where personal_data_removed_at is null
      and status in ('delivered', 'cancelled', 'returned')
      and coalesce(delivered_at, cancelled_at, returned_at, updated_at) < now() - make_interval(days => cfg.personal_data_days)
    order by created_at
    limit least(cfg.batch_size, 2000)
  )
  update public.orders o set
    address = '[removed]',
    email = null,
    customer_note = null,
    payer_phone = null,
    internal_note = null,
    personal_data_removed_at = now()
  from finished where o.id = finished.id;
  get diagnostics n_pii = row_count;

  -- …and from those orders' audit history and timeline notes
  if n_pii > 0 then
    update audit.log a set
      old_row = null,
      new_row = null,
      changed = case when a.changed is null then null
                     else a.changed - array['address', 'email', 'customer_note', 'payer_phone', 'internal_note'] end
    where a.table_name = 'public.orders'
      and a.record_id in (select id from public.orders where personal_data_removed_at >= now() - interval '1 minute');
    update public.order_events ev set message = '[note removed]'
    where ev.kind in ('note', 'edit') and ev.message is not null and ev.message <> '[note removed]'
      and ev.order_id in (select id from public.orders where personal_data_removed_at >= now() - interval '1 minute');
  end if;

  -- 5. Spam-limit counters
  delete from private.rate_limits where window_start < now() - make_interval(days => cfg.rate_limit_keep_days);
  get diagnostics n_rate = row_count;

  result := jsonb_build_object(
    'ran_at', now(),
    'audit_snapshots_compacted', n_snap,
    'audit_entries_deleted', n_audit,
    'archived_orders_deleted', n_archived,
    'orders_personal_data_removed', n_pii,
    'rate_limit_rows_deleted', n_rate
  );
  update private.retention_settings set last_run_at = now(), last_run_result = result where id;
  return result;
end;
$$;

-- Runs the job if it hasn't run in the last 20 hours
create or replace function private.maybe_apply_retention()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  last timestamptz;
begin
  select last_run_at into last from private.retention_settings where id;
  if last is null or last < now() - interval '20 hours' then
    perform private.apply_retention();
  end if;
exception when others then
  -- never let maintenance break the caller
  raise warning 'retention job failed: %', sqlerrm;
end;
$$;

-- The daily keep-awake call also runs maintenance (no pg_cron needed)
create or replace function public.ping()
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.maybe_apply_retention();
  return 'ok';
end;
$$;

-- ─── Storage report (owners and managers) ───────────────────────────────────
create or replace function public.staff_storage_report()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  cfg private.retention_settings;
begin
  perform private.require_staff('manager');
  select * into cfg from private.retention_settings where id;
  return jsonb_build_object(
    'databaseBytes', pg_database_size(current_database()),
    'limitBytes', 500 * 1024 * 1024,
    'tables', (
      select jsonb_object_agg(t.name, pg_total_relation_size(t.reg))
      from (values ('orders', 'public.orders'::regclass), ('order_items', 'public.order_items'::regclass),
                   ('order_events', 'public.order_events'::regclass), ('audit_log', 'audit.log'::regclass)) t(name, reg)
    ),
    'orders', (select count(*) from public.orders),
    'lastRetentionRun', cfg.last_run_at,
    'lastRetentionResult', cfg.last_run_result,
    'policy', jsonb_build_object(
      'auditSnapshotDays', cfg.audit_snapshot_days,
      'auditKeepDays', cfg.audit_keep_days,
      'archivedOrderPurgeDays', cfg.archived_order_purge_days,
      'personalDataDays', cfg.personal_data_days
    )
  );
end;
$$;

-- ─── Schedule with pg_cron when available (Supabase: Database → Extensions) ─
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.unschedule(jobid) from cron.job where jobname = 'simplynoore-retention';
    perform cron.schedule('simplynoore-retention', '40 21 * * *', 'select private.apply_retention()');  -- 03:40 Dhaka
  end if;
exception when others then
  raise notice 'pg_cron not scheduled (%). The daily keep-awake call runs retention instead.', sqlerrm;
end;
$$;

-- ─── Grants ─────────────────────────────────────────────────────────────────
revoke all on function private.apply_retention(), private.maybe_apply_retention() from public, anon, authenticated;
revoke all on function public.staff_storage_report() from public, anon;
grant execute on function public.staff_storage_report() to authenticated;
revoke all on function public.ping() from public;
grant execute on function public.ping() to anon, authenticated;
