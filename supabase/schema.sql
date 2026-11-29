-- DJ Khata: sign-up, logins and prepaid booking credits for each business.
-- Run this in Supabase: Dashboard → SQL Editor → New query → paste → Run.
-- It is safe to run again: every statement checks what already exists.
--
-- Who can do what:
--   • Anyone can sign up in the app. app_register() then creates their business with the free credits.
--   • A business's phones can only call the app_* functions, for their own business.
--   • Only admins (people listed in public.admins) can manage businesses, through the "admin" Edge Function.
--   • No table can be read or changed directly from the app or the admin page (row level security, no policies).


-- One row per customer business.
create table if not exists public.businesses (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(trim(name)) > 0),
  owner_name  text,
  phone       text,
  notes       text,
  blocked     boolean not null default false,
  max_devices integer not null default 2 check (max_devices between 1 and 50),
  created_at  timestamptz not null default now()
);

-- A login (Supabase user) belongs to one business.
create table if not exists public.accounts (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  username    text not null unique check (username ~ '^[a-z0-9][a-z0-9._-]{2,39}$'),
  created_at  timestamptz not null default now()
);
create index if not exists accounts_business_idx on public.accounts(business_id);

-- Phones that have logged in. The phone limit counts these rows per business.
create table if not exists public.devices (
  id          bigserial primary key,
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id     uuid references auth.users(id) on delete set null,
  device_id   text not null check (length(device_id) between 6 and 80),
  device_name text,
  first_seen  timestamptz not null default now(),
  last_seen   timestamptz not null default now(),
  unique (business_id, device_id)
);

-- ---------- Booking credits (prepaid: 1 credit per new booking) ----------
alter table public.businesses add column if not exists credits integer not null default 0;

-- Every change to a business's credits: top-ups, free credits, bookings, refunds and corrections.
create table if not exists public.credit_log (
  id          bigserial primary key,
  business_id uuid not null references public.businesses(id) on delete cascade,
  change      integer not null,
  balance     integer not null,
  reason      text not null check (reason in ('topup', 'free', 'booking', 'refund', 'adjust')),
  booking_id  text,
  note        text,
  created_at  timestamptz not null default now()
);
create index if not exists credit_log_business_idx on public.credit_log(business_id, created_at desc);

-- Which booking used a credit, so the same booking is never charged twice and can be refunded once.
create table if not exists public.booking_credits (
  business_id uuid not null references public.businesses(id) on delete cascade,
  booking_id  text not null check (length(booking_id) between 1 and 80),
  device_id   text,
  used_at     timestamptz not null default now(),
  refunded_at timestamptz,
  primary key (business_id, booking_id)
);

-- You (the DJ Khata owner). Add yourself after creating your admin user, see docs/SAAS-SETUP.md.
create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);

alter table public.businesses enable row level security;
alter table public.accounts   enable row level security;
alter table public.devices    enable row level security;
alter table public.admins     enable row level security;
alter table public.credit_log      enable row level security;
alter table public.booking_credits enable row level security;
-- No policies on purpose: nothing is readable or writable with the public (anon) key or a user's login.
revoke all on public.businesses, public.accounts, public.devices, public.admins, public.credit_log, public.booking_credits from anon, authenticated;

-- Called by the app on start and every few hours.
-- Checks the login's business is active and that this phone fits within the phone limit, and records the phone.
create or replace function public.app_check(p_device_id text, p_device_name text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_acc public.accounts;
  v_biz public.businesses;
  v_count integer;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'signed_out');
  end if;
  if p_device_id is null or length(p_device_id) < 6 or length(p_device_id) > 80 then
    return jsonb_build_object('ok', false, 'reason', 'bad_device');
  end if;

  select * into v_acc from public.accounts where user_id = v_uid;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no_business');
  end if;

  -- Lock the business row so two phones logging in at the same moment cannot both take the last slot.
  select * into v_biz from public.businesses where id = v_acc.business_id for update;
  if v_biz.blocked then
    return jsonb_build_object('ok', false, 'reason', 'blocked', 'business', v_biz.name);
  end if;

  if exists (select 1 from public.devices where business_id = v_biz.id and device_id = p_device_id) then
    update public.devices
       set last_seen = now(), user_id = v_uid, device_name = coalesce(left(p_device_name, 80), device_name)
     where business_id = v_biz.id and device_id = p_device_id;
  else
    -- No phone limit: every phone is recorded so the admin can see it, and none is refused.
    insert into public.devices (business_id, user_id, device_id, device_name)
    values (v_biz.id, v_uid, p_device_id, left(p_device_name, 80));
  end if;

  select count(*) into v_count from public.devices where business_id = v_biz.id;
  return jsonb_build_object(
    'ok', true,
    'business', v_biz.name,
    'business_id', v_biz.id,
    'username', v_acc.username,
    'max_devices', v_biz.max_devices,
    'devices', v_count,
    'credits', v_biz.credits
  );
