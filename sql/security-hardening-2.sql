-- ============================================================================
-- Mazij (مَزيج) — security hardening #2 (2026-12-19)
-- Idempotent. No secrets / no PII in this file. Run AFTER schema.sql,
-- schema-additions.sql, order-lifecycle.sql, visitor-intelligence.sql and
-- security-hardening.sql. Frontend degrades gracefully until this is applied
-- (it only starts sending payload.idempotency_key when updated; every other
-- change is server-side and keeps the same RPC names/signatures/shapes).
--
-- URGENT CONTEXT
--   * Live test confirmed create_order trusted client totals: an order with
--     total=1 for a 200 EGP product was accepted. Section 6 recomputes ALL
--     money server-side from products + store_settings + coupons + the
--     signed-in customer's discount, and ignores client totals.
--   * security-hardening.sql's guard_order_spam() references orders.phone /
--     new.phone, but the column is customer_phone: EVERY order insert now
--     fails with 'column "phone" does not exist'. Section 1 fixes it first.
--   * Auth settings probe: mailer_autoconfirm = true (email confirmation
--     OFF, needed for synthetic phone accounts). So an email/password signup
--     proves nothing about owning that email. Section 4 therefore only
--     trusts an admins.email match when the JWT provider is Google, or when
--     the admin row is bound to auth_user_id (see manual step at the end).
-- ============================================================================
begin;

-- ============================================================================
-- 1) URGENT: fix the broken order-spam guard (phone -> customer_phone),
--    digit-normalized, admin/service exempt. 5 orders/hour/phone.
-- ============================================================================
create or replace function public.guard_order_spam()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_count int; v_digits text;
begin
  if public.is_admin()
     or coalesce(auth.role(), '') = 'service_role'
     or session_user in ('postgres', 'supabase_admin', 'service_role') then
    return new;
  end if;
  v_digits := right(regexp_replace(coalesce(new.customer_phone, ''), '\D', '', 'g'), 11);
  if length(v_digits) < 7 then return new; end if;
  select count(*) into v_count from public.orders
   where right(regexp_replace(coalesce(customer_phone, ''), '\D', '', 'g'), 11) = v_digits
     and created_at > now() - interval '1 hour';
  if v_count >= 5 then
    raise exception 'تم استلام طلبات كتير من الرقم ده، جرّب بعد شوية أو كلمنا واتساب';
  end if;
  return new;
end $$;
drop trigger if exists orders_spam_guard on public.orders;
create trigger orders_spam_guard before insert on public.orders
  for each row execute function public.guard_order_spam();

-- ============================================================================
-- 2) New columns: idempotency, risk flags, anonymized deletion, admin binding
-- ============================================================================
alter table public.orders add column if not exists idempotency_key text;
alter table public.orders add column if not exists risk_flags jsonb not null default '[]'::jsonb;
alter table public.orders add column if not exists deleted_at timestamptz;
alter table public.orders add column if not exists anonymized_at timestamptz;
create unique index if not exists orders_idempotency_key_uidx
  on public.orders (idempotency_key) where idempotency_key is not null;
create index if not exists idx_orders_created_phone
  on public.orders (created_at desc, customer_phone);

alter table public.admins add column if not exists auth_user_id uuid unique;

