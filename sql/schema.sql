-- ============================================================================
-- Mazij (مَزيج) store — Supabase PostgreSQL schema
-- Migration target from Firebase Firestore. Preparation only: this file does
-- not touch the live site by itself; it is run manually once (see below).
--
-- Supabase project ref: vbdbtoibzbmvjdtjknqn (region eu-central-1)
-- The Supabase publishable (anon) key used by the frontend is a PUBLIC
-- client key, safe to ship in browser code; row level security below is
-- what actually protects the data. No secret / service-role key belongs
-- in this file or in frontend code, ever.
--
-- HOW TO RUN
--   Supabase Dashboard > SQL Editor > New query > paste this WHOLE file >
--   Run. Run it once; it is idempotent where practical (create table if
--   not exists, drop policy if exists before create policy, create or
--   replace function, insert ... on conflict do nothing), so re-running
--   after a partial failure is safe.
--
-- HARD CONDITION (Mohamed): an order must never silently fail again.
--   * Order creation is ONE atomic RPC: public.create_order(payload).
--     Either the order + its items + coupon use + stock decrement +
--     customer notification all commit together, or nothing does and the
--     caller gets a clear exception. There is no partial-order state.
--   * The frontend WhatsApp / email safety net stays in place regardless
--     of this schema; if the RPC ever errors, the customer still has a
--     visible fallback path instead of a lost order.
--   * Guests cannot insert into orders directly (no anon insert policy);
--     the RPC is the only guest checkout path, so validation, stock and
--     coupon handling cannot be bypassed from the browser.
--
-- Conventions
--   * Money columns are numeric (EGP). Timestamps are timestamptz.
--   * jsonb snapshot columns (orders.items, orders.stock_items,
--     products.options, ...) keep the exact shape the frontend already
--     uses, so the Firestore -> SQL move does not reshape order history.
--   * orders.proof_image_path / reviews.image_path store Supabase Storage
--     object paths, NOT base64 data URIs (Firestore held data URIs; the
--     migration script uploads those to Storage and stores the path).
-- ============================================================================

create extension if not exists pgcrypto;

-- ============================================================================
-- Tables
-- ============================================================================