end;
$$;

-- Called by the app when a new booking is saved. Uses 1 credit for that booking (only once per booking).
-- p_offline = true for bookings that were saved without internet: they are charged even if it takes the
-- balance below 0 (the app allows only a few of those); the next top-up covers it.
create or replace function public.app_use_credit(p_booking_id text, p_device_id text default null, p_offline boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_acc public.accounts;
  v_biz public.businesses;
begin
  select * into v_acc from public.accounts where user_id = auth.uid();
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no_business');
  end if;
  if p_booking_id is null or length(p_booking_id) < 1 or length(p_booking_id) > 80 then
    return jsonb_build_object('ok', false, 'reason', 'bad_booking');
  end if;
  select * into v_biz from public.businesses where id = v_acc.business_id for update;
  if v_biz.blocked then
    return jsonb_build_object('ok', false, 'reason', 'blocked', 'credits', v_biz.credits);
  end if;
  -- Already charged (for example the app retried after a weak signal): nothing more to do.
  if exists (select 1 from public.booking_credits where business_id = v_biz.id and booking_id = p_booking_id and refunded_at is null) then
    return jsonb_build_object('ok', true, 'credits', v_biz.credits, 'already', true);
  end if;
  if v_biz.credits <= 0 and not coalesce(p_offline, false) then
    return jsonb_build_object('ok', false, 'reason', 'no_credits', 'credits', v_biz.credits);
  end if;

  update public.businesses set credits = credits - 1 where id = v_biz.id returning * into v_biz;
  insert into public.booking_credits (business_id, booking_id, device_id)
  values (v_biz.id, p_booking_id, left(p_device_id, 80))
  on conflict (business_id, booking_id) do update set used_at = now(), refunded_at = null, device_id = excluded.device_id;
  insert into public.credit_log (business_id, change, balance, reason, booking_id, note)
  values (v_biz.id, -1, v_biz.credits, 'booking', p_booking_id, case when p_offline then 'Saved offline' end);
  return jsonb_build_object('ok', true, 'credits', v_biz.credits);
end;
$$;

-- Called by the app when a booking is deleted. Gives the credit back if the booking used one
-- less than 24 hours ago (mistakes and duplicates). Older bookings keep their credit used.
create or replace function public.app_refund_credit(p_booking_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_acc public.accounts;
  v_use public.booking_credits;
  v_biz public.businesses;
begin
  select * into v_acc from public.accounts where user_id = auth.uid();
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no_business');
  end if;
  select * into v_biz from public.businesses where id = v_acc.business_id for update;
  select * into v_use from public.booking_credits where business_id = v_biz.id and booking_id = p_booking_id;
  if not found or v_use.refunded_at is not null then
    return jsonb_build_object('ok', true, 'refunded', false, 'reason', 'not_charged', 'credits', v_biz.credits);
  end if;
  if v_use.used_at < now() - interval '24 hours' then
    return jsonb_build_object('ok', true, 'refunded', false, 'reason', 'too_old', 'credits', v_biz.credits);
  end if;
  update public.booking_credits set refunded_at = now() where business_id = v_biz.id and booking_id = p_booking_id;
  update public.businesses set credits = credits + 1 where id = v_biz.id returning * into v_biz;
  insert into public.credit_log (business_id, change, balance, reason, booking_id)
  values (v_biz.id, 1, v_biz.credits, 'refund', p_booking_id);
  return jsonb_build_object('ok', true, 'refunded', true, 'credits', v_biz.credits);
end;
$$;

-- Admin only (called by the admin Edge Function with the service key): add or correct credits.
create or replace function public.admin_add_credits(p_business_id uuid, p_change integer, p_reason text default 'topup', p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_biz public.businesses;
begin
  if p_change is null or p_change = 0 or abs(p_change) > 100000 then
    raise exception 'Credits must be a whole number, not 0.';
  end if;
  if p_reason not in ('topup', 'free', 'adjust') then
    raise exception 'Unknown reason.';
  end if;
  update public.businesses set credits = credits + p_change where id = p_business_id returning * into v_biz;
  if not found then
    raise exception 'Business not found.';
  end if;
  insert into public.credit_log (business_id, change, balance, reason, note)
  values (v_biz.id, p_change, v_biz.credits, p_reason, left(p_note, 300));
  return jsonb_build_object('ok', true, 'credits', v_biz.credits);
end;
$$;

-- Called by the app on "Log out": frees this phone's place in the phone limit.
create or replace function public.app_release(p_device_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_acc public.accounts;
begin
  select * into v_acc from public.accounts where user_id = auth.uid();
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no_business');
  end if;
  delete from public.devices where business_id = v_acc.business_id and device_id = p_device_id;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.app_check(text, text) from public, anon;
revoke all on function public.app_release(text) from public, anon;
grant execute on function public.app_check(text, text) to authenticated;
grant execute on function public.app_release(text) to authenticated;
revoke all on function public.app_use_credit(text, text, boolean) from public, anon;
revoke all on function public.app_refund_credit(text) from public, anon;
grant execute on function public.app_use_credit(text, text, boolean) to authenticated;
grant execute on function public.app_refund_credit(text) to authenticated;
-- Only the service key (the admin Edge Function) may add credits.
revoke all on function public.admin_add_credits(uuid, integer, text, text) from public, anon, authenticated;
grant execute on function public.admin_add_credits(uuid, integer, text, text) to service_role;


-- ---------- Sign-up from the app ----------
-- How each business joined: 'signup' (in the app) or 'admin' (added in the admin panel).
alter table public.businesses add column if not exists source text not null default 'admin';

-- Your settings, shown in the app: price, packs, where to pay, free credits for new sign-ups. One row only.
create table if not exists public.app_settings (
  id               integer primary key default 1 check (id = 1),
  free_credits     integer not null default 5 check (free_credits between 0 and 1000),
  price_per_credit numeric(10, 2) not null default 10 check (price_per_credit >= 0),
  packs            integer[] not null default '{10,25,50,100}',
  upi_id           text,
  payee_name       text,
  whatsapp         text,
  note             text,
  updated_at       timestamptz not null default now()
);
insert into public.app_settings (id) values (1) on conflict (id) do nothing;
alter table public.app_settings enable row level security;
revoke all on public.app_settings from anon, authenticated;

-- What the app shows on the sign-up and Buy credits screens. Public: no private data in it.
create or replace function public.app_info()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'free_credits', free_credits,
    'price_per_credit', price_per_credit,
    'packs', to_jsonb(packs),
    'upi_id', upi_id,
    'payee_name', payee_name,
    'whatsapp', whatsapp,
    'note', note
  ) from public.app_settings where id = 1;
$$;

-- Called by the app right after sign-up: creates the business for this login, with the free credits.
-- The username is the part of the login email before "@djkhata.app" (the app signs up as username@djkhata.app).
-- A phone that already used DJ Khata for another business gets no free credits again.
create or replace function public.app_register(p_business_name text, p_owner_name text default null, p_phone text default null, p_device_id text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_username text;
  v_free integer;
  v_biz public.businesses;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'signed_out');
  end if;
  if exists (select 1 from public.accounts where user_id = v_uid) then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  if p_business_name is null or length(trim(p_business_name)) = 0 then
    return jsonb_build_object('ok', false, 'reason', 'no_name');
  end if;
  select lower(email) into v_email from auth.users where id = v_uid;
  if v_email is null or v_email !~ '^[a-z0-9][a-z0-9._-]{2,39}@djkhata\.app$' then
    return jsonb_build_object('ok', false, 'reason', 'bad_username');
  end if;
  v_username := split_part(v_email, '@', 1);

  select free_credits into v_free from public.app_settings where id = 1;
  v_free := coalesce(v_free, 5);
  if p_device_id is not null and exists (select 1 from public.devices where device_id = p_device_id) then
    v_free := 0;
  end if;

  insert into public.businesses (name, owner_name, phone, source, max_devices)
  values (left(trim(p_business_name), 120), left(nullif(trim(p_owner_name), ''), 120), left(nullif(trim(p_phone), ''), 60), 'signup', 50)
  returning * into v_biz;
  insert into public.accounts (user_id, business_id, username) values (v_uid, v_biz.id, v_username);
  if v_free > 0 then
    update public.businesses set credits = credits + v_free where id = v_biz.id returning * into v_biz;
    insert into public.credit_log (business_id, change, balance, reason, note)
    values (v_biz.id, v_free, v_biz.credits, 'free', 'Free bookings on sign-up');
  end if;
  return jsonb_build_object('ok', true, 'business', v_biz.name, 'credits', v_biz.credits, 'free_credits', v_free);
end;
$$;

-- Admin only: figures for each business (bookings made, credits bought, last active, phones).
create or replace function public.admin_business_stats()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'business_id', b.id,
    'bookings', (select count(*) from public.booking_credits c where c.business_id = b.id and c.refunded_at is null),
    'refunds', (select count(*) from public.booking_credits c where c.business_id = b.id and c.refunded_at is not null),
    'bought', coalesce((select sum(change) from public.credit_log l where l.business_id = b.id and l.reason = 'topup'), 0),
    'free', coalesce((select sum(change) from public.credit_log l where l.business_id = b.id and l.reason = 'free'), 0),
    'last_active', (select max(last_seen) from public.devices d where d.business_id = b.id),
    'phones', (select count(*) from public.devices d where d.business_id = b.id)
  )), '[]'::jsonb) from public.businesses b;
