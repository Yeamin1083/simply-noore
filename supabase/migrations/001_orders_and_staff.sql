-- ════════════════════════════════════════════════════════════════════════════
-- Simply Nooré · migration 001 · orders, staff, audit and tracking
--
-- Run once in Supabase: Dashboard → SQL Editor → New query → paste → Run.
-- Re-running is safe: objects are created only if missing; functions,
-- triggers and policies are replaced.
--
-- Design
--   • Money is whole taka (integer). No floating point anywhere.
--   • Business tables carry audit columns: created/updated at & by, a
--     version number for optimistic locking, and soft delete.
--   • Every insert/update/delete on orders and staff is written to audit.log
--     with the acting user, their role and a field-level diff.
--   • Orders run two independent state machines, enforced in the database:
--       fulfilment  pending → confirmed → packed → shipped → delivered
--                   (cancel before shipping; return after shipping)
--       payment     unpaid (cash on delivery) → verified on delivery
--                   awaiting_verification → verified | rejected; verified → refunded
--   • order_events is the order timeline; customer-visible entries power the
--     tracking page.
--   • Customers never touch tables. They call place_order() and track_order().
--     Staff read through row-level security and change data only through the
--     staff_* functions, which check role, version and transition rules.
--   • SECURITY DEFINER functions use an empty search_path and fully qualified
--     names (Supabase's recommended hardening).
-- ════════════════════════════════════════════════════════════════════════════

create schema if not exists audit;
create schema if not exists private;
revoke all on schema audit, private from public;

-- ─────────────────────────────────────────────────────────────────────────────
-- Staff
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.staff (
  email        text primary key check (email = lower(email) and email like '%_@_%'),
  display_name text check (display_name is null or char_length(display_name) <= 80),
  role         text not null default 'staff' check (role in ('owner', 'manager', 'staff')),
  active       boolean not null default true,
  created_at   timestamptz not null default now(),
  created_by   uuid,
  updated_at   timestamptz not null default now(),
  updated_by   uuid
);
comment on table public.staff is
  'People allowed into the admin panel. Each also needs a user in Authentication → Users with the same, confirmed email.';
comment on column public.staff.role is
  'owner: everything incl. staff management · manager: orders, payments, refunds, returns, archive, audit log · staff: day-to-day orders';

-- Role of the signed-in user, or null unless they are active staff with a confirmed email
create or replace function private.current_staff_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select s.role
  from public.staff s
  join auth.users u on lower(u.email) = s.email
  where u.id = auth.uid()
    and u.email_confirmed_at is not null
    and s.active
  limit 1;
$$;

create or replace function private.require_staff(min_role text default 'staff')
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r text := private.current_staff_role();
  have int := case r when 'owner' then 3 when 'manager' then 2 when 'staff' then 1 else 0 end;
  need int := case min_role when 'owner' then 3 when 'manager' then 2 else 1 end;
begin
  if have = 0 then
    raise exception 'Please sign in with a staff account.' using errcode = '42501';
  end if;
  if have < need then
    raise exception 'Your role (%) can''t do this. Ask a % or the owner.', r, min_role using errcode = '42501';
  end if;
  return r;
end;
$$;

create or replace function private.actor_email()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select lower(u.email) from auth.users u where u.id = auth.uid();
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- Audit log (append-only)
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists audit.log (
  id          bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),
  table_name  text not null,
  record_id   text not null,
  action      text not null check (action in ('INSERT', 'UPDATE', 'DELETE')),
  actor_id    uuid,
  actor_email text,
  actor_role  text,     -- 'anon' for website checkout, otherwise the staff role
  changed     jsonb,    -- updates only: {"field": [old, new]}
  old_row     jsonb,
  new_row     jsonb
);
create index if not exists audit_log_record_idx on audit.log (table_name, record_id, occurred_at desc);
create index if not exists audit_log_time_idx   on audit.log (occurred_at desc);

-- Nobody may rewrite history, not even through the API
create or replace function audit.block_changes()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'The audit log is append-only.' using errcode = '42501';
end;
$$;
drop trigger if exists audit_log_immutable on audit.log;
create trigger audit_log_immutable before update or delete on audit.log
  for each row execute function audit.block_changes();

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
begin
  if tg_op = 'UPDATE' then
    select jsonb_object_agg(k, jsonb_build_array(old_j -> k, new_j -> k))
      into diff
    from jsonb_object_keys(new_j) k
    where k not in ('updated_at', 'updated_by', 'version')
      and (old_j -> k) is distinct from (new_j -> k);
    if diff is null then
      return new;   -- nothing meaningful changed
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

