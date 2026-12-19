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

-- Phones that have logged in, so the admin can see them. There is no phone limit.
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
  -- Kept when the business is deleted (set to null, with its name saved in business_name): see the end of this file.
  business_id uuid references public.businesses(id) on delete set null,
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
-- Checks the login's business is active and records the phone (there is no phone limit).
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
  -- First booking of an invited business: reward the business that invited it (once).
  if v_biz.referred_by is not null and not v_biz.referral_rewarded then
    update public.businesses set referral_rewarded = true where id = v_biz.id;
    perform public.reward_referrer(v_biz.referred_by, v_biz.name);
  end if;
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
  -- A correction may not take the balance below 0.
  update public.businesses set credits = credits + p_change where id = p_business_id and credits + p_change >= 0 returning * into v_biz;
  if not found then
    select * into v_biz from public.businesses where id = p_business_id;
    if not found then
      raise exception 'Business not found.';
    end if;
    raise exception 'Only % credit(s) left, so you can take away at most %.', v_biz.credits, greatest(v_biz.credits, 0);
  end if;
  insert into public.credit_log (business_id, change, balance, reason, note)
  values (v_biz.id, p_change, v_biz.credits, p_reason, left(p_note, 300));
  return jsonb_build_object('ok', true, 'credits', v_biz.credits);
end;
$$;

-- Called by the app on "Log out": removes this phone from the business's list.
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
-- Phones that were given free credits. Kept even when the phone logs out, so signing up again gives no more.
create table if not exists public.free_credit_phones (
  device_id   text primary key,
  business_id uuid references public.businesses(id) on delete set null,
  given_at    timestamptz not null default now()
);
alter table public.free_credit_phones enable row level security;
revoke all on public.free_credit_phones from anon, authenticated;
insert into public.free_credit_phones (device_id, business_id)
  select distinct on (device_id) device_id, business_id from public.devices order by device_id, first_seen
  on conflict (device_id) do nothing;
alter table public.businesses add column if not exists referred_by uuid references public.businesses(id) on delete set null;
alter table public.businesses add column if not exists referral_rewarded boolean not null default true;
alter table public.businesses add column if not exists gstin text;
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
drop function if exists public.app_register(text, text, text, text);
create or replace function public.app_register(p_business_name text, p_owner_name text default null, p_phone text default null, p_device_id text default null, p_referral text default null)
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
  v_ref uuid;
  v_bonus integer := 0;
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
  if p_device_id is not null and (exists (select 1 from public.devices where device_id = p_device_id)
                                  or exists (select 1 from public.free_credit_phones where device_id = p_device_id)) then
    v_free := 0;
  end if;

  -- Referral code = the inviting business's username. Only counts on a phone that gets free credits (a new phone).
  if v_free > 0 and nullif(trim(p_referral), '') is not null then
    select a.business_id into v_ref from public.accounts a join public.businesses b on b.id = a.business_id
     where a.username = lower(trim(p_referral)) and not b.blocked limit 1;
    if v_ref is not null then
      select coalesce(referral_credits, 0) into v_bonus from public.app_settings where id = 1;
    end if;
  end if;

  insert into public.businesses (name, owner_name, phone, source, referred_by, referral_rewarded)
  values (left(trim(p_business_name), 120), left(nullif(trim(p_owner_name), ''), 120), left(nullif(trim(p_phone), ''), 60), 'signup', v_ref, v_ref is null or v_bonus = 0)
  returning * into v_biz;
  insert into public.accounts (user_id, business_id, username) values (v_uid, v_biz.id, v_username);
  if v_free > 0 then
    if p_device_id is not null then
      insert into public.free_credit_phones (device_id, business_id) values (left(p_device_id, 80), v_biz.id) on conflict (device_id) do nothing;
    end if;
    update public.businesses set credits = credits + v_free where id = v_biz.id returning * into v_biz;
    insert into public.credit_log (business_id, change, balance, reason, note)
    values (v_biz.id, v_free, v_biz.credits, 'free', 'Free bookings on sign-up');
  end if;
  if v_bonus > 0 then
    update public.businesses set credits = credits + v_bonus where id = v_biz.id returning * into v_biz;
    insert into public.credit_log (business_id, change, balance, reason, note)
    values (v_biz.id, v_bonus, v_biz.credits, 'free', 'Referral bonus · invited by ' || lower(trim(p_referral)));
  end if;
  return jsonb_build_object('ok', true, 'business', v_biz.name, 'credits', v_biz.credits, 'free_credits', v_free + v_bonus, 'referral_bonus', v_bonus);
