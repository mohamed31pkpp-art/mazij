-- Mazij security hardening: order spam rate limit per phone (5/hour)
-- Applied inside create_order via trigger-free check: wrap with a BEFORE INSERT guard on orders.
create or replace function public.guard_order_spam()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_count int;
begin
  select count(*) into v_count from public.orders
   where phone = new.phone and created_at > now() - interval '1 hour';
  if v_count >= 5 then
    raise exception 'تم استلام طلبات كتير من الرقم ده، جرّب بعد شوية أو كلمنا واتساب';
  end if;
  return new;
end $$;
drop trigger if exists orders_spam_guard on public.orders;
create trigger orders_spam_guard before insert on public.orders
  for each row execute function public.guard_order_spam();
