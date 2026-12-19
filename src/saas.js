import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Image, Linking, Platform, Pressable, ScrollView, View } from 'react-native';
import appConfig from '../app.json';
import { useNavigation } from '@react-navigation/native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import * as Application from 'expo-application';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useStore } from './store';
import { useTheme } from './theme';
import { Btn, Card, ConfirmBtn, Field, Icon, T, toast } from './components/ui';
import { SAAS_ANON_KEY, SAAS_URL } from './saasConfig';

// ---------- DJ Khata logins (SaaS licence control) ----------
// The DJ Khata owner creates each business and its login in the admin panel (admin/index.html).
// The app asks for that login, then checks with the server that the business isn't blocked, and records this
// phone (there is no phone limit). Business data stays on the phone, as before.

export const LOGIN_DOMAIN = 'djkhata.app'; // keep the same as in supabase/functions/admin/index.js
const SESSION_KEY = 'djk.session.v1';
const DEVICE_KEY = 'djk.device.v1';
export const OFFLINE_DAYS = 7; // the app keeps working this long without internet, then asks to go online
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
const RECHECK_ON_OPEN_MS = 60 * 60 * 1000;
const TIMEOUT_MS = 15000;

export const saasEnabled = () => !!(SAAS_URL && SAAS_ANON_KEY);
// This build's number (Android versionCode), compared with the minimum and latest set in the admin panel.
export const VERSION_CODE = Number((appConfig.expo.android && appConfig.expo.android.versionCode) || 0);
export const normUsername = (u) => String(u || '').trim().toLowerCase();
export const loginEmail = (u) => { const n = normUsername(u); return n.includes('@') ? n : n + '@' + LOGIN_DOMAIN; };

class Offline extends Error {}

// Tells the gate when the login changes (for example Log out in Settings).
const listeners = new Set();
const changed = () => listeners.forEach((fn) => fn());

async function request(path, { method = 'POST', body, token } = {}) {
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), TIMEOUT_MS) : null;
  let res;
  try {
    res = await fetch(SAAS_URL.replace(/\/+$/, '') + path, {
      method,
      headers: { apikey: SAAS_ANON_KEY, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctl ? ctl.signal : undefined,
    });
  } catch (e) {
    throw new Offline('No internet');
  } finally {
    if (timer) clearTimeout(timer);
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) {}
  return { ok: res.ok, status: res.status, data };
}

