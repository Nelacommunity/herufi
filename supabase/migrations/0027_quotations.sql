-- Quotations: a signed-in customer turns their bag into a priced quotation (PDF + email) that is valid
-- for 14 days. Prices come from quote_order, so they match checkout exactly (wholesale tiers included).
-- Invoices need no table: they are generated from the order itself.

create sequence if not exists public.quote_number_seq start 100001;

create table if not exists public.quotes (
  id uuid primary key default gen_random_uuid(),
  quote_number text not null unique default ('QT-' || nextval('public.quote_number_seq')),
  user_id uuid not null references auth.users (id) on delete cascade,
  email text not null,
  -- Snapshot of who it was made for: full_name, phone, business_name, business_tin.
  customer jsonb not null default '{}'::jsonb,
  -- Snapshot of the priced lines: product_id, variant_id, product_name, product_slug, variant_label,
  -- image_url, quantity, unit_price, line_total.
  items jsonb not null,
  subtotal numeric(14,2) not null,
  discount numeric(14,2) not null default 0,
  coupon_code text,
  shipping numeric(14,2) not null default 0,
  tax numeric(14,2) not null default 0,
  total numeric(14,2) not null,
  delivery_method text not null,
  is_wholesale boolean not null default false,
  locale text not null default 'sw',
  valid_until date not null,
  created_at timestamptz not null default now()
);
create index if not exists quotes_user_idx on public.quotes (user_id, created_at desc);
create index if not exists quotes_created_idx on public.quotes (created_at desc);

alter table public.quotes enable row level security;
revoke all on public.quotes from anon, authenticated;
grant select on public.quotes to authenticated;

drop policy if exists "quotes: read own" on public.quotes;
create policy "quotes: read own" on public.quotes for select to authenticated
  using (user_id = (select auth.uid()) or public.has_permission('orders.view'));

create or replace function public.create_quotation(
  items jsonb, delivery_method text default 'sea', coupon_code text default null, p_locale text default 'sw'
) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); q jsonb; v_profile record; v_moq record; v_row public.quotes;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED'; end if;
  if delivery_method not in ('standard','express','sea') then raise exception 'INVALID_DELIVERY'; end if;
  select p.email, p.full_name, p.phone, p.status, p.wholesale_status, p.business_name, p.business_tin
    into v_profile from profiles p where p.user_id = v_uid;
  if v_profile.status = 'suspended' then raise exception 'SUSPENDED'; end if;
  if (select count(*) from quotes x where x.user_id = v_uid and x.created_at > now() - interval '1 day') >= 20 then
    raise exception 'TOO_MANY';
  end if;

  q := public.quote_order(items, delivery_method, coupon_code);
  if jsonb_array_length(q->'lines') = 0 then raise exception 'EMPTY_BAG'; end if;
  if not (q->>'shipping_available')::boolean then raise exception 'DELIVERY_UNAVAILABLE'; end if;
  if coupon_code is not null and trim(coupon_code) <> '' and (q->>'coupon_message') is not null then
    raise exception 'COUPON:%', q->>'coupon_message';
  end if;

  -- Same wholesale rule as place_order: the whole product must reach the MOQ and be a whole multiple.
  select p.name, p.moq, p.order_multiple into v_moq
  from public.resolve_lines(items) r join products p on p.id = r.product_id
  where p.is_wholesale
  group by p.id, p.name, p.moq, p.order_multiple
  having sum(r.quantity) < p.moq or sum(r.quantity) % p.order_multiple <> 0
  limit 1;
  if found then raise exception 'BELOW_MOQ:%:%:%', v_moq.moq, v_moq.order_multiple, v_moq.name; end if;

  insert into quotes (user_id, email, customer, items, subtotal, discount, coupon_code, shipping, tax, total,
                      delivery_method, is_wholesale, locale, valid_until)
  values (
    v_uid,
    coalesce(nullif(v_profile.email, ''), (select u.email from auth.users u where u.id = v_uid)),
    jsonb_strip_nulls(jsonb_build_object(
      'full_name', nullif(v_profile.full_name, ''),
      'phone', nullif(v_profile.phone, ''),
      'business_name', case when v_profile.wholesale_status = 'approved' then nullif(v_profile.business_name, '') end,
      'business_tin', case when v_profile.wholesale_status = 'approved' then nullif(v_profile.business_tin, '') end
    )),
    (select coalesce(jsonb_agg(jsonb_build_object(
        'product_id', l->'product_id', 'variant_id', l->'variant_id',
        'product_name', l->'product_name', 'product_slug', l->'product_slug',
        'variant_label', l->'variant_label', 'image_url', l->'image_url',
        'quantity', l->'quantity', 'unit_price', l->'unit_price', 'line_total', l->'line_total')), '[]'::jsonb)
     from jsonb_array_elements(q->'lines') l),
    (q->>'subtotal')::numeric, (q->>'discount')::numeric, q->>'coupon_code',
    (q->>'shipping')::numeric, (q->>'tax')::numeric, (q->>'total')::numeric,
    delivery_method, public.is_wholesaler(),
    case when p_locale in ('en','sw') then p_locale else 'sw' end,
    (now() at time zone 'Africa/Dar_es_Salaam')::date + 14
  )
  returning * into v_row;
  return to_jsonb(v_row);
end $$;
revoke all on function public.create_quotation(jsonb, text, text, text) from public, anon;
grant execute on function public.create_quotation(jsonb, text, text, text) to authenticated;