-- ============================================================================
-- 3) security_audit + rate-limit store (admin-read only, definer-written)
-- ============================================================================
create table if not exists public.security_audit (
  id          bigint generated always as identity primary key,
  actor_uid   uuid,
  actor_email text,
  action      text not null,
  entity      text,
  entity_id   text,
  details     jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists idx_security_audit_created
  on public.security_audit (created_at desc);
create index if not exists idx_security_audit_action
  on public.security_audit (action, created_at desc);
alter table public.security_audit enable row level security;
drop policy if exists security_audit_admin_select on public.security_audit;
create policy security_audit_admin_select on public.security_audit
  for select to authenticated using (public.is_admin());
revoke all on public.security_audit from anon, authenticated;
grant select on public.security_audit to authenticated;
grant usage, select on sequence public.security_audit_id_seq to authenticated;

create table if not exists public.security_rate_limits (
  bucket_key   text primary key,
  window_start timestamptz not null,
  hits         integer not null default 0
);
alter table public.security_rate_limits enable row level security;
-- No policies at all: only security-definer functions (owner) touch it.
revoke all on public.security_rate_limits from anon, authenticated;

-- Hashed client identifier (IP from PostgREST headers, else auth uid).
-- Raw IPs are never stored. Returns null outside PostgREST (SQL editor),
-- in which case callers skip limiting so manual work is never blocked.
create or replace function public.client_fingerprint()
returns text language plpgsql stable security definer set search_path = public as $$
declare v_headers text := current_setting('request.headers', true);
        v_ip text;
begin
  if v_headers is not null and v_headers <> '' then
    v_ip := trim(split_part(coalesce(v_headers::jsonb ->> 'x-forwarded-for', ''), ',', 1));
    if v_ip = '' then v_ip := coalesce(v_headers::jsonb ->> 'cf-connecting-ip', ''); end if;
  end if;
  if coalesce(v_ip, '') = '' and auth.uid() is not null then
    v_ip := 'uid:' || auth.uid()::text;
  end if;
  if coalesce(v_ip, '') = '' then return null; end if;
  return encode(sha256(v_ip::bytea), 'hex');
end $$;
revoke all on function public.client_fingerprint() from public, anon, authenticated;

-- Fixed-window limiter. Returns true when the hit is allowed.
create or replace function public.check_rate_limit(
  p_bucket text, p_limit integer, p_window interval)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_start timestamptz := to_timestamp(
          floor(extract(epoch from now()) / extract(epoch from p_window))
          * extract(epoch from p_window));
        v_hits integer;
begin
  insert into public.security_rate_limits (bucket_key, window_start, hits)
  values (p_bucket, v_start, 1)
  on conflict (bucket_key) do update
    set hits = case when security_rate_limits.window_start = excluded.window_start
                    then security_rate_limits.hits + 1 else 1 end,
        window_start = excluded.window_start
  returning hits into v_hits;
  if random() < 0.01 then
    delete from public.security_rate_limits
     where window_start < now() - interval '2 days';
  end if;
  return v_hits <= p_limit;
end $$;
revoke all on function public.check_rate_limit(text, integer, interval)
  from public, anon, authenticated;

create or replace function public.log_security_audit(
  p_action text, p_entity text, p_entity_id text, p_details jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.security_audit (actor_uid, actor_email, action, entity, entity_id, details)
  values (auth.uid(),
          nullif(lower(trim(coalesce(auth.jwt() ->> 'email', ''))), ''),
          p_action, p_entity, p_entity_id, coalesce(p_details, '{}'::jsonb));
exception when others then
  null;  -- auditing must never break checkout/admin work
end $$;
revoke all on function public.log_security_audit(text, text, text, jsonb)
  from public, anon, authenticated;

-- ============================================================================
-- 4) is_admin(): bind to auth_user_id, or Google-provider email match, or
--    verified phone claim. Email/password and synthetic phone-email signups
--    are NOT proof of identity while mailer_autoconfirm is on, so they no
--    longer grant admin by email/phone string alone. Mohamed's Google login
--    keeps working; other admins get bound once (manual step at file end).
-- ============================================================================
create or replace function public.is_admin()
returns boolean language plpgsql stable security definer set search_path = public as $$
declare
  v_email text := nullif(lower(trim(coalesce(auth.jwt() ->> 'email', ''))), '');
  v_phone text := nullif(regexp_replace(coalesce(auth.jwt() ->> 'phone', ''), '\D', '', 'g'), '');
  v_providers jsonb := coalesce(auth.jwt() -> 'app_metadata' -> 'providers', '[]'::jsonb);
  v_provider text := coalesce(auth.jwt() -> 'app_metadata' ->> 'provider', '');
  v_google boolean := v_provider = 'google' or v_providers @> '["google"]'::jsonb;
begin
  if auth.uid() is null then return false; end if;
  return exists (
    select 1 from public.admins a
    where a.auth_user_id = auth.uid()
       or (v_google and v_email is not null and lower(a.email) = v_email)
       or (v_phone is not null and a.phone is not null
           and right(regexp_replace(a.phone, '\D', '', 'g'), 11) = right(v_phone, 11)
           and length(regexp_replace(a.phone, '\D', '', 'g')) >= 7)
  );
end $$;
revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated;

-- ============================================================================
-- 5) store_settings helpers (defaults mirror store.js DEFAULT_SETTINGS;
--    several keys are absent in DB today, so defaults MUST match frontend)
-- ============================================================================
create or replace function public.setting_num(p_key text, p_default numeric)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(
    (select case when jsonb_typeof(value) = 'number' then (value #>> '{}')::numeric end
       from public.store_settings where key = p_key), p_default)
$$;
create or replace function public.setting_bool(p_key text, p_default boolean)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
    (select case when jsonb_typeof(value) = 'boolean' then (value #>> '{}')::boolean end
       from public.store_settings where key = p_key), p_default)
$$;
revoke all on function public.setting_num(text, numeric) from public, anon, authenticated;
revoke all on function public.setting_bool(text, boolean) from public, anon, authenticated;

-- ============================================================================
-- 6) create_order(payload): FULL server-side recomputation.
--    Client subtotal/shipping/discount/total/item prices/customer discount
--    percent are IGNORED (a mismatch is recorded in risk_flags + audit).
--    Prices: products.price / size_prices{30,50,100}; fixed variant prices
--    mirror catalog.js VARIANTS (plain30=150, plain50=200, tester10=60,
--    tester5=30); glasses '-case' suffix adds 50; tester pack 'pkg-5-…' /
--    'pkg-10-…' uses testerPack5/10Price settings (defaults 150/300).
--    Offer: MazijSale rounding per unit. Shipping/deposit: calcTotals rules
--    (pickup 0/0; net > freeAbove => free shipping, deposit =
--    round(net*depositPercent/100) if customer chose to pay; else shipping
--    by zone and deposit = shipping if chosen, else 0).
--    Discount: signed-in customer's DB discount_percent + coupon (DB),
--    stacked and capped at subtotal. Customer link ONLY from auth.uid()
--    (payload customer_id/uid/email are no longer trusted for identity).
--    Stock lines are derived from items; client stock_items is ignored.
--    Idempotency: payload.idempotency_key (8-128 chars) returns the
--    existing order id on retry instead of creating a duplicate.
-- ============================================================================
create or replace function public.create_order(payload jsonb)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_items_in   jsonb := coalesce(payload -> 'items', '[]'::jsonb);
  v_phone_raw  text  := trim(coalesce(payload ->> 'customer_phone',
                        payload ->> 'customerPhone', payload ->> 'phone',
                        payload #>> '{customer,phone}', ''));
  v_phone      text;
  v_name       text  := trim(coalesce(payload ->> 'customer_name',
                        payload ->> 'customerName', payload ->> 'name',
                        payload #>> '{customer,name}', ''));
  v_email      text  := nullif(lower(trim(coalesce(
                        auth.jwt() ->> 'email',
                        payload ->> 'customer_email', payload ->> 'customerEmail',
                        payload ->> 'email', ''))), '');
  v_address    text  := coalesce(payload ->> 'customer_address',
                        payload ->> 'customerAddress', payload ->> 'address',
                        payload #>> '{customer,address}', '');
  v_zone       text  := 'outside';
  v_coupon_code text := nullif(upper(trim(coalesce(
                        payload ->> 'coupon_code', payload ->> 'couponCode', ''))), '');
  v_idem       text  := nullif(trim(coalesce(payload ->> 'idempotency_key',
                        payload ->> 'idempotencyKey', '')), '');
  v_proof      text  := nullif(trim(coalesce(payload ->> 'proof_image_path',
                        payload ->> 'proofImagePath', '')), '');
  v_deposit_type text := left(coalesce(payload ->> 'deposit_type',
                        payload ->> 'depositType', ''), 120);
  v_client_deposit numeric := case
    when coalesce(payload ->> 'deposit_amount', payload ->> 'depositAmount')
         ~ '^[0-9]+(\.[0-9]+)?$'
    then coalesce(payload ->> 'deposit_amount', payload ->> 'depositAmount')::numeric
    else 0 end;
  v_client_total numeric := case when payload ->> 'total' ~ '^-?[0-9]+(\.[0-9]+)?$'
    then (payload ->> 'total')::numeric end;
  -- settings (defaults = store.js)
  v_offer_on   boolean := public.setting_bool('offerEnabled', true);
  v_offer_pct  numeric := least(90, greatest(0, public.setting_num('offerPercent', 10)));
  v_free_above numeric := public.setting_num('freeAbove', 3000);
  v_deposit_pct numeric := least(100, greatest(0, public.setting_num('depositPercent', 20)));
  v_deposit_on boolean := public.setting_bool('depositEnabled', true);
  v_pickup_on  boolean := public.setting_bool('pickupEnabled', true);
  v_customer_id uuid;
  v_cust_pct   numeric := 0;
  v_coupon     public.coupons%rowtype;
  v_product    public.products%rowtype;
  v_item       jsonb;
  v_items_out  jsonb := '[]'::jsonb;
  v_stock_out  jsonb := '[]'::jsonb;
  v_pid text; v_cart_id text; v_suffix text; v_qty integer;
  v_original numeric; v_sale numeric; v_detail_key text;
  v_subtotal numeric := 0; v_discount numeric := 0; v_coupon_disc numeric := 0;
  v_net numeric; v_shipping numeric; v_deposit numeric := 0; v_total numeric;
  v_units integer := 0; v_pay_deposit boolean;
  v_flags jsonb := '[]'::jsonb;
  v_fp text := public.client_fingerprint();
  v_order_id text; v_attempt integer; v_constraint text;
  v_alphabet text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_dec_stock integer; v_dec_detail numeric;
begin
  -- ---- payload shape / size / idempotency --------------------------------
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'بيانات الطلب غير صحيحة (invalid order payload)';
  end if;
  if octet_length(payload::text) > 65536 then
    raise exception 'بيانات الطلب كبيرة زيادة (order payload too large)';
  end if;
  if v_idem is not null then
    if v_idem !~ '^[A-Za-z0-9-]{8,128}$' then
      raise exception 'مفتاح الطلب غير صحيح (invalid idempotency key)';
    end if;
    perform pg_advisory_xact_lock(hashtext('mazij-idem:' || v_idem));
    select id into v_order_id from public.orders where idempotency_key = v_idem;
    if v_order_id is not null then return v_order_id; end if;
  end if;

  -- ---- rate limits: per phone (trigger backstop) + per client ------------
  -- Generous per-IP cap: Egyptian mobile carriers share CGNAT addresses.
  if v_fp is not null
     and not public.check_rate_limit('create_order:ip:' || v_fp, 15, interval '1 hour') then
    perform public.log_security_audit('rate_limit_hit', 'create_order', null,
      jsonb_build_object('bucket', 'ip', 'limit', '15/hour'));
    raise exception 'طلبات كتير في وقت قصير، جرّب بعد شوية أو كلمنا واتساب';
  end if;

  -- ---- customer fields -----------------------------------------------------
  v_phone := regexp_replace(v_phone_raw, '\D', '', 'g');
  if v_phone like '0020%' then v_phone := substr(v_phone, 5);
  elsif length(v_phone) = 12 and v_phone like '20%' then v_phone := '0' || substr(v_phone, 3);
  end if;
  if v_phone !~ '^01[0125][0-9]{8}$' then
    raise exception 'اكتب رقم موبايل مصري صحيح من 11 رقم يبدأ 010 أو 011 أو 012 أو 015';
  end if;
  if length(v_name) < 2 or length(v_name) > 100 then
    raise exception 'اكتب الاسم بالكامل (invalid customer name)';
  end if;
  if length(v_address) > 1000 then
    raise exception 'العنوان طويل زيادة (address too long)';
  end if;
  if v_email is not null and (length(v_email) > 254
     or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
     or v_email like '%@customers.mazij-store.app') then
    v_email := null;
  end if;
  if v_proof is not null and v_proof !~ '^proofs/[A-Za-z0-9._-]{1,120}$' then
    v_proof := null;
  end if;
  begin
    v_zone := coalesce(nullif(v_address::jsonb ->> 'zone', ''), 'outside');
  exception when others then v_zone := 'outside';
  end;
  if v_zone not in ('mit-salsil', 'dakahlia', 'outside', 'pickup') then
    v_zone := 'outside';
  end if;
  if v_zone = 'pickup' and not v_pickup_on then v_zone := 'outside'; end if;

  -- ---- items: validate + price from DB ------------------------------------
  if jsonb_typeof(v_items_in) <> 'array'
     or jsonb_array_length(v_items_in) = 0
     or jsonb_array_length(v_items_in) > 50 then
    raise exception 'السلة فارغة أو كبيرة زيادة (invalid order items)';
  end if;
  if not v_offer_on or v_offer_pct = 0 then v_offer_pct := 0; end if;

  for v_item in select value from jsonb_array_elements(v_items_in) loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception 'بند غير صحيح في السلة (invalid cart item)';
    end if;
    if coalesce(v_item ->> 'qty', v_item ->> 'quantity', '') !~ '^[0-9]{1,3}$' then
      raise exception 'كمية غير صحيحة في السلة (invalid quantity)';
    end if;
    v_qty := coalesce(v_item ->> 'qty', v_item ->> 'quantity')::integer;
    if v_qty < 1 or v_qty > 50 then
      raise exception 'كمية غير صحيحة في السلة (quantity out of range)';
    end if;
    v_units := v_units + v_qty;
    if v_units > 200 then
      raise exception 'كمية الطلب كبيرة زيادة، كلمنا واتساب لطلبات الجملة';
    end if;
    v_cart_id := left(coalesce(v_item ->> 'id', ''), 200);
    v_pid := left(coalesce(v_item ->> 'product_id', v_item ->> 'productId',
                           v_item ->> 'id', ''), 200);
    v_detail_key := null; v_original := null;

    if v_cart_id ~ '^pkg-(5|10)-' or v_pid ~ '^pkg-(5|10)-' then
      -- Tester pack (synthetic cart line, price from settings).
      v_original := case when coalesce(v_cart_id, v_pid) like 'pkg-10-%'
        then public.setting_num('testerPack10Price', 300)
        else public.setting_num('testerPack5Price', 150) end;
      v_sale := round(v_original * (100 - v_offer_pct) / 100);
      v_items_out := v_items_out || jsonb_build_array(jsonb_build_object(
        'product_id', v_pid, 'id', v_cart_id,
        'name', left(coalesce(v_item ->> 'name', 'باكدج تيستر'), 200),
        'variant', left(coalesce(v_item ->> 'variant', ''), 500),
        'qty', v_qty, 'price', v_sale, 'original', v_original,
        'image', left(coalesce(v_item ->> 'image', ''), 500)));
      v_subtotal := v_subtotal + v_sale * v_qty;
      continue;
    end if;

    select * into v_product from public.products where id = v_pid for update;
    if not found then
      raise exception 'منتج غير موجود في المتجر (unknown product: %)', v_pid;
    end if;
    if v_product.available is not true then
      raise exception 'المنتج ده مش متاح دلوقتي: %', coalesce(v_product.name, v_pid);
    end if;
    v_suffix := case when v_cart_id like v_pid || '-%'
                     then substr(v_cart_id, length(v_pid) + 2) else '' end;

    if v_suffix in ('100', '50', '30')
       and v_product.size_prices is not null
       and jsonb_typeof(v_product.size_prices -> v_suffix) = 'number' then
      v_original := (v_product.size_prices ->> v_suffix)::numeric;
      v_detail_key := 'bottles' || v_suffix;
      v_sale := round(v_original * (100 - v_offer_pct) / 100);
    elsif v_suffix in ('plain30', 'plain50', 'tester10', 'tester5')
          and v_product.type in ('perfume', 'musk') then
      v_original := case v_suffix when 'plain30' then 150 when 'plain50' then 200
                                  when 'tester10' then 60 else 30 end;
      v_detail_key := case v_suffix when 'plain30' then 'sample30'
                                    when 'plain50' then 'sample50'
                                    else v_suffix end;
      v_sale := round(v_original * (100 - v_offer_pct) / 100);
    elsif v_suffix = 'case' and v_product.type = 'glasses'
          and coalesce(v_product.case_included, false) = false then
      if v_product.price is null then
        raise exception 'سعر المنتج غير متاح: %', coalesce(v_product.name, v_pid);
      end if;
      v_original := v_product.price + 50;
      -- Frontend: MazijSale(price) + MazijSale(50), rounded separately.
      v_sale := round(v_product.price * (100 - v_offer_pct) / 100)
              + round(50 * (100 - v_offer_pct) / 100);
    elsif v_suffix = '' then
      v_original := coalesce(v_product.price,
        case when v_product.size_prices is not null
                  and jsonb_typeof(v_product.size_prices -> '30') = 'number'
             then (v_product.size_prices ->> '30')::numeric end);
      if v_original is null then
        raise exception 'سعر المنتج غير متاح: %', coalesce(v_product.name, v_pid);
      end if;
      v_sale := round(v_original * (100 - v_offer_pct) / 100);
    else
      raise exception 'اختيار غير صحيح لمنتج: %', coalesce(v_product.name, v_pid);
    end if;
    if v_original < 0 or v_sale < 0 then
      raise exception 'سعر المنتج غير صحيح: %', coalesce(v_product.name, v_pid);
    end if;

    -- Stock: decrement tracked stock only (null/0 = untracked, never blocks).
    v_dec_stock := 0; v_dec_detail := 0;
    if v_product.stock is not null and v_product.stock > 0 then
      if v_product.stock < v_qty then
        raise exception 'المخزون غير كافٍ لمنتج: %', coalesce(v_product.name, v_pid);
      end if;
      update public.products set stock = stock - v_qty where id = v_pid;
      v_dec_stock := v_qty;
    end if;
    if v_detail_key is not null and v_product.stock_detail is not null
       and jsonb_typeof(v_product.stock_detail -> v_detail_key) = 'number'
       and (v_product.stock_detail ->> v_detail_key)::numeric > 0 then
      if (v_product.stock_detail ->> v_detail_key)::numeric < v_qty then
        raise exception 'المخزون غير كافٍ لمنتج: %', coalesce(v_product.name, v_pid);
      end if;
      update public.products
         set stock_detail = jsonb_set(stock_detail, array[v_detail_key],
               to_jsonb((stock_detail ->> v_detail_key)::numeric - v_qty))
       where id = v_pid;
      v_dec_detail := v_qty;
    end if;
    v_stock_out := v_stock_out || jsonb_build_array(jsonb_build_object(
      'product_id', v_pid, 'qty', v_qty, 'detail_key', v_detail_key,
      '_decremented_stock', v_dec_stock, '_decremented_detail', v_dec_detail,
      '_decremented_raw_grams', 0, '_decremented_aging_ml', 0));

    v_items_out := v_items_out || jsonb_build_array(jsonb_build_object(
      'product_id', v_pid, 'id', v_cart_id, 'name', v_product.name,
      'variant', left(coalesce(v_item ->> 'variant', ''), 100),
      'qty', v_qty, 'price', v_sale, 'original', v_original,
      'image', left(coalesce(v_item ->> 'image', v_product.image, ''), 500)));
    v_subtotal := v_subtotal + v_sale * v_qty;
  end loop;

  -- ---- customer discount (DB, signed-in only) + coupon (DB) ---------------
  if auth.uid() is not null then
    select id, least(90, greatest(0, coalesce(discount_percent, 0)))
      into v_customer_id, v_cust_pct
      from public.customers
     where auth_user_id = auth.uid() and deleted = false;
  end if;
  v_discount := round(v_subtotal * coalesce(v_cust_pct, 0) / 100);

  if v_coupon_code is not null then
    if length(v_coupon_code) > 64 then
      raise exception 'كود الخصم غير صحيح (invalid coupon code)';
    end if;
    select * into v_coupon from public.coupons
     where upper(code) = v_coupon_code for update;
    if not found or not v_coupon.active
       or (v_coupon.expires_at is not null and v_coupon.expires_at <= now())
       or (v_coupon.min_order is not null and v_subtotal < v_coupon.min_order)
       or (v_coupon.usage_limit is not null
           and v_coupon.used_count >= v_coupon.usage_limit) then
      raise exception 'كود الخصم غير صالح أو منتهي (coupon not usable)';
    end if;
    v_coupon_disc := case when v_coupon.type = 'percent'
      then round(v_subtotal * least(100, greatest(0, coalesce(v_coupon.value, 0))) / 100)
      else least(greatest(0, coalesce(v_coupon.value, 0)), v_subtotal) end;
    update public.coupons set used_count = used_count + 1 where code = v_coupon.code;
    v_coupon_code := v_coupon.code;
    v_discount := least(v_subtotal, v_discount + v_coupon_disc);
  end if;

  -- ---- shipping / deposit / total (calcTotals rules) -----------------------
  v_net := v_subtotal - v_discount;
  v_pay_deposit := v_deposit_on and v_zone <> 'pickup'
    and (v_client_deposit > 0 or v_deposit_type like '%دفع ديبوزيت%');
  if v_zone = 'pickup' then
    v_shipping := 0; v_deposit := 0;
  elsif v_net > v_free_above then
    v_shipping := 0;
    v_deposit := case when v_pay_deposit then round(v_net * v_deposit_pct / 100) else 0 end;
  else
    v_shipping := case v_zone
      when 'mit-salsil' then public.setting_num('shippingMitSalsil', 10)
      when 'dakahlia'   then public.setting_num('shippingDakahlia', 60)
      else public.setting_num('shippingOutside',
             public.setting_num('shipping', 120)) end;
    v_deposit := case when v_pay_deposit then v_shipping else 0 end;
  end if;
  v_total := v_net + v_shipping;
  v_deposit := least(v_deposit, v_total);

  -- ---- fake-data / tamper flags (recorded, not blocking) -------------------
  if v_client_total is not null and abs(v_client_total - v_total) > 1 then
    v_flags := v_flags || '["client_total_mismatch"]'::jsonb;
  end if;
  if substr(v_phone, 4) ~ '^(.)\1{7}$' or v_phone ~ '012345678|12345678|98765432' then
    v_flags := v_flags || '["suspicious_phone"]'::jsonb;
  end if;
  if v_zone <> 'pickup' and length(trim(v_address)) < 10 then
    v_flags := v_flags || '["short_address"]'::jsonb;
  end if;

  -- ---- insert (retry only on order-id collision) ---------------------------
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
        stock_items, status, seen, source, idempotency_key, risk_flags)
      values (
        v_order_id, v_customer_id,
        case when auth.uid() is not null then auth.uid()::text end,
        v_email, v_name, v_phone, v_address, v_items_out, v_subtotal,
        v_shipping, v_discount, v_total, v_coupon_code,
        nullif(v_cust_pct, 0), nullif(v_deposit_type, ''), v_deposit,
        left(coalesce(payload ->> 'payment_method',
                      payload ->> 'paymentMethod', ''), 60),
        v_proof, v_stock_out, 'تم الطلب', false,
        left(coalesce(payload ->> 'source', 'storefront'), 40),
        v_idem, v_flags);
      exit;
    exception when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint = 'orders_idempotency_key_uidx' then
        select id into v_order_id from public.orders
         where idempotency_key = v_idem;
        return v_order_id;
      end if;
      if v_constraint <> 'orders_pkey' or v_attempt = 20 then raise; end if;
    end;
  end loop;

  insert into public.order_items (order_id, product_id, name, qty, unit_price, options)
  select v_order_id, e ->> 'product_id', e ->> 'name',
         (e ->> 'qty')::integer, (e ->> 'price')::numeric, e -> 'options'
    from jsonb_array_elements(v_items_out) as e;

  if v_customer_id is not null then
    insert into public.notifications (customer_id, order_id, title, body, status)
    values (v_customer_id, v_order_id, 'تم الطلب',
            public.order_notif_body(v_order_id, 'تم الطلب'), 'تم الطلب')
    on conflict (customer_id, order_id) where order_id is not null
    do update set title = excluded.title, body = excluded.body,
                  status = excluded.status, read = false, updated_at = now();
  end if;

  if jsonb_array_length(v_flags) > 0 then
    perform public.log_security_audit('order_risk_flags', 'orders', v_order_id,
      jsonb_build_object('flags', v_flags, 'total', v_total,
                         'client_total', v_client_total));
  end if;
  return v_order_id;
end $$;
revoke all on function public.create_order(jsonb) from public;
grant execute on function public.create_order(jsonb) to anon, authenticated;

-- Lifecycle helpers (re-declared so this file is safe even if applied alone).
alter table public.notifications
  add column if not exists updated_at timestamptz not null default now();
create unique index if not exists notifications_one_per_order
  on public.notifications (customer_id, order_id) where order_id is not null;
create or replace function public.order_stage(p_status text)
returns text language sql immutable as $$
  select case
    when p_status in ('new','جديد','تم الطلب') then 'تم الطلب'
    when p_status in ('تم تأكيد الديبوزيت','جاري التجهيز','تم استلام الطلب') then 'تم استلام الطلب'
    when p_status in ('تم الشحن','وصل لشركة الشحن') then 'وصل لشركة الشحن'
    when p_status = 'خرج للتوصيل' then 'خرج للتوصيل'
    when p_status in ('تم التسليم','تم التوصيل') then 'تم التوصيل'
    else p_status end
$$;
create or replace function public.order_notif_body(p_order_id text, p_status text)
returns text language sql immutable as $$
  select case public.order_stage(p_status)
    when 'تم الطلب' then 'تم تسجيل طلبك ' || p_order_id || ' بنجاح، وهنأكده معاك بالتليفون.'
    when 'تم استلام الطلب' then 'استلمنا طلبك ' || p_order_id || ' وبنجهزه ليك.'
    when 'وصل لشركة الشحن' then 'طلبك ' || p_order_id || ' وصل لشركة الشحن.'
    when 'خرج للتوصيل' then 'طلبك ' || p_order_id || ' خرج للتوصيل، خليك قريب من تلفونك.'
    when 'تم التوصيل' then 'طلبك ' || p_order_id || ' خلص وتم توصيله. نورتنا في مَزيج!'
    when 'ملغي' then 'طلبك ' || p_order_id || ' اتلغى.'
    else 'حالة طلبك ' || p_order_id || ' بقت: ' || coalesce(p_status,'') end
$$;

-- ============================================================================
-- 7) validate_coupon / track_order: rate-limited (now volatile).
--    Coupon guessing and order/phone enumeration get throttled per client;
--    limits are generous because of shared carrier NAT addresses.
-- ============================================================================
create or replace function public.validate_coupon(p_code text, p_subtotal numeric)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_code text := nullif(upper(trim(coalesce(p_code, ''))), '');
  v_coupon public.coupons%rowtype;
  v_fp text := public.client_fingerprint();
begin
  if v_fp is not null and not public.check_rate_limit(
       'validate_coupon:ip:' || v_fp, 60, interval '10 minutes') then
    perform public.log_security_audit('rate_limit_hit', 'validate_coupon', null,
      jsonb_build_object('limit', '60/10min'));
    return jsonb_build_object('valid', false, 'type', null, 'value', null,
      'message', 'محاولات كتير، جرّب بعد شوية');
  end if;
  if v_code is null or length(v_code) > 64 then
    return jsonb_build_object('valid', false, 'type', null, 'value', null,
      'message', 'كود الخصم غير صحيح');
  end if;
  select * into v_coupon from public.coupons where upper(code) = v_code;
  if not found or not v_coupon.active
     or (v_coupon.expires_at is not null and v_coupon.expires_at <= now())
     or (v_coupon.min_order is not null and coalesce(p_subtotal, 0) < v_coupon.min_order)
     or (v_coupon.usage_limit is not null
         and v_coupon.used_count >= v_coupon.usage_limit) then
    return jsonb_build_object('valid', false, 'type', null, 'value', null,
      'message', 'كود الخصم غير صالح أو منتهي');
  end if;
  return jsonb_build_object('valid', true, 'type', v_coupon.type,
    'value', v_coupon.value, 'message', 'تم تطبيق كود الخصم');
end $$;
revoke all on function public.validate_coupon(text, numeric) from public;
grant execute on function public.validate_coupon(text, numeric) to anon, authenticated;

create or replace function public.track_order(p_order_id text, p_phone text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_id text := upper(trim(coalesce(p_order_id, '')));
  v_digits text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_result jsonb;
  v_fp text := public.client_fingerprint();
begin
  if v_fp is not null and not public.check_rate_limit(
       'track_order:ip:' || v_fp, 60, interval '10 minutes') then
    perform public.log_security_audit('rate_limit_hit', 'track_order', null,
      jsonb_build_object('limit', '60/10min'));
    raise exception 'محاولات تتبع كتير، جرّب بعد شوية أو كلمنا واتساب';
  end if;
  if v_id = '' or length(v_id) > 32 or length(v_digits) < 7 then
    return null;
  end if;
  select jsonb_build_object(
           'id', o.id, 'status', public.order_stage(o.status),
           'total', o.total, 'deposit_amount', coalesce(o.deposit_amount, 0),
           'remaining', greatest(0, o.total - coalesce(o.deposit_amount, 0)),
           'created_at', o.created_at, 'items', o.items)
    into v_result
  from public.orders o
  where upper(o.id) = v_id and o.deleted_at is null
    and right(regexp_replace(coalesce(o.customer_phone, ''), '\D', '', 'g'), 11)
        = right(v_digits, 11);
  return v_result;
end $$;
revoke all on function public.track_order(text, text) from public;
grant execute on function public.track_order(text, text) to anon, authenticated;

-- ============================================================================
-- 8) claim_customer / claim_guest_order: rate limit + audit.
--    Email claim now requires Google provider (autoconfirm email/password
--    signup proves nothing). Synthetic phone-email claim stays (by design,
--    no OTP) but is audited; residual risk noted in the report.
-- ============================================================================
create or replace function public.claim_customer()
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_email text := nullif(lower(trim(coalesce(auth.jwt() ->> 'email', ''))), '');
  v_phone text := nullif(substring(v_email from '^([0-9]+)@customers\.mazij-store\.app$'), '');
  v_google boolean := coalesce(auth.jwt() -> 'app_metadata' ->> 'provider', '') = 'google'
    or coalesce(auth.jwt() -> 'app_metadata' -> 'providers', '[]'::jsonb) @> '["google"]'::jsonb;
  v_id uuid;
begin
  if v_uid is null then return null; end if;
  if not public.check_rate_limit('claim_customer:' || v_uid::text, 10, interval '1 hour') then
    return null;
  end if;
  select id into v_id from public.customers where auth_user_id = v_uid;
  if v_id is not null then return v_id; end if;
  select id into v_id from public.customers
   where auth_user_id is null and deleted = false
     and ((v_phone is not null
           and regexp_replace(coalesce(phone, ''), '\D', '', 'g')
               = regexp_replace(v_phone, '\D', '', 'g'))
          or (v_phone is null and v_google and v_email is not null
              and lower(coalesce(email, '')) = v_email))
   order by created_at limit 1;
  if v_id is null then return null; end if;
  update public.customers set auth_user_id = v_uid where id = v_id;
  perform public.log_security_audit('customer_claimed', 'customers', v_id::text,
    jsonb_build_object('via', case when v_phone is not null then 'phone' else 'google' end));
  return v_id;
end $$;
revoke all on function public.claim_customer() from public;
grant execute on function public.claim_customer() to authenticated;

create or replace function public.claim_guest_order(p_order_id text, p_phone text)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_customer_id uuid;
  v_digits text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_status text;
begin
  if auth.uid() is null or length(v_digits) < 7 then return false; end if;
  if not public.check_rate_limit(
       'claim_guest_order:' || auth.uid()::text, 20, interval '1 hour') then
    perform public.log_security_audit('rate_limit_hit', 'claim_guest_order', null,
      jsonb_build_object('limit', '20/hour'));
    return false;
  end if;
  select id into v_customer_id from public.customers
   where auth_user_id = auth.uid() and deleted = false;
  if v_customer_id is null then return false; end if;
  update public.orders set customer_id = v_customer_id
   where id = p_order_id and customer_id is null and deleted_at is null
     and right(regexp_replace(coalesce(customer_phone, ''), '\D', '', 'g'), 11)
         = right(v_digits, 11)
   returning public.order_stage(status) into v_status;
  if not found then return false; end if;
  insert into public.notifications (customer_id, order_id, title, body, status)
  values (v_customer_id, p_order_id, 'تحديث حالة الطلب',
          public.order_notif_body(p_order_id, v_status), v_status)
  on conflict (customer_id, order_id) where order_id is not null
  do update set title = excluded.title, body = excluded.body,
                status = excluded.status, read = false, updated_at = now();
  perform public.log_security_audit('guest_order_claimed', 'orders', p_order_id, '{}'::jsonb);
  return true;
end $$;
revoke all on function public.claim_guest_order(text, text) from public;
grant execute on function public.claim_guest_order(text, text) to authenticated;

-- ============================================================================
-- 9) Admin RPCs: status allowlist; delete keeps an audit snapshot.
--    NOTE: a failed admin RPC (raise) rolls back its own transaction, so a
--    failed attempt cannot audit itself in Postgres without an autonomous
--    transaction. Successful changes are audited by triggers (section 11);
--    failed attempts remain visible in Supabase Auth/Postgres logs.
-- ============================================================================
create or replace function public.admin_set_order_status(p_order_id text, p_status text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_status text := public.order_stage(trim(coalesce(p_status, '')));
  v_order public.orders%rowtype;
  v_stock_item jsonb; v_pid text; v_restore numeric; v_detail_key text;
begin
  if not public.is_admin() then
    raise exception 'غير مصرح (admin only)' using errcode = '42501';
  end if;
  if v_status not in ('تم الطلب','تم استلام الطلب','وصل لشركة الشحن',
                      'خرج للتوصيل','تم التوصيل','ملغي') then
    raise exception 'حالة طلب غير صحيحة (invalid order status)';
  end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'الطلب غير موجود (order not found: %)', p_order_id;
  end if;
  if v_status = 'ملغي' and public.order_stage(v_order.status) <> 'ملغي'
     and v_order.deleted_at is null then
    if v_order.stock_items is not null
       and jsonb_typeof(v_order.stock_items) = 'array' then
      for v_stock_item in select value from jsonb_array_elements(v_order.stock_items) loop
        v_pid := coalesce(v_stock_item ->> 'product_id',
                          v_stock_item ->> 'productId', v_stock_item ->> 'id');
        if v_pid is null then continue; end if;
        v_restore := coalesce(case when v_stock_item ->> '_decremented_stock' ~ '^[0-9]+$'
          then (v_stock_item ->> '_decremented_stock')::numeric end, 0);
        if v_restore > 0 then
          update public.products
             set stock = coalesce(stock, 0) + v_restore::integer, available = true
           where id = v_pid;
        end if;
        v_detail_key := coalesce(v_stock_item ->> 'detail_key',
                                 v_stock_item ->> 'detailKey');
        v_restore := coalesce(case when v_stock_item ->> '_decremented_detail'
                                        ~ '^[0-9]+(\.[0-9]+)?$'
          then (v_stock_item ->> '_decremented_detail')::numeric end, 0);
        if v_detail_key is not null and v_restore > 0 then
          update public.products
             set stock_detail = jsonb_set(stock_detail, array[v_detail_key],
                   to_jsonb(coalesce((stock_detail ->> v_detail_key)::numeric, 0)
                            + v_restore))
           where id = v_pid and stock_detail is not null
             and jsonb_typeof(stock_detail -> v_detail_key) = 'number';
        end if;
        v_restore := coalesce(case when v_stock_item ->> '_decremented_raw_grams'
                                        ~ '^[0-9]+(\.[0-9]+)?$'
          then (v_stock_item ->> '_decremented_raw_grams')::numeric end, 0);
        if v_restore > 0 then
          update public.products
             set stock_raw_grams = coalesce(stock_raw_grams, 0) + v_restore
           where id = v_pid and stock_raw_grams is not null;
        end if;
        v_restore := coalesce(case when v_stock_item ->> '_decremented_aging_ml'
                                        ~ '^[0-9]+(\.[0-9]+)?$'
          then (v_stock_item ->> '_decremented_aging_ml')::numeric end, 0);
        if v_restore > 0 then
          update public.products
             set stock_aging_ml = coalesce(stock_aging_ml, 0) + v_restore
           where id = v_pid and stock_aging_ml is not null;
        end if;
      end loop;
    end if;
    if v_order.coupon_code is not null then
      update public.coupons set used_count = greatest(used_count - 1, 0)
       where upper(code) = upper(v_order.coupon_code);
    end if;
  end if;
  update public.orders
     set status = v_status, seen = (v_status <> 'تم الطلب')
   where id = p_order_id;
  if v_order.customer_id is not null and v_order.deleted_at is null then
    insert into public.notifications (customer_id, order_id, title, body, status)
    values (v_order.customer_id, p_order_id,
            case when v_status = 'تم التوصيل' then 'تم توصيل طلبك'
                 else 'تحديث حالة الطلب' end,
            public.order_notif_body(p_order_id, v_status), v_status)
    on conflict (customer_id, order_id) where order_id is not null
    do update set title = excluded.title, body = excluded.body,
                  status = excluded.status, read = false, updated_at = now();
  end if;
end $$;
revoke all on function public.admin_set_order_status(text, text) from public;
grant execute on function public.admin_set_order_status(text, text) to authenticated;

-- admin_delete_order: unchanged stock/coupon restore (schema.sql body is
-- kept), wrapped here only by an audit snapshot taken BEFORE the delete.
-- Implemented as a rename-free replacement would duplicate ~150 lines, so
-- instead audit via trigger on orders DELETE (section 11) which captures
-- id/status/total/deposit for every deletion path.

-- admin_delete_order replacement: restores stock/coupon ONLY when the order
-- was not already cancelled/anonymized (the schema.sql version restored
-- unconditionally, double-restoring stock after a cancel-then-delete).
create or replace function public.admin_delete_order(p_order_id text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders%rowtype;
  v_stock_item jsonb; v_pid text; v_restore numeric; v_detail_key text;
begin
  if not public.is_admin() then
    raise exception 'غير مصرح (admin only)' using errcode = '42501';
  end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'الطلب غير موجود (order not found: %)', p_order_id;
  end if;
  if public.order_stage(v_order.status) <> 'ملغي' and v_order.deleted_at is null then
    if v_order.stock_items is not null
       and jsonb_typeof(v_order.stock_items) = 'array' then
      for v_stock_item in select value from jsonb_array_elements(v_order.stock_items) loop
        v_pid := coalesce(v_stock_item ->> 'product_id',
                          v_stock_item ->> 'productId', v_stock_item ->> 'id');
        if v_pid is null then continue; end if;
        v_restore := coalesce(case when v_stock_item ->> '_decremented_stock' ~ '^[0-9]+$'
          then (v_stock_item ->> '_decremented_stock')::numeric end, 0);
        if v_restore > 0 then
          update public.products
             set stock = coalesce(stock, 0) + v_restore::integer, available = true
           where id = v_pid;
        end if;
        v_detail_key := coalesce(v_stock_item ->> 'detail_key',
                                 v_stock_item ->> 'detailKey');
        v_restore := coalesce(case when v_stock_item ->> '_decremented_detail'
                                        ~ '^[0-9]+(\.[0-9]+)?$'
          then (v_stock_item ->> '_decremented_detail')::numeric end, 0);
        if v_detail_key is not null and v_restore > 0 then
          update public.products
             set stock_detail = jsonb_set(stock_detail, array[v_detail_key],
                   to_jsonb(coalesce((stock_detail ->> v_detail_key)::numeric, 0)
                            + v_restore))
           where id = v_pid and stock_detail is not null
             and jsonb_typeof(stock_detail -> v_detail_key) = 'number';
        end if;
        v_restore := coalesce(case when v_stock_item ->> '_decremented_raw_grams'
                                        ~ '^[0-9]+(\.[0-9]+)?$'
          then (v_stock_item ->> '_decremented_raw_grams')::numeric end, 0);
        if v_restore > 0 then
          update public.products
             set stock_raw_grams = coalesce(stock_raw_grams, 0) + v_restore
           where id = v_pid and stock_raw_grams is not null;
        end if;
        v_restore := coalesce(case when v_stock_item ->> '_decremented_aging_ml'
                                        ~ '^[0-9]+(\.[0-9]+)?$'
          then (v_stock_item ->> '_decremented_aging_ml')::numeric end, 0);
        if v_restore > 0 then
          update public.products
             set stock_aging_ml = coalesce(stock_aging_ml, 0) + v_restore
           where id = v_pid and stock_aging_ml is not null;
        end if;
      end loop;
    end if;
    if v_order.coupon_code is not null then
      update public.coupons set used_count = greatest(used_count - 1, 0)
       where upper(code) = upper(v_order.coupon_code);
    end if;
  end if;
  delete from public.notifications where order_id = p_order_id;
  delete from public.orders where id = p_order_id;  -- audit via DELETE trigger
end $$;
revoke all on function public.admin_delete_order(text) from public;
grant execute on function public.admin_delete_order(text) to authenticated;

-- ============================================================================
-- 10) Secure deletion: customer delete = cancel + anonymize, financial
--     record kept (items/totals/status history), PII scrubbed, order
--     disappears from the account (customer_id null) and from tracking.
--     Dashboard should hide rows where deleted_at is not null.
--     FK map: orders.customer_id ON DELETE SET NULL; customer_addresses /
--     customer_favorites / notifications ON DELETE CASCADE from customers;
--     order_items ON DELETE CASCADE from orders.
-- ============================================================================
create or replace function public.customer_delete_order(p_order_id text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_customer_id uuid; v_order public.orders%rowtype;
  v_stock_item jsonb; v_pid text; v_restore numeric; v_detail_key text;
begin
  select id into v_customer_id from public.customers
   where auth_user_id = auth.uid() and deleted = false;
  if v_customer_id is null then
    raise exception 'غير مصرح (not signed in)' using errcode = '42501';
  end if;
  select * into v_order from public.orders
   where id = p_order_id and customer_id = v_customer_id and deleted_at is null
   for update;
  if not found then
    raise exception 'الطلب غير موجود (order not found: %)', p_order_id;
  end if;
  if public.order_stage(v_order.status) not in ('تم الطلب', 'تم استلام الطلب') then
    raise exception 'الإلغاء مش متاح بعد وصول الطلب لشركة الشحن. كلمنا واتساب وهنساعدك.';
  end if;
  if v_order.stock_items is not null
     and jsonb_typeof(v_order.stock_items) = 'array' then
    for v_stock_item in select value from jsonb_array_elements(v_order.stock_items) loop
      v_pid := coalesce(v_stock_item ->> 'product_id',
                        v_stock_item ->> 'productId', v_stock_item ->> 'id');
      if v_pid is null then continue; end if;
      v_restore := coalesce(case when v_stock_item ->> '_decremented_stock' ~ '^[0-9]+$'
        then (v_stock_item ->> '_decremented_stock')::numeric end, 0);
      if v_restore > 0 then
        update public.products
           set stock = coalesce(stock, 0) + v_restore::integer, available = true
         where id = v_pid;
      end if;
      v_detail_key := coalesce(v_stock_item ->> 'detail_key',
                               v_stock_item ->> 'detailKey');
      v_restore := coalesce(case when v_stock_item ->> '_decremented_detail'
                                      ~ '^[0-9]+(\.[0-9]+)?$'
        then (v_stock_item ->> '_decremented_detail')::numeric end, 0);
      if v_detail_key is not null and v_restore > 0 then
        update public.products
           set stock_detail = jsonb_set(stock_detail, array[v_detail_key],
                 to_jsonb(coalesce((stock_detail ->> v_detail_key)::numeric, 0)
                          + v_restore))
         where id = v_pid and stock_detail is not null
           and jsonb_typeof(stock_detail -> v_detail_key) = 'number';
      end if;
    end loop;
  end if;
  if v_order.coupon_code is not null then
    update public.coupons set used_count = greatest(used_count - 1, 0)
     where upper(code) = upper(v_order.coupon_code);
  end if;
  delete from public.notifications where order_id = p_order_id;
  update public.orders
     set status = 'ملغي', customer_id = null, customer_uid = null,
         customer_email = null, customer_name = 'عميل محذوف',
         customer_phone = null, customer_address = null,
         proof_image_path = null, idempotency_key = null,
         deleted_at = now(), anonymized_at = now()
   where id = p_order_id;
  perform public.log_security_audit('customer_order_anonymized', 'orders',
    p_order_id, jsonb_build_object('total', v_order.total));
end $$;
revoke all on function public.customer_delete_order(text) from public;
grant execute on function public.customer_delete_order(text) to authenticated;

-- Admin: anonymize a whole customer (orders keep financials, PII scrubbed;
-- addresses/favorites/notifications removed). The auth.users row itself is
-- deleted from Supabase Dashboard > Authentication > Users (no SQL access
-- to auth schema from here by design).
create or replace function public.anonymize_customer(p_customer_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'غير مصرح (admin only)' using errcode = '42501';
  end if;
  update public.orders
     set customer_id = null, customer_uid = null, customer_email = null,
         customer_name = 'عميل محذوف', customer_phone = null,
         customer_address = null, proof_image_path = null,
         anonymized_at = now()
   where customer_id = p_customer_id;
  delete from public.customer_addresses where customer_id = p_customer_id;
  delete from public.customer_favorites where customer_id = p_customer_id;
  delete from public.notifications where customer_id = p_customer_id;
  update public.customers
     set name = 'عميل محذوف', email = null, phone = null,
         auth_user_id = null, firebase_uid = null, discount_percent = 0,
         offer_note = null, viewed_products = '[]'::jsonb, deleted = true
   where id = p_customer_id;
  if not found then
    raise exception 'العميل غير موجود (customer not found)';
  end if;
  perform public.log_security_audit('customer_anonymized', 'customers',
    p_customer_id::text, '{}'::jsonb);
end $$;
revoke all on function public.anonymize_customer(uuid) from public;
grant execute on function public.anonymize_customer(uuid) to authenticated;

-- ============================================================================
-- 11) Audit triggers: admin table writes (dashboard writes products /
--     settings / coupons / customers / admins directly under RLS) and order
--     status/deposit/total changes + deletions. Product stock decrements
--     from checkout are NOT audited (only admin/service product changes).
-- ============================================================================
create or replace function public.audit_orders_trigger()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    perform public.log_security_audit('order_deleted', 'orders', old.id,
      jsonb_build_object('status', old.status, 'total', old.total,
                         'deposit_amount', old.deposit_amount,
                         'coupon_code', old.coupon_code));
    return old;
  end if;
  if old.status is distinct from new.status
     or old.deposit_amount is distinct from new.deposit_amount
     or old.total is distinct from new.total then
    perform public.log_security_audit('order_updated', 'orders', new.id,
      jsonb_build_object(
        'status_from', old.status, 'status_to', new.status,
        'deposit_from', old.deposit_amount, 'deposit_to', new.deposit_amount,
        'total_from', old.total, 'total_to', new.total));
  end if;
  return new;
end $$;
drop trigger if exists trg_audit_orders on public.orders;
create trigger trg_audit_orders after update or delete on public.orders
  for each row execute function public.audit_orders_trigger();

create or replace function public.audit_admin_table_trigger()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_id text; v_details jsonb := '{}'::jsonb;
begin
  if not (public.is_admin()
          or coalesce(auth.role(), '') = 'service_role'
          or session_user in ('postgres', 'supabase_admin', 'service_role')) then
    return coalesce(new, old);
  end if;
  v_id := case tg_table_name
    when 'products' then coalesce(new.id, old.id)
    when 'store_settings' then coalesce(new.key, old.key)
    when 'coupons' then coalesce(new.code, old.code)
    when 'admins' then coalesce(new.email, old.email)
    else coalesce(new.id::text, old.id::text) end;
  if tg_op = 'UPDATE' then
    if tg_table_name = 'products' then
      v_details := jsonb_build_object('price_from', old.price, 'price_to', new.price,
        'stock_from', old.stock, 'stock_to', new.stock,
        'available_from', old.available, 'available_to', new.available);
      if old.price is not distinct from new.price
         and old.stock is not distinct from new.stock
         and old.available is not distinct from new.available then
        return new;
      end if;
    elsif tg_table_name = 'customers' then
      v_details := jsonb_build_object(
        'discount_from', old.discount_percent, 'discount_to', new.discount_percent,
        'deleted_from', old.deleted, 'deleted_to', new.deleted);
      if old.discount_percent is not distinct from new.discount_percent
         and old.deleted is not distinct from new.deleted then
        return new;
      end if;
    elsif tg_table_name = 'store_settings' then
      v_details := jsonb_build_object('value_from', old.value, 'value_to', new.value);
    elsif tg_table_name = 'coupons' then
      v_details := jsonb_build_object('value_from', old.value, 'value_to', new.value,
        'active_from', old.active, 'active_to', new.active,
        'usage_limit_from', old.usage_limit, 'usage_limit_to', new.usage_limit);
      if old.value is not distinct from new.value
         and old.active is not distinct from new.active
         and old.usage_limit is not distinct from new.usage_limit then
        return new;
      end if;
    end if;
  end if;
  perform public.log_security_audit(
    tg_table_name || '_' || lower(tg_op), tg_table_name, v_id, v_details);
  return coalesce(new, old);
end $$;
drop trigger if exists trg_audit_products on public.products;
create trigger trg_audit_products after insert or update or delete on public.products
  for each row execute function public.audit_admin_table_trigger();
drop trigger if exists trg_audit_store_settings on public.store_settings;
create trigger trg_audit_store_settings after insert or update or delete
  on public.store_settings
  for each row execute function public.audit_admin_table_trigger();
drop trigger if exists trg_audit_coupons on public.coupons;
create trigger trg_audit_coupons after insert or update or delete on public.coupons
  for each row execute function public.audit_admin_table_trigger();
drop trigger if exists trg_audit_customers on public.customers;
create trigger trg_audit_customers after update or delete on public.customers
  for each row execute function public.audit_admin_table_trigger();
drop trigger if exists trg_audit_admins on public.admins;
create trigger trg_audit_admins after insert or update or delete on public.admins
  for each row execute function public.audit_admin_table_trigger();

-- Example dashboard query (admin session):
--   select created_at, actor_email, action, entity, entity_id, details
--     from public.security_audit order by created_at desc limit 100;

-- ============================================================================
-- 12) Analytics / presence insert hardening (spam caps + anti-spoof).
--     Live probe: anon insert works (201); earlier 401s were pre-grant /
--     missing-column states. Re-assert grants + policies, cap field sizes,
--     null spoofed customer_id, rate-limit per visitor/session.
--     NOTE: presence read stays admin-only; analytics read admin-only.
-- ============================================================================
grant insert on public.analytics_events, public.presence_sessions
  to anon, authenticated;
grant usage, select on all sequences in schema public to anon, authenticated;
drop policy if exists analytics_events_public_insert on public.analytics_events;
create policy analytics_events_public_insert on public.analytics_events
  for insert to anon, authenticated with check (true);
drop policy if exists presence_sessions_public_insert on public.presence_sessions;
create policy presence_sessions_public_insert on public.presence_sessions
  for insert to anon, authenticated with check (true);

create or replace function public.guard_analytics_insert()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_own uuid;
begin
  if auth.uid() is not null then
    select id into v_own from public.customers where auth_user_id = auth.uid();
  end if;
  new.customer_id := v_own;  -- never trust a client-supplied customer_id
  new.visitor_id := left(coalesce(new.visitor_id, ''), 80);
  new.session_id := left(coalesce(new.session_id, ''), 80);
  new.user_name := left(coalesce(new.user_name, 'زائر'), 80);
  new.event_type := left(coalesce(new.event_type, ''), 60);
  new.page := left(coalesce(new.page, ''), 200);
  new.page_name_ar := left(coalesce(new.page_name_ar, ''), 120);
  new.product_id := left(new.product_id, 80);
  new.order_id := left(new.order_id, 40);
  new.device := left(coalesce(new.device, ''), 200);
  new.source := left(coalesce(new.source, ''), 60);
  if new.utm is not null and octet_length(new.utm::text) > 4096 then
    new.utm := '{}'::jsonb;
  end if;
  new.day := current_date;
  if new.visitor_id <> '' and not public.check_rate_limit(
       'analytics:visitor:' || encode(sha256(new.visitor_id::bytea), 'hex'),
       600, interval '1 hour') then
    raise exception 'analytics rate limit';
  end if;
  return new;
end $$;
drop trigger if exists trg_guard_analytics on public.analytics_events;
create trigger trg_guard_analytics before insert on public.analytics_events
  for each row execute function public.guard_analytics_insert();

create or replace function public.guard_presence_insert()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.session_id := left(coalesce(new.session_id, ''), 120);
  new.visitor_id := left(coalesce(new.visitor_id, ''), 80);
  new.user_name := left(coalesce(new.user_name, 'زائر'), 80);
  new.page := left(coalesce(new.page, ''), 200);
  new.page_name_ar := left(coalesce(new.page_name_ar, ''), 120);
  new.device := left(coalesce(new.device, ''), 200);
  new.last_seen := now();
  if new.visitor_id <> '' and not public.check_rate_limit(
       'presence:visitor:' || encode(sha256(new.visitor_id::bytea), 'hex'),
       180, interval '1 hour') then
    raise exception 'presence rate limit';
  end if;
  return new;
end $$;
drop trigger if exists trg_guard_presence on public.presence_sessions;
create trigger trg_guard_presence before insert on public.presence_sessions
  for each row execute function public.guard_presence_insert();

-- presence_sessions.details size cap (column added by visitor-intelligence;
-- guarded so this file also runs if that file was skipped).
do $presence_details$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'presence_sessions'
                and column_name = 'details') then
    execute $fn$
      create or replace function public.guard_presence_details()
      returns trigger language plpgsql security definer set search_path = public as $body$
      begin
        if new.details is not null and octet_length(new.details::text) > 4096 then
          new.details := '{}'::jsonb;
        end if;
        return new;
      end $body$;
    $fn$;
    execute 'drop trigger if exists trg_guard_presence_details on public.presence_sessions';
    execute 'create trigger trg_guard_presence_details before insert or update
             on public.presence_sessions
             for each row execute function public.guard_presence_details()';
  end if;
end $presence_details$;

-- heartbeat_presence (schema-additions): same caps + rate limit; cannot be
-- used to flood or to write unbounded rows. Session ids are unguessable
-- client tokens; overwriting another session remains possible in theory.
create or replace function public.heartbeat_presence(
  p_session_id text, p_visitor_id text, p_user_name text,
  p_page text, p_page_name_ar text, p_device text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if coalesce(trim(p_session_id), '') = '' then return; end if;
  if not public.check_rate_limit(
       'presence:visitor:' || encode(sha256(coalesce(p_visitor_id, p_session_id)::bytea), 'hex'),
       180, interval '1 hour') then
    return;
  end if;
  insert into public.presence_sessions
    (session_id, visitor_id, user_name, page, page_name_ar, device, last_seen)
  values (left(p_session_id, 120), left(p_visitor_id, 80),
          left(coalesce(p_user_name, 'زائر'), 80), left(p_page, 200),
          left(p_page_name_ar, 120), left(p_device, 200), now())
  on conflict (session_id) do update
    set visitor_id = excluded.visitor_id, user_name = excluded.user_name,
        page = excluded.page, page_name_ar = excluded.page_name_ar,
        device = excluded.device, last_seen = now();
  delete from public.presence_sessions where last_seen < now() - interval '1 day';
end $$;
revoke all on function public.heartbeat_presence(text, text, text, text, text, text)
  from public;
grant execute on function public.heartbeat_presence(text, text, text, text, text, text)
  to anon, authenticated;

-- ============================================================================
-- 13) RLS / grant least-privilege tightening
--   * orders/order_items: no direct insert/delete for authenticated (RPCs
--     only); admin 'seen' update + dashboard reads keep working via RLS.
--   * notifications: customer may only flip `read` on own rows.
--   * reviews: public approved-only + admin write already; add stars check.
--   * customers discount bounded; order money non-negative (NOT VALID so
--     legacy rows can never block this migration; validate later manually).
--   * products/store_settings public read stays (storefront select *):
--     stock_raw_grams/stock_detail and setting values are therefore public
--     business data — fixing that needs a public view + frontend change.
-- ============================================================================
revoke insert, delete on public.orders from authenticated;
revoke insert, update, delete on public.order_items from authenticated;
revoke all on public.orders, public.order_items, public.coupons,
  public.customers, public.admins, public.notifications,
  public.customer_addresses, public.customer_favorites from anon;

create or replace function public.guard_notification_update()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if public.is_admin()
     or coalesce(auth.role(), '') = 'service_role'
     or session_user in ('postgres', 'supabase_admin', 'service_role') then
    return new;
  end if;
  new.customer_id := old.customer_id;
  new.order_id := old.order_id;
  new.title := old.title;
  new.body := old.body;
  new.status := old.status;
  new.created_at := old.created_at;
  return new;
end $$;
drop trigger if exists trg_guard_notification_update on public.notifications;
create trigger trg_guard_notification_update before update on public.notifications
  for each row execute function public.guard_notification_update();

do $checks$
begin
  if not exists (select 1 from pg_constraint where conname = 'reviews_stars_range') then
    alter table public.reviews add constraint reviews_stars_range
      check (stars is null or stars between 1 and 5) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'customers_discount_range') then
    alter table public.customers add constraint customers_discount_range
      check (discount_percent between 0 and 100) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'orders_money_nonnegative') then
    alter table public.orders add constraint orders_money_nonnegative
      check (subtotal >= 0 and shipping >= 0 and discount >= 0 and total >= 0
             and coalesce(deposit_amount, 0) >= 0) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'coupons_value_range') then
    alter table public.coupons add constraint coupons_value_range
      check (value is null or value >= 0) not valid;
  end if;