-- Maintains created/updated stamps (and version where the table has one)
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
  else
    new.version := old.version + 1;
  end if;
  return new;
end;
$$;

drop trigger if exists staff_stamp on public.staff;
create trigger staff_stamp before insert or update on public.staff
  for each row execute function private.stamp_row();
drop trigger if exists staff_audit on public.staff;
create trigger staff_audit after insert or update or delete on public.staff
  for each row execute function audit.capture('email');

-- ─────────────────────────────────────────────────────────────────────────────
-- Orders
-- ─────────────────────────────────────────────────────────────────────────────
create sequence if not exists public.order_number_seq start 10001;

create table if not exists public.orders (
  id                  text primary key
                      default ('SN-' || to_char(now() at time zone 'Asia/Dhaka', 'YYMM') || '-' || nextval('public.order_number_seq')),

  -- customer and delivery
  customer_name       text not null check (char_length(btrim(customer_name)) between 2 and 120),
  phone               text not null check (phone ~ '^01[3-9][0-9]{8}$'),
  email               text check (email is null or (char_length(email) <= 160 and email like '%_@_%')),
  district            text not null check (char_length(btrim(district)) between 2 and 60),
  address             text not null check (char_length(btrim(address)) between 5 and 500),
  customer_note       text check (customer_note is null or char_length(customer_note) <= 500),

  -- money, whole taka
  subtotal            integer not null check (subtotal >= 0),
  discount            integer not null default 0 check (discount >= 0),
  delivery_charge     integer not null default 0 check (delivery_charge >= 0),
  total               integer not null check (total >= 0),
  coupon_code         text check (coupon_code is null or coupon_code ~ '^[A-Z0-9_-]{2,40}$'),
  constraint orders_total_matches check (total = greatest(0, subtotal - discount + delivery_charge)),

  -- fulfilment
  status              text not null default 'pending'
                      check (status in ('pending', 'confirmed', 'packed', 'shipped', 'delivered', 'cancelled', 'returned')),
  confirmed_at        timestamptz,
  packed_at           timestamptz,
  shipped_at          timestamptz,
  delivered_at        timestamptz,
  cancelled_at        timestamptz,
  returned_at         timestamptz,
  cancel_reason       text check (cancel_reason is null or char_length(cancel_reason) between 3 and 300),
  courier             text check (courier is null or char_length(courier) <= 60),
  tracking_number     text check (tracking_number is null or char_length(tracking_number) <= 80),

  -- payment
  payment_method      text not null check (payment_method in ('cod', 'bkash', 'nagad', 'card')),
  payment_status      text not null
                      check (payment_status in ('unpaid', 'awaiting_verification', 'verified', 'rejected', 'refunded')),
  payment_reference   text check (payment_reference is null or char_length(payment_reference) <= 60),
  payer_phone         text check (payer_phone is null or payer_phone ~ '^01[3-9][0-9]{8}$'),
  payment_verified_at timestamptz,
  payment_verified_by uuid,
  payment_note        text check (payment_note is null or char_length(payment_note) <= 300),

  -- provenance and idempotency
  source              text not null default 'website' check (source in ('website', 'phone', 'whatsapp', 'admin')),
  idempotency_key     uuid unique,
  internal_note       text check (internal_note is null or char_length(internal_note) <= 1000),

  -- audit
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  version             integer not null default 1,
  deleted_at          timestamptz,
  deleted_by          uuid,
  delete_reason       text,

  constraint orders_cancel_has_reason check (status <> 'cancelled' or (cancel_reason is not null and cancelled_at is not null)),
  constraint orders_cod_payment_states check (payment_method <> 'cod' or payment_status in ('unpaid', 'verified', 'refunded'))
);
comment on table public.orders is
  'Customer orders. Change status, payment and details only through the staff_* functions so rules and history are kept.';

create index if not exists orders_created_idx on public.orders (created_at desc) where deleted_at is null;
create index if not exists orders_status_idx  on public.orders (status, created_at desc) where deleted_at is null;
create index if not exists orders_payment_idx on public.orders (payment_status, created_at desc) where deleted_at is null;
create index if not exists orders_phone_idx   on public.orders (phone);

