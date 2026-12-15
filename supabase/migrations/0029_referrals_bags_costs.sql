-- 1. Referral programme: each customer has a share code; a friend who signs up with it gets a personal
--    welcome code, and when the friend's first order is paid the referrer gets a personal reward code.
-- 2. Saved bags: a signed-in customer saves the bag under a name and restores it later.
-- 3. Wholesale price requests: a wholesaler asks for a price above the top tier; staff reply.
-- 4. Product costs for the profit report: a staff-only unit cost, snapshotted on each order line.

-- ===========================================================================
-- 1. Referrals
-- ===========================================================================
alter table public.engagement_settings
  add column if not exists referral_enabled boolean not null default false,
  add column if not exists referral_friend_type public.coupon_type not null default 'percentage',
  add column if not exists referral_friend_value numeric(10,2) not null default 10,
  add column if not exists referral_reward_type public.coupon_type not null default 'fixed',
  add column if not exists referral_reward_value numeric(10,2) not null default 10000,
  add column if not exists referral_min_subtotal numeric(10,2) not null default 50000,
  add column if not exists referral_coupon_days int not null default 60;
do $$ begin
  alter table public.engagement_settings add constraint engagement_settings_referral_check check (
    referral_friend_value > 0 and referral_reward_value > 0 and referral_min_subtotal >= 0
    and referral_coupon_days between 1 and 365
    and (referral_friend_type <> 'percentage' or referral_friend_value <= 100)
    and (referral_reward_type <> 'percentage' or referral_reward_value <= 100));
exception when duplicate_object then null; end $$;

alter table public.profiles add column if not exists referral_code text;
create unique index if not exists profiles_referral_code_key on public.profiles (referral_code) where referral_code is not null;

create table if not exists public.referrals (
  id uuid primary key default gen_random_uuid(),
  referrer_id uuid not null references auth.users (id) on delete cascade,
  friend_id uuid not null unique references auth.users (id) on delete cascade,
  friend_coupon text,
  referrer_coupon text,
  order_id uuid references public.orders (id) on delete set null,
  created_at timestamptz not null default now(),
  rewarded_at timestamptz,
  check (referrer_id <> friend_id)
);
create index if not exists referrals_referrer_idx on public.referrals (referrer_id, created_at desc);
alter table public.referrals enable row level security;
revoke all on public.referrals from anon, authenticated;
grant select on public.referrals to authenticated;
drop policy if exists "referrals: read own" on public.referrals;
create policy "referrals: read own" on public.referrals for select to authenticated
  using (referrer_id = (select auth.uid()) or public.has_permission('customers.view'));

-- In-app / push notification for the reward.
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('price_drop', 'back_in_stock', 'group_joined', 'group_complete', 'checkin_reward', 'referral_reward'));

-- The caller's share code (created on first use), programme terms and their referral stats.
create or replace function public.my_referral()
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_code text; s public.engagement_settings;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED'; end if;
  select * into s from engagement_settings where id;
  select referral_code into v_code from profiles where user_id = v_uid;
  if v_code is null then
    loop
      v_code := upper(substr(md5(gen_random_uuid()::text), 1, 7));
      exit when not exists (select 1 from profiles where referral_code = v_code);
    end loop;
    update profiles set referral_code = v_code where user_id = v_uid;
  end if;
  return jsonb_build_object(
    'code', v_code,
    'enabled', coalesce(s.referral_enabled, false),
    'friend_type', s.referral_friend_type, 'friend_value', s.referral_friend_value,
    'reward_type', s.referral_reward_type, 'reward_value', s.referral_reward_value,
    'min_subtotal', s.referral_min_subtotal, 'coupon_days', s.referral_coupon_days,
    'joined', (select count(*) from referrals r where r.referrer_id = v_uid),
    'rewarded', (select count(*) from referrals r where r.referrer_id = v_uid and r.rewarded_at is not null),
    'rewards', coalesce((
      select jsonb_agg(jsonb_build_object('code', c.code, 'type', c.type, 'value', c.value, 'min_subtotal', c.min_subtotal,
               'expires_at', c.expires_at, 'used', c.used_count >= coalesce(c.usage_limit, 1)) order by r.rewarded_at desc)
      from referrals r join coupons c on c.code = r.referrer_coupon
      where r.referrer_id = v_uid), '[]'::jsonb)
  );
