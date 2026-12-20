-- SMS through Acyrx Notify: order updates get an "sms" notification row next to the email one (one SMS per
-- order + event, retried if it fails), and promotional campaigns (SMS and/or email) are recorded for staff.

alter table public.order_notifications drop constraint if exists order_notifications_channel_check;
alter table public.order_notifications add constraint order_notifications_channel_check check (channel in ('email', 'sms'));

create table if not exists public.marketing_campaigns (
  id uuid primary key default gen_random_uuid(),
  channels text[] not null,
  subject text,
  sms_text text,
  email_text text,
  sms_recipients int not null default 0,
  sms_queued int not null default 0,
  email_recipients int not null default 0,
  emails_sent int not null default 0,
  errors text,
  sent_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
alter table public.marketing_campaigns enable row level security;
revoke all on public.marketing_campaigns from anon, authenticated;
grant select on public.marketing_campaigns to authenticated;
drop policy if exists "marketing_campaigns: staff read" on public.marketing_campaigns;
create policy "marketing_campaigns: staff read" on public.marketing_campaigns for select to authenticated
  using (public.has_permission('discounts.manage'));
