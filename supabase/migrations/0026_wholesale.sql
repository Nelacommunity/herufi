-- Wholesale.
--
-- 1. Wholesale accounts: a signed-in shopper applies with their business details; staff with the new
--    wholesale.manage permission approve or reject. Approved wholesalers see ONLY wholesale products,
--    everyone else sees ONLY retail products (enforced by RLS and in resolve_lines).
-- 2. Wholesale products: products.is_wholesale, a minimum order quantity (moq), an order multiple
--    (e.g. sold by the carton of 12) and price tiers ([{min_qty, price}]: the unit price drops as the
--    quantity grows). MOQ, multiples and tiers count the whole product, all colours/sizes together.
-- 3. Quantities: retail lines stay capped at 99; wholesale lines go up to 100,000.
-- 4. place_order refuses wholesale orders below the MOQ or off the multiple, and flags wholesale orders.

-- ---------------------------------------------------------------------------
-- Accounts
-- ---------------------------------------------------------------------------
alter table public.profiles add column if not exists wholesale_status text not null default 'none';
alter table public.profiles drop constraint if exists profiles_wholesale_status_check;
alter table public.profiles add constraint profiles_wholesale_status_check
  check (wholesale_status in ('none', 'pending', 'approved', 'rejected'));
alter table public.profiles add column if not exists business_name text check (char_length(business_name) <= 120);
alter table public.profiles add column if not exists business_type text check (char_length(business_type) <= 60);
alter table public.profiles add column if not exists business_tin text check (char_length(business_tin) <= 40);
alter table public.profiles add column if not exists wholesale_message text check (char_length(wholesale_message) <= 1000);
alter table public.profiles add column if not exists wholesale_review_note text check (char_length(wholesale_review_note) <= 500);
alter table public.profiles add column if not exists wholesale_applied_at timestamptz;
alter table public.profiles add column if not exists wholesale_reviewed_at timestamptz;
create index if not exists profiles_wholesale_idx on public.profiles(wholesale_status) where wholesale_status <> 'none';
-- None of these columns are in the profile column grants (0002), so shoppers can't approve themselves:
-- they change only through apply_wholesale() and admin_review_wholesale().

create or replace function public.is_wholesaler()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where user_id = auth.uid() and status = 'active' and wholesale_status = 'approved'
  );
$$;
grant execute on function public.is_wholesaler() to anon, authenticated;

-- New staff permission.
alter table public.profiles drop constraint if exists profiles_permissions_known;
alter table public.profiles add constraint profiles_permissions_known check (permissions <@ array[
  'analytics.view',
  'orders.view', 'orders.update',
  'products.create', 'products.edit', 'products.delete',
  'categories.manage',
  'customers.view', 'customers.suspend',
  'wholesale.manage',
  'discounts.manage',
  'shipping.manage',
  'questions.answer'
]::text[]);

-- Staff who review wholesale can read applicants' profiles (staff with customers.view already can).
drop policy if exists "profiles: wholesale staff read" on public.profiles;
create policy "profiles: wholesale staff read" on public.profiles for select to authenticated
  using (wholesale_status <> 'none' and public.has_permission('wholesale.manage'));

-- Shopper applies (or re-applies after a rejection). Approved accounts stay approved.
create or replace function public.apply_wholesale(
  p_business_name text, p_business_type text, p_business_tin text, p_message text
) returns text language plpgsql volatile security definer set search_path = public as $$
declare v_status text;
begin
  if auth.uid() is null then raise exception 'NOT_AUTHENTICATED'; end if;
  if coalesce(trim(p_business_name), '') = '' then raise exception 'BUSINESS_NAME_REQUIRED'; end if;
  select wholesale_status into v_status from profiles where user_id = auth.uid();
  if v_status = 'approved' then return v_status; end if;
  update profiles set
    business_name = left(trim(p_business_name), 120),
    business_type = nullif(left(trim(coalesce(p_business_type, '')), 60), ''),
    business_tin = nullif(left(trim(coalesce(p_business_tin, '')), 40), ''),
    wholesale_message = nullif(left(trim(coalesce(p_message, '')), 1000), ''),
    wholesale_status = 'pending',
    wholesale_applied_at = now(),
    wholesale_review_note = null
  where user_id = auth.uid();
  return 'pending';
