// @ts-nocheck
// DJ Khata payments Edge Function (Razorpay). Credits are added automatically when a payment succeeds.
//
//   POST /functions/v1/payments            { action: "create", credits: 25 }   (the app, with the business's login)
//   POST /functions/v1/payments            { action: "status", payment_id }   (the app, while it waits)
//   POST /functions/v1/payments/webhook    Razorpay's "payment_link.paid" notification (signed)
//
// The amount always comes from your price in app_settings, never from the phone. Each payment adds its credits
// once (credit_payment in schema.sql), whether the webhook or the app's status check notices it first.
//
// Deploy: Supabase → Edge Functions → Deploy a new function → name it "payments" → paste this whole file into its
// index.ts → Deploy, with Verify JWT OFF (Razorpay's webhook has no Supabase login; the function checks logins and
// Razorpay's signature itself).
// Secrets (Supabase → Edge Functions → Secrets): RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET.

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
class Problem extends Error { constructor(status, message) { super(message); this.status = status; } }

const toHex = (buf) => Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
async function hmacHex(secret, text) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toHex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text)));
}
function sameText(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
const b64 = (s) => (typeof btoa === 'function' ? btoa(s) : Buffer.from(s).toString('base64'));
const rupees = (paise) => String(Math.round(paise) / 100).replace(/\.0+$/, '');

export async function handle(req, env, fetchFn = fetch) {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { error: 'Use POST.' });
  if (!env.url || !env.key) return reply(500, { error: 'The function is missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.' });
  const rzpApi = (env.rzpApi || 'https://api.razorpay.com').replace(/\/+$/, '');

  const svcHeaders = (extra = {}) => ({
    apikey: env.key,
    ...(String(env.key).startsWith('sb_') ? {} : { Authorization: 'Bearer ' + env.key }),
    'Content-Type': 'application/json',
    ...extra,
  });
  const rest = async (path, { method = 'GET', body, headers } = {}) => {
    const res = await fetchFn(env.url + '/rest/v1/' + path, { method, headers: svcHeaders(headers), body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
    if (!res.ok) throw new Problem(502, 'Database error: ' + ((data && (data.message || data.error)) || res.status));
    return data;
  };
  const razorpay = async (path, { method = 'GET', body } = {}) => {
    if (!env.rzpId || !env.rzpSecret) throw new Problem(400, 'Online payment is not set up yet. Pay by UPI below and send the screenshot.');
    const res = await fetchFn(rzpApi + path, {
      method,
      headers: { Authorization: 'Basic ' + b64(env.rzpId + ':' + env.rzpSecret), 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Problem(502, 'Razorpay: ' + ((data.error && data.error.description) || 'HTTP ' + res.status));
    return data;
  };
  const credit = (id, payId, amount) => rest('rpc/credit_payment', { method: 'POST', body: { p_id: id, p_razorpay_payment_id: payId || null, p_amount_paise: amount } });

  try {
    const path = new URL(req.url).pathname;

    // ---- Razorpay webhook ----
    if (/\/webhook\/?$/.test(path)) {
      if (!env.webhookSecret) throw new Problem(400, 'RAZORPAY_WEBHOOK_SECRET is not set.');
      const raw = await req.text();
      const sig = req.headers.get('x-razorpay-signature') || '';
      if (!sameText(await hmacHex(env.webhookSecret, raw), sig)) throw new Problem(401, 'Bad signature.');
      const ev = JSON.parse(raw || '{}');
      if (ev.event !== 'payment_link.paid') return reply(200, { ok: true, ignored: ev.event || null });
      const link = ev.payload && ev.payload.payment_link && ev.payload.payment_link.entity;
      const pay = ev.payload && ev.payload.payment && ev.payload.payment.entity;
      if (!link || !link.reference_id) return reply(200, { ok: true, ignored: 'no reference' });
      const r = await credit(link.reference_id, pay && pay.id, link.amount_paid || (pay && pay.amount));
      return reply(200, { ok: true, result: r });
    }

    // ---- The app: who is calling? ----
    const token = String(req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    if (!token) throw new Problem(401, 'Please log in.');
    const who = await fetchFn(env.url + '/auth/v1/user', { headers: { apikey: env.key, Authorization: 'Bearer ' + token } });
    if (!who.ok) throw new Problem(401, 'Your login has expired. Please log in again.');
    const me = await who.json();
    const acc = (await rest('accounts?select=business_id,username&user_id=eq.' + encodeURIComponent(me.id)))[0];
    if (!acc) throw new Problem(403, 'This login has no business yet.');
    const biz = (await rest('businesses?select=id,name,phone,blocked&id=eq.' + encodeURIComponent(acc.business_id)))[0];
    if (!biz) throw new Problem(403, 'Business not found.');
    const body = await req.json().catch(() => ({}));

    if (body.action === 'create') {
      if (biz.blocked) throw new Problem(403, 'This account is blocked. Contact the DJ Khata team.');
      const s = (await rest('app_settings?id=eq.1&select=*'))[0] || {};
      if (!s.online_payments || !env.rzpId || !env.rzpSecret) throw new Problem(400, 'Online payment is not switched on yet. Pay by UPI below and send the screenshot.');
      const credits = Number(body.credits);
      const packs = (s.packs || []).map(Number);
      if (!packs.includes(credits)) throw new Problem(400, 'Choose one of the packs.');
      const amount = Math.round(credits * Number(s.price_per_credit) * 100);
      if (!(amount >= 100)) throw new Problem(400, 'The price is not set. Ask the DJ Khata team.');
      const [row] = await rest('payments', { method: 'POST', headers: { Prefer: 'return=representation' }, body: { business_id: biz.id, user_id: me.id, credits, amount_paise: amount } });
      const digits = String(biz.phone || '').replace(/\D/g, '').slice(-10);
      let link;
      try {
        link = await razorpay('/v1/payment_links', {
          method: 'POST',
          body: {
            amount, currency: 'INR', accept_partial: false, reference_id: row.id,
            description: 'DJ Khata · ' + credits + ' booking credits',
            ...(digits.length === 10 ? { customer: { name: String(biz.name).slice(0, 50), contact: '+91' + digits } } : {}),
            notify: { sms: false, email: false }, reminder_enable: false,
            expire_by: Math.floor(Date.now() / 1000) + 30 * 60,
            notes: { payment: row.id, business: biz.id, credits: String(credits), username: acc.username },
          },
        });
      } catch (e) {
        await rest('payments?id=eq.' + row.id, { method: 'PATCH', body: { status: 'failed' } }).catch(() => {});
        throw e;
      }
      await rest('payments?id=eq.' + row.id, { method: 'PATCH', body: { link_id: link.id, short_url: link.short_url } });
      return reply(200, { ok: true, payment_id: row.id, url: link.short_url, credits, amount: rupees(amount) });
    }

    if (body.action === 'status') {
      const row = (await rest('payments?select=*&id=eq.' + encodeURIComponent(body.payment_id || '') + '&business_id=eq.' + biz.id))[0];
      if (!row) throw new Problem(404, 'Payment not found.');
      if (row.status === 'created' && row.link_id) {
        // Ask Razorpay directly, so credits arrive even if the webhook is slow or not set up.
        const link = await razorpay('/v1/payment_links/' + encodeURIComponent(row.link_id));
        if (link.status === 'paid') {
          const p = (link.payments || []).find((x) => x.status === 'captured') || (link.payments || [])[0] || {};
          const r = await credit(row.id, p.payment_id, link.amount_paid);
          if (r && r.ok) return reply(200, { status: 'paid', added: row.credits, credits: r.credits });
        } else if (link.status === 'expired' || link.status === 'cancelled') {
          await rest('payments?id=eq.' + row.id, { method: 'PATCH', body: { status: link.status } });
          return reply(200, { status: link.status });
        }
        return reply(200, { status: 'waiting' });
      }
      return reply(200, { status: row.status === 'created' ? 'waiting' : row.status, added: row.status === 'paid' ? row.credits : 0 });
    }

    throw new Problem(400, 'Unknown action.');
  } catch (e) {
    const status = e instanceof Problem ? e.status : 500;
    return reply(status, { error: e instanceof Problem ? e.message : 'Something went wrong on the server. Try again.' });
  }
}

// Supabase runs this file with Deno.
const D = globalThis.Deno;
if (D && D.serve) {
  const env = {
    url: D.env.get('SUPABASE_URL'),
    key: D.env.get('SUPABASE_SERVICE_ROLE_KEY') || D.env.get('SUPABASE_SECRET_KEY'),
    rzpId: D.env.get('RAZORPAY_KEY_ID'),
    rzpSecret: D.env.get('RAZORPAY_KEY_SECRET'),
    webhookSecret: D.env.get('RAZORPAY_WEBHOOK_SECRET'),
  };
  D.serve((req) => handle(req, env));
}