-- What was bought, at the price paid (a snapshot; product edits don't change it)
create table if not exists public.order_items (
  order_id   text not null references public.orders (id) on delete restrict,
  line_no    smallint not null check (line_no between 1 and 50),
  product_id text check (product_id is null or char_length(product_id) <= 80),
  variant_id text check (variant_id is null or char_length(variant_id) <= 80),
  title      text not null check (char_length(title) between 1 and 160),
  color_name text check (color_name is null or char_length(color_name) <= 60),
  size       text check (size is null or char_length(size) <= 20),
  unit_price integer not null check (unit_price between 0 and 500000),
  quantity   smallint not null check (quantity between 1 and 20),
  line_total integer generated always as (unit_price * quantity) stored,
  created_at timestamptz not null default now(),
  primary key (order_id, line_no)
);

-- The order's timeline. customer_visible entries appear on the tracking page.
create table if not exists public.order_events (
  id               bigint generated always as identity primary key,
  order_id         text not null references public.orders (id) on delete restrict,
  occurred_at      timestamptz not null default now(),
  kind             text not null check (kind in ('placed', 'status', 'payment', 'courier', 'note', 'edit')),
  from_value       text,
  to_value         text,
  message          text check (message is null or char_length(message) <= 500),
  customer_visible boolean not null default false,
  actor_id         uuid,
  actor_email      text
);
create index if not exists order_events_order_idx on public.order_events (order_id, occurred_at, id);

-- Fixed-window counters for spam limits
create table if not exists private.rate_limits (
  bucket       text not null,
  window_start timestamptz not null,
  hits         integer not null default 0,
  primary key (bucket, window_start)
);

drop trigger if exists orders_stamp on public.orders;
create trigger orders_stamp before insert or update on public.orders
  for each row execute function private.stamp_row();
drop trigger if exists orders_version on public.orders;
create trigger orders_version before insert or update on public.orders
  for each row execute function private.bump_version();
drop trigger if exists orders_audit on public.orders;
create trigger orders_audit after insert or update or delete on public.orders
  for each row execute function audit.capture('id');

-- ─────────────────────────────────────────────────────────────────────────────
-- Rules
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function private.allowed_next_status(cur text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case cur
    when 'pending'   then array['confirmed', 'cancelled']
    when 'confirmed' then array['packed', 'cancelled']
    when 'packed'    then array['shipped', 'cancelled']
    when 'shipped'   then array['delivered', 'returned']
    when 'delivered' then array['returned']
    else array[]::text[]
  end;
$$;

create or replace function private.allowed_next_payment(cur text, method text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case
    when cur = 'unpaid'                then array['verified']                         -- cash received
    when cur = 'awaiting_verification' then array['verified', 'rejected']
    when cur = 'rejected'              then array['awaiting_verification', 'verified'] -- customer re-sent / found it
    when cur = 'verified'              then array['refunded']
    else array[]::text[]
  end;
$$;

create or replace function private.status_message(s text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case s
    when 'pending'   then 'Order received'
    when 'confirmed' then 'Order confirmed'
    when 'packed'    then 'Packed and ready for the courier'
    when 'shipped'   then 'On its way'
    when 'delivered' then 'Delivered'
    when 'cancelled' then 'Order cancelled'
    when 'returned'  then 'Returned'
  end;
$$;

-- Returns false once a bucket goes over its limit in the current window
create or replace function private.hit_rate_limit(p_bucket text, p_limit int, p_window interval)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  secs double precision := extract(epoch from p_window);
  w timestamptz := to_timestamp(floor(extract(epoch from now()) / secs) * secs);
  n int;
begin
  insert into private.rate_limits as rl (bucket, window_start, hits) values (p_bucket, w, 1)
  on conflict (bucket, window_start) do update set hits = rl.hits + 1
  returning rl.hits into n;
  if random() < 0.02 then
    delete from private.rate_limits where window_start < now() - interval '2 days';
  end if;
  return n <= p_limit;
end;
$$;

-- First address in X-Forwarded-For, as passed through by Supabase's API gateway
create or replace function private.client_ip()
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  h text := current_setting('request.headers', true);
begin
  if h is null or h = '' then
    return null;
  end if;
  return nullif(btrim(split_part(coalesce(h::jsonb ->> 'x-forwarded-for', ''), ',', 1)), '');
exception when others then
  return null;
end;
$$;

create or replace function private.log_event(
  p_order_id text, p_kind text, p_from text, p_to text, p_message text, p_visible boolean
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.order_events (order_id, kind, from_value, to_value, message, customer_visible, actor_id, actor_email)
  values (p_order_id, p_kind, p_from, p_to, p_message, p_visible, auth.uid(), private.actor_email());
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- Checkout
-- place_order validates everything, recalculates the totals, stores the line
-- items and starts the timeline. It is idempotent: sending the same
-- idempotencyKey again (double tap, retry after a dropped connection) returns
-- the original order instead of creating a second one.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.place_order(p jsonb)
returns table (order_id text, total integer, status text, payment_status text, created_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_key      uuid;
  v_phone    text := regexp_replace(coalesce(p->>'phone', ''), '\D', '', 'g');
  v_items    jsonb := coalesce(p->'items', '[]'::jsonb);
  v_item     jsonb;
  v_line     int := 0;
  v_qty      int;
  v_price    int;
  v_subtotal int := 0;
  v_discount int := greatest(0, coalesce((p->>'discount')::int, 0));
  v_delivery int := greatest(0, coalesce((p->>'deliveryCharge')::int, 0));
  v_method   text := lower(coalesce(p->>'paymentMethod', ''));
  v_pay      text;
  v_ref      text := nullif(upper(btrim(coalesce(p->>'paymentReference', ''))), '');
  v_payer    text := nullif(regexp_replace(coalesce(p->>'payerPhone', ''), '\D', '', 'g'), '');
  v_ip       text := private.client_ip();
  v_id       text;
begin
  begin
    v_key := (p->>'idempotencyKey')::uuid;
  exception when others then
    v_key := null;
  end;
  if v_key is null then
    raise exception 'Something went wrong preparing your order. Please refresh the page and try again.' using errcode = '22023';
  end if;

  -- Retry of an order we already have: return it unchanged
  return query
    select o.id, o.total, o.status, o.payment_status, o.created_at
    from public.orders o where o.idempotency_key = v_key;
  if found then
    return;
  end if;

  -- Validation (these messages are shown to the customer)
  if char_length(btrim(coalesce(p->>'customerName', ''))) < 2 then
    raise exception 'Enter the recipient''s name.' using errcode = '22023';
  end if;
  if v_phone !~ '^01[3-9][0-9]{8}$' then
    raise exception 'Enter a valid 11-digit Bangladesh mobile number (01XXXXXXXXX).' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p->>'district', ''))) < 2 then
    raise exception 'Choose a district.' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p->>'address', ''))) < 5 then
    raise exception 'Enter the full delivery address.' using errcode = '22023';
  end if;
  if jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) = 0 then
    raise exception 'Your bag is empty.' using errcode = '22023';
  end if;
  if jsonb_array_length(v_items) > 30 then
    raise exception 'That''s a lot of items for one order. Please call us for bulk orders.' using errcode = '22023';
  end if;
  if v_method not in ('cod', 'bkash', 'nagad', 'card') then
    raise exception 'Choose a payment method.' using errcode = '22023';
  end if;
  if v_method in ('bkash', 'nagad') and v_ref is null then
    raise exception 'Enter the transaction ID (TrxID) from your % payment.', initcap(v_method) using errcode = '22023';
  end if;
  if v_payer is not null and v_payer !~ '^01[3-9][0-9]{8}$' then
    raise exception 'Enter the 11-digit number you paid from.' using errcode = '22023';
  end if;

  -- Spam limits: 5 orders per phone and 20 per connection, per hour
  if not private.hit_rate_limit('order-phone:' || v_phone, 5, interval '1 hour') then
    raise exception 'Too many orders from this number in the last hour. Please call or WhatsApp us to finish your order.'
      using errcode = 'P0429';
  end if;
  if v_ip is not null and not private.hit_rate_limit('order-ip:' || v_ip, 20, interval '1 hour') then
    raise exception 'Too many orders from this connection. Please try again later.' using errcode = 'P0429';
  end if;

  -- Totals are recalculated here; numbers from the browser are not trusted
  for v_item in select * from jsonb_array_elements(v_items) loop
    begin
      v_qty   := (v_item->>'quantity')::int;
      v_price := (v_item->>'unitPrice')::int;
    exception when others then
      v_qty := 0;
    end;
    if coalesce(v_qty, 0) < 1 or v_qty > 20 or coalesce(v_price, -1) < 0 or v_price > 500000
       or char_length(btrim(coalesce(v_item->>'title', ''))) = 0 then
      raise exception 'One of the items in your bag isn''t valid. Please remove it and add it again.' using errcode = '22023';
    end if;
    v_subtotal := v_subtotal + v_qty * v_price;
  end loop;
  v_discount := least(v_discount, floor(v_subtotal * 0.30)::int);  -- coupons are checked server-side in phase 3
  v_delivery := least(v_delivery, 1000);

  v_pay := case when v_method = 'cod' then 'unpaid' else 'awaiting_verification' end;

  insert into public.orders (
    customer_name, phone, email, district, address, customer_note,
    subtotal, discount, delivery_charge, total, coupon_code,
    status, payment_method, payment_status, payment_reference, payer_phone,
    source, idempotency_key
  ) values (
    btrim(p->>'customerName'), v_phone, nullif(lower(btrim(coalesce(p->>'email', ''))), ''),
    btrim(p->>'district'), btrim(p->>'address'), nullif(btrim(coalesce(p->>'note', '')), ''),
    v_subtotal, v_discount, v_delivery, greatest(0, v_subtotal - v_discount + v_delivery),
    nullif(upper(btrim(coalesce(p->>'couponCode', ''))), ''),
    'pending', v_method, v_pay, v_ref, v_payer,
    'website', v_key
  )
  returning public.orders.id into v_id;

  for v_item in select * from jsonb_array_elements(v_items) loop
    v_line := v_line + 1;
    insert into public.order_items (order_id, line_no, product_id, variant_id, title, color_name, size, unit_price, quantity)
    values (
      v_id, v_line,
      left(v_item->>'productId', 80), left(v_item->>'variantId', 80),
      left(btrim(v_item->>'title'), 160), left(v_item->>'colorName', 60), left(v_item->>'size', 20),
      (v_item->>'unitPrice')::int, (v_item->>'quantity')::int
    );
  end loop;

  perform private.log_event(v_id, 'placed', null, 'pending', 'Order received', true);
  if v_pay = 'awaiting_verification' then
    perform private.log_event(v_id, 'payment', null, v_pay, 'Checking your ' || initcap(v_method) || ' payment', true);
  end if;

  return query
    select o.id, o.total, o.status, o.payment_status, o.created_at from public.orders o where o.id = v_id;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- Tracking
