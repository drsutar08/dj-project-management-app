// Two phones, one business: each phone sends its changes to the owner's Google Apps Script and
// fetches the other phone's changes. The script keeps the shared copy in a hidden "_sync" tab.
// Last change wins when both phones change the same record.
import { useEffect, useMemo, useRef } from 'react';
import { AppState } from 'react-native';
import { KINDS, sharedSettings, useStore } from './store';
import { isSheetUrl } from './sheetsSync';
import { uid } from './utils';

const PUSH_DELAY_MS = 5 * 1000; // after a change
const PULL_EVERY_MS = 60 * 1000; // while the app is open

// The phone's role. Only the owner sees money reports and can change settings or delete.
// Manager mode came from the Two phones set-up, which has been removed: every phone is the owner now.
export const useRole = () => 'owner';
export const canSeeProfit = (role) => role !== 'manager';

// Photos are not sent (too big for the sheet); the other phone sees that a document exists.
const stripPictures = (rec) => {
  const r = { ...rec };
  if (r.docs) r.docs = r.docs.map(({ uri, ...rest }) => rest);
  if (r.photos) r.photos = r.photos.map(({ uri, ...rest }) => rest);
  delete r.u;
  return r;
};

export function pendingChanges(state) {
  const { dirty = {}, tomb = {} } = state.sync || {};
  const changes = [];
  const sent = {};
  Object.keys(dirty).forEach((key) => {
    const [kind, ...rest] = key.split(':');
    const id = rest.join(':');
    if (kind === 'settings') {
      const u = Number(state.settings.settingsU || Date.now());
      changes.push({ key, u, data: sharedSettings(state.settings) });
      sent[key] = u;
      return;
    }
    if (!KINDS.includes(kind)) return;
    const rec = (state[kind] || []).find((x) => x.id === id);
    if (rec) {
      const u = Number(rec.u || Date.now());
      changes.push({ key, u, data: stripPictures(rec) });
      sent[key] = u;
    } else if (tomb[key]) {
      changes.push({ key, u: Number(tomb[key]), deleted: true });
      sent[key] = Number(tomb[key]);
    }
  });
  return { changes, sent };
}

// One round: send this phone's changes, get the other phone's. Throws Error with a plain message.
export async function syncTeam(state) {
  const s = state.settings;
  const { changes, sent } = pendingChanges(state);
  const body = JSON.stringify({ secret: s.sheetSecret, action: 'sync', device: s.deviceId || '', since: Number(s.teamCursor || 0), changes });
  let res;
  try {
    res = await fetch(String(s.sheetUrl).trim(), { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body, redirect: 'follow' });
  } catch (e) {
    throw new Error('No internet. Changes are kept on this phone and sent when it is back online.');
  }
  let out = null;
  try { out = await res.json(); } catch (e) {}
  if (!out) throw new Error('The sheet link did not answer. Check the web app is deployed with access “Anyone”.');
  if (out.error === 'wrong-key') throw new Error('The sheet has a different key. Use the join code from the owner’s phone again.');
  if (!out.ok || !Array.isArray(out.changes)) {
    throw new Error('The script in the Google Sheet is the old version. On the owner’s phone: Copy script, paste it into Apps Script, then Deploy → Manage deployments → Edit → New version.');
  }
  return { changes: out.changes, sent, now: Number(out.now) || Date.now(), sentCount: changes.length };
}

// ---- Join code: lets a second phone connect to the same sheet ----
const PREFIX = 'RMJOIN1:';
const b64 = (s) => (typeof btoa === 'function' ? btoa(unescape(encodeURIComponent(s))) : s);
const unb64 = (s) => (typeof atob === 'function' ? decodeURIComponent(escape(atob(s))) : s);
export function makeJoinCode(settings) {
  return PREFIX + b64(JSON.stringify({ u: settings.sheetUrl, k: settings.sheetSecret, n: settings.name || '' }));
}
export function readJoinCode(text) {
  const t = String(text || '').trim().replace(/\s+/g, '');
  const at = t.indexOf(PREFIX);
  if (at < 0) throw new Error('That isn’t a join code. Ask the owner to send it again from their phone.');
  let j;
  try { j = JSON.parse(unb64(t.slice(at + PREFIX.length))); } catch (e) { throw new Error('The join code is incomplete. Copy the whole code and try again.'); }
  if (!isSheetUrl(j.u) || !/^[A-Za-z0-9]{24}$/.test(String(j.k || ''))) throw new Error('The join code is incomplete. Copy the whole code and try again.');
  return { url: j.u, secret: j.k, business: j.n || '' };
}
export const newDeviceId = () => 'dev-' + uid();

// Background sync: a few seconds after changes, every minute while open, and when the app comes back.
export function TeamSync() {
  const store = useStore();
  const { settings } = store;
  const on = !!settings.teamOn && !!settings.sheetOn && isSheetUrl(settings.sheetUrl) && !!settings.sheetSecret;
  const busy = useRef(false);
  const timer = useRef(null);
  const latest = useRef(store);
  latest.current = store;
  const dirtyCount = Object.keys((store.sync && store.sync.dirty) || {}).length;

  const run = async () => {
    if (busy.current || !on) return;
    busy.current = true;
    try {
      const st = latest.current.exportState();
      const r = await syncTeam(st);
      latest.current.applyRemote(r.changes, r.sent, r.now);
    } catch (e) {
      latest.current.saveSettings({ teamError: e.message });
    } finally {
      busy.current = false;
    }
  };

  // Give this phone an id the first time.
  useEffect(() => { if (!settings.deviceId) store.saveSettings({ deviceId: newDeviceId() }); }, [settings.deviceId]);
  // After changes
  const fingerprint = useMemo(() => (on ? dirtyCount + ':' + JSON.stringify((store.sync || {}).dirty || {}).length : ''), [on, store.sync]);
  useEffect(() => {
    if (!on || !dirtyCount) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(run, PUSH_DELAY_MS);
    return () => clearTimeout(timer.current);
  }, [fingerprint]);
  // Regularly, and when the app is opened again
  useEffect(() => {
    if (!on) return;
    run();
    const iv = setInterval(run, PULL_EVERY_MS);
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') run(); });
    return () => { clearInterval(iv); sub.remove(); };
  }, [on]);
  return null;
}