end $$;
revoke all on function public.apply_wholesale(text, text, text, text) from public, anon;
grant execute on function public.apply_wholesale(text, text, text, text) to authenticated;

-- Staff decision: approved, rejected, or none (removes wholesale access).
create or replace function public.admin_review_wholesale(p_user_id uuid, p_status text, p_note text default null)
returns void language plpgsql volatile security definer set search_path = public as $$
begin
  if not public.has_permission('wholesale.manage') then raise exception 'FORBIDDEN'; end if;
  if p_status not in ('approved', 'rejected', 'none') then raise exception 'INVALID_STATUS'; end if;
  update profiles set
    wholesale_status = p_status,
    wholesale_reviewed_at = now(),
    wholesale_review_note = nullif(left(trim(coalesce(p_note, '')), 500), '')
  where user_id = p_user_id;
  if not found then raise exception 'NOT_FOUND'; end if;
end $$;
revoke all on function public.admin_review_wholesale(uuid, text, text) from public, anon;
grant execute on function public.admin_review_wholesale(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Products
-- ---------------------------------------------------------------------------
alter table public.products add column if not exists is_wholesale boolean not null default false;
alter table public.products add column if not exists moq int not null default 1;
alter table public.products add column if not exists order_multiple int not null default 1;
alter table public.products add column if not exists price_tiers jsonb not null default '[]'::jsonb;
alter table public.products drop constraint if exists products_moq_check;
alter table public.products add constraint products_moq_check check (moq between 1 and 100000);
alter table public.products drop constraint if exists products_order_multiple_check;
alter table public.products add constraint products_order_multiple_check check (order_multiple between 1 and 10000);
alter table public.products drop constraint if exists products_price_tiers_check;
alter table public.products add constraint products_price_tiers_check check (jsonb_typeof(price_tiers) = 'array');
create index if not exists products_wholesale_idx on public.products(is_wholesale) where is_active;

grant insert (is_wholesale, moq, order_multiple, price_tiers), update (is_wholesale, moq, order_multiple, price_tiers)
  on public.products to authenticated;

-- Retail shoppers see retail products, approved wholesalers see wholesale products, staff see everything.
-- Catalog functions that run as the caller (search_products, brand_facets, category_counts) follow this too.
drop policy if exists "products: public read active" on public.products;
create policy "products: public read active" on public.products for select
  using ((is_active and is_wholesale = (select public.is_wholesaler())) or (select public.is_admin()));

-- Unit price of a wholesale product for `qty` units in total: the best tier reached, else the base price.
create or replace function public.wholesale_unit_price(p_price numeric, p_tiers jsonb, p_qty int)
returns numeric language sql immutable as $$
  select coalesce((
    select (t->>'price')::numeric from jsonb_array_elements(coalesce(p_tiers, '[]'::jsonb)) t
    where (t->>'min_qty')::int <= p_qty and (t->>'price')::numeric > 0
    order by (t->>'min_qty')::int desc limit 1
  ), p_price);
$$;

-- ---------------------------------------------------------------------------
-- Pricing: resolve_lines (same signature as 0025)
-- ---------------------------------------------------------------------------
create or replace function public.resolve_lines(items jsonb)
returns table (
  product_id uuid, variant_id uuid, quantity int, unit_price numeric, line_total numeric,
  product_name text, product_slug text, variant_label text, image_url text, available int, group_buy boolean
) language sql stable security definer set search_path = public as $$
  with input as (
    select (e->>'product_id')::uuid as product_id,
           nullif(e->>'variant_id', '')::uuid as variant_id,
           greatest(1, least(100000, coalesce((e->>'quantity')::int, 1))) as quantity
    from jsonb_array_elements(coalesce(items, '[]'::jsonb)) e
  ),
  priced as (
    select case when p.is_wholesale then i.quantity else least(i.quantity, 99) end as qty,
           p.*, v.id as v_id, v.name as v_name, v.value as v_value, v.image_url as v_image,
           v.stock_quantity as v_stock, coalesce(v.additional_price, 0) as extra,
           case when p.is_wholesale then null else public.my_group_price(p.id) end as gp
    from input i
    join products p on p.id = i.product_id and p.is_active and p.is_wholesale = public.is_wholesaler()
    left join product_variants v on v.id = i.variant_id and v.product_id = p.id
  ),
  totals as (
    -- Wholesale tiers count the whole product (every colour and size in the order).
    select x.*, sum(x.qty) over (partition by x.id) as product_qty from priced x
  )
  select x.id, x.v_id, x.qty, u.unit, (u.unit * x.qty)::numeric(14,2),
         x.name, x.slug,
         case when x.v_id is null then null else x.v_name || ': ' || x.v_value end,
         coalesce(x.v_image, (select pi.image_url from product_images pi where pi.product_id = x.id order by pi.sort_order limit 1)),
         coalesce(x.v_stock, x.stock_quantity),
         x.gp is not null and x.gp < x.price
  from totals x
  cross join lateral (select (
    case
      when x.is_wholesale then public.wholesale_unit_price(x.price, x.price_tiers, x.product_qty::int)
      when x.gp is not null and x.gp < x.price then x.gp
      else x.price
    end + x.extra)::numeric(14,2) as unit) u;
$$;
revoke all on function public.resolve_lines(jsonb) from public, anon, authenticated;

-- shipping_lines: same as 0006, with the wholesale quantity cap.
create or replace function public.shipping_lines(items jsonb)
returns table (product_id uuid, qty int, weight_kg numeric, volume_cbm numeric, methods text[], name text)
language sql stable security definer set search_path = public as $$
  select p.id, case when p.is_wholesale then l.qty else least(l.qty, 99) end, p.weight_kg, p.volume_cbm, p.shipping_methods, p.name
  from (
    select (e->>'product_id')::uuid as product_id, greatest(1, least(100000, coalesce((e->>'quantity')::int, 1))) as qty
    from jsonb_array_elements(coalesce(items, '[]'::jsonb)) e
  ) l
  join products p on p.id = l.product_id and p.is_active;
$$;
revoke all on function public.shipping_lines(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Bag
-- ---------------------------------------------------------------------------
alter table public.cart_items drop constraint if exists cart_items_quantity_check;
alter table public.cart_items add constraint cart_items_quantity_check check (quantity between 1 and 100000);

create or replace function public.cart_set_item(p_product_id uuid, p_variant_id uuid, p_quantity int, p_saved_for_later boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare cid uuid := public.my_cart_id(); v_price numeric; v_qty int;
begin
  delete from cart_items where cart_id = cid and product_id = p_product_id
    and variant_id is not distinct from p_variant_id;
  if p_quantity <= 0 then return; end if;
  select unit_price, quantity into v_price, v_qty from public.resolve_lines(jsonb_build_array(jsonb_build_object(
    'product_id', p_product_id, 'variant_id', p_variant_id, 'quantity', p_quantity)));
  if v_price is null then raise exception 'Product unavailable'; end if;
  insert into cart_items (cart_id, product_id, variant_id, quantity, price, saved_for_later)
  values (cid, p_product_id, p_variant_id, v_qty, v_price, coalesce(p_saved_for_later, false));
end $$;

-- ---------------------------------------------------------------------------
-- Orders
-- ---------------------------------------------------------------------------
alter table public.orders add column if not exists is_wholesale boolean not null default false;
create index if not exists orders_wholesale_idx on public.orders(created_at desc) where is_wholesale;

-- place_order: same as 0023, plus the wholesale MOQ / multiple check and the is_wholesale flag.
create or replace function public.place_order(
  items jsonb, email text, shipping_address jsonb, delivery_method text, payment jsonb, coupon_code text default null
) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  q jsonb; line record; v_order public.orders; v_uid uuid := auth.uid(); v_moq record;
begin
  if delivery_method not in ('standard','express','sea') then raise exception 'INVALID_DELIVERY'; end if;
  if email is null or email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'INVALID_EMAIL'; end if;
  if shipping_address is null
     or coalesce(shipping_address->>'full_name','') = '' or coalesce(shipping_address->>'line1','') = ''
     or coalesce(shipping_address->>'city','') = '' or coalesce(shipping_address->>'phone','') = '' then
    raise exception 'INVALID_ADDRESS';
  end if;
  if v_uid is not null and exists (select 1 from profiles where user_id = v_uid and status = 'suspended') then
    raise exception 'SUSPENDED';
  end if;

  if v_uid is not null and (select count(*) from orders o where o.user_id = v_uid and o.payment_status = 'pending') >= 3 then
    raise exception 'TOO_MANY_PENDING';
  end if;
  if (select count(*) from orders o where o.email = lower(place_order.email) and o.payment_status = 'pending') >= 3 then
    raise exception 'TOO_MANY_PENDING';
  end if;
  if v_uid is null and (select count(*) from orders o where o.user_id is null and o.payment_status = 'pending'
                        and o.created_at > now() - interval '10 minutes') >= 40 then
    raise exception 'BUSY';
  end if;

  q := public.quote_order(items, delivery_method, coupon_code);
  if jsonb_array_length(q->'lines') = 0 then raise exception 'EMPTY_BAG'; end if;
  if not (q->>'shipping_available')::boolean then raise exception 'DELIVERY_UNAVAILABLE'; end if;
  if coupon_code is not null and trim(coupon_code) <> '' and (q->>'coupon_message') is not null then
    raise exception 'COUPON:%', q->>'coupon_message';
  end if;

  -- Wholesale: the whole product (all colours and sizes) must reach the MOQ and be a whole multiple.
  select p.name, p.moq, p.order_multiple, sum(r.quantity)::int as total into v_moq
  from public.resolve_lines(items) r join products p on p.id = r.product_id
  where p.is_wholesale
  group by p.id, p.name, p.moq, p.order_multiple
  having sum(r.quantity) < p.moq or sum(r.quantity) % p.order_multiple <> 0
  limit 1;
  if found then raise exception 'BELOW_MOQ:%:%:%', v_moq.moq, v_moq.order_multiple, v_moq.name; end if;

  for line in select * from public.resolve_lines(items) loop
    if line.variant_id is not null then
      update product_variants set stock_quantity = stock_quantity - line.quantity
        where id = line.variant_id and stock_quantity >= line.quantity;
    else
      update products set stock_quantity = stock_quantity - line.quantity
        where id = line.product_id and stock_quantity >= line.quantity;
    end if;
    if not found then raise exception 'OUT_OF_STOCK:%:%', line.available, line.product_name; end if;
    update products set sales_count = sales_count + line.quantity where id = line.product_id;
  end loop;

  insert into orders (user_id, status, email, subtotal, discount, shipping, tax, total, coupon_code,
                      delivery_method, shipping_address, payment_method, payment_status, payment_provider, is_wholesale)
  values (v_uid, 'pending', lower(email), (q->>'subtotal')::numeric, (q->>'discount')::numeric,
          (q->>'shipping')::numeric, (q->>'tax')::numeric, (q->>'total')::numeric, q->>'coupon_code',
          delivery_method, shipping_address,
          jsonb_build_object('brand', payment->>'brand', 'last4', right(coalesce(payment->>'last4',''), 4)),
          'pending', 'snippe', public.is_wholesaler())
  returning * into v_order;

  insert into order_items (order_id, product_id, product_name, product_slug, image_url, quantity, price, variant)
  select v_order.id, r.product_id, r.product_name, r.product_slug, r.image_url, r.quantity, r.unit_price, r.variant_label
  from public.resolve_lines(items) r;

  if q->>'coupon_code' is not null then
    update coupons set used_count = used_count + 1 where code = q->>'coupon_code';
  end if;

  return jsonb_build_object('id', v_order.id, 'order_number', v_order.order_number, 'total', v_order.total);
end $$;

revoke all on function public.place_order(jsonb, text, jsonb, text, jsonb, text) from public;
grant execute on function public.place_order(jsonb, text, jsonb, text, jsonb, text) to anon, authenticated;
