-- Email becomes optional at checkout: customers who signed in with a phone number (or guests) may order with
-- just their phone. Their invoice and order updates then come by SMS (the payment SMS carries a private invoice
-- link). place_order is the 0026 version with only the email checks changed; pending-order limits also apply
-- per phone number.

alter table public.orders alter column email drop not null;

create or replace function public.place_order(
  items jsonb, email text, shipping_address jsonb, delivery_method text, payment jsonb, coupon_code text default null
) returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  q jsonb; line record; v_order public.orders; v_uid uuid := auth.uid(); v_moq record;
  v_email text := nullif(lower(trim(coalesce(email, ''))), '');
  v_phone text := right(regexp_replace(coalesce(shipping_address->>'phone', ''), '\D', '', 'g'), 9);
begin
  if delivery_method not in ('standard','express','sea') then raise exception 'INVALID_DELIVERY'; end if;
  -- Email is optional (phone customers): checked only when given. The phone number stays required.
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'INVALID_EMAIL'; end if;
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
  if v_email is not null and (select count(*) from orders o where o.email = v_email and o.payment_status = 'pending') >= 3 then
    raise exception 'TOO_MANY_PENDING';
  end if;
  if length(v_phone) = 9 and (select count(*) from orders o where o.payment_status = 'pending'
        and right(regexp_replace(coalesce(o.shipping_address->>'phone', ''), '\D', '', 'g'), 9) = v_phone) >= 3 then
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
  values (v_uid, 'pending', v_email, (q->>'subtotal')::numeric, (q->>'discount')::numeric,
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
