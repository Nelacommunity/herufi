-- Scan tracking: every barcode/QR scan that moves an order (packed in China, loaded, arrived in Tanzania,
-- out for delivery, delivered, collected) is logged with who and when. Customers see their order's
-- history as tracking; staff see it on the order. Status changes themselves still happen on orders.

create table if not exists public.order_tracking (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.orders (id) on delete cascade,
  event text not null check (event in ('packed', 'loaded', 'arrived', 'out_for_delivery', 'delivered', 'collected')),
  note text check (char_length(note) <= 300),
  scanned_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists order_tracking_order_idx on public.order_tracking (order_id, created_at);

alter table public.order_tracking enable row level security;
revoke all on public.order_tracking from anon, authenticated;
grant select, insert on public.order_tracking to authenticated;
drop policy if exists "order_tracking: read" on public.order_tracking;
create policy "order_tracking: read" on public.order_tracking for select to authenticated
  using (public.has_permission('orders.view')
         or exists (select 1 from public.orders o where o.id = order_id and o.user_id = (select auth.uid())));
drop policy if exists "order_tracking: staff add" on public.order_tracking;
create policy "order_tracking: staff add" on public.order_tracking for insert to authenticated
  with check (public.has_permission('orders.update') and scanned_by = (select auth.uid()));

-- "Out for delivery" email.
alter table public.order_notifications drop constraint if exists order_notifications_event_check;
alter table public.order_notifications add constraint order_notifications_event_check
  check (event in ('confirmed', 'processing', 'shipped', 'delivered', 'cancelled', 'out_for_delivery',
                   'balance_due', 'balance_reminder', 'balance_paid', 'balance_forfeited'));