export async function readSession() {
  try { const raw = await AsyncStorage.getItem(SESSION_KEY); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
}
const saveSession = (s) => AsyncStorage.setItem(SESSION_KEY, JSON.stringify(s)).catch(() => {});
const clearSession = () => AsyncStorage.removeItem(SESSION_KEY).catch(() => {});

// An id for this phone, kept apart from the business data (so restoring a backup doesn't change it).
// On Android it comes from the phone itself, so it stays the same when the app is uninstalled and installed again
// (and free credits can't be claimed again that way). Phones that already have an id keep it.
export async function deviceId() {
  try {
    const have = await AsyncStorage.getItem(DEVICE_KEY);
    if (have) return have;
  } catch (e) {}
  let androidId = '';
  try { if (Platform.OS === 'android' && Application.getAndroidId) androidId = String(Application.getAndroidId() || ''); } catch (e) {}
  const id = /^[0-9a-f]{8,64}$/i.test(androidId)
    ? 'and-' + androidId.toLowerCase()
    : 'ph-' + (Crypto.randomUUID ? Crypto.randomUUID() : String(Date.now()) + Math.random().toString(36).slice(2));
  await AsyncStorage.setItem(DEVICE_KEY, id).catch(() => {});
  return id;
}
export function deviceName() {
  const k = Platform.constants || {};
  if (Platform.OS === 'android') return [k.Brand, k.Model].filter(Boolean).join(' ').slice(0, 80) || 'Android phone';
  if (Platform.OS === 'ios') return 'iPhone';
  return 'Web browser';
}

const withTokens = (session, d) => ({ ...session, access_token: d.access_token, refresh_token: d.refresh_token, expires_at: d.expires_at || Math.floor(Date.now() / 1000) + (d.expires_in || 3600) });

// Log in with a username (or an email) and password. Returns { ok, error }.
export async function signIn(username, password) {
  const u = normUsername(username);
  if (!u || !password) return { ok: false, error: 'Enter your username and password.' };
  let r;
  try {
    r = await request('/auth/v1/token?grant_type=password', { body: { email: loginEmail(u), password } });
  } catch (e) {
    return { ok: false, error: 'No internet. Connect to mobile data or Wi-Fi to log in.' };
  }
  if (!r.ok) {
    const wrong = r.status === 400 || r.status === 401 || /invalid/i.test(JSON.stringify(r.data || ''));
    return { ok: false, error: wrong ? 'Wrong username or password.' : 'Couldn’t log in right now. Try again in a minute.' };
  }
  await saveSession(withTokens({ username: u }, r.data));
  return { ok: true };
}

// Fresh access token, refreshing it when it is about to expire. Returns null if the login is no longer valid.
async function freshSession(session) {
  if (session.access_token && session.expires_at && session.expires_at - 60 > Date.now() / 1000) return session;
  const r = await request('/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: session.refresh_token } });
  if (!r.ok) return null;
  const next = withTokens(session, r.data);
  await saveSession(next);
  return next;
}

// Calls a database function as the logged-in business, refreshing the login once if needed.
// Returns { r, s } or { signedOut: true }. Throws Offline when there is no internet.
async function rpc(fn, body, session) {
  let s = session || (await readSession());
  if (!s || !s.refresh_token) return { signedOut: true };
  s = await freshSession(s);
  if (!s) return { signedOut: true };
  let r = await request('/rest/v1/rpc/' + fn, { token: s.access_token, body });
  if (r.status === 401) {
    s = await freshSession({ ...s, expires_at: 0 });
    if (!s) return { signedOut: true };
    r = await request('/rest/v1/rpc/' + fn, { token: s.access_token, body });
  }
  return { r, s };
}

// Asks the server whether this login may use the app on this phone.
// state: ok | login | blocked | no_business | offline_expired
export async function checkAccess() {
  const session = await readSession();
  if (!session || !session.refresh_token) return { state: 'login' };
  try {
    await flushPending(session);
    const x = await rpc('app_check', { p_device_id: await deviceId(), p_device_name: deviceName() }, await readSession());
    if (x.signedOut) { await clearSession(); return { state: 'login', note: 'Please log in again.' }; }
    const { r, s } = x;
    if (!r.ok || !r.data) return offlineOr(s);
    const d = r.data;
    if (d.ok) {
      const next = { ...s, business: d.business, businessId: d.business_id, username: d.username || s.username, devices: d.devices, credits: d.credits, lastOkAt: Date.now(), lastCheckAt: Date.now() };
      await saveSession(next);
      creditsChanged();
      return { state: 'ok', session: next };
    }
    if (d.reason === 'signed_out') { await clearSession(); return { state: 'login', note: 'Please log in again.' }; }
    await saveSession({ ...s, lastCheckAt: Date.now() });
    return { state: d.reason || 'blocked', business: d.business || s.business, session: s };
  } catch (e) {
    return offlineOr(session);
  }
}
// No answer from the server: keep working for a while if the last check passed.
function offlineOr(session) {
  const ok = session && session.lastOkAt && Date.now() - session.lastOkAt < OFFLINE_DAYS * 24 * 60 * 60 * 1000;
  return ok ? { state: 'ok', offline: true, session } : { state: 'offline_expired', session };
}

// ---------- Booking credits (prepaid: 1 credit per new booking) ----------
export const OFFLINE_BOOKINGS = 3; // new bookings that can be saved without internet, charged when back online
const PENDING_KEY = 'djk.pending.v1';
const creditListeners = new Set();
const creditsChanged = () => creditListeners.forEach((fn) => fn());

async function readPending() {
  try { const p = JSON.parse((await AsyncStorage.getItem(PENDING_KEY)) || 'null'); if (p) return { use: p.use || [], refund: p.refund || [] }; } catch (e) {}
  return { use: [], refund: [] };
}
const savePending = (p) => AsyncStorage.setItem(PENDING_KEY, JSON.stringify(p)).catch(() => {});
async function setCredits(s, credits) {
  if (credits == null) return;
  const cur = (await readSession()) || s || {};
  await saveSession({ ...cur, ...(s ? { access_token: s.access_token, refresh_token: s.refresh_token, expires_at: s.expires_at } : {}), credits });
  creditsChanged();
}

// Sends bookings saved without internet (and deletions) to the server. Stops at the first network error.
async function flushPending(session) {
  const p = await readPending();
  if (!p.use.length && !p.refund.length) return;
  const dev = await deviceId();
  for (const id of [...p.use]) {
    const x = await rpc('app_use_credit', { p_booking_id: id, p_device_id: dev, p_offline: true }, await readSession());
    if (x.signedOut || !x.r.ok) return;
    p.use = p.use.filter((v) => v !== id);
    await savePending(p);
    if (x.r.data) await setCredits(x.s, x.r.data.credits);
  }
  for (const id of [...p.refund]) {
    const x = await rpc('app_refund_credit', { p_booking_id: id }, await readSession());
    if (x.signedOut || !x.r.ok) return;
    p.refund = p.refund.filter((v) => v !== id);
    await savePending(p);
    if (x.r.data) await setCredits(x.s, x.r.data.credits);
  }
}

// Credits left as last known on this phone, minus bookings waiting to be charged.
export async function creditsInfo() {
  const s = await readSession();
  const p = await readPending();
  if (!s || s.credits == null) return null;
  return { credits: s.credits - p.use.length, pending: p.use.length };
}

// Called when a new booking is about to be saved. Returns { ok } or { ok: false, title, message }.
export async function useBookingCredit(bookingId) {
  if (!saasEnabled()) return { ok: true };
  try {
    const x = await rpc('app_use_credit', { p_booking_id: bookingId, p_device_id: await deviceId(), p_offline: false });
    if (x.signedOut) return { ok: false, title: 'Please log in again', message: 'Your DJ Khata login has ended. Log out in Business details and log in again.' };
    if (!x.r.ok || !x.r.data) throw new Offline('server');
    const d = x.r.data;
    if (d.ok) { await setCredits(x.s, d.credits); return { ok: true, credits: d.credits }; }
    if (d.reason === 'no_credits') return { ok: false, reason: 'no_credits', title: 'No booking credits left', message: 'Each new booking uses 1 credit, and this business has none left. Ask the DJ Khata team to add credits. Your existing bookings are safe and can still be edited.' };
    if (d.reason === 'blocked') return { ok: false, title: 'This account is blocked', message: 'Contact the DJ Khata team to unblock it.' };
    return { ok: false, title: 'Couldn’t save the booking', message: 'Try again in a minute.' };
  } catch (e) {
    // No internet: allow a few bookings, charged as soon as the phone is back online.
    const p = await readPending();
    const s = await readSession();
    if (s && s.credits != null && s.credits - p.use.length <= 0) {
      return { ok: false, reason: 'no_credits', title: 'No booking credits left', message: 'This business has no credits left. Ask the DJ Khata team to add credits, then try again with internet on.' };
    }
    if (p.use.length >= OFFLINE_BOOKINGS) {
      return { ok: false, title: 'Connect to the internet', message: 'You can save up to ' + OFFLINE_BOOKINGS + ' new bookings without internet. Turn on mobile data or Wi-Fi to save this one.' };
    }
    p.use.push(bookingId);
    await savePending(p);
    creditsChanged();
    return { ok: true, offline: true };
  }
}

// Called when a booking is deleted. The server gives the credit back if it was used less than 24 hours ago.
export async function refundBookingCredit(bookingId) {
  if (!saasEnabled()) return { refunded: false };
  const p = await readPending();
  if (p.use.includes(bookingId)) {
    // Saved offline and not charged by this phone yet: drop it. Cloud sync may have charged it meanwhile, so the
    // server is still asked below (it answers "not charged" otherwise).
    p.use = p.use.filter((v) => v !== bookingId);
    await savePending(p);
    creditsChanged();
  }
  try {
    const x = await rpc('app_refund_credit', { p_booking_id: bookingId });
    if (x.signedOut || !x.r.ok || !x.r.data) throw new Offline('server');
    await setCredits(x.s, x.r.data.credits);
    return { refunded: !!x.r.data.refunded, reason: x.r.data.reason };
  } catch (e) {
    if (!p.refund.includes(bookingId)) p.refund.push(bookingId);
    await savePending(p);
    return { refunded: false, queued: true };
  }
}

// ---------- Online payment (Razorpay): credits are added automatically ----------
async function callFunction(name, body) {
  let s = await readSession();
  if (!s || !s.refresh_token) return { signedOut: true };
  s = await freshSession(s);
  if (!s) return { signedOut: true };
  return { r: await request('/functions/v1/' + name, { token: s.access_token, body }) };
}

// Headers for calling the server as the logged-in business (photos in the cloud). null when logged out or offline.
export async function authHeaders() {
  try {
    let s = await readSession();
    if (!s || !s.refresh_token) return null;
    s = await freshSession(s);
    if (!s) return null;
    return { apikey: SAAS_ANON_KEY, Authorization: 'Bearer ' + s.access_token, businessId: s.businessId || null };
  } catch (e) {
    return null;
  }
}

// Cloud sync: sends changes, gets the other phones' changes since the given cursor. Throws with a plain message.
export async function cloudSyncCall(since, changes) {
  let x;
  try {
    x = await rpc('cloud_sync', { p_since: Number(since) || 0, p_changes: changes, p_device: await deviceId() });
  } catch (e) {
    throw new Error('No internet. Changes are kept on this phone and sent when it is back online.');
  }
  if (x.signedOut) throw new Error('Please log in again.');
  if (!x.r.ok || !x.r.data) throw new Error('Couldn’t reach the DJ Khata server. Trying again soon.');
  if (!x.r.data.ok) throw new Error(x.r.data.reason === 'blocked' ? 'This account is blocked.' : 'Sync was refused. Trying again soon.');
  return x.r.data;
}

// Creates a Razorpay payment for a pack. Returns { ok, url, paymentId, amount } or { ok: false, error }.
export async function startOnlinePayment(credits) {
  try {
    const x = await callFunction('payments', { action: 'create', credits });
    if (x.signedOut) return { ok: false, error: 'Please log in again.' };
    const d = x.r.data || {};
    if (!x.r.ok || !d.url) return { ok: false, error: d.error || 'Couldn’t start the payment. Try again.' };
    return { ok: true, url: d.url, paymentId: d.payment_id, amount: d.amount };
  } catch (e) {
    return { ok: false, error: 'No internet. Connect to mobile data or Wi-Fi and try again.' };
  }
}

// Asks the server whether the payment went through. { status: waiting | paid | expired | cancelled | failed, added }
export async function checkOnlinePayment(paymentId) {
  try {
    const x = await callFunction('payments', { action: 'status', payment_id: paymentId });
    if (x.signedOut || !x.r.ok) return { status: 'unknown' };
    const d = x.r.data || {};
    if (d.status === 'paid' && d.credits != null) await setCredits(null, d.credits);
    return d;
  } catch (e) {
    return { status: 'unknown' };
  }
}

// Paid online purchases of this business, newest first (for receipts).
export async function myPurchases() {
  try {
    const x = await rpc('app_payments', {});
    return !x.signedOut && x.r.ok && Array.isArray(x.r.data) ? x.r.data : null;
  } catch (e) {
    return null;
  }
}

// Live "credits left" for screens. null when logins are not in use.
export function useCredits() {
  const [info, setInfo] = useState(null);
  useEffect(() => {
    if (!saasEnabled()) return undefined;
    const load = () => creditsInfo().then(setInfo);
    load();
    creditListeners.add(load);
    return () => creditListeners.delete(load);
  }, []);
  return info;
}

// Log out: removes this phone from the business's list (when online) and forgets the login. Data stays.
export async function signOut() {
  const session = await readSession();
  if (session && session.refresh_token) {
    try {
      await flushPending(session); // charge bookings saved offline before leaving
      const s = await freshSession((await readSession()) || session);
      if (s) {
        await request('/rest/v1/rpc/app_release', { token: s.access_token, body: { p_device_id: await deviceId() } });
        await request('/auth/v1/logout', { token: s.access_token });
      }
    } catch (e) {}
  }
  await clearSession();
  await AsyncStorage.removeItem(PENDING_KEY).catch(() => {});
  changed();
}

// ---------- Sign-up ----------
const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,39}$/;
const tenDigits = (v) => String(v || '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, '');

// Price, packs, where to pay, free credits. Public; cached so the Buy credits screen works offline too.
const INFO_KEY = 'djk.info.v1';
export async function appInfo(fresh) {
  let cached = null;
  try { cached = JSON.parse((await AsyncStorage.getItem(INFO_KEY)) || 'null'); } catch (e) {}
  if (cached && !fresh) { appInfo(true).catch(() => {}); return cached; }
  try {
    const r = await request('/rest/v1/rpc/app_info', { body: {} });
    if (r.ok && r.data) { await AsyncStorage.setItem(INFO_KEY, JSON.stringify(r.data)).catch(() => {}); return r.data; }
  } catch (e) {}
  return cached;
}
export function useAppInfo() {
  const [info, setInfo] = useState(null);
  useEffect(() => { if (saasEnabled()) appInfo().then(setInfo); }, []);
  return info;
}

// Creates the business for a login that has none yet (right after sign-up).
async function registerBusiness(f) {
  try {
    const x = await rpc('app_register', { p_business_name: f.business.trim(), p_owner_name: (f.owner || '').trim(), p_phone: tenDigits(f.phone), p_device_id: await deviceId(), p_referral: String(f.referral || '').trim().toLowerCase() || null });
    if (x.signedOut) return { ok: false, error: 'Please log in again.' };
    if (!x.r.ok || !x.r.data) return { ok: false, error: 'Couldn’t finish setting up. Check the internet and try again.' };
    if (!x.r.data.ok) return { ok: false, error: x.r.data.reason === 'bad_username' ? 'This login can’t be used for a business. Sign up again with a username.' : 'Enter your business name.' };
    return { ok: true, free: x.r.data.free_credits, bonus: x.r.data.referral_bonus || 0 };
  } catch (e) {
    return { ok: false, error: 'No internet. Connect to mobile data or Wi-Fi and try again.' };
  }
}

function checkBusiness(f) {
  if (!String(f.business || '').trim()) return 'Enter your business name.';
  if (!String(f.owner || '').trim()) return 'Enter your name.';
  if (tenDigits(f.phone).length !== 10) return 'Enter your 10-digit mobile number.';
  return '';
}

// New account: Supabase login (username@djkhata.app) + the business with its free credits.
export async function signUp(f) {
  const bad = checkBusiness(f);
  if (bad) return { ok: false, error: bad };
  const u = normUsername(f.username);
  if (!USERNAME_RE.test(u)) return { ok: false, error: 'Username: 3 to 40 small letters or numbers (dots, dashes and _ allowed), no spaces.' };
  if (String(f.password || '').length < 8) return { ok: false, error: 'Password: at least 8 characters.' };
  let r;
  try {
    r = await request('/auth/v1/signup', { body: { email: loginEmail(u), password: f.password, data: { username: u } } });
  } catch (e) {
    return { ok: false, error: 'No internet. Connect to mobile data or Wi-Fi to sign up.' };
  }
  if (!r.ok) {
    const code = (r.data && (r.data.error_code || r.data.code)) || '';
    if (/already|exists/i.test(code + ' ' + JSON.stringify(r.data || ''))) return { ok: false, error: 'The username “' + u + '” is taken. Choose another.' };
    if (/signup_disabled/.test(code)) return { ok: false, error: 'New sign-ups are closed right now. Ask the DJ Khata team.' };
    if (/weak_password/.test(code)) return { ok: false, error: 'Choose a stronger password.' };
    return { ok: false, error: 'Couldn’t sign up right now. Try again in a minute.' };
  }
  if (!r.data || !r.data.access_token) return { ok: false, error: 'Sign-up needs one more setting on the server (email confirmation). Ask the DJ Khata team.' };
  // Keep what they typed, so Business details starts filled in.
  await saveSession(withTokens({ username: u, profile: { business: f.business.trim(), phone: tenDigits(f.phone) } }, r.data));
  return registerBusiness(f);
}

// ---------- Screens ----------
function Full({ children }) {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 22, paddingTop: insets.top + 22, paddingBottom: insets.bottom + 22, gap: 18, maxWidth: 480, width: '100%', alignSelf: 'center' }}>
        {children}
      </ScrollView>
    </View>
  );
}

