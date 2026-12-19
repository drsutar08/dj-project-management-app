// @ts-nocheck
// DJ Khata admin Edge Function.
// The admin panel (admin/index.html) calls this with the admin's login. It checks the caller is listed in
// public.admins, then manages businesses, logins and phones with the service key, which never leaves the server.
//
// Deploy: Supabase Dashboard → Edge Functions → Deploy a new function → name it "admin" → paste this whole
// file into its index.ts (it is plain JavaScript, which is also valid TypeScript) → Deploy.
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided to Edge Functions by Supabase automatically.
//
// Kept as .js in this repo so the Expo app build doesn't treat the project as TypeScript.

// Logins are usernames. Supabase needs an email, so each username becomes username@<LOGIN_DOMAIN>.
// No emails are ever sent to these addresses. Keep this the same as LOGIN_DOMAIN in src/saas.js.
export const LOGIN_DOMAIN = 'djkhata.app';
const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,39}$/;
const MIN_PASSWORD = 8;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
class Problem extends Error { constructor(status, message) { super(message); this.status = status; } }

export const normUsername = (u) => String(u || '').trim().toLowerCase();
export const loginEmail = (u) => normUsername(u) + '@' + LOGIN_DOMAIN;

function checkUsername(u) {
  if (!USERNAME_RE.test(u)) throw new Problem(400, 'Username must be 3–40 letters or numbers (dots, dashes and underscores are allowed), starting with a letter or number.');
}
function checkPassword(p) {
  if (typeof p !== 'string' || p.length < MIN_PASSWORD) throw new Problem(400, 'Password must be at least ' + MIN_PASSWORD + ' characters.');
}
function checkCredits(n, allowNegative) {
  const v = Number(n);
  if (!Number.isInteger(v) || v === 0 || Math.abs(v) > 100000 || (!allowNegative && v < 0)) throw new Problem(400, allowNegative ? 'Credits must be a whole number (use a minus sign to take credits away), not 0.' : 'Credits must be a whole number above 0.');
  return v;
}
// Credit history and online payments: the list sends the newest FIRST of each (one extra tells the page there are more),
// then "Show more" asks for PAGE at a time.
const FIRST = 10, PAGE = 50;
const CREDIT_COLS = 'id,change,balance,reason,note,created_at';
const PAY_COLS = 'id,credits,amount_paise,status,razorpay_payment_id,created_at,paid_at';
const clean = (v, max = 200) => (v == null ? null : String(v).trim().slice(0, max) || null);