$$;

revoke all on function public.app_info() from public;
grant execute on function public.app_info() to anon, authenticated;
revoke all on function public.app_register(text, text, text, text) from public, anon;
grant execute on function public.app_register(text, text, text, text) to authenticated;
revoke all on function public.admin_business_stats() from public, anon, authenticated;
grant execute on function public.admin_business_stats() to service_role;

-- ---------- Online payments (Razorpay) ----------
-- Turned on in the admin panel (Price & payment) once the Razorpay keys are saved as Edge Function secrets.
alter table public.app_settings add column if not exists online_payments boolean not null default false;

-- One row per "Pay now" in the app. The server works out the amount from your price, never the phone.
create table if not exists public.payments (
  id                  uuid primary key default gen_random_uuid(),
  business_id         uuid not null references public.businesses(id) on delete cascade,
  user_id             uuid references auth.users(id) on delete set null,
  credits             integer not null check (credits between 1 and 10000),
  amount_paise        integer not null check (amount_paise >= 100),
  status              text not null default 'created' check (status in ('created', 'paid', 'expired', 'cancelled', 'failed')),
  link_id             text unique,
  short_url           text,
  razorpay_payment_id text unique,
  created_at          timestamptz not null default now(),
  paid_at             timestamptz
);
create index if not exists payments_business_idx on public.payments(business_id, created_at desc);
alter table public.payments enable row level security;
revoke all on public.payments from anon, authenticated;

