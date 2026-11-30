// @ts-nocheck
// DJ Khata account Edge Function: "Forgot password" with a one-time code sent by SMS to the business's mobile.
//
//   POST /functions/v1/account  { action: "request", username }                    → sends a 6-digit code
//   POST /functions/v1/account  { action: "verify", username, code, password }     → sets the new password
//
// SMS goes through MSG91 (India). Until its secrets are set, "request" answers { reason: "no_sms" } and the app
// offers to message the DJ Khata team on WhatsApp instead.
// Secrets (Supabase → Edge Functions → Secrets): MSG91_AUTHKEY, MSG91_TEMPLATE_ID (an OTP template with ##OTP##).
// Deploy: Edge Functions → Deploy a new function → name it "account" → paste this file into index.ts → Deploy,
// with Verify JWT OFF (people who forgot their password are not logged in).

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
class Problem extends Error { constructor(status, message, reason) { super(message); this.status = status; this.reason = reason; } }

const LOGIN_DOMAIN = 'djkhata.app';
const CODE_MINUTES = 10;
const MAX_PER_DAY = 5;
const MAX_TRIES = 5;
const toHex = (buf) => Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
async function sha(text) { return toHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))); }
function sixDigits() { const a = new Uint32Array(1); crypto.getRandomValues(a); return String(100000 + (a[0] % 900000)); }

export async function handle(req, env, fetchFn = fetch) {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { error: 'Use POST.' });
  if (!env.url || !env.key) return reply(500, { error: 'The function is missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.' });
  const svc = (extra = {}) => ({ apikey: env.key, ...(String(env.key).startsWith('sb_') ? {} : { Authorization: 'Bearer ' + env.key }), 'Content-Type': 'application/json', ...extra });
  const call = async (path, { method = 'GET', body, headers } = {}) => {
    const res = await fetchFn(env.url + path, { method, headers: svc(headers), body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
    if (!res.ok) throw new Problem(502, 'Server error: ' + ((data && (data.msg || data.message)) || res.status));
    return data;
  };
  const rest = (p, o) => call('/rest/v1/' + p, o);

  try {
    const body = await req.json().catch(() => ({}));
    const username = String(body.username || '').trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]{2,39}$/.test(username)) throw new Problem(400, 'Enter your username.');
    const acc = (await rest('accounts?select=user_id,business_id&username=eq.' + encodeURIComponent(username)))[0];
    if (!acc) throw new Problem(404, 'No account with that username. Check the spelling.');
    const hashOf = (code) => sha(username + ':' + code + ':' + env.key);

    if (body.action === 'request') {
      const biz = (await rest('businesses?select=phone,blocked&id=eq.' + acc.business_id))[0] || {};
      if (biz.blocked) throw new Problem(403, 'This account is blocked. Contact the DJ Khata team.');
      const digits = String(biz.phone || '').replace(/\D/g, '').slice(-10);
      if (digits.length !== 10) throw new Problem(400, 'No mobile number is saved for this business. Contact the DJ Khata team.', 'no_phone');
      if (!env.smsKey || !env.smsTemplate) return reply(200, { ok: false, reason: 'no_sms' });
      const prev = (await rest('password_resets?select=*&username=eq.' + encodeURIComponent(username)))[0];
      const today = new Date().toISOString().slice(0, 10);
      if (prev && Date.now() - new Date(prev.created_at).getTime() < 60 * 1000) throw new Problem(429, 'A code was just sent. Wait a minute before asking again.');
      const sentToday = prev && prev.day === today ? prev.sent_today + 1 : 1;
      if (sentToday > MAX_PER_DAY) throw new Problem(429, 'Too many codes today. Try again tomorrow, or contact the DJ Khata team.');
      const code = sixDigits();
      const row = { username, code_hash: await hashOf(code), expires_at: new Date(Date.now() + CODE_MINUTES * 60000).toISOString(), attempts: 0, sent_today: sentToday, day: today, created_at: new Date().toISOString() };
      await rest('password_resets?on_conflict=username', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: row });
      const smsApi = (env.smsApi || 'https://control.msg91.com').replace(/\/+$/, '');
      const res = await fetchFn(smsApi + '/api/v5/otp?template_id=' + encodeURIComponent(env.smsTemplate) + '&mobile=91' + digits + '&otp=' + code, { method: 'POST', headers: { authkey: env.smsKey, 'Content-Type': 'application/json' }, body: '{}' });
      const out = await res.json().catch(() => ({}));
      if (!res.ok || out.type === 'error') throw new Problem(502, 'The SMS could not be sent. Try again in a minute.');
      return reply(200, { ok: true, masked: '******' + digits.slice(-4), minutes: CODE_MINUTES });
    }

    if (body.action === 'verify') {
      const code = String(body.code || '').replace(/\D/g, '');
      const password = String(body.password || '');
      if (password.length < 8) throw new Problem(400, 'The new password must be at least 8 characters.');
      const row = (await rest('password_resets?select=*&username=eq.' + encodeURIComponent(username)))[0];
      if (!row) throw new Problem(400, 'Ask for a code first.');
      if (new Date(row.expires_at).getTime() < Date.now()) throw new Problem(400, 'That code has expired. Ask for a new one.');
      if (row.attempts >= MAX_TRIES) throw new Problem(400, 'Too many wrong tries. Ask for a new code.');
      // Count this try before checking it, and only if nobody else counted one meanwhile, so many tries sent at
      // the same moment cannot get past the limit.
      const counted = await rest('password_resets?username=eq.' + encodeURIComponent(username) + '&attempts=eq.' + row.attempts + '&code_hash=eq.' + row.code_hash,
        { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: { attempts: row.attempts + 1 } });
      if (!Array.isArray(counted) || !counted.length) throw new Problem(409, 'Please try again.');
      if ((await hashOf(code)) !== row.code_hash) throw new Problem(400, 'Wrong code. Check the SMS and try again.');
      await call('/auth/v1/admin/users/' + encodeURIComponent(acc.user_id), { method: 'PUT', body: { password } });
      await rest('password_resets?username=eq.' + encodeURIComponent(username), { method: 'DELETE' });
      return reply(200, { ok: true });
    }

    throw new Problem(400, 'Unknown action.');
  } catch (e) {
    const status = e instanceof Problem ? e.status : 500;
    return reply(status, { error: e instanceof Problem ? e.message : 'Something went wrong on the server. Try again.', reason: e.reason });
  }
}

const D = globalThis.Deno;
if (D && D.serve) {
  const env = {
    url: D.env.get('SUPABASE_URL'),
    key: D.env.get('SUPABASE_SERVICE_ROLE_KEY') || D.env.get('SUPABASE_SECRET_KEY'),
    smsKey: D.env.get('MSG91_AUTHKEY'),
    smsTemplate: D.env.get('MSG91_TEMPLATE_ID'),
  };
  D.serve((req) => handle(req, env));
}
