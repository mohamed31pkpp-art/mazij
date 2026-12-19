-- Mazij order lifecycle + notifications (2026-12-19, Mohamed's spec).
-- Stages: تم الطلب <- تم استلام الطلب <- وصل لشركة الشحن <- خرج للتوصيل <- تم التوصيل (+ ملغي)
-- One notification per order, updated in place on every status change.
-- Deleted order (customer or admin) -> notification removed.
-- Completed order -> completion notification stays until the customer
-- marks it read (frontend deletes it then) or deletes it manually.
-- Customer cancel only before وصل لشركة الشحن (server-enforced).
-- Idempotent. No secrets / no PII in this file.
begin;

alter table public.notifications add column if not exists updated_at timestamptz not null default now();

-- Normalize legacy statuses to the five customer stages.
update public.orders set status = case
  when status in ('new','جديد','تم الطلب') then 'تم الطلب'
  when status in ('تم تأكيد الديبوزيت','جاري التجهيز','تم استلام الطلب') then 'تم استلام الطلب'
  when status in ('تم الشحن','وصل لشركة الشحن') then 'وصل لشركة الشحن'
  when status = 'خرج للتوصيل' then 'خرج للتوصيل'
  when status in ('تم التسليم','تم التوصيل') then 'تم التوصيل'
  else status end;
update public.notifications set status = case
  when status in ('new','جديد','تم الطلب') then 'تم الطلب'
  when status in ('تم تأكيد الديبوزيت','جاري التجهيز','تم استلام الطلب') then 'تم استلام الطلب'
  when status in ('تم الشحن','وصل لشركة الشحن') then 'وصل لشركة الشحن'
  when status = 'خرج للتوصيل' then 'خرج للتوصيل'
  when status in ('تم التسليم','تم التوصيل') then 'تم التوصيل'
  else status end;

-- Orphan notifications (order deleted, e.g. imported MZ-TSVF5Q) vanish.
delete from public.notifications n
 where n.order_id is not null
   and not exists (select 1 from public.orders o where o.id = n.order_id);

-- Dedupe: keep only the latest notification per (customer, order).
delete from public.notifications n
 using public.notifications newer
 where n.customer_id = newer.customer_id
   and n.order_id is not null and n.order_id = newer.order_id
   and (newer.created_at > n.created_at
        or (newer.created_at = n.created_at and newer.id > n.id));

-- Already-read completion/cancelled notifications are finished: remove.
delete from public.notifications
 where read = true and status in ('تم التوصيل','ملغي');

-- One notification per order from now on.
alter table public.notifications drop constraint if exists notifications_customer_id_order_id_status_key;
create unique index if not exists notifications_one_per_order
  on public.notifications (customer_id, order_id) where order_id is not null;

-- Customer can delete own notifications (page delete / mark-read completion).
drop policy if exists notifications_own_delete on public.notifications;
create policy notifications_own_delete on public.notifications
  for delete to authenticated
  using (exists (
    select 1 from public.customers c
    where c.id = notifications.customer_id
      and c.auth_user_id = auth.uid()
  ));

-- Stage helper.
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
        'تم الطلب', false, payload ->> 'source');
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
            'تم الطلب',
            'تم تسجيل طلبك ' || v_order_id || ' بنجاح، وهنأكده معاك بالتليفون.',
            'تم الطلب')
    on conflict (customer_id, order_id) where order_id is not null
    do update set title = excluded.title, body = excluded.body,
                  status = excluded.status, read = false, updated_at = now();
  end if;

  return v_order_id;
end;
$$;


revoke all on function public.create_order(jsonb) from public;
grant execute on function public.create_order(jsonb) to anon, authenticated;