end $$;
revoke all on function public.my_referral() from public, anon;
grant execute on function public.my_referral() to authenticated;

-- A newly signed-up customer claims the code they arrived with. Only for new accounts (30 days) with no
-- paid order yet, once per account, and never one's own code. Returns the friend's welcome code.
create or replace function public.claim_referral(p_code text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_referrer uuid; s public.engagement_settings; v_coupon text; v_created timestamptz;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED'; end if;
  select * into s from engagement_settings where id;
  if not coalesce(s.referral_enabled, false) then return jsonb_build_object('status', 'disabled'); end if;
  select user_id into v_referrer from profiles where referral_code = upper(trim(p_code));
  if v_referrer is null then return jsonb_build_object('status', 'invalid'); end if;
  if v_referrer = v_uid then return jsonb_build_object('status', 'own_code'); end if;
  if exists (select 1 from referrals where friend_id = v_uid) then return jsonb_build_object('status', 'already'); end if;
  select created_at into v_created from auth.users where id = v_uid;
  if v_created < now() - interval '30 days'
     or exists (select 1 from orders where user_id = v_uid and payment_status in ('paid', 'refunded')) then
    return jsonb_build_object('status', 'not_new');
  end if;

  v_coupon := 'WELCOME-' || upper(substr(md5(gen_random_uuid()::text), 1, 6));
  insert into coupons (code, description, type, value, min_subtotal, expires_at, usage_limit, owner_user_id, created_by)
  values (v_coupon, 'Referral welcome code', s.referral_friend_type, s.referral_friend_value, s.referral_min_subtotal,
          now() + make_interval(days => s.referral_coupon_days), 1, v_uid, null);
  insert into referrals (referrer_id, friend_id, friend_coupon) values (v_referrer, v_uid, v_coupon);
  return jsonb_build_object('status', 'claimed', 'code', v_coupon, 'type', s.referral_friend_type, 'value', s.referral_friend_value,
    'min_subtotal', s.referral_min_subtotal, 'expires_at', now() + make_interval(days => s.referral_coupon_days));
end $$;
revoke all on function public.claim_referral(text) from public, anon;
grant execute on function public.claim_referral(text) to authenticated;

-- The friend's first paid order rewards the referrer (once). Runs whenever an order becomes paid.
create or replace function public.reward_referrer()
returns trigger language plpgsql security definer set search_path = public as $$
declare r public.referrals; s public.engagement_settings; v_coupon text;
begin
  if new.user_id is null or new.payment_status <> 'paid' or old.payment_status = 'paid' then return new; end if;
  select * into r from referrals where friend_id = new.user_id and rewarded_at is null for update;
  if not found then return new; end if;
  -- Not the referrer's own order under a second account sharing an email.
  if exists (select 1 from profiles p where p.user_id = r.referrer_id and lower(p.email) = lower(new.email)) then return new; end if;
  select * into s from engagement_settings where id;
  v_coupon := 'THANKS-' || upper(substr(md5(gen_random_uuid()::text), 1, 6));
  insert into coupons (code, description, type, value, min_subtotal, expires_at, usage_limit, owner_user_id, created_by)
  values (v_coupon, 'Referral reward', s.referral_reward_type, s.referral_reward_value, s.referral_min_subtotal,
          now() + make_interval(days => s.referral_coupon_days), 1, r.referrer_id, null);
  update referrals set referrer_coupon = v_coupon, rewarded_at = now(), order_id = new.id where id = r.id;
  insert into notifications (user_id, kind, data) values (r.referrer_id, 'referral_reward',
    jsonb_build_object('code', v_coupon, 'type', s.referral_reward_type, 'value', s.referral_reward_value,
                       'min_subtotal', s.referral_min_subtotal, 'expires_at', now() + make_interval(days => s.referral_coupon_days)));
  return new;
end $$;
drop trigger if exists orders_reward_referrer on public.orders;
create trigger orders_reward_referrer after update of payment_status on public.orders
  for each row execute function public.reward_referrer();

-- ===========================================================================
-- 2. Saved bags
-- ===========================================================================
create table if not exists public.saved_carts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 60),
  -- [{ product_id, variant_id, quantity }]
  items jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) between 1 and 50),
  created_at timestamptz not null default now()
);
create index if not exists saved_carts_user_idx on public.saved_carts (user_id, created_at desc);
alter table public.saved_carts enable row level security;
revoke all on public.saved_carts from anon, authenticated;
grant select, insert, delete on public.saved_carts to authenticated;
drop policy if exists "saved_carts: own" on public.saved_carts;
create policy "saved_carts: own" on public.saved_carts for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- At most 20 saved bags per customer.
create or replace function public.saved_carts_limit()
returns trigger language plpgsql as $$
begin
  if (select count(*) from public.saved_carts where user_id = new.user_id) >= 20 then raise exception 'TOO_MANY_SAVED_BAGS'; end if;
  return new;
