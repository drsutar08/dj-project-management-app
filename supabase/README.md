# Supabase (server) files for DJ Khata

Everything the server needs is in this folder. The app and the admin panel only talk to these.

| File | What it is | How to apply |
|---|---|---|
| `schema.sql` | All tables, row security rules and database functions (sign-up, login check, booking credits, admin figures). | Supabase → SQL Editor → New query → paste the whole file → Run. Safe to run again after changes. |
| `functions/admin/index.js` | The `admin` Edge Function used by the admin panel (create businesses, add credits, block, reset passwords, price and payment settings). | Supabase → Edge Functions → `admin` → paste the whole file into `index.ts` → Deploy, with **Verify JWT** off. |
| `functions/account/index.js` | The `account` Edge Function: Forgot password with a one-time SMS code (MSG91). | The same way, named `account`, **Verify JWT** off. SMS needs the secrets `MSG91_AUTHKEY` and `MSG91_TEMPLATE_ID`; without them it tells the app to offer WhatsApp. |
| `functions/payments/index.js` | The `payments` Edge Function: creates Razorpay payment links for the app, checks them, and receives Razorpay's webhook. Adds credits automatically when a payment succeeds. | The same way, named `payments`, **Verify JWT** off. Needs the secrets `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET`. |

## Database at a glance

| Table | Holds |
|---|---|
| `businesses` | Each business: name, owner, mobile, how it joined (`signup` or `admin`), blocked, credits left. |
| `accounts` | Logins (username → business). |
| `devices` | Every phone that used the app, with last use. No limit. |
| `credit_log` | Every credit change: free, top-up, booking, refund, correction. Kept (with the business name) when a business is deleted. |
| `booking_credits` | Which booking used a credit (so it is charged once and refunded once). |
| `app_settings` | Your price per credit, packs, UPI ID, WhatsApp, free credits for new sign-ups, and whether online payment is on. |
| `cloud_records` | Cloud sync: one row per booking, staff member, payment, expense, stock item and stock move, plus the business settings. |
| `free_credit_phones` | Phones that were given free credits. Kept after Log out, so signing up again on the same phone gives no more. |
| Storage bucket `photos` | Booking documents, expense bill photos, logos and signatures. Private: one folder per business (its id), readable only by that business's logins. |
| `password_resets` | One-time codes for Forgot password (hashed, 10 minutes). |
| `payments` | Each online payment: business, credits, amount, Razorpay link and payment id, status (created, paid, expired…). Kept (with the business name) when a business is deleted. |
| `admins` | Who can use the admin panel. |
| `admin_log` | Every change made in the admin panel: which admin, when, which business and what changed (Activity tab). Passwords are never stored. |

| Function | Used by | Does |
|---|---|---|
| `app_info()` | App (no login needed) | Price, packs, where to pay, free credits. |
| `app_register(...)` | App, right after sign-up | Creates the business with the free credits. |
| `app_check(...)` | App, on open and every few hours | Login still valid, business not blocked, credits left; records the phone. |
| `app_use_credit(...)` | App, when a new booking is saved | Uses 1 credit (once per booking). |
| `app_refund_credit(...)` | App, when a booking is deleted | Gives the credit back if the booking is less than 24 hours old. |
| `app_release(...)` | App, on log out | Removes the phone from the list. |
| `admin_add_credits(...)` | Admin function only | Adds or corrects credits. |
| `admin_business_stats()` | Admin function only | Bookings made, credits bought, last active and phones per business. |
| `credit_payment(...)` | Payments function only | Marks an online payment paid and adds its credits, exactly once. |
| `cloud_sync(...)` | App, in the background | Sends this phone's changes and returns the other phones' changes (newest wins). Phones of one business take turns, so none misses a change. Uses the server's clock (a phone's time can be at most 10 minutes ahead), and charges 1 credit for a new booking that arrives without having used one. |
| `app_payments()` | App, Buy credits | The business's paid online purchases, for receipts. |
| `reward_referrer(...)` | app_use_credit only | Gives the inviting business its referral credits on the invited business's first booking. |
| `admin_revenue()` | Admin function only | Online payments and credits sold per day (30 days) and per month (12 months). |
| `my_business_id()` | Storage rules | The logged-in business (none while blocked). The `photos` bucket rules allow only that business's folder. |
| `cloud_photo_count(...)` | admin_business_stats only | How many photos a business has in the cloud. |

## Auth settings (Supabase → Authentication)
- **Allow new users to sign up: on**, so businesses can sign up in the app.
- **Confirm email: off**. Logins are usernames (stored as `username@djkhata.app`), so no email is sent.
- **Minimum password length: 8**.

The full set-up guide is in [`../docs/SAAS-SETUP.md`](../docs/SAAS-SETUP.md).