export async function handle(req, env, fetchFn = fetch) {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { error: 'Use POST.' });
  if (!env.url || !env.key) return reply(500, { error: 'The function is missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.' });

  // Requests made with the service key. New-style secret keys (sb_secret_…) go only in the apikey header.
  const svcHeaders = (extra = {}) => ({
    apikey: env.key,
    ...(String(env.key).startsWith('sb_') ? {} : { Authorization: 'Bearer ' + env.key }),
    'Content-Type': 'application/json',
    ...extra,
  });
  const call = async (path, { method = 'GET', body, headers } = {}) => {
    const res = await fetchFn(env.url + path, { method, headers: svcHeaders(headers), body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
    if (!res.ok) {
      const msg = (data && (data.msg || data.message || data.error_description || data.error)) || 'HTTP ' + res.status;
      throw new Problem(res.status >= 500 ? 502 : 400, String(msg));
    }
    return data;
  };
  const rest = (path, opts) => call('/rest/v1/' + path, opts);
  const authAdmin = (path, opts) => call('/auth/v1/admin/' + path, opts);

  try {
    // 1. Who is calling? Their login token is checked by Supabase Auth.
    const token = String(req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    if (!token) throw new Problem(401, 'Please log in.');
    const who = await fetchFn(env.url + '/auth/v1/user', { headers: { apikey: env.key, Authorization: 'Bearer ' + token } });
    if (!who.ok) throw new Problem(401, 'Your login has expired. Please log in again.');
    const me = await who.json();
    // 2. Only admins may continue.
    const isAdmin = await rest('admins?select=user_id&user_id=eq.' + encodeURIComponent(me.id));
    if (!Array.isArray(isAdmin) || !isAdmin.length) throw new Problem(403, 'This login is not an admin.');

    const body = await req.json().catch(() => ({}));
    const a = body.action;

    // Admin activity (Activity tab): one row per change, with who made it. Passwords are never written here.
    // Recording never makes the action itself fail, for example before schema.sql has added the table.
    const record = (action, businessId, businessName, detail) => rest('admin_log', {
      method: 'POST',
      body: { admin_id: me.id, admin_email: me.email || null, action, business_id: businessId || null, business_name: businessName || null, detail: detail ? String(detail).slice(0, 500) : null },
    }).catch(() => {});
    const nameOf = async (id) => (((await rest('businesses?select=name&id=eq.' + encodeURIComponent(id)).catch(() => [])) || [])[0] || {}).name || null;
    const loginOf = async (userId) => ((await rest('accounts?select=username,business_id,businesses(name)&user_id=eq.' + encodeURIComponent(userId)).catch(() => [])) || [])[0] || null;

    // A small marker that changes when a business joins or is deleted, credits change, a payment starts, settings
    // are saved or another admin changes something. The panel checks it every 2 minutes and reloads only when it changed.
    const stampNow = async () => {
      const [biz, log, pay, set, act] = await Promise.all([
        rest('businesses?select=id'),
        rest('credit_log?select=id&order=id.desc&limit=1'),
        rest('payments?select=id,status&order=created_at.desc&limit=1'),
        rest('app_settings?id=eq.1&select=updated_at'),
        rest('admin_log?select=id&order=id.desc&limit=1').catch(() => []),
      ]);
      return [biz.length, (log[0] || {}).id, (pay[0] || {}).id, (pay[0] || {}).status, (set[0] || {}).updated_at, (act[0] || {}).id].join('|');
    };

    // The Activity tab: newest first, PAGE at a time; optionally only one business.
    if (a === 'activity') {
      const offset = Math.max(0, Math.floor(Number(body.offset) || 0));
      let rows;
      try {
        rows = await rest('admin_log?select=id,admin_email,action,business_id,business_name,detail,created_at' +
          (body.business_id ? '&business_id=eq.' + encodeURIComponent(body.business_id) : '') +
          '&order=id.desc&offset=' + offset + '&limit=' + (PAGE + 1));
      } catch (e) {
        if (/admin_log|relation|schema cache/i.test(e.message)) throw new Problem(400, 'Run the updated schema.sql in Supabase to start recording admin activity.');
        throw e;
      }
      return reply(200, { rows: rows.slice(0, PAGE), more: rows.length > PAGE });
    }

    if (a === 'ping') return reply(200, { stamp: await stampNow() });

    if (a === 'list') {
      const stamp = await stampNow(); // before reading, so a change made during the read shows up at the next check
      const rows = await rest('businesses?select=*,accounts(user_id,username,created_at),devices(id,device_id,device_name,first_seen,last_seen),credit_log(' + CREDIT_COLS + '),payments(' + PAY_COLS + ')&order=created_at.desc&credit_log.order=created_at.desc,id.desc&credit_log.limit=' + (FIRST + 1) + '&payments.order=created_at.desc,id.desc&payments.limit=' + (FIRST + 1));
      const stats = await rest('rpc/admin_business_stats', { method: 'POST', body: {} });
      const settings = await rest('app_settings?id=eq.1&select=*');
      const rz = env.rzp || {};
      const razorpay = { keys: !!(rz.id && rz.secret), mode: rz.id ? (String(rz.id).startsWith('rzp_live_') ? 'live' : 'test') : null, webhook: !!rz.webhook };
      const revenue = await rest('rpc/admin_revenue', { method: 'POST', body: {} });
      return reply(200, { businesses: rows, stats: stats || [], settings: (settings && settings[0]) || {}, razorpay, revenue, stamp });
    }

    // Older credit history or online payments of one business, for "Show more" (the list sends only the newest).
    if (a === 'history') {
      if (!body.id) throw new Problem(400, 'Missing business.');
      const table = body.kind === 'payments' ? 'payments' : 'credit_log';
      const offset = Math.max(0, Math.floor(Number(body.offset) || 0));
      const rows = await rest(table + '?select=' + (table === 'payments' ? PAY_COLS : CREDIT_COLS) + '&business_id=eq.' + encodeURIComponent(body.id) +
        '&order=created_at.desc,id.desc&offset=' + offset + '&limit=' + (PAGE + 1));
      return reply(200, { rows: rows.slice(0, PAGE), more: rows.length > PAGE });
    }

    if (a === 'save_settings') {
      const current = ((await rest('app_settings?id=eq.1&select=*')) || [])[0] || {};
      const patch = { updated_at: new Date().toISOString() };
      if ('free_credits' in body) { const v = Number(body.free_credits); if (!Number.isInteger(v) || v < 0 || v > 1000) throw new Problem(400, 'Free credits must be a whole number from 0 to 1000.'); patch.free_credits = v; }
      if ('price_per_credit' in body) { const v = Number(body.price_per_credit); if (!(v >= 0) || v > 100000) throw new Problem(400, 'Enter the price for 1 credit in rupees.'); patch.price_per_credit = Math.round(v * 100) / 100; }
      if ('packs' in body) {
        const list = String(body.packs).split(/[,\s]+/).filter(Boolean).map(Number);
        if (!list.length || list.length > 8 || list.some((v) => !Number.isInteger(v) || v < 1 || v > 10000)) throw new Problem(400, 'Packs must be up to 8 whole numbers, like 10, 25, 50, 100.');
        patch.packs = [...new Set(list)].sort((x, y) => x - y);
      }
      if ('upi_id' in body) { const v = clean(body.upi_id, 120); if (v && !/^[a-z0-9._-]{1,256}@[a-z][a-z0-9.-]{1,64}$/i.test(v)) throw new Problem(400, 'UPI ID should look like name@bank.'); patch.upi_id = v; }
      if ('payee_name' in body) patch.payee_name = clean(body.payee_name, 120);
      if ('whatsapp' in body) patch.whatsapp = clean(body.whatsapp, 30);
      if ('note' in body) patch.note = clean(body.note, 300);
      if ('online_payments' in body) {
        const rz = env.rzp || {};
        if (body.online_payments && !(rz.id && rz.secret)) throw new Problem(400, 'Add the Razorpay keys as Edge Function secrets first (RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET).');
        patch.online_payments = !!body.online_payments;
      }
      const int = (k, lo, hi, msg) => { if (k in body) { const v = Number(body[k]); if (!Number.isInteger(v) || v < lo || v > hi) throw new Problem(400, msg); patch[k] = v; } };
      int('referral_credits', 0, 1000, 'Referral credits must be a whole number from 0 to 1000.');
      int('referral_monthly_cap', 0, 1000, 'The referral limit must be a whole number from 0 to 1000 (0 = no limit).');
      int('min_version_code', 0, 100000, 'Version numbers must be whole numbers.');
      int('latest_version_code', 0, 100000, 'Version numbers must be whole numbers.');
      if ('update_url' in body) { const v = clean(body.update_url, 300); if (v && !/^https:\/\//.test(v)) throw new Problem(400, 'The update link must start with https://'); patch.update_url = v; }
      if ('update_note' in body) patch.update_note = clean(body.update_note, 300);
      if ('announcement' in body) {
        const v = clean(body.announcement, 500);
        if (v !== (current.announcement || null)) { patch.announcement = v; patch.announcement_id = (Number(current.announcement_id) || 0) + 1; }
      }
      for (const k of ['terms_url', 'privacy_url']) if (k in body) { const v = clean(body[k], 300); if (v && !/^https:\/\//.test(v)) throw new Problem(400, 'Links must start with https://'); patch[k] = v; }
      if ('seller_name' in body) patch.seller_name = clean(body.seller_name, 120);
      if ('seller_address' in body) patch.seller_address = clean(body.seller_address, 300);
      if ('seller_gstin' in body) { const v = clean(body.seller_gstin, 15); if (v && !/^[0-9]{2}[A-Z0-9]{13}$/.test(v.toUpperCase())) throw new Problem(400, 'A GSTIN has 15 letters and numbers, like 21ABCDE1234F1Z5.'); patch.seller_gstin = v ? v.toUpperCase() : null; }
      if ('gst_percent' in body) { const v = Number(body.gst_percent); if (!(v >= 0 && v <= 28)) throw new Problem(400, 'GST must be between 0 and 28 percent.'); patch.gst_percent = v; }
      await rest('app_settings?id=eq.1', { method: 'PATCH', body: patch });
      // Only what actually changed; short values show old → new, long texts just their name.
      const same = (x, y) => JSON.stringify(x == null ? null : x) === JSON.stringify(y == null ? null : y) || (x != null && y != null && Number(x) === Number(y));
      const changed = Object.keys(patch).filter((k) => k !== 'updated_at' && k !== 'announcement_id' && !same(patch[k], current[k])).map((k) => {
        const label = k.replace(/_/g, ' ');
        const short = (v) => v == null || v === '' ? '—' : Array.isArray(v) ? v.join(', ') : String(v);
        return ['announcement', 'note', 'update_note', 'seller_address'].includes(k) ? label : label + ' ' + short(current[k]) + ' → ' + short(patch[k]);
      });
      if (changed.length) await record('save_settings', null, null, changed.join(' · '));
      return reply(200, { ok: true });
    }

    if (a === 'create_business') {
      const name = clean(body.name, 120);
      if (!name) throw new Problem(400, 'Enter the business name.');
      const username = normUsername(body.username);
      checkUsername(username);
      checkPassword(body.password);
      const free = body.free_credits == null || body.free_credits === '' ? 0 : Number(body.free_credits);
      if (!Number.isInteger(free) || free < 0 || free > 1000) throw new Problem(400, 'Free bookings must be a whole number from 0 to 1000.');
      const taken = await rest('accounts?select=user_id&username=eq.' + encodeURIComponent(username));
      if (taken.length) throw new Problem(400, 'The username “' + username + '” is already used. Choose another.');
      const [biz] = await rest('businesses', {
        method: 'POST', headers: { Prefer: 'return=representation' },
        body: { name, owner_name: clean(body.owner_name, 120), phone: clean(body.phone, 60), notes: clean(body.notes, 1000), source: 'admin' },
      });
      try {
        // Credits first: if the login then fails, deleting the business removes everything it created.
        if (free > 0) await rest('rpc/admin_add_credits', { method: 'POST', body: { p_business_id: biz.id, p_change: free, p_reason: 'free', p_note: 'Free bookings to start' } });
        await addLogin(biz.id, username, body.password);
      } catch (e) {
        await rest('businesses?id=eq.' + biz.id, { method: 'DELETE' }).catch(() => {});
        throw e;
      }
      await record('create_business', biz.id, name, 'Login ' + username + (free > 0 ? ' · ' + free + ' free credits' : ''));
      return reply(200, { ok: true, business_id: biz.id });
    }

    if (a === 'update_business') {
      if (!body.id) throw new Problem(400, 'Missing business.');
      const patch = {};
      if ('name' in body) { patch.name = clean(body.name, 120); if (!patch.name) throw new Problem(400, 'Enter the business name.'); }
      if ('owner_name' in body) patch.owner_name = clean(body.owner_name, 120);
      if ('phone' in body) patch.phone = clean(body.phone, 60);
      if ('notes' in body) patch.notes = clean(body.notes, 1000);
      if ('blocked' in body) patch.blocked = !!body.blocked;
      if (!Object.keys(patch).length) throw new Problem(400, 'Nothing to change.');
      const before = ((await rest('businesses?select=name,owner_name,phone,notes,blocked&id=eq.' + encodeURIComponent(body.id))) || [])[0];
      if (!before) throw new Problem(404, 'Business not found.');
      const rows = await rest('businesses?id=eq.' + encodeURIComponent(body.id), { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: patch });
      if (!rows.length) throw new Problem(404, 'Business not found.');
      if ('blocked' in patch && patch.blocked !== before.blocked) await record(patch.blocked ? 'block' : 'unblock', body.id, rows[0].name, null);
      const edits = ['name', 'owner_name', 'phone', 'notes'].filter((k) => k in patch && (patch[k] || null) !== (before[k] || null))
        .map((k) => (k === 'notes' ? 'notes' : k.replace('_', ' ') + ' ' + (before[k] || '—') + ' → ' + (patch[k] || '—')));
      if (edits.length) await record('edit_business', body.id, rows[0].name, edits.join(' · '));
      return reply(200, { ok: true });
    }

    if (a === 'add_credits') {
      if (!body.id) throw new Problem(400, 'Missing business.');
      const reason = body.reason === 'adjust' ? 'adjust' : body.reason === 'free' ? 'free' : 'topup';
      const change = checkCredits(body.amount, reason === 'adjust');
      const r = await rest('rpc/admin_add_credits', { method: 'POST', body: { p_business_id: body.id, p_change: change, p_reason: reason, p_note: clean(body.note, 300) } });
      await record(reason === 'adjust' ? 'correct_credits' : 'add_credits', body.id, await nameOf(body.id),
        (change > 0 ? '+' : '') + change + ' credits' + (r && r.credits != null ? ' → ' + r.credits + ' left' : '') + (clean(body.note, 300) ? ' · ' + clean(body.note, 300) : ''));
      return reply(200, { ok: true, credits: r && r.credits });
    }

    if (a === 'add_login') {
      if (!body.business_id) throw new Problem(400, 'Missing business.');
      const username = normUsername(body.username);
      checkUsername(username);
      checkPassword(body.password);
      const taken = await rest('accounts?select=user_id&username=eq.' + encodeURIComponent(username));
      if (taken.length) throw new Problem(400, 'The username “' + username + '” is already used. Choose another.');
      await addLogin(body.business_id, username, body.password);
      await record('add_login', body.business_id, await nameOf(body.business_id), username);
      return reply(200, { ok: true });
    }

    // Change a login's username. The login stays the same Supabase user, so phones already logged in keep working
    // (the app picks up the new name at its next check); the password is not changed.
    if (a === 'rename_login') {
      if (!body.user_id) throw new Problem(400, 'Missing login.');
      const username = normUsername(body.username);
      checkUsername(username);
      const acc = (await rest('accounts?select=user_id,username,business_id,businesses(name)&user_id=eq.' + encodeURIComponent(body.user_id)))[0];
      if (!acc) throw new Problem(404, 'Login not found.');
      if (acc.username === username) throw new Problem(400, 'That is already the username.');
      const taken = await rest('accounts?select=user_id&username=eq.' + encodeURIComponent(username));
      if (taken.length) throw new Problem(400, 'The username “' + username + '” is already used. Choose another.');
      const user = 'users/' + encodeURIComponent(acc.user_id);
      try {
        await authAdmin(user, { method: 'PUT', body: { email: loginEmail(username), email_confirm: true, user_metadata: { username } } });
      } catch (e) {
        if (/already|registered|exists/i.test(e.message)) throw new Problem(400, 'The username “' + username + '” is already used. Choose another.');
        throw e;
      }
      try {
        await rest('accounts?user_id=eq.' + encodeURIComponent(acc.user_id), { method: 'PATCH', body: { username } });
      } catch (e) {
        // Put the login back to the old name, so login and username never disagree.
        await authAdmin(user, { method: 'PUT', body: { email: loginEmail(acc.username), email_confirm: true, user_metadata: { username: acc.username } } }).catch(() => {});
        throw e;
      }
      // A "Forgot password" code asked for under the old name can't be used any more.
      await rest('password_resets?username=eq.' + encodeURIComponent(acc.username), { method: 'DELETE' }).catch(() => {});
      await record('rename_login', acc.business_id, (acc.businesses || {}).name, acc.username + ' → ' + username);
      return reply(200, { ok: true, username });
    }

    if (a === 'reset_password') {
      if (!body.user_id) throw new Problem(400, 'Missing login.');
      checkPassword(body.password);
      await authAdmin('users/' + encodeURIComponent(body.user_id), { method: 'PUT', body: { password: body.password } });
      const l = await loginOf(body.user_id);
      await record('reset_password', l && l.business_id, l && (l.businesses || {}).name, l ? l.username : null); // never the password
      return reply(200, { ok: true });
    }

    if (a === 'delete_login') {
      if (!body.user_id) throw new Problem(400, 'Missing login.');
      const l = await loginOf(body.user_id); // read before the delete removes it
      await authAdmin('users/' + encodeURIComponent(body.user_id), { method: 'DELETE' });
      await record('delete_login', l && l.business_id, l && (l.businesses || {}).name, l ? l.username : null);
      return reply(200, { ok: true });
    }

    if (a === 'remove_device') {
      if (!body.id) throw new Problem(400, 'Missing phone.');
      const d = ((await rest('devices?select=device_name,business_id,businesses(name)&id=eq.' + encodeURIComponent(body.id)).catch(() => [])) || [])[0];
      await rest('devices?id=eq.' + encodeURIComponent(body.id), { method: 'DELETE' });
      if (d) await record('remove_device', d.business_id, (d.businesses || {}).name, d.device_name || 'Phone');
      return reply(200, { ok: true });
    }

    if (a === 'delete_business') {
      if (!body.id) throw new Problem(400, 'Missing business.');
      const id = encodeURIComponent(body.id);
      // Block first, so a delete that stops halfway leaves a blocked business (no one can use it) that can be deleted again,
      // never a working business with some of its logins gone.
      const found = await rest('businesses?id=eq.' + id, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: { blocked: true } });
      if (!found.length) throw new Problem(404, 'Business not found.');
      const logins = await rest('accounts?select=user_id&business_id=eq.' + id);
      try {
        for (const l of logins) {
          // A login that is already gone (from an earlier try) is fine.
          await authAdmin('users/' + encodeURIComponent(l.user_id), { method: 'DELETE' }).catch((e) => { if (!/not.?found|404/i.test(e.message)) throw e; });
        }
        await rest('businesses?id=eq.' + id, { method: 'DELETE' });
      } catch (e) {
        throw new Problem(502, 'The delete stopped halfway (' + e.message + '). The business is blocked, so it can’t be used. Press Delete business again to finish.');
      }
      await record('delete_business', null, found[0].name, logins.length + ' login' + (logins.length === 1 ? '' : 's') + ' removed');
      return reply(200, { ok: true });
    }

    throw new Problem(400, 'Unknown action.');
  } catch (e) {
    const status = e instanceof Problem ? e.status : 500;
    return reply(status, { error: e instanceof Problem ? e.message : 'Something went wrong on the server. Try again.' });
  }

  // Creates the Supabase user for a username and links it to the business.
  async function addLogin(businessId, username, password) {
    let user;
    try {
      user = await authAdmin('users', { method: 'POST', body: { email: loginEmail(username), password, email_confirm: true, user_metadata: { username } } });
    } catch (e) {
      if (/already|registered|exists/i.test(e.message)) throw new Problem(400, 'The username “' + username + '” is already used. Choose another.');
      throw e;
    }
    try {
      await rest('accounts', { method: 'POST', body: { user_id: user.id, business_id: businessId, username } });
    } catch (e) {
      await authAdmin('users/' + user.id, { method: 'DELETE' }).catch(() => {});
      throw e;
    }
  }
}

// Supabase runs this file with Deno.
const D = globalThis.Deno;
if (D && D.serve) {
  // Supabase gives every function the service key. Newer projects can also add a secret named SUPABASE_SECRET_KEY.
  const key = D.env.get('SUPABASE_SERVICE_ROLE_KEY') || D.env.get('SUPABASE_SECRET_KEY');
  const rzp = { id: D.env.get('RAZORPAY_KEY_ID'), secret: D.env.get('RAZORPAY_KEY_SECRET'), webhook: D.env.get('RAZORPAY_WEBHOOK_SECRET') };
  D.serve((req) => handle(req, { url: D.env.get('SUPABASE_URL'), key, rzp }));
}