-- Products: perfumes / watches / sunglasses / wallets (~198 rows).
-- Stock fields are nullable on purpose: null (or 0) means "not tracked"
-- for made-to-order perfumes and must never block an order. See
-- create_order() for the exact rule.
create table if not exists public.products (
  id                text primary key,
  name              text,
  section           text,
  type              text,
  sub               text,
  price             numeric,
  available         boolean not null default true,
  sort              integer not null default 0,
  image             text,
  images            jsonb not null default '[]'::jsonb,
  details           text,
  options           jsonb,
  size_prices       jsonb,
  case_included     boolean,
  notes             jsonb,
  stock             integer,
  stock_raw_grams   numeric,
  stock_aging_ml    numeric,
  stock_detail      jsonb,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

-- Customers: registered shoppers. auth_user_id links to Supabase Auth
-- (auth.users.id) once the customer signs in with the new system;
-- firebase_uid keeps the old Firestore/Auth identity for migrated rows
-- until they are claimed. Both are nullable: a row can exist before the
-- person ever logs in (e.g. created by the admin / migration).
create table if not exists public.customers (
  id                uuid primary key default gen_random_uuid(),
  auth_user_id      uuid unique,
  firebase_uid      text unique,
  name              text,
  email             text,
  phone             text,
  discount_percent  numeric not null default 0,
  offer_note        text,
  deleted           boolean not null default false,
  last_visit        timestamptz,
  viewed_products   jsonb not null default '[]'::jsonb,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create table if not exists public.customer_addresses (
  id            uuid primary key default gen_random_uuid(),
  customer_id   uuid not null references public.customers (id) on delete cascade,
  label         text,
  name          text,
  phone         text,
  city          text,
  area          text,
  address       text,
  is_default    boolean not null default false,
  created_at    timestamptz not null default now()
);

create table if not exists public.customer_favorites (
  customer_id   uuid not null references public.customers (id) on delete cascade,
  product_id    text not null references public.products (id) on delete cascade,
  primary key (customer_id, product_id)
);

-- Orders: id is the human-facing code, e.g. 'MZ-7K3QX9' (generated inside
-- create_order). items / stock_items are jsonb snapshots taken at checkout
-- time so later product edits never rewrite history. customer_id is
-- nullable for guest checkout; customer_uid / customer_email keep whatever
-- identity the checkout had. proof_image_path is a Storage path in the
-- private 'order-proofs' bucket (deposit transfer screenshot), never a
-- data URI.
create table if not exists public.orders (
  id                          text primary key,
  customer_id                 uuid references public.customers (id) on delete set null,
  customer_uid                text,
  customer_email              text,
  customer_name               text,
  customer_phone              text,
  customer_address            text,
  items                       jsonb not null default '[]'::jsonb,
  subtotal                    numeric not null default 0,
  shipping                    numeric not null default 0,
  discount                    numeric not null default 0,
  total                       numeric not null default 0,
  coupon_code                 text,
  customer_discount_percent   numeric,
  deposit_type                text,
  deposit_amount              numeric,
  payment_method              text,
  proof_image_path            text,
  stock_items                 jsonb,
  status                      text not null default 'new',
  seen                        boolean not null default false,
  source                      text,
  created_at                  timestamptz not null default now(),
  updated_at                  timestamptz not null default now()
);

-- Normalized line items next to the jsonb snapshot, for reporting.
-- product_id is plain text (no FK): a product can be deleted later
-- without breaking order history; name/unit_price are snapshots.
create table if not exists public.order_items (
  id            bigint generated always as identity primary key,
  order_id      text not null references public.orders (id) on delete cascade,
  product_id    text,
  name          text,
  qty           integer not null default 1,
  unit_price    numeric,
  options       jsonb
);

-- Coupons are never readable by the public (that would leak every code);
-- the storefront validates through validate_coupon() and create_order()
-- re-validates + increments used_count atomically.
create table if not exists public.coupons (
  code          text primary key,
  type          text,
  value         numeric,
  active        boolean not null default true,
  expires_at    timestamptz,
  min_order     numeric,
  usage_limit   integer,
  used_count    integer not null default 0,
  created_at    timestamptz not null default now()
);

-- Customer reviews (screenshots / text). image_path is a Storage path in
-- the public 'review-images' bucket.
create table if not exists public.reviews (
  id              text primary key,
  approved        boolean not null default false,
  text            text,
  image_path      text,
  customer_name   text,
  created_at      timestamptz not null default now()
);

-- In-account order notifications. The unique constraint makes status
-- notifications idempotent: one row per (customer, order, status).
create table if not exists public.notifications (
  id            uuid primary key default gen_random_uuid(),
  customer_id   uuid not null references public.customers (id) on delete cascade,
  order_id      text,
  title         text,
  body          text,
  status        text,
  read          boolean not null default false,
  created_at    timestamptz not null default now(),
  unique (customer_id, order_id, status)
);

-- Key/value store settings: shipping fees, deposit rules, offer banner,
-- return policy, sections, maintenance mode, etc. One row per key,
-- value is jsonb so each setting keeps its existing frontend shape.
create table if not exists public.store_settings (
  key         text primary key,
  value       jsonb,
  updated_at  timestamptz not null default now()
);

-- Dashboard admins, matched against the JWT email / phone claim by
-- is_admin(). Managed from the SQL editor (or by an existing admin).
create table if not exists public.admins (
  email       text primary key,
  phone       text,
  role        text not null default 'admin',
  created_at  timestamptz not null default now()
);

-- Analytics / activity log. Fire-and-forget inserts from the storefront;
-- only the admin can read it. customer_id is a plain uuid with no FK on
-- purpose: a stale id must never make an analytics insert fail.
create table if not exists public.analytics_events (
  id              bigint generated always as identity primary key,
  visitor_id      text,
  session_id      text,
  customer_id     uuid,
  user_name       text,
  event_type      text,
  page            text,
  page_name_ar    text,
  product_id      text,
  order_id        text,
  device          text,
  source          text,
  utm             jsonb,
  day             date not null default current_date,
  created_at      timestamptz not null default now()
);

-- "Who is on the site right now" presence rows, keyed by browser session.
create table if not exists public.presence_sessions (
  session_id    text primary key,
  visitor_id    text,
  user_name     text,
  page          text,
  page_name_ar  text,
  device        text,
  last_seen     timestamptz not null default now()
);

-- ============================================================================
-- Indexes
-- ============================================================================

create index if not exists idx_orders_status_created
  on public.orders (status, created_at desc);
create index if not exists idx_orders_customer_id
  on public.orders (customer_id);
create index if not exists idx_orders_customer_phone
  on public.orders (customer_phone);
create index if not exists idx_order_items_order_id
  on public.order_items (order_id);
create index if not exists idx_customer_addresses_customer_id
  on public.customer_addresses (customer_id);
create index if not exists idx_products_section_sort
  on public.products (section, sort);
create index if not exists idx_notifications_customer_read
  on public.notifications (customer_id, read);
create index if not exists idx_analytics_events_created
  on public.analytics_events (created_at desc);
create index if not exists idx_analytics_events_day
  on public.analytics_events (day);
create index if not exists idx_presence_sessions_last_seen
  on public.presence_sessions (last_seen);

-- ============================================================================
-- updated_at trigger
-- ============================================================================

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_products_updated_at on public.products;
create trigger trg_products_updated_at
  before update on public.products
  for each row execute function public.set_updated_at();

drop trigger if exists trg_customers_updated_at on public.customers;
create trigger trg_customers_updated_at
  before update on public.customers
  for each row execute function public.set_updated_at();

drop trigger if exists trg_orders_updated_at on public.orders;
create trigger trg_orders_updated_at
  before update on public.orders
  for each row execute function public.set_updated_at();

drop trigger if exists trg_store_settings_updated_at on public.store_settings;
create trigger trg_store_settings_updated_at
  before update on public.store_settings
  for each row execute function public.set_updated_at();

-- ============================================================================
-- is_admin(): true when the caller's JWT email OR phone claim is listed in
-- public.admins. security definer so RLS policies can consult the admins
-- table without recursing into its own policies; stable; pinned
-- search_path. Phone comparison is digit-normalized so '+20 1xx...' in
-- the JWT matches a locally stored '01xx...' number (last 11 digits).
-- ============================================================================

create or replace function public.is_admin()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_email text := nullif(lower(trim(coalesce(auth.jwt() ->> 'email', ''))), '');
  v_phone text := nullif(regexp_replace(coalesce(auth.jwt() ->> 'phone', ''), '\D', '', 'g'), '');
begin
  if v_email is null and v_phone is null then
    return false;
  end if;

  return exists (
    select 1
    from public.admins a
    where (v_email is not null and lower(a.email) = v_email)
       or (v_phone is not null
           and a.phone is not null
           and right(regexp_replace(a.phone, '\D', '', 'g'), 11) = right(v_phone, 11)
           and length(regexp_replace(a.phone, '\D', '', 'g')) >= 7)
  );
end;
$$;

revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated;

-- ============================================================================
-- Row level security
--
-- Model:
--   * anon (guest visitor) and authenticated (signed-in customer) share
--     the public storefront reads. The dashboard admin is an authenticated
--     user whose email/phone is in public.admins (public.is_admin()).
--   * orders / order_items have NO anon insert/update/delete policy at
--     all: guest checkout goes through create_order() only.
--   * coupons have NO public select policy: codes are validated through
--     validate_coupon() / create_order() only.
--   * analytics_events / presence_sessions accept fire-and-forget inserts
--     from anyone, but only the admin can read/change/delete them (the
--     dashboard activity log + "online now" view, incl. clearing the log).
-- ============================================================================

alter table public.products            enable row level security;
alter table public.customers           enable row level security;
alter table public.customer_addresses  enable row level security;
alter table public.customer_favorites  enable row level security;
alter table public.orders              enable row level security;
alter table public.order_items         enable row level security;
alter table public.coupons             enable row level security;
alter table public.reviews             enable row level security;
alter table public.notifications       enable row level security;
alter table public.store_settings      enable row level security;
alter table public.admins              enable row level security;
alter table public.analytics_events    enable row level security;
alter table public.presence_sessions   enable row level security;

-- ---- products: public read, admin writes ---------------------------------
drop policy if exists products_public_select on public.products;
create policy products_public_select on public.products
  for select to anon, authenticated
  using (true);

drop policy if exists products_admin_all on public.products;
create policy products_admin_all on public.products
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- ---- reviews: public reads approved only, admin sees/writes all ----------
drop policy if exists reviews_public_select on public.reviews;
create policy reviews_public_select on public.reviews
  for select to anon, authenticated
  using (approved = true);

drop policy if exists reviews_admin_all on public.reviews;
create policy reviews_admin_all on public.reviews
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- ---- store_settings: public read, admin writes ---------------------------
drop policy if exists store_settings_public_select on public.store_settings;
create policy store_settings_public_select on public.store_settings
  for select to anon, authenticated
  using (true);

drop policy if exists store_settings_admin_all on public.store_settings;
create policy store_settings_admin_all on public.store_settings
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- ---- customers: own row only (select/update/insert), admin full ----------
-- Insert is limited to claiming your own auth identity; the guard trigger
-- below additionally stops a customer from granting themselves a discount.
drop policy if exists customers_own_select on public.customers;
create policy customers_own_select on public.customers
  for select to authenticated
  using (auth_user_id = auth.uid());

drop policy if exists customers_own_insert on public.customers;
create policy customers_own_insert on public.customers
  for insert to authenticated
  with check (auth_user_id = auth.uid());

drop policy if exists customers_own_update on public.customers;
create policy customers_own_update on public.customers
  for update to authenticated
  using (auth_user_id = auth.uid())
  with check (auth_user_id = auth.uid());

drop policy if exists customers_admin_all on public.customers;
create policy customers_admin_all on public.customers
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Guard: discount_percent / offer_note / deleted are admin-controlled.
-- RLS cannot restrict individual columns (and column grants would also
-- block the admin, who is just an authenticated user), so a trigger
-- silently pins those fields for non-admin callers. Service role and
-- direct SQL-editor sessions (migration, seeding) are exempt. NOTE:
-- session_user, not current_user — inside a security definer function
-- current_user is the function owner, which would exempt everyone.
-- PostgREST sessions have session_user = 'authenticator'; the SQL
-- editor connects as postgres/supabase_admin.
create or replace function public.guard_customer_admin_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.is_admin()
     or coalesce(auth.role(), '') = 'service_role'
     or session_user in ('postgres', 'supabase_admin', 'service_role') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.discount_percent := 0;
    new.offer_note := null;
    new.deleted := false;
  elsif tg_op = 'UPDATE' then
    new.discount_percent := old.discount_percent;
    new.offer_note := old.offer_note;
    new.deleted := old.deleted;
    new.auth_user_id := old.auth_user_id;
    new.firebase_uid := old.firebase_uid;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_customers_guard_admin_fields on public.customers;
create trigger trg_customers_guard_admin_fields
  before insert or update on public.customers
  for each row execute function public.guard_customer_admin_fields();

-- ---- customer_addresses / customer_favorites: own rows, admin full -------
drop policy if exists customer_addresses_own_all on public.customer_addresses;
create policy customer_addresses_own_all on public.customer_addresses
  for all to authenticated
  using (exists (
    select 1 from public.customers c
    where c.id = customer_addresses.customer_id
      and c.auth_user_id = auth.uid()
  ))
  with check (exists (
    select 1 from public.customers c
    where c.id = customer_addresses.customer_id
      and c.auth_user_id = auth.uid()
  ));

drop policy if exists customer_addresses_admin_all on public.customer_addresses;
create policy customer_addresses_admin_all on public.customer_addresses
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists customer_favorites_own_all on public.customer_favorites;
create policy customer_favorites_own_all on public.customer_favorites
  for all to authenticated
  using (exists (
    select 1 from public.customers c
    where c.id = customer_favorites.customer_id
      and c.auth_user_id = auth.uid()
  ))
  with check (exists (
    select 1 from public.customers c
    where c.id = customer_favorites.customer_id
      and c.auth_user_id = auth.uid()
  ));

drop policy if exists customer_favorites_admin_all on public.customer_favorites;
create policy customer_favorites_admin_all on public.customer_favorites
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- ---- notifications: own rows (read + mark read), admin full --------------
-- Rows are created by create_order() / admin_set_order_status() (security
-- definer), never directly by the customer.
drop policy if exists notifications_own_select on public.notifications;
create policy notifications_own_select on public.notifications
  for select to authenticated
  using (exists (
    select 1 from public.customers c
    where c.id = notifications.customer_id
      and c.auth_user_id = auth.uid()
  ));

drop policy if exists notifications_own_update on public.notifications;
create policy notifications_own_update on public.notifications
  for update to authenticated
  using (exists (
    select 1 from public.customers c
    where c.id = notifications.customer_id
      and c.auth_user_id = auth.uid()
  ))
  with check (exists (
    select 1 from public.customers c
    where c.id = notifications.customer_id
      and c.auth_user_id = auth.uid()
  ));

drop policy if exists notifications_admin_all on public.notifications;
create policy notifications_admin_all on public.notifications
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- ---- orders / order_items -------------------------------------------------
-- Deliberately NO anon policy and NO customer insert/update/delete:
-- creation is create_order() only, status changes are
-- admin_set_order_status() / admin dashboard only, guest tracking is
-- track_order() only. A signed-in customer can read their own orders.
drop policy if exists orders_own_select on public.orders;
create policy orders_own_select on public.orders
  for select to authenticated
  using (exists (
    select 1 from public.customers c
    where c.id = orders.customer_id
      and c.auth_user_id = auth.uid()
  ));

drop policy if exists orders_admin_all on public.orders;
create policy orders_admin_all on public.orders
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists order_items_own_select on public.order_items;
create policy order_items_own_select on public.order_items
  for select to authenticated
  using (exists (
    select 1
    from public.orders o
    join public.customers c on c.id = o.customer_id
    where o.id = order_items.order_id
      and c.auth_user_id = auth.uid()
  ));

drop policy if exists order_items_admin_all on public.order_items;
create policy order_items_admin_all on public.order_items
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- ---- coupons: admin only, no public select --------------------------------
drop policy if exists coupons_admin_all on public.coupons;
create policy coupons_admin_all on public.coupons
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- ---- admins: admin only ----------------------------------------------------
drop policy if exists admins_admin_all on public.admins;
create policy admins_admin_all on public.admins
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- ---- analytics_events / presence_sessions ---------------------------------
-- Anyone may insert (fire-and-forget tracking / presence heartbeat rows);
-- nobody but the admin may select, update or delete. Note presence rows
-- are insert-only for visitors by design here: the dashboard reads the
-- freshest rows by last_seen and the admin can clear stale ones.
drop policy if exists analytics_events_public_insert on public.analytics_events;
create policy analytics_events_public_insert on public.analytics_events
  for insert to anon, authenticated
  with check (true);

drop policy if exists analytics_events_admin_all on public.analytics_events;
create policy analytics_events_admin_all on public.analytics_events
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists presence_sessions_public_insert on public.presence_sessions;
create policy presence_sessions_public_insert on public.presence_sessions
  for insert to anon, authenticated
  with check (true);

drop policy if exists presence_sessions_admin_all on public.presence_sessions;
create policy presence_sessions_admin_all on public.presence_sessions
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- ============================================================================
-- Table privileges (RLS above is the real gate; these grants just let the
-- PostgREST roles reach the tables their policies allow). The admin is an
-- authenticated user, so authenticated holds broad privileges and the
-- is_admin() policies decide. anon gets the minimum storefront surface.
-- ============================================================================

grant usage on schema public to anon, authenticated;

grant select on public.products, public.reviews, public.store_settings
  to anon, authenticated;
grant insert on public.analytics_events, public.presence_sessions
  to anon, authenticated;

grant select, insert, update, delete on
  public.products,
  public.customers,
  public.customer_addresses,
  public.customer_favorites,
  public.orders,
  public.order_items,
  public.coupons,
  public.reviews,
  public.notifications,
  public.store_settings,
  public.admins,
  public.analytics_events,
  public.presence_sessions
  to authenticated;

-- Identity columns (order_items.id, analytics_events.id) need sequence use.
grant usage, select on all sequences in schema public to anon, authenticated;

-- ============================================================================
-- RPC: create_order(payload) -> order id text
--
-- THE checkout path for guests and signed-in customers alike. One call =
-- one transaction: validation, coupon consumption, stock decrement, the
-- order row, its order_items rows and the customer notification either
-- ALL commit or NONE do. On any problem it raises a clear exception and
-- nothing is written, so the frontend can show the error and fall back
-- to the WhatsApp/email safety net instead of losing the order silently.
--
-- payload (jsonb) keys — snake_case, with camelCase aliases accepted:
--   customer_id, customer_uid, customer_email, customer_name,
--   customer_phone (required), customer_address, items (required,
--   non-empty array snapshot), subtotal, shipping, discount, total,
--   coupon_code, customer_discount_percent, deposit_type,
--   deposit_amount, payment_method, proof_image_path (Storage path),
--   stock_items (array of {product_id, qty, detail_key?, raw_grams?,
--   aging_ml?}), source.
-- Totals are the frontend-computed amounts, as today; the dashboard
-- review before shipping remains the control. What this function
-- guarantees is atomicity and that coupon/stock state can never drift
-- from the orders table.
--
-- Stock rule: decrement and enforce ONLY when stock is actually tracked
-- (a stock field is present and > 0). Null/0 stock means untracked /
-- made-to-order and NEVER blocks the order. The stored stock_items are
-- enriched with _decremented_* amounts recording exactly what was taken,
-- so admin_delete_order() can restore precisely that.
-- ============================================================================

create or replace function public.create_order(payload jsonb)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_items         jsonb := coalesce(payload -> 'items', '[]'::jsonb);
  v_stock_items   jsonb := coalesce(payload -> 'stock_items', payload -> 'stockItems');
  v_phone         text  := trim(coalesce(
                       payload ->> 'customer_phone', payload ->> 'customerPhone',
                       payload ->> 'phone', payload #>> '{customer,phone}', ''));
  v_name          text  := coalesce(
                       payload ->> 'customer_name', payload ->> 'customerName',
                       payload ->> 'name', payload #>> '{customer,name}');
  v_email         text  := coalesce(
                       payload ->> 'customer_email', payload ->> 'customerEmail',
                       payload ->> 'email', payload #>> '{customer,email}');
  v_address       text  := coalesce(
                       payload ->> 'customer_address', payload ->> 'customerAddress',
                       payload ->> 'address', payload #>> '{customer,address}');
  v_customer_uid  text  := coalesce(
                       payload ->> 'customer_uid', payload ->> 'customerUid',
                       payload ->> 'uid');
  v_coupon_code   text  := nullif(upper(trim(coalesce(
                       payload ->> 'coupon_code', payload ->> 'couponCode', ''))), '');
  -- Numeric fields are parsed defensively: a missing/blank/garbled value
  -- becomes 0 instead of aborting checkout with a cast error.
  v_subtotal      numeric := case when payload ->> 'subtotal' ~ '^-?[0-9]+(\.[0-9]+)?$'
                             then (payload ->> 'subtotal')::numeric else 0 end;
  v_shipping      numeric := case when payload ->> 'shipping' ~ '^-?[0-9]+(\.[0-9]+)?$'
                             then (payload ->> 'shipping')::numeric else 0 end;
  v_discount      numeric := case when payload ->> 'discount' ~ '^-?[0-9]+(\.[0-9]+)?$'
                             then (payload ->> 'discount')::numeric else 0 end;
  v_total         numeric := case when payload ->> 'total' ~ '^-?[0-9]+(\.[0-9]+)?$'
                             then (payload ->> 'total')::numeric else null end;
  v_deposit_amount numeric := case when coalesce(payload ->> 'deposit_amount', payload ->> 'depositAmount')
                                        ~ '^-?[0-9]+(\.[0-9]+)?$'
                             then coalesce(payload ->> 'deposit_amount', payload ->> 'depositAmount')::numeric
                             else null end;
  v_cust_discount numeric := case when coalesce(payload ->> 'customer_discount_percent',
                                                payload ->> 'customerDiscountPercent')
                                        ~ '^-?[0-9]+(\.[0-9]+)?$'
                             then coalesce(payload ->> 'customer_discount_percent',
                                           payload ->> 'customerDiscountPercent')::numeric
                             else null end;
  v_customer_id   uuid;
  v_coupon        public.coupons%rowtype;
  v_product       public.products%rowtype;
  v_stock_item    jsonb;
  v_enriched      jsonb := '[]'::jsonb;
  v_pid           text;
  v_qty           integer;
  v_detail_key    text;
  v_detail_val    numeric;
  v_raw_grams     numeric;
  v_aging_ml      numeric;
  v_dec_stock     integer;
  v_dec_detail    numeric;
  v_dec_raw       numeric;
  v_dec_aging     numeric;
  v_alphabet      text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';  -- no I/L/O/0/1
  v_order_id      text;
  v_attempt       integer;
  v_constraint    text;
begin
  -- ---- validation ---------------------------------------------------------
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'بيانات الطلب غير صحيحة (invalid order payload)';
  end if;

  if jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) = 0 then
    raise exception 'السلة فارغة (order items are empty)';
  end if;

  if v_phone = '' then
    raise exception 'رقم الموبايل مطلوب لإتمام الطلب (customer phone is required)';
  end if;

  v_total := coalesce(v_total, v_subtotal + v_shipping - v_discount);

  if v_subtotal < 0 or v_shipping < 0 or v_discount < 0 or v_total < 0
     or coalesce(v_deposit_amount, 0) < 0 then
    raise exception 'مبالغ الطلب غير صحيحة (order totals must be >= 0)';
  end if;

  -- ---- link the customer when known ---------------------------------------
  -- Explicit payload customer_id first (only if it is a real uuid that
  -- exists), otherwise the signed-in auth user. Guests stay unlinked.
  if coalesce(payload ->> 'customer_id', payload ->> 'customerId', '')
       ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
    select c.id into v_customer_id
    from public.customers c
    where c.id = coalesce(payload ->> 'customer_id', payload ->> 'customerId')::uuid;
  end if;

  if v_customer_id is null and auth.uid() is not null then
    select c.id into v_customer_id
    from public.customers c
    where c.auth_user_id = auth.uid();
  end if;

  -- ---- coupon: lock, validate, consume atomically --------------------------
  if v_coupon_code is not null then
    select * into v_coupon
    from public.coupons
    where upper(code) = v_coupon_code
    for update;

    if not found then
      raise exception 'كود الخصم غير صحيح (invalid coupon code: %)', v_coupon_code;
    end if;
    if not v_coupon.active then
      raise exception 'كود الخصم غير مفعّل (coupon is not active: %)', v_coupon_code;
    end if;
    if v_coupon.expires_at is not null and v_coupon.expires_at <= now() then
      raise exception 'كود الخصم منتهي الصلاحية (coupon expired: %)', v_coupon_code;
    end if;
    if v_coupon.min_order is not null and v_subtotal < v_coupon.min_order then
      raise exception 'الطلب أقل من الحد الأدنى لكود الخصم (coupon minimum order not met: %)',
        v_coupon_code;
    end if;
    if v_coupon.usage_limit is not null and v_coupon.used_count >= v_coupon.usage_limit then
      raise exception 'تم استنفاد كود الخصم (coupon usage limit reached: %)', v_coupon_code;
    end if;

    update public.coupons
       set used_count = used_count + 1
     where code = v_coupon.code;

    v_coupon_code := v_coupon.code;  -- store the canonical casing
  end if;

  -- ---- stock: lock product rows, decrement tracked stock only --------------
  if v_stock_items is not null and jsonb_typeof(v_stock_items) = 'array' then
    for v_stock_item in select value from jsonb_array_elements(v_stock_items)
    loop
      v_pid := coalesce(v_stock_item ->> 'product_id', v_stock_item ->> 'productId',
                        v_stock_item ->> 'id');
      v_qty := greatest(0, coalesce(
                 case when coalesce(v_stock_item ->> 'qty', v_stock_item ->> 'quantity')
                           ~ '^[0-9]+$'
                      then coalesce(v_stock_item ->> 'qty', v_stock_item ->> 'quantity')::integer
                 end, 1));
      v_dec_stock  := 0;
      v_dec_detail := 0;
      v_dec_raw    := 0;
      v_dec_aging  := 0;

      if v_pid is not null and v_qty > 0 then
        select * into v_product
        from public.products
        where id = v_pid
        for update;

        -- Unknown product id = untracked/custom line; never block checkout.
        if found then
          -- Main piece count, only when tracked (> 0).
          if v_product.stock is not null and v_product.stock > 0 then
            if v_product.stock < v_qty then
              raise exception 'المخزون غير كافٍ لمنتج: % (insufficient stock for product %)',
                coalesce(v_product.name, v_pid), v_pid;
            end if;
            update public.products
               set stock = stock - v_qty
             where id = v_pid;
            v_dec_stock := v_qty;
          end if;

          -- Detailed stock bucket (e.g. glass30 / tester10), best-effort:
          -- only when the line names a detail_key that exists as a number.
          v_detail_key := coalesce(v_stock_item ->> 'detail_key', v_stock_item ->> 'stock_key',
                                   v_stock_item ->> 'size_key', v_stock_item ->> 'detailKey');
          if v_detail_key is not null
             and v_product.stock_detail is not null
             and jsonb_typeof(v_product.stock_detail) = 'object'
             and jsonb_typeof(v_product.stock_detail -> v_detail_key) = 'number' then
            v_detail_val := (v_product.stock_detail ->> v_detail_key)::numeric;
            if v_detail_val > 0 then
              if v_detail_val < v_qty then
                raise exception 'المخزون غير كافٍ لمنتج: % (insufficient detailed stock for product %)',
                  coalesce(v_product.name, v_pid), v_pid;
              end if;
              update public.products
                 set stock_detail = jsonb_set(stock_detail, array[v_detail_key],
                                              to_jsonb(v_detail_val - v_qty))
               where id = v_pid;
              v_dec_detail := v_qty;
            end if;
          end if;

          -- Raw perfume oil (grams) / aging stock (ml): amounts, when the
          -- line supplies them, are totals for the whole line.
          v_raw_grams := case when coalesce(v_stock_item ->> 'raw_grams', v_stock_item ->> 'grams',
                                            v_stock_item ->> 'stock_raw_grams')
                                   ~ '^[0-9]+(\.[0-9]+)?$'
                              then coalesce(v_stock_item ->> 'raw_grams', v_stock_item ->> 'grams',
                                            v_stock_item ->> 'stock_raw_grams')::numeric
                              else 0 end;
          if v_raw_grams > 0
             and v_product.stock_raw_grams is not null and v_product.stock_raw_grams > 0 then
            if v_product.stock_raw_grams < v_raw_grams then
              raise exception 'الخام غير كافٍ لمنتج: % (insufficient raw stock for product %)',
                coalesce(v_product.name, v_pid), v_pid;
            end if;
            update public.products
               set stock_raw_grams = stock_raw_grams - v_raw_grams
             where id = v_pid;
            v_dec_raw := v_raw_grams;
          end if;

          v_aging_ml := case when coalesce(v_stock_item ->> 'aging_ml', v_stock_item ->> 'ml',
                                           v_stock_item ->> 'stock_aging_ml')
                                  ~ '^[0-9]+(\.[0-9]+)?$'
                             then coalesce(v_stock_item ->> 'aging_ml', v_stock_item ->> 'ml',
                                           v_stock_item ->> 'stock_aging_ml')::numeric
                             else 0 end;
          if v_aging_ml > 0
             and v_product.stock_aging_ml is not null and v_product.stock_aging_ml > 0 then
            if v_product.stock_aging_ml < v_aging_ml then
              raise exception 'مخزون التعتيق غير كافٍ لمنتج: % (insufficient aging stock for product %)',
                coalesce(v_product.name, v_pid), v_pid;
            end if;
            update public.products
               set stock_aging_ml = stock_aging_ml - v_aging_ml
             where id = v_pid;
            v_dec_aging := v_aging_ml;
          end if;
        end if;
      end if;

      -- Record exactly what was taken, for precise restore on delete.
      v_enriched := v_enriched || jsonb_build_array(
        v_stock_item || jsonb_build_object(
          '_decremented_stock',     v_dec_stock,
          '_decremented_detail',    v_dec_detail,
          '_decremented_raw_grams', v_dec_raw,
          '_decremented_aging_ml',  v_dec_aging));
    end loop;
  end if;

  -- ---- insert the order (retry only on id collision) -----------------------
  for v_attempt in 1..20 loop
    v_order_id := 'MZ-' || (
      select string_agg(substr(v_alphabet,
                               1 + floor(random() * length(v_alphabet))::integer, 1), '')
      from generate_series(1, 6));

    begin
      insert into public.orders (
        id, customer_id, customer_uid, customer_email, customer_name,
        customer_phone, customer_address, items, subtotal, shipping,
        discount, total, coupon_code, customer_discount_percent,
        deposit_type, deposit_amount, payment_method, proof_image_path,
        stock_items, status, seen, source)
      values (
        v_order_id, v_customer_id, v_customer_uid, v_email, v_name,
        v_phone, v_address, v_items, v_subtotal, v_shipping,
        v_discount, v_total, v_coupon_code, v_cust_discount,
        coalesce(payload ->> 'deposit_type', payload ->> 'depositType'),
        v_deposit_amount,
        coalesce(payload ->> 'payment_method', payload ->> 'paymentMethod'),
        coalesce(payload ->> 'proof_image_path', payload ->> 'proofImagePath'),
        case when v_stock_items is null then null else v_enriched end,
        'new', false, payload ->> 'source');
      exit;  -- inserted; leave the retry loop
    exception when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint <> 'orders_pkey' or v_attempt = 20 then
        raise;
      end if;
      -- Id collision only: coupon/stock were applied once above and stay
      -- applied; just mint a fresh id and insert again.
    end;
  end loop;

  -- ---- normalized line items ------------------------------------------------
  insert into public.order_items (order_id, product_id, name, qty, unit_price, options)
  select
    v_order_id,
    coalesce(e ->> 'product_id', e ->> 'productId', e ->> 'id'),
    e ->> 'name',
    greatest(1, coalesce(
      case when coalesce(e ->> 'qty', e ->> 'quantity') ~ '^[0-9]+$'
           then coalesce(e ->> 'qty', e ->> 'quantity')::integer end, 1)),
    case when coalesce(e ->> 'unit_price', e ->> 'unitPrice', e ->> 'price')
              ~ '^-?[0-9]+(\.[0-9]+)?$'
         then coalesce(e ->> 'unit_price', e ->> 'unitPrice', e ->> 'price')::numeric end,
    e -> 'options'
  from jsonb_array_elements(v_items) as e;

  -- ---- in-account notification ----------------------------------------------
  if v_customer_id is not null then
    insert into public.notifications (customer_id, order_id, title, body, status)
    values (v_customer_id, v_order_id,
            'تم استلام طلبك',
            'طلبك رقم ' || v_order_id || ' وصلنا وجاري تجهيزه.',
            'new')
    on conflict (customer_id, order_id, status) do nothing;
  end if;

  return v_order_id;
end;
$$;

revoke all on function public.create_order(jsonb) from public;
grant execute on function public.create_order(jsonb) to anon, authenticated;

-- ============================================================================
-- RPC: validate_coupon(p_code, p_subtotal) -> {valid, type, value, message}
-- Read-only check for the cart UI. Does NOT consume the coupon;
-- create_order() re-validates under lock and increments used_count.
-- ============================================================================

create or replace function public.validate_coupon(p_code text, p_subtotal numeric)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_code   text := nullif(upper(trim(coalesce(p_code, ''))), '');
  v_coupon public.coupons%rowtype;
begin
  if v_code is null then
    return jsonb_build_object('valid', false, 'type', null, 'value', null,
                              'message', 'من فضلك أدخل كود الخصم');
  end if;

  select * into v_coupon
  from public.coupons
  where upper(code) = v_code;

  if not found then
    return jsonb_build_object('valid', false, 'type', null, 'value', null,
                              'message', 'كود الخصم غير صحيح');
  end if;
  if not v_coupon.active then
    return jsonb_build_object('valid', false, 'type', null, 'value', null,
                              'message', 'كود الخصم غير مفعّل');
  end if;
  if v_coupon.expires_at is not null and v_coupon.expires_at <= now() then
    return jsonb_build_object('valid', false, 'type', null, 'value', null,
                              'message', 'كود الخصم منتهي الصلاحية');
  end if;
  if v_coupon.min_order is not null and coalesce(p_subtotal, 0) < v_coupon.min_order then
    return jsonb_build_object('valid', false, 'type', null, 'value', null,
                              'message', 'الطلب أقل من الحد الأدنى لاستخدام الكود');
  end if;
  if v_coupon.usage_limit is not null and v_coupon.used_count >= v_coupon.usage_limit then
    return jsonb_build_object('valid', false, 'type', null, 'value', null,
                              'message', 'تم استنفاد كود الخصم');
  end if;

  return jsonb_build_object('valid', true, 'type', v_coupon.type,
                            'value', v_coupon.value,
                            'message', 'تم تطبيق كود الخصم');
end;
$$;

revoke all on function public.validate_coupon(text, numeric) from public;
grant execute on function public.validate_coupon(text, numeric) to anon, authenticated;

-- ============================================================================
-- RPC: track_order(p_order_id, p_phone) -> {id, status, total,
-- created_at, items} or null. Guest order tracking without exposing the
-- orders table: both the order code (case/space-insensitive) and the
-- phone (digits only, last 11 compared, so +20 / spaces / dashes all
-- match) must agree. Any mismatch returns null — no hint which part was
-- wrong, no other customer data in the result.
-- ============================================================================

create or replace function public.track_order(p_order_id text, p_phone text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_id     text := upper(trim(coalesce(p_order_id, '')));
  v_digits text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_result jsonb;
begin
  if v_id = '' or length(v_digits) < 7 then
    return null;
  end if;

  select jsonb_build_object(
           'id',         o.id,
           'status',     o.status,
           'total',      o.total,
           'created_at', o.created_at,
           'items',      o.items)
    into v_result
  from public.orders o
  where upper(o.id) = v_id
    and right(regexp_replace(coalesce(o.customer_phone, ''), '\D', '', 'g'), 11)
        = right(v_digits, 11);

  return v_result;  -- null when nothing matches
end;
$$;

revoke all on function public.track_order(text, text) from public;
grant execute on function public.track_order(text, text) to anon, authenticated;

-- ============================================================================
-- RPC: admin_set_order_status(p_order_id, p_status)
-- Admin only. Updates status + seen (seen = true for anything except
-- back to 'new') and notifies the customer in-account. Re-setting a
-- status the customer was already notified about refreshes that single
-- notification (unique customer/order/status) instead of duplicating it.
-- ============================================================================

create or replace function public.admin_set_order_status(p_order_id text, p_status text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status      text := trim(coalesce(p_status, ''));
  v_customer_id uuid;
begin
  if not public.is_admin() then
    raise exception 'غير مصرح (admin only)' using errcode = '42501';
  end if;
  if v_status = '' then
    raise exception 'حالة الطلب مطلوبة (status is required)';
  end if;

  update public.orders
     set status = v_status,
         seen   = (v_status <> 'new')
   where id = p_order_id
   returning customer_id into v_customer_id;

  if not found then
    raise exception 'الطلب غير موجود (order not found: %)', p_order_id;
  end if;

  if v_customer_id is not null then
    insert into public.notifications (customer_id, order_id, title, body, status)
    values (v_customer_id, p_order_id,
            'تحديث حالة الطلب',
            'تم تحديث حالة طلبك رقم ' || p_order_id || '.',
            v_status)
    on conflict (customer_id, order_id, status)
    do update set read = false,
                  created_at = now(),
                  title = excluded.title,
                  body = excluded.body;
  end if;
end;
$$;

revoke all on function public.admin_set_order_status(text, text) from public;
grant execute on function public.admin_set_order_status(text, text) to authenticated;

-- ============================================================================
-- RPC: admin_delete_order(p_order_id)
-- Admin only. Deletes the order (order_items cascade, its notifications
-- removed) after restoring exactly the stock create_order() took (the
-- _decremented_* amounts recorded in stock_items; for migrated orders
-- without those markers, the line qty is restored to tracked stock) and
-- giving back one coupon use. All in one transaction.
-- ============================================================================

create or replace function public.admin_delete_order(p_order_id text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order       public.orders%rowtype;
  v_product     public.products%rowtype;
  v_stock_item  jsonb;
  v_pid         text;
  v_qty         integer;
  v_detail_key  text;
  v_restore     numeric;
begin
  if not public.is_admin() then
    raise exception 'غير مصرح (admin only)' using errcode = '42501';
  end if;

  select * into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'الطلب غير موجود (order not found: %)', p_order_id;
  end if;

  -- Restore stock.
  if v_order.stock_items is not null
     and jsonb_typeof(v_order.stock_items) = 'array' then
    for v_stock_item in select value from jsonb_array_elements(v_order.stock_items)
    loop
      v_pid := coalesce(v_stock_item ->> 'product_id', v_stock_item ->> 'productId',
                        v_stock_item ->> 'id');
      v_qty := greatest(0, coalesce(
                 case when coalesce(v_stock_item ->> 'qty', v_stock_item ->> 'quantity')
                           ~ '^[0-9]+$'
                      then coalesce(v_stock_item ->> 'qty', v_stock_item ->> 'quantity')::integer
                 end, 1));

      if v_pid is not null then
        select * into v_product
        from public.products
        where id = v_pid
        for update;

        if found then
          -- Main piece count.
          if v_stock_item ? '_decremented_stock' then
            v_restore := coalesce(
              case when v_stock_item ->> '_decremented_stock' ~ '^[0-9]+$'
                   then (v_stock_item ->> '_decremented_stock')::numeric end, 0);
            if v_restore > 0 then
              update public.products
                 set stock = coalesce(stock, 0) + v_restore::integer
               where id = v_pid;
            end if;
          elsif v_qty > 0 and v_product.stock is not null then
            update public.products
               set stock = stock + v_qty
             where id = v_pid;
          end if;

          -- Detailed stock bucket.
          v_detail_key := coalesce(v_stock_item ->> 'detail_key', v_stock_item ->> 'stock_key',
                                   v_stock_item ->> 'size_key', v_stock_item ->> 'detailKey');
          if v_detail_key is not null
             and v_product.stock_detail is not null
             and jsonb_typeof(v_product.stock_detail) = 'object'
             and jsonb_typeof(v_product.stock_detail -> v_detail_key) = 'number' then
            v_restore := case
              when v_stock_item ? '_decremented_detail'
                then coalesce(
                  case when v_stock_item ->> '_decremented_detail' ~ '^[0-9]+(\.[0-9]+)?$'
                       then (v_stock_item ->> '_decremented_detail')::numeric end, 0)
              else v_qty::numeric
            end;
            if v_restore > 0 then
              update public.products
                 set stock_detail = jsonb_set(
                       stock_detail, array[v_detail_key],
                       to_jsonb((stock_detail ->> v_detail_key)::numeric + v_restore))
               where id = v_pid;
            end if;
          end if;

          -- Raw grams.
          v_restore := case
            when v_stock_item ? '_decremented_raw_grams'
              then coalesce(
                case when v_stock_item ->> '_decremented_raw_grams' ~ '^[0-9]+(\.[0-9]+)?$'
                     then (v_stock_item ->> '_decremented_raw_grams')::numeric end, 0)
            when coalesce(v_stock_item ->> 'raw_grams', v_stock_item ->> 'grams',
                          v_stock_item ->> 'stock_raw_grams') ~ '^[0-9]+(\.[0-9]+)?$'
              then coalesce(v_stock_item ->> 'raw_grams', v_stock_item ->> 'grams',
                            v_stock_item ->> 'stock_raw_grams')::numeric
            else 0
          end;
          if v_restore > 0 and v_product.stock_raw_grams is not null then
            update public.products
               set stock_raw_grams = stock_raw_grams + v_restore
             where id = v_pid;
          end if;

          -- Aging ml.
          v_restore := case
            when v_stock_item ? '_decremented_aging_ml'
              then coalesce(
                case when v_stock_item ->> '_decremented_aging_ml' ~ '^[0-9]+(\.[0-9]+)?$'
                     then (v_stock_item ->> '_decremented_aging_ml')::numeric end, 0)
            when coalesce(v_stock_item ->> 'aging_ml', v_stock_item ->> 'ml',
                          v_stock_item ->> 'stock_aging_ml') ~ '^[0-9]+(\.[0-9]+)?$'
              then coalesce(v_stock_item ->> 'aging_ml', v_stock_item ->> 'ml',
                            v_stock_item ->> 'stock_aging_ml')::numeric
            else 0
          end;
          if v_restore > 0 and v_product.stock_aging_ml is not null then
            update public.products
               set stock_aging_ml = stock_aging_ml + v_restore
             where id = v_pid;
          end if;
        end if;
      end if;
    end loop;
  end if;

  -- Give back the coupon use.
  if v_order.coupon_code is not null then
    update public.coupons
       set used_count = greatest(used_count - 1, 0)
     where upper(code) = upper(v_order.coupon_code);
  end if;

  delete from public.notifications where order_id = p_order_id;
  delete from public.orders where id = p_order_id;  -- order_items cascade
end;
$$;

revoke all on function public.admin_delete_order(text) from public;
grant execute on function public.admin_delete_order(text) to authenticated;

-- ============================================================================
-- Storage buckets + policies
--
-- Runs in the Supabase SQL editor, where the storage schema exists. The
-- DO block guards on that schema so this file also parses/runs against a
-- plain PostgreSQL without Supabase Storage (section then no-ops).
--
--   order-proofs   PRIVATE: deposit transfer screenshots. Anyone may
--                  upload at checkout (guest included); only the admin
--                  may read/update/delete. orders.proof_image_path
--                  stores the object path, never a data URI.
--   review-images  PUBLIC: customer review screenshots shown on the
--                  storefront. Anyone may read; only the admin writes.
-- ============================================================================

do $storage$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    execute $sql$
      insert into storage.buckets (id, name, public)
      values ('order-proofs', 'order-proofs', false),
             ('review-images', 'review-images', true)
      on conflict (id) do nothing
    $sql$;

    -- order-proofs: public upload, admin-only read/update/delete.
    execute $sql$ drop policy if exists order_proofs_insert_public on storage.objects $sql$;
    execute $sql$
      create policy order_proofs_insert_public on storage.objects
        for insert to anon, authenticated
        with check (bucket_id = 'order-proofs')
    $sql$;

    execute $sql$ drop policy if exists order_proofs_admin_select on storage.objects $sql$;
    execute $sql$
      create policy order_proofs_admin_select on storage.objects
        for select to authenticated
        using (bucket_id = 'order-proofs' and public.is_admin())
    $sql$;

    execute $sql$ drop policy if exists order_proofs_admin_update on storage.objects $sql$;
    execute $sql$
      create policy order_proofs_admin_update on storage.objects
        for update to authenticated
        using (bucket_id = 'order-proofs' and public.is_admin())
        with check (bucket_id = 'order-proofs' and public.is_admin())
    $sql$;

    execute $sql$ drop policy if exists order_proofs_admin_delete on storage.objects $sql$;
    execute $sql$
      create policy order_proofs_admin_delete on storage.objects
        for delete to authenticated
        using (bucket_id = 'order-proofs' and public.is_admin())
    $sql$;

    -- review-images: public read, admin-only write.
    execute $sql$ drop policy if exists review_images_public_select on storage.objects $sql$;
    execute $sql$
      create policy review_images_public_select on storage.objects
        for select to anon, authenticated
        using (bucket_id = 'review-images')
    $sql$;

    execute $sql$ drop policy if exists review_images_admin_insert on storage.objects $sql$;
    execute $sql$
      create policy review_images_admin_insert on storage.objects
        for insert to authenticated
        with check (bucket_id = 'review-images' and public.is_admin())
    $sql$;

    execute $sql$ drop policy if exists review_images_admin_update on storage.objects $sql$;
    execute $sql$
      create policy review_images_admin_update on storage.objects
        for update to authenticated
        using (bucket_id = 'review-images' and public.is_admin())
        with check (bucket_id = 'review-images' and public.is_admin())
    $sql$;

    execute $sql$ drop policy if exists review_images_admin_delete on storage.objects $sql$;
    execute $sql$
      create policy review_images_admin_delete on storage.objects
        for delete to authenticated
        using (bucket_id = 'review-images' and public.is_admin())
    $sql$;
  else
    raise notice 'storage schema not found; skipping Storage buckets/policies (expected outside Supabase)';
  end if;
end
$storage$;

-- ============================================================================
-- Realtime: dashboard live orders, customer notifications, presence.
-- Guarded: adding a table that is already in the publication (or running
-- outside Supabase, where the publication does not exist) must not fail
-- the whole script. RLS still applies to realtime subscribers.
-- ============================================================================

do $realtime$
declare
  v_table text;
begin
  foreach v_table in array array['orders', 'notifications', 'presence_sessions']
  loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', v_table);
    exception when others then
      raise notice 'realtime: % not added (%)', v_table, sqlerrm;
    end;
  end loop;
end
$realtime$;

-- ============================================================================
-- Seed: main admin. Mohamed signs in to the dashboard with this Google
-- email; is_admin() matches it from the JWT. Add further admins by
-- inserting more rows here (email and/or phone) from the SQL editor.
-- ============================================================================

insert into public.admins (email, role)
values ('mohamed31pkpp@gmail.com', 'admin')
on conflict (email) do nothing;

-- ============================================================================
-- Done. Quick sanity checks after running (optional, in the SQL editor):
--   select count(*) from public.admins;
--   select public.validate_coupon('NOPE', 1000);   -- valid: false
--   select public.track_order('MZ-XXXXXX', '01000000000');  -- null
-- ============================================================================
-- ============================================================================
-- Mazij store — schema additions required by the Supabase frontend
-- (test-site/assets/js/cloud.js). Run AFTER schema.sql in the Supabase
-- SQL editor. Idempotent. Free tier only; no secrets in this file.
--
-- Why these exist (RLS in schema.sql deliberately blocks direct writes):
--   1. claim_customer()      — a migrated customer signing in for the first
--      time (Google same email, or phone internal email) claims their
--      migrated customers row so discount/addresses/favorites/order history
--      follow them. Without it they get a fresh empty row.
--   2. claim_guest_order()   — link a guest order placed on the same device
--      to the account after registration (phone must match the order).
--   3. customer_delete_order() — customer deletes their own order from the
--      account page, restoring stock + coupon like admin_delete_order.
--   4. reviews.stars         — dashboard review form collects stars; the
--      base schema has no column for them.
-- Optional (not required by the frontend, which works insert-only):
--   5. heartbeat_presence()  — upsert presence instead of one row per beat.
-- ============================================================================

-- 1) Claim migrated customer row by JWT email / internal phone email.
create or replace function public.claim_customer()
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_email text := nullif(lower(trim(coalesce(auth.jwt() ->> 'email', ''))), '');
  v_phone text := nullif(substring(v_email from '^([0-9]+)@customers\.mazij-store\.app$'), '');
  v_id    uuid;
begin
  if v_uid is null then
    return null;
  end if;

  select id into v_id from public.customers where auth_user_id = v_uid;
  if v_id is not null then
    return v_id;
  end if;

  -- Match an unclaimed migrated row: real email, or phone for internal
  -- phone accounts. Never steal a row already linked to another auth user.
  select id into v_id
  from public.customers
  where auth_user_id is null
    and deleted = false
    and (
      (v_phone is not null and regexp_replace(coalesce(phone, ''), '\D', '', 'g')
         = regexp_replace(v_phone, '\D', '', 'g'))
      or (v_phone is null and v_email is not null and lower(coalesce(email, '')) = v_email)
    )
  order by created_at
  limit 1;

  if v_id is null then
    return null;
  end if;

  update public.customers set auth_user_id = v_uid where id = v_id;
  return v_id;
end;
$$;

revoke all on function public.claim_customer() from public;
grant execute on function public.claim_customer() to authenticated;

-- 2) Link a guest order to the signed-in customer (phone must match).
create or replace function public.claim_guest_order(p_order_id text, p_phone text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_customer_id uuid;
  v_digits text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
begin
  if auth.uid() is null or length(v_digits) < 7 then
    return false;
  end if;

  select id into v_customer_id
  from public.customers
  where auth_user_id = auth.uid() and deleted = false;
  if v_customer_id is null then
    return false;
  end if;

  update public.orders
     set customer_id = v_customer_id
   where id = p_order_id
     and customer_id is null
     and right(regexp_replace(coalesce(customer_phone, ''), '\D', '', 'g'), 11)
         = right(v_digits, 11);

  if not found then
    return false;
  end if;

  insert into public.notifications (customer_id, order_id, title, body, status)
  select v_customer_id, o.id, 'تم استلام طلبك',
         'طلبك رقم ' || o.id || ' وصلنا وجاري تجهيزه.',
         case when o.status = 'new' then 'new' else o.status end
  from public.orders o
  where o.id = p_order_id and o.status not in ('تم التسليم', 'ملغي')
  on conflict (customer_id, order_id, status) do nothing;

  return true;
end;
$$;

revoke all on function public.claim_guest_order(text, text) from public;
grant execute on function public.claim_guest_order(text, text) to authenticated;

-- 3) Customer deletes their own order (stock/coupon restored via the same
--    path as admin delete, but ownership-checked instead of admin-checked).
create or replace function public.customer_delete_order(p_order_id text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_customer_id uuid;
  v_order public.orders%rowtype;
  v_product public.products%rowtype;
  v_stock_item jsonb;
  v_pid text;
  v_restore numeric;
  v_detail_key text;
begin
  select id into v_customer_id
  from public.customers
  where auth_user_id = auth.uid() and deleted = false;
  if v_customer_id is null then
    raise exception 'غير مصرح (not signed in)' using errcode = '42501';
  end if;

  select * into v_order
  from public.orders
  where id = p_order_id and customer_id = v_customer_id
  for update;
  if not found then
    raise exception 'الطلب غير موجود (order not found: %)', p_order_id;
  end if;

  if v_order.status <> 'ملغي'
     and v_order.stock_items is not null
     and jsonb_typeof(v_order.stock_items) = 'array' then
    for v_stock_item in select value from jsonb_array_elements(v_order.stock_items)
    loop
      v_pid := coalesce(v_stock_item ->> 'product_id', v_stock_item ->> 'productId',
                        v_stock_item ->> 'id');
      if v_pid is null then continue; end if;
      select * into v_product from public.products where id = v_pid for update;
      if not found then continue; end if;

      v_restore := coalesce(
        case when v_stock_item ->> '_decremented_stock' ~ '^[0-9]+$'
             then (v_stock_item ->> '_decremented_stock')::numeric end, 0);
      if v_restore > 0 then
        update public.products
           set stock = coalesce(stock, 0) + v_restore::integer, available = true
         where id = v_pid;
      end if;

      v_detail_key := coalesce(v_stock_item ->> 'detail_key', v_stock_item ->> 'detailKey');
      v_restore := coalesce(
        case when v_stock_item ->> '_decremented_detail' ~ '^[0-9]+(\.[0-9]+)?$'
             then (v_stock_item ->> '_decremented_detail')::numeric end, 0);
      if v_detail_key is not null and v_restore > 0
         and v_product.stock_detail is not null
         and jsonb_typeof(v_product.stock_detail -> v_detail_key) = 'number' then
        update public.products
           set stock_detail = jsonb_set(stock_detail, array[v_detail_key],
                 to_jsonb((stock_detail ->> v_detail_key)::numeric + v_restore))
         where id = v_pid;
      end if;
    end loop;
  end if;

  if v_order.coupon_code is not null and v_order.status <> 'ملغي' then
    update public.coupons
       set used_count = greatest(used_count - 1, 0)
     where upper(code) = upper(v_order.coupon_code);
  end if;

  delete from public.notifications where order_id = p_order_id;
  delete from public.orders where id = p_order_id;
end;
$$;

revoke all on function public.customer_delete_order(text) from public;
grant execute on function public.customer_delete_order(text) to authenticated;

-- 4) Review stars collected by the dashboard form.
alter table public.reviews add column if not exists stars integer;

-- 5) OPTIONAL presence upsert (frontend currently inserts one row per beat
--    because presence_sessions is insert-only for visitors; switching the
--    heartbeat to this RPC stops row accumulation).
create or replace function public.heartbeat_presence(
  p_session_id text, p_visitor_id text, p_user_name text,
  p_page text, p_page_name_ar text, p_device text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(trim(p_session_id), '') = '' then
    return;
  end if;
  insert into public.presence_sessions
    (session_id, visitor_id, user_name, page, page_name_ar, device, last_seen)
  values
    (p_session_id, p_visitor_id, p_user_name, p_page, p_page_name_ar, p_device, now())
  on conflict (session_id) do update
    set visitor_id = excluded.visitor_id,
        user_name = excluded.user_name,
        page = excluded.page,
        page_name_ar = excluded.page_name_ar,
        device = excluded.device,
        last_seen = now();
  -- Opportunistic prune so the table cannot grow without bound.
  delete from public.presence_sessions
   where last_seen < now() - interval '1 day';
end;
$$;

revoke all on function public.heartbeat_presence(text, text, text, text, text, text) from public;
grant execute on function public.heartbeat_presence(text, text, text, text, text, text)
  to anon, authenticated;