-- Admin status change: single notification updated in place; cancelling
-- restores stock + coupon exactly once.
create or replace function public.admin_set_order_status(p_order_id text, p_status text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_status text := public.order_stage(trim(coalesce(p_status,'')));
  v_order public.orders%rowtype;
  v_stock_item jsonb; v_pid text; v_restore numeric; v_detail_key text;
begin
  if not public.is_admin() then
    raise exception 'غير مصرح (admin only)' using errcode = '42501';
  end if;
  if v_status = '' then raise exception 'حالة الطلب مطلوبة (status is required)'; end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'الطلب غير موجود (order not found: %)', p_order_id; end if;

  if v_status = 'ملغي' and public.order_stage(v_order.status) <> 'ملغي' then
    if v_order.stock_items is not null and jsonb_typeof(v_order.stock_items) = 'array' then
      for v_stock_item in select value from jsonb_array_elements(v_order.stock_items) loop
        v_pid := coalesce(v_stock_item->>'product_id', v_stock_item->>'productId', v_stock_item->>'id');
        if v_pid is null then continue; end if;
        v_restore := coalesce(case when v_stock_item->>'_decremented_stock' ~ '^[0-9]+$'
          then (v_stock_item->>'_decremented_stock')::numeric end, 0);
        if v_restore > 0 then
          update public.products set stock = coalesce(stock,0) + v_restore::integer, available = true
           where id = v_pid;
        end if;
        v_detail_key := coalesce(v_stock_item->>'detail_key', v_stock_item->>'detailKey');
        v_restore := coalesce(case when v_stock_item->>'_decremented_detail' ~ '^[0-9]+(\.[0-9]+)?$'
          then (v_stock_item->>'_decremented_detail')::numeric end, 0);
        if v_detail_key is not null and v_restore > 0 then
          update public.products
             set stock_detail = jsonb_set(stock_detail, array[v_detail_key],
                   to_jsonb(coalesce((stock_detail->>v_detail_key)::numeric,0) + v_restore))
           where id = v_pid and stock_detail is not null
             and jsonb_typeof(stock_detail->v_detail_key) = 'number';
        end if;
        v_restore := coalesce(case when v_stock_item->>'_decremented_raw_grams' ~ '^[0-9]+(\.[0-9]+)?$'
          then (v_stock_item->>'_decremented_raw_grams')::numeric end, 0);
        if v_restore > 0 then
          update public.products set stock_raw_grams = coalesce(stock_raw_grams,0) + v_restore
           where id = v_pid and stock_raw_grams is not null;
        end if;
        v_restore := coalesce(case when v_stock_item->>'_decremented_aging_ml' ~ '^[0-9]+(\.[0-9]+)?$'
          then (v_stock_item->>'_decremented_aging_ml')::numeric end, 0);
        if v_restore > 0 then
          update public.products set stock_aging_ml = coalesce(stock_aging_ml,0) + v_restore
           where id = v_pid and stock_aging_ml is not null;
        end if;
      end loop;
    end if;
    if v_order.coupon_code is not null then
      update public.coupons set used_count = greatest(used_count - 1, 0)
       where upper(code) = upper(v_order.coupon_code);
    end if;
  end if;

  update public.orders set status = v_status, seen = (v_status <> 'تم الطلب')
   where id = p_order_id;

  if v_order.customer_id is not null then
    insert into public.notifications (customer_id, order_id, title, body, status)
    values (v_order.customer_id, p_order_id,
            case when v_status = 'تم التوصيل' then 'تم توصيل طلبك' else 'تحديث حالة الطلب' end,
            public.order_notif_body(p_order_id, v_status), v_status)
    on conflict (customer_id, order_id) where order_id is not null
    do update set title = excluded.title, body = excluded.body,
                  status = excluded.status, read = false, updated_at = now();
  end if;
end; $$;
revoke all on function public.admin_set_order_status(text, text) from public;
grant execute on function public.admin_set_order_status(text, text) to authenticated;

-- Customer cancel/delete own order: ONLY before وصل لشركة الشحن.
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
   where id = p_order_id and customer_id = v_customer_id for update;
  if not found then raise exception 'الطلب غير موجود (order not found: %)', p_order_id; end if;
  if public.order_stage(v_order.status) not in ('تم الطلب','تم استلام الطلب') then
    raise exception 'الإلغاء مش متاح بعد وصول الطلب لشركة الشحن. كلمنا واتساب وهنساعدك.';
  end if;
  if v_order.stock_items is not null and jsonb_typeof(v_order.stock_items) = 'array' then
    for v_stock_item in select value from jsonb_array_elements(v_order.stock_items) loop
      v_pid := coalesce(v_stock_item->>'product_id', v_stock_item->>'productId', v_stock_item->>'id');
      if v_pid is null then continue; end if;
      v_restore := coalesce(case when v_stock_item->>'_decremented_stock' ~ '^[0-9]+$'
        then (v_stock_item->>'_decremented_stock')::numeric end, 0);
      if v_restore > 0 then
        update public.products set stock = coalesce(stock,0) + v_restore::integer, available = true
         where id = v_pid;
      end if;
      v_detail_key := coalesce(v_stock_item->>'detail_key', v_stock_item->>'detailKey');
      v_restore := coalesce(case when v_stock_item->>'_decremented_detail' ~ '^[0-9]+(\.[0-9]+)?$'
        then (v_stock_item->>'_decremented_detail')::numeric end, 0);
      if v_detail_key is not null and v_restore > 0 then
        update public.products
           set stock_detail = jsonb_set(stock_detail, array[v_detail_key],
                 to_jsonb(coalesce((stock_detail->>v_detail_key)::numeric,0) + v_restore))
         where id = v_pid and stock_detail is not null
           and jsonb_typeof(stock_detail->v_detail_key) = 'number';
      end if;
      v_restore := coalesce(case when v_stock_item->>'_decremented_raw_grams' ~ '^[0-9]+(\.[0-9]+)?$'
        then (v_stock_item->>'_decremented_raw_grams')::numeric end, 0);
      if v_restore > 0 then
        update public.products set stock_raw_grams = coalesce(stock_raw_grams,0) + v_restore
         where id = v_pid and stock_raw_grams is not null;
      end if;
      v_restore := coalesce(case when v_stock_item->>'_decremented_aging_ml' ~ '^[0-9]+(\.[0-9]+)?$'
        then (v_stock_item->>'_decremented_aging_ml')::numeric end, 0);
      if v_restore > 0 then
        update public.products set stock_aging_ml = coalesce(stock_aging_ml,0) + v_restore
         where id = v_pid and stock_aging_ml is not null;
      end if;
    end loop;
  end if;
  if v_order.coupon_code is not null then
    update public.coupons set used_count = greatest(used_count - 1, 0)
     where upper(code) = upper(v_order.coupon_code);
  end if;
  delete from public.notifications where order_id = p_order_id;
  delete from public.orders where id = p_order_id;
end; $$;
revoke all on function public.customer_delete_order(text) from public;
grant execute on function public.customer_delete_order(text) to authenticated;

-- Guest-order claim: single notification updated in place.
create or replace function public.claim_guest_order(p_order_id text, p_phone text)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_customer_id uuid;
  v_digits text := regexp_replace(coalesce(p_phone,''), '\D', '', 'g');
  v_status text;
begin
  if auth.uid() is null or length(v_digits) < 7 then return false; end if;
  select id into v_customer_id from public.customers
   where auth_user_id = auth.uid() and deleted = false;
  if v_customer_id is null then return false; end if;
  update public.orders set customer_id = v_customer_id
   where id = p_order_id and customer_id is null
     and right(regexp_replace(coalesce(customer_phone,''), '\D', '', 'g'), 11) = right(v_digits, 11)
   returning public.order_stage(status) into v_status;
  if not found then return false; end if;
  insert into public.notifications (customer_id, order_id, title, body, status)
  values (v_customer_id, p_order_id, 'تحديث حالة الطلب',
          public.order_notif_body(p_order_id, v_status), v_status)
  on conflict (customer_id, order_id) where order_id is not null
  do update set title = excluded.title, body = excluded.body,
                status = excluded.status, read = false, updated_at = now();
  return true;
end; $$;
revoke all on function public.claim_guest_order(text, text) from public;
grant execute on function public.claim_guest_order(text, text) to authenticated;

-- Guest tracking returns normalized stage + deposit/remaining.
create or replace function public.track_order(p_order_id text, p_phone text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_id text := upper(trim(coalesce(p_order_id,'')));
  v_digits text := regexp_replace(coalesce(p_phone,''), '\D', '', 'g');
  v_result jsonb;
begin
  if v_id = '' or length(v_digits) < 7 then return null; end if;
  select jsonb_build_object(
           'id', o.id, 'status', public.order_stage(o.status),
           'total', o.total, 'deposit_amount', coalesce(o.deposit_amount,0),
           'remaining', greatest(0, o.total - coalesce(o.deposit_amount,0)),
           'created_at', o.created_at, 'items', o.items)
    into v_result
  from public.orders o
  where upper(o.id) = v_id
    and right(regexp_replace(coalesce(o.customer_phone,''), '\D', '', 'g'), 11) = right(v_digits, 11);
  return v_result;
end; $$;
revoke all on function public.track_order(text, text) from public;
grant execute on function public.track_order(text, text) to anon, authenticated;

commit;
