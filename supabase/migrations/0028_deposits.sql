-- Deposit payments: on orders above a minimum, the shopper may pay a deposit (a % staff set) at checkout
-- and the balance when the order reaches Tanzania. Staff request the balance ("arrived"); the customer
-- then has a grace period to pay it, after which the order is cancelled and the deposit is kept.
--
-- payment_status keeps its meaning ("the order is paid for and goes ahead"): it becomes 'paid' once the
-- deposit is received. What is still owed lives in balance_status:
--   none      paid in full (or no deposit received yet)
--   not_due   deposit paid, goods not in Tanzania yet
--   due       staff requested the balance; balance_due_at is the deadline
--   paid      balance received
--   forfeited not paid in time: order cancelled, deposit kept

-- ---------------------------------------------------------------------------
-- Settings (one row)
-- ---------------------------------------------------------------------------
create table if not exists public.payment_settings (
  id boolean primary key default true check (id),
  deposit_enabled boolean not null default false,
  deposit_percent int not null default 30 check (deposit_percent between 10 and 90),
  deposit_min_total numeric(14,2) not null default 200000 check (deposit_min_total >= 0),
  balance_grace_days int not null default 14 check (balance_grace_days between 3 and 60),
  updated_at timestamptz not null default now()
);
insert into public.payment_settings (id) values (true) on conflict do nothing;
alter table public.payment_settings enable row level security;
drop policy if exists "payment_settings: read" on public.payment_settings;
drop policy if exists "payment_settings: manage" on public.payment_settings;
create policy "payment_settings: read" on public.payment_settings for select using (true);
create policy "payment_settings: manage" on public.payment_settings for update to authenticated
  using (public.has_permission('orders.update')) with check (public.has_permission('orders.update'));
revoke insert, delete, truncate on public.payment_settings from anon, authenticated;
revoke update on public.payment_settings from anon;

-- ---------------------------------------------------------------------------
-- Orders
-- ---------------------------------------------------------------------------
alter table public.orders
  add column if not exists payment_plan text not null default 'full',
  add column if not exists deposit_amount numeric(14,2),
  add column if not exists balance_amount numeric(14,2) not null default 0,
  add column if not exists balance_status text not null default 'none',
  add column if not exists balance_reference text,
  add column if not exists balance_attempts int not null default 0,
  add column if not exists balance_requested_at timestamptz,
  add column if not exists balance_due_at timestamptz,
  add column if not exists balance_reminded_at timestamptz,
  add column if not exists balance_paid_at timestamptz;