end;
$$;

revoke all on function public.app_info() from public;
grant execute on function public.app_info() to anon, authenticated;
revoke all on function public.app_register(text, text, text, text, text) from public, anon;
grant execute on function public.app_register(text, text, text, text, text) to authenticated;

-- ---------- Online payments (Razorpay) ----------
-- Turned on in the admin panel (Price & payment) once the Razorpay keys are saved as Edge Function secrets.
alter table public.app_settings add column if not exists online_payments boolean not null default false;

-- One row per "Pay now" in the app. The server works out the amount from your price, never the phone.
create table if not exists public.payments (
  id                  uuid primary key default gen_random_uuid(),
  -- Kept when the business is deleted, for revenue and GST records: see the end of this file.
  business_id         uuid references public.businesses(id) on delete set null,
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
  -- The business was deleted after starting this payment: keep the payment as paid (the money came in), add no credits.
  if v_pay.business_id is null then
    return jsonb_build_object('ok', false, 'reason', 'business_deleted');
  end if;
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


-- ---------- More settings shown in the app (admin panel → Settings) ----------
alter table public.app_settings add column if not exists referral_credits integer not null default 5 check (referral_credits between 0 and 1000);
-- Most referral rewards one business can earn in 30 days (stops fake accounts made to farm credits). 0 = no limit.
alter table public.app_settings add column if not exists referral_monthly_cap integer not null default 5 check (referral_monthly_cap between 0 and 1000);
alter table public.app_settings add column if not exists min_version_code integer not null default 0;     -- below this the app must update
alter table public.app_settings add column if not exists latest_version_code integer not null default 0;  -- below this the app suggests updating
alter table public.app_settings add column if not exists update_url text;
alter table public.app_settings add column if not exists update_note text;
alter table public.app_settings add column if not exists announcement text;
alter table public.app_settings add column if not exists announcement_id integer not null default 0;
alter table public.app_settings add column if not exists seller_name text;     -- printed on credit receipts
alter table public.app_settings add column if not exists seller_address text;
alter table public.app_settings add column if not exists seller_gstin text;
alter table public.app_settings add column if not exists gst_percent numeric(5, 2) not null default 0 check (gst_percent between 0 and 28);
alter table public.app_settings add column if not exists terms_url text;
alter table public.app_settings add column if not exists privacy_url text;

-- app_info again: everything the app shows from your settings. Public: nothing private in it.
create or replace function public.app_info()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'free_credits', free_credits, 'price_per_credit', price_per_credit, 'packs', to_jsonb(packs),
    'upi_id', upi_id, 'payee_name', payee_name, 'whatsapp', whatsapp, 'note', note, 'online_payments', online_payments,
    'referral_credits', referral_credits, 'referral_monthly_cap', referral_monthly_cap,
    'min_version_code', min_version_code, 'latest_version_code', latest_version_code, 'update_url', update_url, 'update_note', update_note,
    'announcement', announcement, 'announcement_id', announcement_id,
    'seller_name', seller_name, 'seller_address', seller_address, 'seller_gstin', seller_gstin, 'gst_percent', gst_percent,
    'terms_url', terms_url, 'privacy_url', privacy_url
  ) from public.app_settings where id = 1;
$$;
revoke all on function public.app_info() from public;
grant execute on function public.app_info() to anon, authenticated;

-- Gives the inviting business its referral credits (called from app_use_credit).
create or replace function public.reward_referrer(p_referrer uuid, p_invited_name text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n integer;
  v_cap integer;
  v_biz public.businesses;
begin
  select coalesce(referral_credits, 0), coalesce(referral_monthly_cap, 0) into v_n, v_cap from public.app_settings where id = 1;
  if v_n <= 0 then return; end if;
  if v_cap > 0 and (select count(*) from public.credit_log
                     where business_id = p_referrer and reason = 'free' and note like 'Referral reward%'
                       and created_at > now() - interval '30 days') >= v_cap then
    return;
  end if;
  update public.businesses set credits = credits + v_n where id = p_referrer and not blocked returning * into v_biz;
  if not found then return; end if;
  insert into public.credit_log (business_id, change, balance, reason, note)
  values (v_biz.id, v_n, v_biz.credits, 'free', left('Referral reward · ' || coalesce(p_invited_name, 'a new business'), 300));
end;
$$;
revoke all on function public.reward_referrer(uuid, text) from public, anon, authenticated;

-- The business's own online purchases, for receipts in the app.
create or replace function public.app_payments()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'credits', p.credits, 'amount_paise', p.amount_paise, 'status', p.status,
    'razorpay_payment_id', p.razorpay_payment_id, 'created_at', p.created_at, 'paid_at', p.paid_at
  ) order by p.created_at desc), '[]'::jsonb)
  from public.payments p
  join public.accounts a on a.business_id = p.business_id
  where a.user_id = auth.uid() and p.status = 'paid';