function Brand({ small }) {
  return (
    <View style={{ alignItems: 'center', gap: 10 }}>
      <Image source={require('../assets/icon.png')} style={{ width: small ? 64 : 84, height: small ? 64 : 84, borderRadius: small ? 18 : 22 }} accessibilityLabel="DJ Khata" />
      <T size={small ? 21 : 24} weight="900">DJ Khata</T>
    </View>
  );
}

function SwitchLink({ text, link, onPress }) {
  const c = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={{ alignItems: 'center', paddingVertical: 6 }}>
      <T size={14}>{text} <T size={14} weight="800" color={c.accent}>{link}</T></T>
    </Pressable>
  );
}

function LoginScreen({ note, onDone, onSignup, onForgot }) {
  const c = useTheme();
  const [u, setU] = useState('');
  const [p, setP] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(note || '');
  const go = async () => {
    setBusy(true);
    setError('');
    const r = await signIn(u, p);
    if (!r.ok) { setBusy(false); setError(r.error); return; }
    await onDone();
    setBusy(false);
  };
  return (
    <Full>
      <Brand />
      <T muted style={{ textAlign: 'center' }}>Bookings, bills, staff and stock for your DJ and sound business.</T>
      <Card style={{ gap: 14 }}>
        <Field label="Username" value={u} onChangeText={setU} autoCapitalize="none" placeholder="yourbusiness" />
        <Field label="Password" value={p} onChangeText={setP} secureTextEntry autoCapitalize="none" />
        {error ? <T size={13} weight="700" color={c.bad}>{error}</T> : null}
        <Btn title={busy ? 'Logging in…' : 'Log in'} onPress={go} disabled={busy} />
      </Card>
      <SwitchLink text="New to DJ Khata?" link="Create a free account" onPress={onSignup} />
      <SwitchLink text="" link="Forgot password?" onPress={onForgot} />
    </Full>
  );
}

