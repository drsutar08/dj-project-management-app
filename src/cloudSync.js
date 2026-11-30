// Cloud sync: every phone logged in to the same DJ Khata business shares its bookings, staff, payments,
// expenses, stock and business settings through the DJ Khata server (Supabase, table cloud_records).
// The newest change to a record wins. Photos travel separately (cloudPhotos.js).
import { useEffect, useMemo, useRef } from 'react';
import { AppState } from 'react-native';
import { useStore } from './store';
import { pendingChanges } from './teamSync';
import { cloudSyncCall, saasEnabled } from './saas';

const PUSH_DELAY_MS = 5 * 1000; // after a change
const PULL_EVERY_MS = 60 * 1000; // while the app is open
const BATCH = 250; // changes sent per round (the server takes up to 300)

// The newest store, so rounds run one after another always read this phone's latest data and cursor.
let current = null;
const now = (store) => (current && current.exportState ? current : store);

// First sync of this phone for this business: download everything first, then mark what is on the phone to send.
// Downloading first matters: a new phone's blank settings must never replace the business's real ones.
async function firstSync(store) {
  const st = store.exportState();
  const r = await cloudSyncCall(0, []);
  // The business's settings in the cloud win over this phone's: they may be another business's, or older.
  store.applyRemote(r.changes || [], {}, Number(r.cursor) || 0, 'cloudCursor', { forceSettings: true, serverNow: r.now });
  // Records that arrived keep their time, so sending them back changes nothing. Settings only go up if this
  // phone had real ones (a business name) and the cloud had none.
  const cloudHasSettings = (r.changes || []).some((c) => c.key === 'settings:main');
  store.markAllForSync({ settings: !cloudHasSettings && !!String(st.settings.name || '').trim() });
  store.saveSettings({ cloudInit: st.settings.saasBusinessId || 'yes' });
  return !!r.more;
}

// One round: send up to BATCH changes and fetch what is new. Returns true when another round is needed.
async function round(given) {
  const store = now(given);
  const st0 = store.exportState();
  if (st0.settings.cloudInit !== (st0.settings.saasBusinessId || 'yes')) return firstSync(store);
  const st = store.exportState();
  const { changes, sent } = pendingChanges(st);
  const batch = changes.slice(0, BATCH);
  const sentNow = {};
  batch.forEach((c) => { sentNow[c.key] = sent[c.key]; });
  const r = await cloudSyncCall(st.settings.cloudCursor || 0, batch);
  store.applyRemote(r.changes || [], sentNow, Number(r.cursor) || 0, 'cloudCursor', { serverNow: r.now });
  return !!r.more || changes.length > BATCH;
}

// Runs in the background while the app is open (inside the login gate, so only for a logged-in business).
export function CloudSync() {
  const store = useStore();
  const latest = useRef(store);
  latest.current = store;
  current = store;
  const busy = useRef(false);
  const timer = useRef(null);
  const again = useRef(null);
  const on = saasEnabled();
  const dirty = (store.sync && store.sync.dirty) || {};
  const dirtyCount = Object.keys(dirty).length;

  const run = async () => {
    if (!on || busy.current) return;
    busy.current = true;
    try {
      const more = await round(latest.current);
      if (more) { clearTimeout(again.current); again.current = setTimeout(run, 1500); }
    } catch (e) {
      latest.current.saveSettings({ cloudError: e.message });
    } finally {
      busy.current = false;
    }
  };

  // A few seconds after changes
  const fingerprint = useMemo(() => (on ? dirtyCount + ':' + JSON.stringify(dirty).length : ''), [on, store.sync]);
  useEffect(() => {
    if (!on || !dirtyCount) return undefined;
    clearTimeout(timer.current);
    timer.current = setTimeout(run, PUSH_DELAY_MS);
    return () => clearTimeout(timer.current);
  }, [fingerprint]);
  // Regularly, and when the app is opened again
  useEffect(() => {
    if (!on) return undefined;
    const first = setTimeout(run, 800);
    const iv = setInterval(run, PULL_EVERY_MS);
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') run(); });
    return () => { clearTimeout(first); clearInterval(iv); clearTimeout(again.current); sub.remove(); current = null; };
  }, [on]);
  return null;
}

// For the "Sync now" button.
// Each round waits a moment so the store has taken in the last answer before the next one is sent.
export async function syncNow(store) {
  let rounds = 0;
  while (rounds < 10 && (await round(store))) {
    rounds += 1;
    await new Promise((r) => setTimeout(r, 400));
  }
}