-- Needs the order number AND the phone used at checkout; guesses are limited.
-- Returns only what the tracking page shows (no address or payment details)
-- and the customer-visible timeline.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.track_order(p_order_id text, p_phone text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.orders;
  v_ip text := private.client_ip();
begin
  if not private.hit_rate_limit('track-ip:' || coalesce(v_ip, 'unknown'), 30, interval '10 minutes') then
    raise exception 'Too many lookups. Please wait a few minutes and try again.' using errcode = 'P0429';
  end if;

  select * into o from public.orders x
  where upper(x.id) = upper(btrim(coalesce(p_order_id, '')))
    and x.phone = right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 11)
    and x.deleted_at is null;
  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'id', o.id,
    'createdAt', o.created_at,
    'status', o.status,
    'paymentMethod', o.payment_method,
    'paymentStatus', o.payment_status,
    'district', o.district,
    'subtotal', o.subtotal,
    'discount', o.discount,
    'deliveryCharge', o.delivery_charge,
    'total', o.total,
    'courier', o.courier,
    'trackingNumber', o.tracking_number,
    'items', (select coalesce(jsonb_agg(jsonb_build_object(
                'title', i.title, 'colorName', i.color_name, 'size', i.size,
                'quantity', i.quantity, 'unitPrice', i.unit_price) order by i.line_no), '[]'::jsonb)
              from public.order_items i where i.order_id = o.id),
    'timeline', (select coalesce(jsonb_agg(jsonb_build_object(
                   'at', e.occurred_at, 'kind', e.kind, 'status', e.to_value, 'message', e.message)
                   order by e.occurred_at, e.id), '[]'::jsonb)
                 from public.order_events e where e.order_id = o.id and e.customer_visible)
  );
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- Staff actions
-- Each one checks the caller's role, locks the order, checks the version the
-- caller last saw (so two people can't overwrite each other), applies the
-- transition rules and writes the timeline. The audit log is written by trigger.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function private.lock_order(p_order_id text, p_expected_version int)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.orders;
begin
  select * into o from public.orders x where x.id = p_order_id and x.deleted_at is null for update;
  if not found then
    raise exception 'Order % wasn''t found.', p_order_id using errcode = 'P0002';
  end if;
  if p_expected_version is null then
    raise exception 'Missing version. Refresh the page and try again.' using errcode = '22023';
  end if;
  if o.version <> p_expected_version then
    raise exception 'Someone else changed order % a moment ago. Refresh to see the latest, then try again.', p_order_id
      using errcode = '40001';
  end if;
  return o;
end;
$$;

create or replace function public.staff_set_order_status(
  p_order_id text,
  p_status text,
  p_expected_version int,
  p_reason text default null,
  p_courier text default null,
  p_tracking_number text default null
)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.orders;
  v_prev text;
  v_cod_collected boolean;
begin
  perform private.require_staff(case when p_status = 'returned' then 'manager' else 'staff' end);
  o := private.lock_order(p_order_id, p_expected_version);
  v_prev := o.status;

  if not (p_status = any (private.allowed_next_status(o.status))) then
    raise exception 'An order that is % can''t be marked %. Next step: %.',
      o.status, p_status, coalesce(nullif(array_to_string(private.allowed_next_status(o.status), ' or '), ''), 'none')
      using errcode = '22023';
  end if;
  if p_status in ('cancelled', 'returned') and char_length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Add a reason.' using errcode = '22023';
  end if;
  if p_status = 'shipped' and coalesce(nullif(btrim(p_courier), ''), o.courier) is null then
    raise exception 'Add the courier before marking the order shipped.' using errcode = '22023';
  end if;
  if p_status = 'confirmed' and o.payment_status in ('awaiting_verification', 'rejected') then
    raise exception 'Confirm the % payment first.', initcap(o.payment_method) using errcode = '22023';
  end if;

  v_cod_collected := p_status = 'delivered' and o.payment_method = 'cod' and o.payment_status = 'unpaid';

  update public.orders x set
    status              = p_status,
    confirmed_at        = case when p_status = 'confirmed' then now() else x.confirmed_at end,
    packed_at           = case when p_status = 'packed'    then now() else x.packed_at end,
    shipped_at          = case when p_status = 'shipped'   then now() else x.shipped_at end,
    delivered_at        = case when p_status = 'delivered' then now() else x.delivered_at end,
    cancelled_at        = case when p_status = 'cancelled' then now() else x.cancelled_at end,
    returned_at         = case when p_status = 'returned'  then now() else x.returned_at end,
    cancel_reason       = case when p_status = 'cancelled' then btrim(p_reason) else x.cancel_reason end,
    courier             = coalesce(nullif(btrim(p_courier), ''), x.courier),
    tracking_number     = coalesce(nullif(btrim(p_tracking_number), ''), x.tracking_number),
    payment_status      = case when v_cod_collected then 'verified' else x.payment_status end,
    payment_verified_at = case when v_cod_collected then now() else x.payment_verified_at end,
    payment_verified_by = case when v_cod_collected then auth.uid() else x.payment_verified_by end
  where x.id = o.id
  returning * into o;

  perform private.log_event(o.id, 'status', v_prev, p_status,
    private.status_message(p_status)
      || case when p_status = 'shipped' then ' with ' || o.courier || coalesce(' · tracking ' || o.tracking_number, '') else '' end
      || case when p_status in ('cancelled', 'returned') then ': ' || btrim(p_reason) else '' end,
    true);
  if v_cod_collected then
    perform private.log_event(o.id, 'payment', 'unpaid', 'verified', 'Cash collected on delivery', false);
  end if;
  return o;
end;
$$;

create or replace function public.staff_set_payment_status(
  p_order_id text, p_payment_status text, p_expected_version int, p_note text default null
)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.orders;
  v_prev text;
begin
  perform private.require_staff(case when p_payment_status = 'refunded' then 'manager' else 'staff' end);
  o := private.lock_order(p_order_id, p_expected_version);
  v_prev := o.payment_status;

  if not (p_payment_status = any (private.allowed_next_payment(o.payment_status, o.payment_method))) then
    raise exception 'A payment that is % can''t be marked %.',
      replace(o.payment_status, '_', ' '), replace(p_payment_status, '_', ' ') using errcode = '22023';
  end if;
  if o.payment_method = 'cod' and p_payment_status = 'awaiting_verification' then
    raise exception 'Cash-on-delivery payments are confirmed on delivery.' using errcode = '22023';
  end if;
  if p_payment_status in ('rejected', 'refunded') and char_length(btrim(coalesce(p_note, ''))) < 3 then
    raise exception 'Add a note explaining why.' using errcode = '22023';
  end if;

  update public.orders x set
    payment_status      = p_payment_status,
    payment_verified_at = case when p_payment_status = 'verified' then now() else x.payment_verified_at end,
    payment_verified_by = case when p_payment_status = 'verified' then auth.uid() else x.payment_verified_by end,
    payment_note        = coalesce(nullif(btrim(p_note), ''), x.payment_note)
  where x.id = o.id
  returning * into o;

  perform private.log_event(o.id, 'payment', v_prev, p_payment_status,
    case p_payment_status
      when 'verified' then 'Payment confirmed'
      when 'rejected' then 'We couldn''t confirm your payment. We''ll contact you.'
      when 'refunded' then 'Payment refunded'
      else 'Checking your payment'
    end,
    true);
  return o;
end;
$$;

-- Contact/delivery details, courier info and the internal note. Logged, not customer-visible.
create or replace function public.staff_update_order_details(p_order_id text, p_changes jsonb, p_expected_version int)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.orders;
  allowed text[] := array['customer_name', 'phone', 'email', 'district', 'address', 'internal_note', 'courier', 'tracking_number'];
  k text;
  v_fields text;
begin
  perform private.require_staff('staff');
  o := private.lock_order(p_order_id, p_expected_version);
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' or p_changes = '{}'::jsonb then
    raise exception 'Nothing to change.' using errcode = '22023';
  end if;
  for k in select jsonb_object_keys(p_changes) loop
    if not (k = any (allowed)) then
      raise exception '% can''t be edited here.', k using errcode = '22023';
    end if;
  end loop;

  update public.orders x set
    customer_name   = case when p_changes ? 'customer_name'   then btrim(p_changes->>'customer_name') else x.customer_name end,
    phone           = case when p_changes ? 'phone'           then regexp_replace(p_changes->>'phone', '\D', '', 'g') else x.phone end,
    email           = case when p_changes ? 'email'           then nullif(lower(btrim(p_changes->>'email')), '') else x.email end,
    district        = case when p_changes ? 'district'        then btrim(p_changes->>'district') else x.district end,
    address         = case when p_changes ? 'address'         then btrim(p_changes->>'address') else x.address end,
    internal_note   = case when p_changes ? 'internal_note'   then nullif(btrim(p_changes->>'internal_note'), '') else x.internal_note end,
    courier         = case when p_changes ? 'courier'         then nullif(btrim(p_changes->>'courier'), '') else x.courier end,
    tracking_number = case when p_changes ? 'tracking_number' then nullif(btrim(p_changes->>'tracking_number'), '') else x.tracking_number end
  where x.id = o.id
  returning * into o;

  select string_agg(replace(f, '_', ' '), ', ') into v_fields from jsonb_object_keys(p_changes) f;
  perform private.log_event(o.id, 'edit', null, null, 'Updated ' || v_fields, false);
  if p_changes ? 'tracking_number' or p_changes ? 'courier' then
    perform private.log_event(o.id, 'courier', null, null,
      'Courier: ' || coalesce(o.courier, '—') || coalesce(' · tracking ' || o.tracking_number, ''), true);
  end if;
  return o;
end;
$$;

-- Internal note on the timeline (staff only)
create or replace function public.staff_add_order_note(p_order_id text, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_staff('staff');
  if not exists (select 1 from public.orders where id = p_order_id and deleted_at is null) then
    raise exception 'Order % wasn''t found.', p_order_id using errcode = 'P0002';
  end if;
  if char_length(btrim(coalesce(p_note, ''))) < 2 then
    raise exception 'Write a note first.' using errcode = '22023';
  end if;
  perform private.log_event(p_order_id, 'note', null, null, left(btrim(p_note), 500), false);
end;
$$;

-- Orders taken by phone or WhatsApp: same rules as checkout, labelled with the source
create or replace function public.staff_create_order(p jsonb)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.orders;
  r record;
  v_source text := lower(coalesce(p->>'source', 'phone'));
begin
  perform private.require_staff('staff');
  if v_source not in ('phone', 'whatsapp', 'admin') then
    v_source := 'phone';
  end if;
  select * into r from public.place_order(
    p || jsonb_build_object('idempotencyKey', coalesce(p->>'idempotencyKey', gen_random_uuid()::text))
  );
  update public.orders x set source = v_source where x.id = r.order_id returning * into o;
  update public.order_events e set message = 'Order taken by ' || v_source
   where e.order_id = o.id and e.kind = 'placed';
  return o;
end;
$$;

-- Archive (soft delete). Managers and owners; the order stays in the audit log.
create or replace function public.staff_archive_order(p_order_id text, p_reason text, p_expected_version int)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.orders;
begin
  perform private.require_staff('manager');
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Add a reason for archiving.' using errcode = '22023';
  end if;
  o := private.lock_order(p_order_id, p_expected_version);
  update public.orders x set deleted_at = now(), deleted_by = auth.uid(), delete_reason = btrim(p_reason) where x.id = o.id;
  perform private.log_event(o.id, 'note', null, null, 'Archived: ' || btrim(p_reason), false);
end;
$$;

-- The signed-in user's staff profile (null role = no access)
create or replace function public.whoami()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'email', private.actor_email(),
    'role', private.current_staff_role(),
    'displayName', (select s.display_name from public.staff s where s.email = private.actor_email())
  );
$$;

-- Owner-only: add, change or deactivate staff
create or replace function public.owner_upsert_staff(
  p_email text, p_role text, p_active boolean default true, p_display_name text default null
)
returns public.staff
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.staff;
begin
  perform private.require_staff('owner');
  if lower(btrim(p_email)) = private.actor_email() and (p_role <> 'owner' or not p_active) then
    raise exception 'You can''t remove your own owner access.' using errcode = '22023';
  end if;
  insert into public.staff as st (email, role, active, display_name)
  values (lower(btrim(p_email)), p_role, coalesce(p_active, true), nullif(btrim(p_display_name), ''))
  on conflict (email) do update set
    role = excluded.role,
    active = excluded.active,
    display_name = coalesce(excluded.display_name, st.display_name)
  returning * into s;
  return s;
end;
$$;

-- Keep-awake: free projects pause after a quiet week; a daily call prevents it
create or replace function public.ping()
returns text
language sql
stable
set search_path = ''
as $$ select 'ok'::text; $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- Row-level security: staff can read; every write goes through a function
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.staff        enable row level security;
alter table public.orders       enable row level security;
alter table public.order_items  enable row level security;
alter table public.order_events enable row level security;
alter table audit.log           enable row level security;
alter table private.rate_limits enable row level security;

drop policy if exists "staff read staff"        on public.staff;
drop policy if exists "staff read orders"       on public.orders;
drop policy if exists "staff read order items"  on public.order_items;
drop policy if exists "staff read order events" on public.order_events;
drop policy if exists "managers read audit"     on audit.log;
create policy "staff read staff"        on public.staff        for select to authenticated using (private.current_staff_role() is not null);
create policy "staff read orders"       on public.orders       for select to authenticated using (private.current_staff_role() is not null);
create policy "staff read order items"  on public.order_items  for select to authenticated using (private.current_staff_role() is not null);
create policy "staff read order events" on public.order_events for select to authenticated using (private.current_staff_role() is not null);
create policy "managers read audit"     on audit.log           for select to authenticated using (private.current_staff_role() in ('owner', 'manager'));

-- Audit log, readable through the API by owners and managers
create or replace view public.audit_log
with (security_invoker = true) as
  select id, occurred_at, table_name, record_id, action, actor_email, actor_role, changed
  from audit.log;

-- ─────────────────────────────────────────────────────────────────────────────
-- Grants
-- ─────────────────────────────────────────────────────────────────────────────
revoke all on public.staff, public.orders, public.order_items, public.order_events, public.audit_log from anon, authenticated;
grant select on public.staff, public.orders, public.order_items, public.order_events, public.audit_log to authenticated;

grant usage on schema audit, private to authenticated;
grant select on audit.log to authenticated;
revoke all on all functions in schema private from public, anon, authenticated;
revoke all on all functions in schema audit from public, anon, authenticated;
grant execute on function private.current_staff_role() to authenticated;   -- used by the read policies

revoke all on sequence public.order_number_seq from anon, authenticated;

revoke all on function
  public.place_order(jsonb),
  public.track_order(text, text),
  public.ping(),
  public.whoami(),
  public.staff_set_order_status(text, text, int, text, text, text),
  public.staff_set_payment_status(text, text, int, text),
  public.staff_update_order_details(text, jsonb, int),
  public.staff_add_order_note(text, text),
  public.staff_create_order(jsonb),
  public.staff_archive_order(text, text, int),
  public.owner_upsert_staff(text, text, boolean, text)
from public, anon, authenticated;

grant execute on function
  public.place_order(jsonb),
  public.track_order(text, text),
  public.ping()
to anon, authenticated;

grant execute on function
  public.whoami(),
  public.staff_set_order_status(text, text, int, text, text, text),
  public.staff_set_payment_status(text, text, int, text),
  public.staff_update_order_details(text, jsonb, int),
  public.staff_add_order_note(text, text),
  public.staff_create_order(jsonb),
  public.staff_archive_order(text, text, int),
  public.owner_upsert_staff(text, text, boolean, text)
to authenticated;