function BusinessFields({ f, set }) {
  return (
    <>
      <Field label="Business name" value={f.business} onChangeText={set('business')} placeholder="Ravan Music" autoCapitalize="words" />
      <Field label="Your name" value={f.owner} onChangeText={set('owner')} autoCapitalize="words" />
      <Field label="Mobile number" value={f.phone} onChangeText={set('phone')} keyboardType="phone-pad" placeholder="10-digit mobile" maxLength={14} />
    </>
  );
}

function SignupScreen({ onDone, onLogin }) {
  const c = useTheme();
  const info = useAppInfo();
  const free = info && info.free_credits != null ? info.free_credits : 5;
  const [f, setF] = useState({ business: '', owner: '', phone: '', username: '', password: '', referral: '' });
  const set = (k) => (v) => setF((s) => ({ ...s, [k]: v }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const go = async () => {
    setBusy(true);
    setError('');
    const r = await signUp(f);
    if (!r.ok) { setBusy(false); setError(r.error); return; }
    toast(r.free > 0 ? 'Welcome! You have ' + r.free + ' free bookings' + (r.bonus ? ' (' + r.bonus + ' from your referral)' : '') + '.' : 'Welcome to DJ Khata!');
    await onDone();
    setBusy(false);
  };
  return (
    <Full>
      <Brand small />
      <View style={{ alignItems: 'center', gap: 4 }}>
        <T size={20} weight="900">Create your free account</T>
        {free > 0 ? <T muted style={{ textAlign: 'center' }}>{'Your first ' + free + ' bookings are free. After that, 1 credit = 1 booking.'}</T> : null}
      </View>
      <Card style={{ gap: 14 }}>
        <BusinessFields f={f} set={set} />
        <Field label="Username (for logging in)" value={f.username} onChangeText={(v) => set('username')(v.toLowerCase().replace(/\s/g, ''))} autoCapitalize="none" placeholder="ravanmusic" />
        <Field label="Password (at least 8 characters)" value={f.password} onChangeText={set('password')} secureTextEntry autoCapitalize="none" />
        <Field label="Referral code (optional)" value={f.referral} onChangeText={(v) => set('referral')(v.toLowerCase().replace(/\s/g, ''))} autoCapitalize="none" placeholder="Username of the business that invited you" />
        {error ? <T size={13} weight="700" color={c.bad}>{error}</T> : null}
        <Btn title={busy ? 'Creating account…' : 'Create account'} onPress={go} disabled={busy} />
        <Legal />
      </Card>
      <SwitchLink text="Already have an account?" link="Log in" onPress={onLogin} />
    </Full>
  );
}

// A login without a business (for example sign-up was interrupted): finish setting it up.
function SetupBusinessScreen({ onDone, onLogout }) {
  const c = useTheme();
  const [f, setF] = useState({ business: '', owner: '', phone: '' });
  const set = (k) => (v) => setF((s) => ({ ...s, [k]: v }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const go = async () => {
    const bad = checkBusiness(f);
    if (bad) return setError(bad);
    setBusy(true);
    setError('');
    const r = await registerBusiness(f);
    if (!r.ok) { setBusy(false); setError(r.error); return; }
    await onDone();
    setBusy(false);
  };
  return (
    <Full>
      <Brand small />
      <T size={20} weight="900" style={{ textAlign: 'center' }}>Set up your business</T>
      <Card style={{ gap: 14 }}>
        <BusinessFields f={f} set={set} />
        {error ? <T size={13} weight="700" color={c.bad}>{error}</T> : null}
        <Btn title={busy ? 'Saving…' : 'Continue'} onPress={go} disabled={busy} />
      </Card>
      <Btn variant="secondary" title="Log out" onPress={onLogout} />
    </Full>
  );
}

// Links to the terms and privacy policy (set in the admin panel). Shown under sign-up.
function Legal() {
  const c = useTheme();
  const info = useAppInfo();
  if (!info || (!info.terms_url && !info.privacy_url)) return null;
  const open = (u) => (Platform.OS === 'web' && typeof window !== 'undefined' ? window.open(u, '_blank') : Linking.openURL(u).catch(() => {}));
  return (
    <T muted size={12} style={{ textAlign: 'center' }}>
      By creating an account you agree to the{' '}
      {info.terms_url ? <T size={12} weight="800" color={c.accent} onPress={() => open(info.terms_url)}>Terms</T> : 'Terms'}
      {' '}and{' '}
      {info.privacy_url ? <T size={12} weight="800" color={c.accent} onPress={() => open(info.privacy_url)}>Privacy policy</T> : 'Privacy policy'}.
    </T>
  );
}

// Forgot password: a code by SMS to the business's mobile, or (until SMS is set up) WhatsApp the DJ Khata team.
function ForgotScreen({ onBack }) {
  const c = useTheme();
  const info = useAppInfo();
  const [u, setU] = useState('');
  const [step, setStep] = useState('ask'); // ask | code | whatsapp | done
  const [masked, setMasked] = useState('');
  const [code, setCode] = useState('');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const call = async (body) => {
    try {
      const r = await request('/functions/v1/account', { body });
      return r.data || {};
    } catch (e) {
      return { error: 'No internet. Connect to mobile data or Wi-Fi and try again.' };
    }
  };
  const ask = async () => {
    setBusy(true); setError('');
    const d = await call({ action: 'request', username: normUsername(u) });
    setBusy(false);
    if (d.ok) { setMasked(d.masked || ''); setStep('code'); return; }
    if (d.reason === 'no_sms' || d.reason === 'no_phone') { setStep('whatsapp'); return; }
    setError(d.error || 'Couldn’t send the code. Try again.');
  };
  const verify = async () => {
    setBusy(true); setError('');
    const d = await call({ action: 'verify', username: normUsername(u), code, password: pw });
    setBusy(false);
    if (d.ok) { setStep('done'); return; }
    setError(d.error || 'Couldn’t change the password. Try again.');
  };
  const wa = info && info.whatsapp ? String(info.whatsapp).replace(/\D/g, '').replace(/^(\d{10})$/, '91$1') : '';
  const waText = 'Hello, please reset my DJ Khata password. Username: ' + normUsername(u);
  return (
    <Full>
      <Brand small />
      <T size={20} weight="900" style={{ textAlign: 'center' }}>Reset your password</T>
      <Card style={{ gap: 14 }}>
        {step === 'ask' ? (
          <>
            <Field label="Username" value={u} onChangeText={setU} autoCapitalize="none" placeholder="yourbusiness" />
            <Btn title={busy ? 'Sending…' : 'Send me a code'} onPress={ask} disabled={busy || !u.trim()} />
            <T muted size={12.5}>We send a 6-digit code by SMS to the mobile number of your business.</T>
          </>
        ) : null}
        {step === 'code' ? (
          <>
            <T>{'Code sent by SMS to ' + masked + '. It works for 10 minutes.'}</T>
            <Field label="6-digit code" value={code} onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" />
            <Field label="New password (at least 8 characters)" value={pw} onChangeText={setPw} secureTextEntry autoCapitalize="none" />
            <Btn title={busy ? 'Saving…' : 'Set new password'} onPress={verify} disabled={busy || code.length !== 6 || pw.length < 8} />
            <SwitchLink text="No SMS?" link="Send again" onPress={ask} />
          </>
        ) : null}
        {step === 'whatsapp' ? (
          <>
            <T>Ask the DJ Khata team to reset it. They will send you a new password.</T>
            {wa ? <Btn title="Message on WhatsApp" onPress={() => { const url = 'https://wa.me/' + wa + '?text=' + encodeURIComponent(waText); if (Platform.OS === 'web' && typeof window !== 'undefined') window.open(url, '_blank'); else Linking.openURL(url).catch(() => {}); }} /> : <T muted>Contact the DJ Khata team.</T>}
          </>
        ) : null}
        {step === 'done' ? (
          <>
            <T weight="800" color={c.good}>Password changed. Log in with your new password.</T>
            <Btn title="Back to log in" onPress={onBack} />
          </>
        ) : null}
        {error ? <T size={13} weight="700" color={c.bad}>{error}</T> : null}
      </Card>
      {step !== 'done' ? <SwitchLink text="Remembered it?" link="Log in" onPress={onBack} /> : null}
    </Full>
  );
}

// Shown instead of the app when this build is older than the minimum set in the admin panel.
function UpdateScreen({ info }) {
  const go = () => { if (info.update_url) Linking.openURL(info.update_url).catch(() => {}); };
  return (
    <Full>
      <Brand />
      <T size={21} weight="900" style={{ textAlign: 'center' }}>Please update DJ Khata</T>
      <T muted style={{ textAlign: 'center' }}>{info.update_note || 'This version is too old. Install the new version to keep using the app. Your data stays on this phone.'}</T>
      {info.update_url ? <Btn title="Update now" onPress={go} /> : null}
    </Full>
  );
}

const STOP = {
  blocked: ['ban', 'This account is blocked', (b) => (b || 'This business') + ' can’t use DJ Khata right now. Contact the DJ Khata team to unblock it.'],
  offline_expired: ['cloud-offline-outline', 'Connect to the internet', () => 'DJ Khata checks your login at least once every ' + OFFLINE_DAYS + ' days. Turn on mobile data or Wi-Fi, then tap Try again. Your data is safe on this phone.'],
  wrong_phone_data: ['swap-horizontal', 'This phone has another business’s data', () => 'You logged in as a different business than the one whose bookings are on this phone. Erase this phone’s data to start fresh, or log out. Send a backup first if you need it.'],
};

function StoppedScreen({ reason, business, onRetry, onLogout, onErase }) {
  const c = useTheme();
  const [busy, setBusy] = useState(false);
  const [icon, title, text] = STOP[reason] || STOP.blocked;
  const retry = async () => { setBusy(true); await onRetry(); setBusy(false); };
  return (
    <Full>
      <View style={{ alignItems: 'center', gap: 12 }}>
        <View style={{ width: 72, height: 72, borderRadius: 24, backgroundColor: c.plumBg, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={icon} size={34} color={c.accent} />
        </View>
        <T size={21} weight="900" style={{ textAlign: 'center' }}>{title}</T>
        <T muted style={{ textAlign: 'center' }}>{text(business)}</T>
      </View>
      {onErase ? <ConfirmBtn title="Erase this phone’s data" confirmTitle="Tap again to erase" onConfirm={onErase} /> : <Btn title={busy ? 'Checking…' : 'Try again'} onPress={retry} disabled={busy} />}
      <Btn variant="secondary" title="Log out" onPress={onLogout} />
    </Full>
  );
}

// Wraps the whole app. Nothing inside (screens, syncing) runs until the login check passes.
export function AuthGate({ children }) {
  const store = useStore();
  const c = useTheme();
  const [st, setSt] = useState(saasEnabled() ? { state: 'loading' } : { state: 'ok' });
  const [signup, setSignup] = useState(false);
  const [forgot, setForgot] = useState(false);
  const [info, setInfo] = useState(null);
  useEffect(() => { if (saasEnabled()) appInfo().then(setInfo); }, [st.state]);
  const lastCheck = useRef(0);

  const run = useCallback(async () => {
    if (!saasEnabled()) return;
    lastCheck.current = Date.now();
    const r = await checkAccess();
    setSt(r);
  }, []);

  useEffect(() => { run(); }, [run]);
  useEffect(() => { listeners.add(run); return () => listeners.delete(run); }, [run]);
  useEffect(() => {
    if (!saasEnabled()) return undefined;
    const t = setInterval(run, CHECK_EVERY_MS);
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active' && Date.now() - lastCheck.current > RECHECK_ON_OPEN_MS) run(); });
    return () => { clearInterval(t); sub.remove(); };
  }, [run]);

  // Remember which business this phone's data belongs to. Data from before logins existed is kept.
  const bizId = st.state === 'ok' && st.session ? st.session.businessId : null;
  const mine = store.settings.saasBusinessId;
  const hasData = !!(store.projects.length || store.employees.length || store.items.length || store.expenses.length || store.ledger.length);
  const mismatch = !!(bizId && mine && mine !== bizId && hasData);
  useEffect(() => {
    if (!bizId) return;
    if (!mine) store.saveSettings({ saasBusinessId: bizId });
    // Another business used this phone before, with no bookings left: start clean so its settings (name, bank,
    // logo) don't carry over. Lock, theme and language stay.
    else if (mine !== bizId && !hasData) store.resetForJoin({ saasBusinessId: bizId });
  }, [bizId, mine, hasData]);

  // After sign-up: fill the business name and mobile into Business details if they are still empty.
  const profile = st.state === 'ok' && st.session ? st.session.profile : null;
  useEffect(() => {
    if (!profile) return;
    const patch = {};
    if (!String(store.settings.name || '').trim() && profile.business) patch.name = profile.business;
    if (!String(store.settings.phones || '').trim() && profile.phone) patch.phones = profile.phone;
    if (Object.keys(patch).length) store.saveSettings(patch);
  }, [profile && profile.business, mine]);

  const logout = () => signOut();

  if (st.state === 'ok' && !mismatch && info && Number(info.min_version_code) > VERSION_CODE) return <UpdateScreen info={info} />;
  if (st.state === 'ok' && !mismatch) return children;
  if (st.state === 'loading') {
    return (
      <Full>
        <Brand />
        <View style={{ alignItems: 'center', gap: 10 }} accessibilityRole="progressbar" accessibilityLabel="Loading">
          <ActivityIndicator size="large" color={c.accent} />
          <T muted size={13.5}>Loading…</T>
        </View>
      </Full>
    );
  }
  if (st.state === 'login') {
    return signup
      ? <SignupScreen onDone={async () => { setSignup(false); await run(); }} onLogin={() => setSignup(false)} />
      : forgot
        ? <ForgotScreen onBack={() => setForgot(false)} />
        : <LoginScreen note={st.note} onDone={run} onSignup={() => setSignup(true)} onForgot={() => setForgot(true)} />;
  }
  if (st.state === 'no_business') return <SetupBusinessScreen onDone={run} onLogout={logout} />;
  if (mismatch) {
    return (
      <StoppedScreen
        reason="wrong_phone_data"
        onLogout={logout}
        onErase={() => { store.resetForJoin({ saasBusinessId: bizId }); toast('Phone data erased. Welcome, ' + (st.session.business || '') + '.'); }}
      />
    );
  }
  return <StoppedScreen reason={st.state} business={st.business} onRetry={run} onLogout={logout} />;
}

// Settings card: who is logged in, credits left, Buy credits and Log out.
export function AccountCard() {
  const c = useTheme();
  const nav = useNavigation();
  const [s, setS] = useState(null);
  const info = useCredits();
  useEffect(() => { readSession().then(setS); }, [info && info.credits]);
  if (!saasEnabled() || !s) return null;
  const doLogout = async () => {
    await signOut();
    toast('Logged out');
  };
  return (
    <Card style={{ gap: 10 }}>
      <T weight="800" size={17}>DJ Khata account</T>
      {info ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: info.credits <= 3 ? c.warnBg : c.surface2, borderRadius: 14, padding: 12 }}>
          <T size={28} weight="900" color={info.credits <= 0 ? c.bad : c.accent}>{Math.max(0, info.credits)}</T>
          <View style={{ flex: 1 }}>
            <T weight="800">Booking credits left</T>
            <T muted size={12.5}>{info.credits <= 0 ? 'Buy credits before your next booking.' : '1 credit = 1 new booking. Deleting a booking within 24 hours gives it back.'}{info.pending ? ' ' + info.pending + ' saved offline, counted when online.' : ''}</T>
          </View>
        </View>
      ) : null}
      <Btn title="Buy credits" onPress={() => nav.navigate('BuyCredits')} />
      <View style={{ gap: 2 }}>
        <T>{s.business || 'Your business'}</T>
        <T muted size={13}>Logged in as {s.username}{s.devices ? ' · ' + s.devices + ' phone' + (s.devices === 1 ? '' : 's') : ''}</T>
        {s.lastOkAt ? <T muted size={12}>Last checked {new Date(s.lastOkAt).toLocaleString()}</T> : null}
      </View>
      <ConfirmBtn title="Log out" confirmTitle="Tap again to log out" onConfirm={doLogout} />
      <T muted size={12}>Your bookings and data stay on this phone when you log out.</T>
    </Card>
  );
}

// Asks the server again (for example after the DJ Khata team added credits).
export const refreshAccount = () => checkAccess().then((r) => { creditsChanged(); return r; });
