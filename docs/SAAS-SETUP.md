# DJ Khata: sign-up, booking credits and the admin panel

Anyone can download DJ Khata, sign up and start with free booking credits (5 by default). Each new booking
uses 1 credit. When credits run out, the app shows **Buy credits**: the business pays you by UPI, sends the
screenshot on WhatsApp, and you add the credits in the admin panel. One business can use any number of phones.

Business data (bookings, staff, payments) stays on the business's phones, as before. The server only knows
each business's name, owner, mobile, logins, phones and credits.

| Part | File | Where it runs |
|---|---|---|
| Database tables and functions | `supabase/schema.sql` | Your Supabase project |
| Admin server function | `supabase/functions/admin/index.js` | Your Supabase project (Edge Function `admin`) |
| Admin panel | `admin/index.html` | Your browser (only admins can log in) |
| App sign-up, login and credits | `src/saas.js`, `src/saasConfig.js`, `src/screens/BuyCreditsScreen.js` | Every business's phone |

See [`supabase/README.md`](../supabase/README.md) for what each table and function does.

## One-time set-up (already done for project `kwtgwvepdeupbqdljjog`)
1. **Supabase project** created (region Mumbai recommended).
2. **Tables and functions**: SQL Editor → paste `supabase/schema.sql` → Run (safe to run again after changes).
3. **Auth settings** (Authentication → Sign In / Providers): **Allow new users to sign up: on**,
   **Confirm email: off**, minimum password length **8**.
4. **Admin function**: Edge Functions → `admin` → paste `supabase/functions/admin/index.js` into `index.ts` →
   Deploy, with **Verify JWT off** (the function checks the admin login itself).
5. **Your admin login**: Authentication → Users → Add user (your email, a strong password, Auto Confirm), then in
   SQL Editor:
   ```sql
   insert into public.admins (user_id) select id from auth.users where email = 'your-email@example.com';
   ```
6. **Project URL and publishable key** are in `src/saasConfig.js` and `admin/index.html`. They are public by design.
   **Never** put the secret / service_role key in the app or the admin page.

## Before the first build: set your price and payment details
Open `admin/index.html` (double-click it), log in, and press **Price & payment**:
- **Free credits for new sign-ups** (5)
- **Price for 1 credit** in ₹, and the **packs** (for example 10, 25, 50, 100)
- **Your UPI ID** and the name shown in the UPI app: businesses pay you here
- **Your WhatsApp number**: businesses send the payment screenshot here
- A **note** for the Buy credits screen, like "Credits are added within 2 hours, 9 am to 9 pm."

## Online payment with Razorpay (credits added automatically)

With this on, the Buy credits screen shows **Pay ₹… now**. The business pays by UPI (GPay, PhonePe, Paytm), card or
net banking on Razorpay's page, and the credits are added as soon as the payment succeeds. Paying your UPI ID and
sending a screenshot stays below it as a backup (when your UPI ID is saved).