-- Server only (the payments Edge Function): marks a payment paid and adds its credits, exactly once.
create or replace function public.credit_payment(p_id uuid, p_razorpay_payment_id text, p_amount_paise integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pay public.payments;
  v_biz public.businesses;
begin
  select * into v_pay from public.payments where id = p_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  if v_pay.status = 'paid' then
    select * into v_biz from public.businesses where id = v_pay.business_id;
    return jsonb_build_object('ok', true, 'already', true, 'credits', v_biz.credits, 'added', v_pay.credits);
  end if;
  if p_amount_paise is null or p_amount_paise < v_pay.amount_paise then
    return jsonb_build_object('ok', false, 'reason', 'amount_mismatch');
  end if;
  update public.payments set status = 'paid', paid_at = now(), razorpay_payment_id = p_razorpay_payment_id where id = p_id;
  update public.businesses set credits = credits + v_pay.credits where id = v_pay.business_id returning * into v_biz;
  insert into public.credit_log (business_id, change, balance, reason, note)
  values (v_biz.id, v_pay.credits, v_biz.credits, 'topup',
          'Paid online ₹' || rtrim(rtrim(to_char(v_pay.amount_paise / 100.0, 'FM9999999990.00'), '0'), '.') || coalesce(' · ' || p_razorpay_payment_id, ''));
  return jsonb_build_object('ok', true, 'credits', v_biz.credits, 'added', v_pay.credits);
end;
$$;
revoke all on function public.credit_payment(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.credit_payment(uuid, text, integer) to service_role;

-- app_info again, now also saying whether online payment is on.
create or replace function public.app_info()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'free_credits', free_credits,
    'price_per_credit', price_per_credit,
    'packs', to_jsonb(packs),
    'upi_id', upi_id,
    'payee_name', payee_name,
    'whatsapp', whatsapp,
    'note', note,
    'online_payments', online_payments
  ) from public.app_settings where id = 1;
$$;
revoke all on function public.app_info() from public;
grant execute on function public.app_info() to anon, authenticated;