end $$;
drop trigger if exists saved_carts_limit on public.saved_carts;
create trigger saved_carts_limit before insert on public.saved_carts for each row execute function public.saved_carts_limit();

-- ===========================================================================
-- 3. Wholesale price requests
-- ===========================================================================
create table if not exists public.price_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  product_id uuid not null references public.products (id) on delete cascade,
  quantity int not null check (quantity between 1 and 10000000),
  target_price numeric(14,2) check (target_price is null or target_price > 0),
  message text check (char_length(message) <= 1000),
  status text not null default 'open' check (status in ('open', 'answered', 'closed')),
  offered_price numeric(14,2) check (offered_price is null or offered_price > 0),
  reply text check (char_length(reply) <= 2000),
  created_at timestamptz not null default now(),
  answered_at timestamptz
);
create index if not exists price_requests_status_idx on public.price_requests (status, created_at desc);
create index if not exists price_requests_user_idx on public.price_requests (user_id, created_at desc);
alter table public.price_requests enable row level security;
revoke all on public.price_requests from anon, authenticated;
grant select on public.price_requests to authenticated;
drop policy if exists "price_requests: read" on public.price_requests;
create policy "price_requests: read" on public.price_requests for select to authenticated
  using (user_id = (select auth.uid()) or public.has_permission('wholesale.manage'));

create or replace function public.request_wholesale_price(p_product_id uuid, p_quantity int, p_target_price numeric, p_message text)
returns uuid language plpgsql volatile security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_id uuid;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED'; end if;
  if not public.is_wholesaler() then raise exception 'NOT_WHOLESALER'; end if;
  if not exists (select 1 from products where id = p_product_id and is_wholesale and is_active) then raise exception 'NOT_FOUND'; end if;
  if (select count(*) from price_requests where user_id = v_uid and created_at > now() - interval '1 day') >= 10 then raise exception 'TOO_MANY'; end if;
  insert into price_requests (user_id, product_id, quantity, target_price, message)
  values (v_uid, p_product_id, p_quantity, p_target_price, nullif(trim(p_message), ''))
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.request_wholesale_price(uuid, int, numeric, text) from public, anon;
grant execute on function public.request_wholesale_price(uuid, int, numeric, text) to authenticated;

create or replace function public.admin_answer_price_request(p_id uuid, p_offered_price numeric, p_reply text, p_status text)
returns void language plpgsql volatile security definer set search_path = public as $$
begin
  if not public.has_permission('wholesale.manage') then raise exception 'FORBIDDEN'; end if;
  if p_status not in ('answered', 'closed') then raise exception 'INVALID_STATUS'; end if;
  update price_requests set offered_price = p_offered_price, reply = nullif(trim(p_reply), ''), status = p_status, answered_at = now()
    where id = p_id;
  if not found then raise exception 'NOT_FOUND'; end if;
end $$;
revoke all on function public.admin_answer_price_request(uuid, numeric, text, text) from public, anon;
grant execute on function public.admin_answer_price_request(uuid, numeric, text, text) to authenticated;

-- ===========================================================================
-- 4. Product costs and the profit report
-- ===========================================================================
-- A product may now have a cost without a supplier link.
alter table public.product_sources alter column source_url drop not null;
alter table public.product_sources add column if not exists unit_cost numeric(14,2) check (unit_cost is null or unit_cost >= 0);