do $$ begin
  alter table public.orders add constraint orders_payment_plan_check check (payment_plan in ('full', 'deposit'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.orders add constraint orders_balance_status_check check (balance_status in ('none', 'not_due', 'due', 'paid', 'forfeited'));
exception when duplicate_object then null; end $$;
create unique index if not exists orders_balance_reference_key on public.orders (balance_reference) where balance_reference is not null;
create index if not exists orders_balance_due_idx on public.orders (balance_due_at) where balance_status = 'due';

-- An order with an unpaid balance can't be handed over.
create or replace function public.orders_guard_balance()
returns trigger language plpgsql as $$
begin
  if new.status = 'delivered' and old.status is distinct from 'delivered'
     and new.payment_plan = 'deposit' and new.balance_status <> 'paid' then
    raise exception 'BALANCE_UNPAID';
  end if;
  return new;
end $$;
drop trigger if exists orders_guard_balance on public.orders;
create trigger orders_guard_balance before update of status on public.orders
  for each row execute function public.orders_guard_balance();

-- ---------------------------------------------------------------------------
-- Choosing the deposit plan (app, service role, right after place_order)
-- ---------------------------------------------------------------------------
create or replace function public.choose_deposit_plan(p_order_number text)
returns numeric language plpgsql volatile security definer set search_path = public as $$
declare v_order public.orders; s public.payment_settings; v_deposit numeric;
begin
  select * into s from payment_settings where id;
  select * into v_order from orders where order_number = p_order_number for update;
  if not found or not coalesce(s.deposit_enabled, false) then return null; end if;
  if v_order.payment_status <> 'pending' or v_order.payment_reference is not null or v_order.payment_plan <> 'full' then return null; end if;
  if v_order.total < s.deposit_min_total then return null; end if;
  v_deposit := ceil(v_order.total * s.deposit_percent / 100.0);
  update orders set payment_plan = 'deposit', deposit_amount = v_deposit, balance_amount = total - v_deposit
    where id = v_order.id;
  return v_deposit;
end $$;
revoke all on function public.choose_deposit_plan(text) from public, anon, authenticated;
grant execute on function public.choose_deposit_plan(text) to service_role;

-- ---------------------------------------------------------------------------
-- Settling payments: the first payment (full or deposit) and the balance
-- ---------------------------------------------------------------------------
-- Same as 0018 for the first payment (a deposit order becomes 'paid' with balance_status 'not_due').
-- A reference that belongs to a balance payment settles the balance instead and returns
-- 'balance_paid', 'balance_failed', 'late_balance' (paid after the order was cancelled: staff must act)
-- or 'already_balance_paid'.
create or replace function public.settle_order_payment(p_reference text, p_outcome text)
returns text language plpgsql volatile security definer set search_path = public as $$
declare v_order public.orders;
begin
  if p_outcome not in ('paid', 'failed') then raise exception 'INVALID_OUTCOME'; end if;
  select * into v_order from orders where payment_reference = p_reference for update;

  if not found then
    select * into v_order from orders where balance_reference = p_reference for update;
    if not found then return 'unknown'; end if;
    if v_order.balance_status = 'paid' then return 'already_balance_paid'; end if;
    if p_outcome = 'paid' then
      update orders set balance_status = 'paid', balance_paid_at = now() where id = v_order.id;
      return case when v_order.balance_status = 'forfeited' or v_order.status = 'cancelled' then 'late_balance' else 'balance_paid' end;
    end if;
    -- Failed or cancelled: forget this attempt so the customer can try again before the deadline.
    update orders set balance_reference = null where id = v_order.id and balance_reference = p_reference;
    return 'balance_failed';
  end if;

  if v_order.payment_status <> 'pending' then
    if p_outcome = 'paid' and v_order.payment_status = 'failed' then
      update orders set payment_status = 'paid',
        balance_status = case when payment_plan = 'deposit' then 'not_due' else balance_status end
        where id = v_order.id;
      return 'late_payment';
    end if;
    return 'already_' || v_order.payment_status;
  end if;

  if p_outcome = 'paid' then
    update orders set payment_status = 'paid', status = 'confirmed',
      balance_status = case when payment_plan = 'deposit' then 'not_due' else balance_status end
      where id = v_order.id;
    perform public.clear_purchased_cart_lines(v_order.id);
    return 'paid';
  end if;
  perform public.release_unpaid_order(v_order.id);
  return 'failed';
end $$;
revoke all on function public.settle_order_payment(text, text) from public, anon, authenticated;
grant execute on function public.settle_order_payment(text, text) to service_role;

-- ---------------------------------------------------------------------------
-- Staff: the order reached Tanzania, ask for the balance
-- ---------------------------------------------------------------------------
create or replace function public.admin_request_balance(p_order_id uuid)
returns timestamptz language plpgsql volatile security definer set search_path = public as $$
declare v_order public.orders; v_days int;
begin
  if not public.has_permission('orders.update') then raise exception 'FORBIDDEN'; end if;
  select * into v_order from orders where id = p_order_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_order.payment_plan <> 'deposit' or v_order.payment_status <> 'paid' or v_order.status = 'cancelled' then
    raise exception 'NOT_A_DEPOSIT_ORDER';
  end if;
  if v_order.balance_status <> 'not_due' then raise exception 'BALANCE_ALREADY_%', upper(v_order.balance_status); end if;
  select balance_grace_days into v_days from payment_settings where id;
  update orders set balance_status = 'due', balance_requested_at = now(),
    balance_due_at = now() + make_interval(days => coalesce(v_days, 14))
    where id = p_order_id
    returning balance_due_at into v_order.balance_due_at;
  return v_order.balance_due_at;
end $$;
revoke all on function public.admin_request_balance(uuid) from public, anon;
grant execute on function public.admin_request_balance(uuid) to authenticated;

-- Staff: give a customer more time (or fix a deadline).
create or replace function public.admin_extend_balance(p_order_id uuid, p_days int)
returns timestamptz language plpgsql volatile security definer set search_path = public as $$
declare v_due timestamptz;
begin
  if not public.has_permission('orders.update') then raise exception 'FORBIDDEN'; end if;
  if p_days not between 1 and 60 then raise exception 'INVALID_DAYS'; end if;
  update orders set balance_due_at = greatest(coalesce(balance_due_at, now()), now()) + make_interval(days => p_days),
    balance_reminded_at = null
    where id = p_order_id and balance_status = 'due' and status <> 'cancelled'
    returning balance_due_at into v_due;
  if v_due is null then raise exception 'NOT_DUE'; end if;
  return v_due;
end $$;
revoke all on function public.admin_extend_balance(uuid, int) from public, anon;
grant execute on function public.admin_extend_balance(uuid, int) to authenticated;

-- ---------------------------------------------------------------------------
-- Daily job (service role): reminders and forfeits
-- ---------------------------------------------------------------------------
-- Orders whose balance is due within 3 days and haven't been reminded yet; marks them reminded.
create or replace function public.balances_to_remind()
returns setof uuid language sql volatile security definer set search_path = public as $$
  update orders set balance_reminded_at = now()
  where balance_status = 'due' and status <> 'cancelled' and balance_reminded_at is null
    and balance_due_at > now() and balance_due_at < now() + interval '3 days'
  returning id;
$$;
revoke all on function public.balances_to_remind() from public, anon, authenticated;
grant execute on function public.balances_to_remind() to service_role;

-- Past the deadline: cancel the order and keep the deposit. Stock is not returned automatically
-- (the goods are physically in Tanzania; staff decide whether to restock them).
create or replace function public.forfeit_overdue_balances()
returns setof uuid language sql volatile security definer set search_path = public as $$
  update orders set status = 'cancelled', balance_status = 'forfeited'
  where balance_status = 'due' and status <> 'cancelled' and balance_due_at < now()
    -- A payment still in progress gets two more days to complete (the app checks Snippe first).
    and (balance_reference is null or balance_due_at < now() - interval '2 days')
  returning id;
$$;
revoke all on function public.forfeit_overdue_balances() from public, anon, authenticated;
grant execute on function public.forfeit_overdue_balances() to service_role;

-- ---------------------------------------------------------------------------
-- Emails for the balance
-- ---------------------------------------------------------------------------
alter table public.order_notifications drop constraint if exists order_notifications_event_check;
alter table public.order_notifications add constraint order_notifications_event_check
  check (event in ('confirmed', 'processing', 'shipped', 'delivered', 'cancelled',
                   'balance_due', 'balance_reminder', 'balance_paid', 'balance_forfeited'));