end $checks$;

-- ============================================================================
-- 14) Storage: size/MIME caps; proof uploads only under proofs/ with image
--     extensions; review images public-read, admin-write (unchanged).
-- ============================================================================
do $storage$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    execute $sql$
      update storage.buckets
         set file_size_limit = 5242880,
             allowed_mime_types = array['image/jpeg','image/png','image/webp']
       where id in ('order-proofs', 'review-images')
    $sql$;
    execute $sql$ drop policy if exists order_proofs_insert_public on storage.objects $sql$;
    execute $sql$
      create policy order_proofs_insert_public on storage.objects
        for insert to anon, authenticated
        with check (bucket_id = 'order-proofs'
                    and name like 'proofs/%'
                    and lower(name) ~ '\.(jpg|jpeg|png|webp)$')
    $sql$;
  else
    raise notice 'storage schema not found; skipping Storage hardening';
  end if;
end $storage$;

commit;

-- ============================================================================
-- MANUAL STEPS (not executed by this file)
-- 1) Bind each non-Google admin to their auth user after they log in once:
--      update public.admins a set auth_user_id = u.id
--        from auth.users u where lower(u.email) = lower(a.email);
--    (Run in SQL editor. Until bound, email/password and phone-synthetic
--    logins do NOT pass is_admin(); Google login for a listed email does.)
-- 2) Supabase Dashboard > Authentication > Providers > Email: keep
--    "Confirm email" OFF only while synthetic phone accounts exist; the
--    trade-off is documented in section 4. Enable leaked-password
--    protection + minimum password length 8+ if the plan allows.
-- 3) Dashboard > Authentication > Rate Limits: tighten sign-in/sign-up/
--    OTP limits; Dashboard > Authentication > MFA: enable TOTP, then
--    enroll the admin account (supabase.auth.mfa.enroll/challenge/verify
--    from a small admin page; AAL2 can later be required in is_admin()).
-- 4) Optional later: alter table public.orders validate constraint
--    orders_money_nonnegative; (and the other NOT VALID checks above).
-- ============================================================================