-- The cost of each order line at the time it was ordered. Staff only (customers can read order_items).
create table if not exists public.order_item_costs (
  order_item_id uuid primary key references public.order_items (id) on delete cascade,
  unit_cost numeric(14,2) not null
);
alter table public.order_item_costs enable row level security;
revoke all on public.order_item_costs from anon, authenticated;

create or replace function public.snapshot_order_item_cost()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into order_item_costs (order_item_id, unit_cost)
  select new.id, ps.unit_cost from product_sources ps where ps.product_id = new.product_id and ps.unit_cost is not null
  on conflict do nothing;
  return new;
end $$;
drop trigger if exists order_items_cost on public.order_items;
create trigger order_items_cost after insert on public.order_items for each row execute function public.snapshot_order_item_cost();

-- Profit per product between two dates (paid, not cancelled orders; Tanzanian dates).
-- Revenue is what customers paid for goods: line totals minus the order's discount spread over its lines
-- by value. VAT and shipping are left out (VAT goes to TRA; shipping costs aren't recorded).
-- A line without a cost (none set when it was ordered) uses the product's current cost, and is
-- counted in missing_cost when there is none at all.
create or replace function public.admin_profit_report(p_from date, p_to date)
returns table (product_id uuid, product_name text, units bigint, revenue numeric, cost numeric, missing_cost_units bigint)
language sql stable security definer set search_path = public as $$
  with lines as (
    select oi.id, oi.product_id, oi.product_name, oi.quantity, oi.price * oi.quantity as line_total,
           o.discount, sum(oi.price * oi.quantity) over (partition by o.id) as order_items_total
    from orders o join order_items oi on oi.order_id = o.id
    where public.has_permission('analytics.view')
      and o.payment_status = 'paid' and o.status <> 'cancelled'
      and (o.created_at at time zone 'Africa/Dar_es_Salaam')::date between p_from and p_to
  )
  select l.product_id,
         max(l.product_name),
         sum(l.quantity)::bigint,
         round(sum(l.line_total - case when l.order_items_total > 0 then l.discount * l.line_total / l.order_items_total else 0 end), 2),
         round(sum(l.quantity * coalesce(c.unit_cost, ps.unit_cost, 0)), 2),
         sum(case when coalesce(c.unit_cost, ps.unit_cost) is null then l.quantity else 0 end)::bigint
  from lines l
  left join order_item_costs c on c.order_item_id = l.id
  left join product_sources ps on ps.product_id = l.product_id
  group by l.product_id;
$$;
revoke all on function public.admin_profit_report(date, date) from public, anon;
grant execute on function public.admin_profit_report(date, date) to authenticated;

-- Monthly totals for the last 12 months, same rules as above.
create or replace function public.admin_profit_by_month()
returns table (month date, revenue numeric, cost numeric, orders bigint)
language sql stable security definer set search_path = public as $$
  with lines as (
    select o.id as order_id, date_trunc('month', o.created_at at time zone 'Africa/Dar_es_Salaam')::date as month,
           oi.id, oi.product_id, oi.quantity, oi.price * oi.quantity as line_total, o.discount,
           sum(oi.price * oi.quantity) over (partition by o.id) as order_items_total
    from orders o join order_items oi on oi.order_id = o.id
    where public.has_permission('analytics.view')
      and o.payment_status = 'paid' and o.status <> 'cancelled'
      and o.created_at >= date_trunc('month', now() at time zone 'Africa/Dar_es_Salaam') - interval '11 months'
  )
  select l.month,
         round(sum(l.line_total - case when l.order_items_total > 0 then l.discount * l.line_total / l.order_items_total else 0 end), 2),
         round(sum(l.quantity * coalesce(c.unit_cost, ps.unit_cost, 0)), 2),
         count(distinct l.order_id)
  from lines l
  left join order_item_costs c on c.order_item_id = l.id
  left join product_sources ps on ps.product_id = l.product_id
  group by l.month order by l.month;
$$;
revoke all on function public.admin_profit_by_month() from public, anon;
grant execute on function public.admin_profit_by_month() to authenticated;