$$;
revoke all on function public.app_payments() from public, anon;
grant execute on function public.app_payments() to authenticated;

-- ---------- Cloud sync: every phone of a business shares the same data ----------
-- One row per record (booking, staff, payment, expense, stock item, stock move) plus 'settings:main'.
-- "u" is the time the record last changed on a phone; the newer change wins. "seq" orders changes for fetching.
-- Photos are not stored here; they stay on the phone that took them.
create sequence if not exists public.cloud_seq;
create table if not exists public.cloud_records (
  business_id uuid not null references public.businesses(id) on delete cascade,
  key         text not null check (length(key) between 3 and 160),
  u           bigint not null,
  data        jsonb,
  deleted     boolean not null default false,
  seq         bigint not null default nextval('public.cloud_seq'),
  device      text,
  updated_at  timestamptz not null default now(),
  primary key (business_id, key)
);
create index if not exists cloud_records_seq_idx on public.cloud_records(business_id, seq);
alter table public.cloud_records enable row level security;
revoke all on public.cloud_records from anon, authenticated;

-- Sends this phone's changes and returns everyone's changes since p_since (up to 500 at a time).
create or replace function public.cloud_sync(p_since bigint, p_changes jsonb, p_device text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_acc public.accounts;
  v_biz public.businesses;
  v_ch jsonb;
  v_out jsonb;
  v_cursor bigint;
  v_more boolean;
  v_now bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_u bigint;
  v_id text;
  v_since_ms bigint;
begin
  select * into v_acc from public.accounts where user_id = auth.uid();
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no_business');
  end if;
  select * into v_biz from public.businesses where id = v_acc.business_id;
  if v_biz.blocked then
    return jsonb_build_object('ok', false, 'reason', 'blocked');
  end if;
  if jsonb_typeof(coalesce(p_changes, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_changes, '[]'::jsonb)) > 300 then
    return jsonb_build_object('ok', false, 'reason', 'too_many');
  end if;
  -- Phones of the same business take turns. Without this, a phone could fetch change 101 while change 100 is still
  -- being saved by another phone, move its cursor past 100 and never see it.
  perform pg_advisory_xact_lock(hashtextextended('cloud_sync:' || v_biz.id::text, 0));

  -- Bookings made from this time on must have used a credit (older ones were made before credits existed).
  v_since_ms := (extract(epoch from greatest(v_biz.created_at, timestamptz '2026-11-30')) * 1000)::bigint;

  for v_ch in select * from jsonb_array_elements(coalesce(p_changes, '[]'::jsonb)) loop
    continue when (v_ch->>'key') is null or (v_ch->>'u') is null;
    continue when pg_column_size(v_ch->'data') > 400000; -- far bigger than any record without photos
    -- A phone whose clock is ahead can't push its changes into the future: at most 10 minutes past the server's time.
    v_u := least((v_ch->>'u')::bigint, v_now + 600000);

    -- A new booking that never used a credit (for example from a changed app): charge it now, like a booking saved
    -- offline. Bookings that used one, or were refunded, are left alone.
    if (v_ch->>'key') like 'projects:%' and not coalesce((v_ch->>'deleted')::boolean, false) then
      v_id := substr(v_ch->>'key', 10);
      if length(v_id) between 1 and 80
         and coalesce((v_ch->'data'->>'ts')::numeric, v_now) >= v_since_ms
         and not exists (select 1 from public.cloud_records where business_id = v_biz.id and key = v_ch->>'key')
         and not exists (select 1 from public.booking_credits where business_id = v_biz.id and booking_id = v_id) then
        update public.businesses set credits = credits - 1 where id = v_biz.id returning * into v_biz;
        insert into public.booking_credits (business_id, booking_id, device_id) values (v_biz.id, v_id, left(p_device, 80));
        insert into public.credit_log (business_id, change, balance, reason, booking_id, note)
        values (v_biz.id, -1, v_biz.credits, 'booking', v_id, 'Charged by cloud sync');
      end if;
    end if;

    insert into public.cloud_records as r (business_id, key, u, data, deleted, device)
    values (v_biz.id, left(v_ch->>'key', 160), v_u,
            case when coalesce((v_ch->>'deleted')::boolean, false) then null else v_ch->'data' end,
            coalesce((v_ch->>'deleted')::boolean, false), left(p_device, 80))
    on conflict (business_id, key) do update
      set u = excluded.u, data = excluded.data, deleted = excluded.deleted, device = excluded.device,
          seq = nextval('public.cloud_seq'), updated_at = now()
      where r.u < excluded.u;
  end loop;

  select coalesce(jsonb_agg(jsonb_build_object('key', key, 'u', u, 'data', data, 'deleted', deleted) order by seq), '[]'::jsonb),
         max(seq), count(*) >= 500
    into v_out, v_cursor, v_more
    from (select * from public.cloud_records where business_id = v_biz.id and seq > coalesce(p_since, 0) order by seq limit 500) x;
  return jsonb_build_object('ok', true, 'changes', v_out, 'cursor', coalesce(v_cursor, p_since, 0), 'more', coalesce(v_more, false), 'now', v_now);
end;
$$;
revoke all on function public.cloud_sync(bigint, jsonb, text) from public, anon;
grant execute on function public.cloud_sync(bigint, jsonb, text) to authenticated;

-- ---------- Forgot password: one-time codes (used by the "account" Edge Function only) ----------
create table if not exists public.password_resets (
  username   text primary key,
  code_hash  text not null,
  expires_at timestamptz not null,
  attempts   integer not null default 0,
  sent_today integer not null default 1,
  day        date not null default current_date,
  created_at timestamptz not null default now()
);
alter table public.password_resets enable row level security;
revoke all on public.password_resets from anon, authenticated;

-- ---------- Admin: money and credits per day and per month ----------
create or replace function public.admin_revenue()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'days', (select coalesce(jsonb_agg(jsonb_build_object('day', d::date, 'rupees', coalesce(p.rupees, 0), 'credits', coalesce(c.credits, 0)) order by d), '[]'::jsonb)
             from generate_series(current_date - 29, current_date, interval '1 day') as g(d)
             left join (select paid_at::date as day, sum(amount_paise) / 100.0 as rupees from public.payments where status = 'paid' group by 1) p on p.day = d::date
             left join (select created_at::date as day, sum(change) as credits from public.credit_log where reason = 'topup' group by 1) c on c.day = d::date),
    'months', (select coalesce(jsonb_agg(jsonb_build_object('month', to_char(g.mon, 'YYYY-MM'), 'rupees', coalesce(p.rupees, 0), 'credits', coalesce(c.credits, 0), 'signups', coalesce(s.n, 0)) order by g.mon), '[]'::jsonb)
             from generate_series(date_trunc('month', current_date) - interval '11 months', date_trunc('month', current_date), interval '1 month') as g(mon)
             left join (select date_trunc('month', paid_at) as mo, sum(amount_paise) / 100.0 as rupees from public.payments where status = 'paid' group by 1) p on p.mo = g.mon
             left join (select date_trunc('month', created_at) as mo, sum(change) as credits from public.credit_log where reason = 'topup' group by 1) c on c.mo = g.mon
             left join (select date_trunc('month', created_at) as mo, count(*) as n from public.businesses group by 1) s on s.mo = g.mon),
    'online_total', (select coalesce(sum(amount_paise), 0) / 100.0 from public.payments where status = 'paid'),
    'online_this_month', (select coalesce(sum(amount_paise), 0) / 100.0 from public.payments where status = 'paid' and paid_at >= date_trunc('month', current_date))
  );
