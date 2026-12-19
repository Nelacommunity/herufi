-- Used goods: staff list second-hand items they own, each with a detailed condition report.
-- A used item can only be published (is_active) when the report passes every check below, the same rules
-- the admin form shows (src/lib/used.ts). Drafts (inactive) may be incomplete.

alter table public.products
  add column if not exists is_used boolean not null default false,
  add column if not exists used_condition text,
  add column if not exists used_report jsonb;
do $$ begin
  alter table public.products add constraint products_used_condition_check
    check (used_condition is null or used_condition in ('like_new', 'very_good', 'good', 'fair'));
exception when duplicate_object then null; end $$;
create index if not exists products_used_idx on public.products (used_condition) where is_used and is_active;

grant insert (is_used, used_condition, used_report), update (is_used, used_condition, used_report) on public.products to authenticated;

-- What is still missing before this used item may be published (empty = ready).
create or replace function public.used_report_problems(p public.products)
returns text[] language plpgsql stable security definer set search_path = public as $$
declare r jsonb := coalesce(p.used_report, '{}'::jsonb); out text[] := '{}';
  num_ok boolean;
begin
  if p.used_condition is null then out := array_append(out, 'condition'); end if;
  if coalesce(jsonb_typeof(r->'age_months'), '') <> 'number' or (r->>'age_months')::numeric not between 0 and 600 then out := array_append(out, 'age'); end if;
  if length(trim(coalesce(r->>'usage', ''))) < 40 then out := array_append(out, 'usage'); end if;
  if coalesce(jsonb_typeof(r->'has_defects'), '') <> 'boolean' then out := array_append(out, 'defects');
  elsif (r->>'has_defects')::boolean and length(trim(coalesce(r->>'defects', ''))) < 20 then out := array_append(out, 'defects'); end if;
  if coalesce((r->>'tested')::boolean, false) is not true or length(trim(coalesce(r->>'test_notes', ''))) < 30 then out := array_append(out, 'test'); end if;
  if coalesce(jsonb_typeof(r->'all_functions_work'), '') <> 'boolean' then out := array_append(out, 'functions');
  elsif not (r->>'all_functions_work')::boolean and coalesce((r->>'has_defects')::boolean, false) is not true then out := array_append(out, 'functions'); end if;
  if length(trim(coalesce(r->>'included', ''))) < 3 then out := array_append(out, 'included'); end if;
  if coalesce(jsonb_typeof(r->'has_battery'), '') <> 'boolean' then out := array_append(out, 'battery');
  elsif (r->>'has_battery')::boolean then
    num_ok := coalesce(jsonb_typeof(r->'battery_health'), '') = 'number' and (r->>'battery_health')::numeric between 1 and 100;
    if not num_ok then out := array_append(out, 'battery'); end if;
  end if;
  if coalesce(jsonb_typeof(r->'warranty_days'), '') <> 'number' or (r->>'warranty_days')::numeric not between 0 and 365 then out := array_append(out, 'warranty'); end if;
  if length(trim(coalesce(p.description, ''))) < 150 then out := array_append(out, 'description'); end if;
  if (select count(*) from product_images i where i.product_id = p.id) < 4 then out := array_append(out, 'photos'); end if;
  if exists (select 1 from product_variants v where v.product_id = p.id) then out := array_append(out, 'variants'); end if;
  if coalesce(p.is_wholesale, false) then out := array_append(out, 'wholesale'); end if;
  if p.group_price is not null then out := array_append(out, 'group'); end if;
  if coalesce((r->>'inspected')::boolean, false) is not true then out := array_append(out, 'inspected'); end if;
  return out;
end $$;
revoke all on function public.used_report_problems(public.products) from public, anon;
grant execute on function public.used_report_problems(public.products) to authenticated;

-- Guard: a used item can't be published, or its report/description changed while published, unless the
-- report is complete. Also stamps when the report was confirmed.
create or replace function public.products_guard_used()
returns trigger language plpgsql security definer set search_path = public as $$
declare problems text[];
begin
  -- inspected_at records when the current report was confirmed: re-stamped only when the report itself changes.
  if new.is_used and coalesce((new.used_report->>'inspected')::boolean, false) then
    if tg_op = 'INSERT' or (new.used_report - 'inspected_at') is distinct from (coalesce(old.used_report, '{}'::jsonb) - 'inspected_at')
       or old.used_report->'inspected_at' is null then
      new.used_report := jsonb_set(new.used_report, '{inspected_at}', to_jsonb(now()));
    else
      new.used_report := jsonb_set(new.used_report, '{inspected_at}', old.used_report->'inspected_at');
    end if;
  end if;
  if new.is_used and new.is_active then
    problems := public.used_report_problems(new);
    if cardinality(problems) > 0 then
      raise exception 'USED_REPORT_INCOMPLETE:%', array_to_string(problems, ',');
    end if;
  end if;
  return new;
end $$;
drop trigger if exists products_guard_used on public.products;
create trigger products_guard_used
  before insert or update of is_active, is_used, used_condition, used_report, description, is_wholesale, group_price
  on public.products for each row execute function public.products_guard_used();

-- Photos and variants are separate rows: removing photos (or adding colours/sizes) of a published used
-- item takes it out of the shop until it's fixed, rather than leaving an incomplete listing live.
create or replace function public.used_children_changed()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_id uuid := coalesce(new.product_id, old.product_id); p public.products;
begin
  select * into p from products where id = v_id;
  if found and p.is_used and p.is_active and cardinality(public.used_report_problems(p)) > 0 then
    update products set is_active = false where id = v_id;
  end if;
  return null;
end $$;
drop trigger if exists product_images_used_check on public.product_images;
create trigger product_images_used_check after delete on public.product_images
  for each row execute function public.used_children_changed();
drop trigger if exists product_variants_used_check on public.product_variants;
create trigger product_variants_used_check after insert on public.product_variants
  for each row execute function public.used_children_changed();