1. **Razorpay account**: sign up at [razorpay.com](https://razorpay.com) and finish KYC (PAN, bank account).
   Until then, use **Test mode** (no real money).
2. **API keys**: Razorpay Dashboard → Account & Settings → **API Keys** → Generate. You get a Key ID
   (`rzp_test_…` in test mode, `rzp_live_…` in live mode) and a Key Secret.
3. **Webhook** (recommended): Razorpay Dashboard → Account & Settings → **Webhooks** → Add new webhook:
   - URL: `https://kwtgwvepdeupbqdljjog.supabase.co/functions/v1/payments/webhook`
   - Secret: make up a long random text and keep it
   - Event: **payment_link.paid**

   Without the webhook it still works: the app asks Razorpay while the business waits on the Buy credits screen.
4. **Secrets**: Supabase → Edge Functions → **Secrets** → add `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` and
   `RAZORPAY_WEBHOOK_SECRET` (the secret from step 3). Never put these in the app or the admin page.
5. **Switch it on**: admin panel → **Price & payment** → tick **Let businesses pay online** → Save. The page shows
   whether the keys are in test or live mode and whether the webhook secret is set.
6. **Going live**: after KYC, generate **live** keys and a live-mode webhook in Razorpay, replace the three secrets in
   Supabase with the live ones, and check that Price & payment says **live (real money)**.

Every online payment shows in the business's details (amount, credits, status, Razorpay payment id) and in its credit
history as "Paid online ₹… · pay_…". A payment adds its credits only once, whichever of the webhook or the app's check
notices it first, and the amount always comes from your price, never from the phone.

## Everyday use (admin panel)

| You want to… | Do this |
|---|---|
| See sign-ups | The top shows total sign-ups, new today, this week, this month, active in the last 7 days, out of credits, blocked, credits sold, bookings made and phones. The chart shows sign-ups per day for 30 days. |
| Look at one business | Each card shows how it joined (signed up in the app, or added by you), owner, mobile, username, join date and time, bookings made, credits bought, free credits, bookings deleted within 24 hours, phones and last active, plus the last 10 credit changes. |
| Sell credits | Online payments add credits by themselves. For a UPI screenshot: **+ Add credits** (10 / 25 / 50 / 100 or any number) with a note like "₹250 UPI 1 Dec"; they tap **Check for new credits** in the app. |
| Fix a mistake | **Correct**: a minus number takes credits away. Every change is listed. |
| Stop a business | **Block**. Their phones stop the next time the app opens, or within 6 hours. **Unblock** to undo. |
| Owner forgot the password | **Reset password** → send the new details. |
| Add a business yourself | **+ New business** with its username, password and free credits → send the login details shown. |
| Find someone | Search by business, owner, mobile or username; sort by newest, last active, fewest credits or most bookings. |

## How it behaves on the phone
- **Sign up**: business name, your name, mobile, username and password. They go straight in with the free
  credits, and Business details starts filled in with the business name and mobile.
- **Free credits once per phone**: a phone that already used DJ Khata for another business gets no free credits
  again, even after logging out or (from 1.0.5, on Android) reinstalling the app. This stops people signing up over
  and over for free bookings.
- **Credits**: each new booking uses 1 credit; editing is free. Home shows a reminder at 3 or fewer. At 0, saving
  a new booking opens **Buy credits** (packs, price, UPI QR, WhatsApp button, Check for new credits).
- **Deleting a booking** within 24 hours gives the credit back.
- **Checked by the server too**: a new booking that reaches the cloud without having used a credit (for example
  from a changed copy of the app) is charged then. Its credit history line says "Charged by cloud sync".
- **Phone clocks**: each phone corrects its clock with the server's time when it syncs, so a phone with a wrong
  date can't make its changes win over newer ones.
- **Phones**: no limit. Every phone is listed in the admin panel.
- **No internet**: the app keeps working for up to 7 days. Up to 3 new bookings can be saved offline if credits are
  left; they use credits when the phone is back online.
- **Log out** (Business details → bottom of the page) keeps the bookings on the phone.
- **Cloud sync**: bookings, staff, payments, expenses, stock and business settings are saved to the business's
  space on the server (table `cloud_records`). Every phone logged in to the same business sees the same data, and a
  new phone gets everything after logging in. The newest change to a record wins. Business details → Cloud sync
  shows when it last synced.
- **Photos in the cloud**: booking documents, expense bill photos, the logo and the signature are copied to the
  business's private folder in Supabase Storage (bucket `photos`) and downloaded by its other phones. Only that
  business's logins can open them. Deleting a document deletes its cloud copy. A photo is about 100–300 KB, so the
  free plan's 1 GB holds a few thousand; the admin panel shows "Photos in cloud" for each business.
- **Invite & earn**: a business's referral code is its username. A new business that signs up with it gets the
  referral credits as extra free bookings (only on a new phone), and the inviter gets the same number when the new
  business makes its first booking. Set the number, or 0 to stop it, in the admin panel → Settings. A business can
  earn at most 5 referral rewards in 30 days (change it, or 0 for no limit, under "Most rewards per business in 30
  days"), so fake accounts can't farm credits.
- **Forgot password**: login screen → Forgot password? → a 6-digit code by SMS to the business's mobile (works for
  10 minutes; 5 codes a day, 5 tries a code). Until SMS is set up (below), it offers to WhatsApp you instead.
- **Receipts**: after paying online, Buy credits → Your purchases → Receipt makes a PDF. With your GSTIN and GST %
  (admin panel → Settings → Credit receipts) it is a tax invoice; the business's own GSTIN (Business profile) is
  printed as the buyer.
- **Languages**: English, Hindi and Odia (Business details → Appearance). Bills and receipts stay in English.
- **Updates and announcements**: admin panel → Settings. Phones older than the "latest version" see a "new version
  is ready" banner with your link; phones older than the "minimum version" must update first. An announcement shows
  on every Home screen until it is closed.

## Forgot password by SMS (optional)
1. Create an account at [msg91.com](https://msg91.com) and complete DLT registration for SMS in India (MSG91
   guides you; it needs your PAN and a business or individual sender ID).
2. Create an **OTP template** whose text contains `##OTP##`, for example
   "##OTP## is your DJ Khata code. It works for 10 minutes." Note its **template ID**.
3. Supabase → Edge Functions → Secrets → add `MSG91_AUTHKEY` (MSG91 → API → Auth key) and `MSG91_TEMPLATE_ID`.
4. Try it: app → Log in → Forgot password? The code arrives by SMS. Each SMS costs a few paise.

## Admin panel and policy pages online (optional)
The `admin` folder holds the admin panel (`index.html`), the **Privacy policy** (`privacy.html`) and the
**Terms of use** (`terms.html`). Fill in the **[placeholders]** in both pages (your name, address, email, WhatsApp,
city), then:
1. Go to [app.netlify.com/drop](https://app.netlify.com/drop) and drag the whole `admin` folder onto the page.
2. Netlify gives you an address like `https://dj-khata-abc.netlify.app`. Rename it in Site settings if you like.
3. Admin panel → Settings → Terms & privacy: paste `https://…/terms.html` and `https://…/privacy.html`. The app then
   shows them under sign-up. The Play Store and Razorpay also ask for the privacy policy link.
The admin page itself is safe online: only logins listed as admins can see anything.

## Revenue and exports (admin panel)
- **Revenue** tab: online payments this month, last 30 days and all time, a chart of payments per day, and a
  table of the last 12 months (online payments, credits sold, sign-ups).
- **Export to Excel** (Businesses tab) downloads every business with owner, mobile, username, join date, status,
  credits, bookings, credits bought, phones and last active as a CSV that opens in Excel.

## Moving to the new app ID
From 1.0.4 the Android app is `com.djkhata.app` (it was `com.regalmusic.manager`). Phones install it as a new app,
so the old one stays until you uninstall it. To move a phone's data: in the **old** app, Business details → Backup →
Save backup file; in the **new** app, log in, then Backup & restore → Restore from backup file. Cloud sync then sends
everything up, and every other phone of that business gets it.

## Costs
The Supabase **free plan** covers this (50,000 users). Free projects are **paused after 7 days with no use**; while
any phone opens the app at least once a week it stays active. With paying customers, the **Pro plan** (about $25 a
month) removes the pause and adds daily backups.