$$;
revoke all on function public.admin_revenue() from public, anon, authenticated;
grant execute on function public.admin_revenue() to service_role;

-- ---------- Photos in the cloud (Supabase Storage, bucket "photos") ----------
-- Each business's photos are in a folder named after its id: <business id>/<photo id>.jpg, plus its logo and signature.
-- Only logins of that business can read or add them (and not while the business is blocked).
create or replace function public.my_business_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select a.business_id from public.accounts a join public.businesses b on b.id = a.business_id
   where a.user_id = auth.uid() and not b.blocked;
$$;
revoke all on function public.my_business_id() from public, anon;
grant execute on function public.my_business_id() to authenticated;

-- Number of photos a business has in the cloud (0 where Storage is not available, for example in tests).
create or replace function public.cloud_photo_count(p_business_id uuid)
returns table (name text)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if to_regclass('storage.objects') is null then return; end if;
  return query execute 'select name from storage.objects where bucket_id = ''photos'' and name like $1' using p_business_id::text || '/%';
end;
$$;
revoke all on function public.cloud_photo_count(uuid) from public, anon, authenticated;

do $do$
begin
  if to_regclass('storage.objects') is null then
    raise notice 'Supabase Storage not found: skipping the photos bucket.';
    return;
  end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('photos', 'photos', false, 5242880, array['image/jpeg', 'image/png'])
  on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

  drop policy if exists "djk photos read" on storage.objects;
  drop policy if exists "djk photos add" on storage.objects;
  drop policy if exists "djk photos change" on storage.objects;
  drop policy if exists "djk photos delete" on storage.objects;
  create policy "djk photos read" on storage.objects for select to authenticated
    using (bucket_id = 'photos' and (storage.foldername(name))[1] = public.my_business_id()::text);
  create policy "djk photos add" on storage.objects for insert to authenticated
    with check (bucket_id = 'photos' and (storage.foldername(name))[1] = public.my_business_id()::text);
  create policy "djk photos change" on storage.objects for update to authenticated
    using (bucket_id = 'photos' and (storage.foldername(name))[1] = public.my_business_id()::text)
    with check (bucket_id = 'photos' and (storage.foldername(name))[1] = public.my_business_id()::text);
  create policy "djk photos delete" on storage.objects for delete to authenticated
    using (bucket_id = 'photos' and (storage.foldername(name))[1] = public.my_business_id()::text);
end
$do$;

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
    'phones', (select count(*) from public.devices d where d.business_id = b.id),
    'cloud_bookings', (select count(*) from public.cloud_records r where r.business_id = b.id and r.key like 'projects:%' and not r.deleted),
    'photos', (select count(*) from public.cloud_photo_count(b.id))
  )), '[]'::jsonb) from public.businesses b;
$$;

revoke all on function public.admin_business_stats() from public, anon, authenticated;
grant execute on function public.admin_business_stats() to service_role;

-- Deleting a business keeps its payments and credit history, so revenue and GST records stay complete.
-- The rows lose their link to the business (business_id becomes null) and keep the business's name.
alter table public.payments   add column if not exists business_name text;
alter table public.credit_log add column if not exists business_name text;
alter table public.payments   alter column business_id drop not null;
alter table public.credit_log alter column business_id drop not null;
do $do$
declare r record;
begin
  -- Replace the old "delete with the business" links with "keep, unlinked".
  for r in
    select c.conname, c.conrelid::regclass as tbl
    from pg_constraint c
    where c.contype = 'f' and c.confrelid = 'public.businesses'::regclass and c.confdeltype = 'c'
      and c.conrelid in ('public.payments'::regclass, 'public.credit_log'::regclass)
  loop
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
    execute format('alter table %s add constraint %I foreign key (business_id) references public.businesses(id) on delete set null', r.tbl, r.conname);
  end loop;
end
$do$;

create or replace function public.keep_business_name()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.payments   set business_name = old.name where business_id = old.id;
  update public.credit_log set business_name = old.name where business_id = old.id;
  return old;
end;
$$;
revoke all on function public.keep_business_name() from public, anon, authenticated;
drop trigger if exists keep_business_name on public.businesses;
create trigger keep_business_name before delete on public.businesses
  for each row execute function public.keep_business_name();

-- There is no phone limit (every phone is accepted and listed for the admin), so the unused setting is removed.
-- Deploy the updated "admin" Edge Function before running this, as older versions still send it.
alter table public.businesses drop column if exists max_devices;

-- ---------- Admin activity: every change made in the admin panel, who made it and when ----------
-- Written only by the admin Edge Function. Passwords are never stored here.
create table if not exists public.admin_log (
  id            bigserial primary key,
  admin_id      uuid references auth.users(id) on delete set null,
  admin_email   text,
  action        text not null,
  business_id   uuid references public.businesses(id) on delete set null,
  business_name text,
  detail        text,
  created_at    timestamptz not null default now()
);
create index if not exists admin_log_created_idx on public.admin_log(created_at desc);
create index if not exists admin_log_business_idx on public.admin_log(business_id, created_at desc);
alter table public.admin_log enable row level security;
revoke all on public.admin_log from anon, authenticated;
