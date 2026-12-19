import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ActivityIndicator, View } from 'react-native';
import { DEFAULT_SETTINGS, SEED } from './defaults';
import { n, uid } from './utils';
import { setLang } from './i18n';

const KEY = 'regal-music-manager.v1';
const Ctx = createContext(null);

export function StoreProvider({ children }) {
  const [state, setState] = useState(null);
  const setRaw = setState;
  const saveTimer = useRef(null);

  useEffect(() => {
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(KEY);
        if (raw) {
          const d = JSON.parse(raw);
          if (d.settings && d.settings.clockOffset) setClockOffset(d.settings.clockOffset);
          setState({
            settings: { ...DEFAULT_SETTINGS, ...(d.settings || {}) },
            employees: d.employees || [],
            ledger: d.ledger || [],
            projects: d.projects || [],
            items: d.items || [],
            moves: d.moves || [],
            expenses: d.expenses || [],
            sync: d.sync || { dirty: {}, tomb: {} },
          });
          return;
        }
      } catch (e) {}
      setState({ settings: { ...DEFAULT_SETTINGS }, items: [], moves: [], expenses: [], sync: { dirty: {}, tomb: {} }, ...SEED });
    })();
  }, []);

  // Keep the language used by messages outside screens (toasts) in step with Settings.
  useEffect(() => { if (state) setLang(state.settings.lang); }, [state && state.settings.lang]);

  // Save shortly after every change.
  useEffect(() => {
    if (!state) return;
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      AsyncStorage.setItem(KEY, JSON.stringify(state)).catch(() => {
        // Loaded here, not at the top, so the store and the UI module don't import each other.
        require('./components/ui').toast('Couldn’t save. The phone storage may be full. Remove some documents or send a backup.');
      });
    }, 250);
  }, [state]);

  const api = useMemo(() => {
    // Every change made on this phone goes through here, so it can be sent to the other phone.
    const setState = (fn) => setRaw((s) => track(s, typeof fn === 'function' ? fn(s) : fn));
    const upsert = (key) => (item) => {
      const id = item.id || uid();
      setState((s) => {
        const list = s[key].filter((x) => x.id !== id);
        return { ...s, [key]: [...list, { ts: Date.now(), ...item, id }] };
      });
      return id;
    };
    const remove = (key) => (id) => setState((s) => ({ ...s, [key]: s[key].filter((x) => x.id !== id) }));
    const patch = (key) => (id, changes) =>
      setState((s) => ({ ...s, [key]: s[key].map((x) => (x.id === id ? { ...x, ...changes } : x)) }));
    return {
      saveEmployee: upsert('employees'),
      deleteEmployee: remove('employees'),
      saveEntry: upsert('ledger'),
      deleteEntry: remove('ledger'),
      saveProject: upsert('projects'),
      patchProject: patch('projects'),
      deleteProject: remove('projects'),
      saveExpense: upsert('expenses'),
      deleteExpense: remove('expenses'),
      saveItem: upsert('items'),
      deleteItem: (id) =>
        setState((s) => ({
          ...s,
          items: s.items.filter((x) => x.id !== id),
          moves: s.moves.filter((m) => m.itemId !== id),
          projects: s.projects.map((p) => (p.gear ? { ...p, gear: p.gear.filter((g) => g.itemId !== id) } : p)),
        })),
      // Record a stock movement and update the item's counts in one step.
      addMove: (mv) =>
        setState((s) => {
          const move = { ts: Date.now(), ...mv, id: uid() };
          return { ...s, moves: [...s.moves, move], items: s.items.map((it) => (it.id === mv.itemId ? applyMove(it, move, 1) : it)) };
        }),
      // Delete a movement and undo its effect on the item.
      deleteMove: (id) =>
        setState((s) => {
          const move = s.moves.find((m) => m.id === id);
          if (!move) return s;
          return { ...s, moves: s.moves.filter((m) => m.id !== id), items: s.items.map((it) => (it.id === move.itemId ? applyMove(it, move, -1) : it)) };
        }),
      saveSettings: (settings) => setState((s) => ({ ...s, settings: { ...s.settings, ...settings } })),
      exportData: () => JSON.stringify(state),
      exportState: () => state,
      // Replace all data (used by restore). Keeps this phone's app lock, so a backup can't lock you out.
      replaceAll: (d) =>
        setRaw((s) => markAll({
          settings: { ...DEFAULT_SETTINGS, ...(d.settings || {}), lockPin: s.settings.lockPin || '', lockBio: !!s.settings.lockBio },
          employees: d.employees || [],
          ledger: d.ledger || [],
          projects: d.projects || [],
          items: d.items || [],
          moves: d.moves || [],
          expenses: d.expenses || [],
          sync: s.sync,
        })),
      importData: (json) => {
        const d = JSON.parse(json);
        if (!d || !Array.isArray(d.projects) || !Array.isArray(d.employees) || !Array.isArray(d.ledger))
          throw new Error('This is not a backup from this app.');
        setRaw((s) => markAll({
          settings: { ...DEFAULT_SETTINGS, ...(d.settings || {}), lockPin: s.settings.lockPin || '', lockBio: !!s.settings.lockBio },
          employees: d.employees,
          ledger: d.ledger,
          projects: d.projects,
          items: d.items || [],
          moves: d.moves || [],
          expenses: d.expenses || [],
          sync: s.sync,
        }));
      },
      // ---- Two-phone sync ----
      // Mark every record as "to send" (first time this phone shares its data).
      markAllForSync: (opts) => setRaw((s) => markAll(s, opts)),
      // Apply changes that came from the other phone. Does not mark them "to send" again.
      applyRemote: (changes, sent, serverNow, cursorKey, opts) => setRaw((s) => applyRemoteChanges(s, changes, sent, serverNow, cursorKey, opts)),
      // Changes one picture of a booking (docs) or an expense (photos). local = only this phone (where the file is
      // kept), not sent to the other phones; otherwise it is a normal change (for example the picture's cloud copy).
      setPicture: (kind, recId, picId, fields, local) => (local ? setRaw : setState)((s) => {
        const field = PICTURE_FIELDS[kind];
        if (!field) return s;
        return { ...s, [kind]: s[kind].map((r) => (r.id !== recId ? r : { ...r, [field]: (r[field] || []).map((p) => (p.id === picId ? { ...p, ...fields } : p)) })) };
      }),
      // Joining a business: start this phone empty, keep its own lock, theme and language.
      resetForJoin: (localSettings) =>
        setRaw((s) => ({
          settings: { ...DEFAULT_SETTINGS, ...localSettings, lockPin: s.settings.lockPin || '', lockBio: !!s.settings.lockBio, theme: s.settings.theme, lang: s.settings.lang },
          employees: [], ledger: [], projects: [], items: [], moves: [], expenses: [],
          sync: { dirty: {}, tomb: {} },
        })),
    };
  }, [state]);

  // While the saved data is read from the phone: a spinner instead of a blank screen. No text, since the
  // language setting isn't loaded yet; colours are the light theme's (the theme isn't known yet either).
  if (!state) {
    return (
      <View style={{ flex: 1, backgroundColor: '#ffffff', alignItems: 'center', justifyContent: 'center' }} accessibilityLabel="Loading">
        <ActivityIndicator size="large" color="#5a2ee6" />
      </View>
    );
  }
  return <Ctx.Provider value={{ ...state, ...api }}>{children}</Ctx.Provider>;
}

export function useStore() {
  return useContext(Ctx);
}

// ---------- Two-phone sync bookkeeping ----------
// Records are shared between phones. Each changed record gets "u" (time of the change) and is
// marked dirty ("to send"); a deleted one leaves a tombstone so the other phone deletes it too.
export const KINDS = ['projects', 'employees', 'ledger', 'expenses', 'items', 'moves'];
// Where each kind keeps its pictures: { id, uri (this phone's file), cloud (path of the copy in the cloud) }.
export const PICTURE_FIELDS = { projects: 'docs', expenses: 'photos' };
// Settings that belong to this phone only and are never shared.
export const LOCAL_SETTINGS = ['lockPin', 'lockBio', 'theme', 'lang', 'remindersOn', 'remindAt', 'remindBalance', 'lastBackupAt',
  'sheetUrl', 'sheetSecret', 'sheetOn', 'sheetLastAt', 'sheetError', 'teamOn', 'teamCursor', 'teamLastAt', 'teamError', 'role', 'deviceId',
  'signature', 'logo', 'settingsU', 'saasBusinessId', 'cloudCursor', 'cloudLastAt', 'cloudError', 'dismissedNotice', 'cloudInit', 'logoCloudLocal', 'signatureCloudLocal', 'clockOffset'];
export const sharedSettings = (st) => {
  const out = {};
  Object.keys(st || {}).forEach((k) => { if (!LOCAL_SETTINGS.includes(k)) out[k] = st[k]; });
  return out;
};

// The phone's clock can be wrong. Cloud sync tells us the server's time; changes are stamped with the corrected time
// so "newest change wins" compares like with like across phones.
let clockOffset = 0;
export const setClockOffset = (ms) => { clockOffset = Number.isFinite(Number(ms)) ? Number(ms) : 0; };
export const nowMs = () => Date.now() + clockOffset;

export function track(prev, next) {
  if (!prev || next === prev) return next;
  const now = nowMs();
  const sync = { dirty: { ...((prev.sync && prev.sync.dirty) || {}) }, tomb: { ...((prev.sync && prev.sync.tomb) || {}) } };
  const out = { ...next };
  KINDS.forEach((k) => {
    if (next[k] === prev[k]) return;
    const before = new Map((prev[k] || []).map((x) => [x.id, x]));
    const ids = new Set();
    out[k] = (next[k] || []).map((x) => {
      ids.add(x.id);
      if (before.get(x.id) === x) return x;
      const key = k + ':' + x.id;
      sync.dirty[key] = true;
      delete sync.tomb[key];
      return { ...x, u: now };
    });
    before.forEach((_, id) => { if (!ids.has(id)) { sync.tomb[k + ':' + id] = now; sync.dirty[k + ':' + id] = true; } });
  });
  if (next.settings !== prev.settings && JSON.stringify(sharedSettings(next.settings)) !== JSON.stringify(sharedSettings(prev.settings))) {
    out.settings = { ...next.settings, settingsU: now };
    sync.dirty['settings:main'] = true;
  }
  out.sync = sync;
  return out;
}

// Marks every record (and, unless opts.settings is false, the shared settings) to be sent.
export function markAll(s, opts = {}) {
  const now = nowMs();
  const dirty = { ...((s.sync && s.sync.dirty) || {}) };
  const out = { ...s };
  KINDS.forEach((k) => { out[k] = (s[k] || []).map((x) => { dirty[k + ':' + x.id] = true; return x.u ? x : { ...x, u: now }; }); });
  if (opts.settings !== false) {
    dirty['settings:main'] = true;
    out.settings = { ...s.settings, settingsU: s.settings.settingsU || now };
  }
  out.sync = { dirty, tomb: { ...((s.sync && s.sync.tomb) || {}) } };
  return out;
}

// Pictures stay on the phone that took them; keep this phone's copy when a newer record arrives.
function keepLocalPictures(remote, local) {
  if (!local) return remote;
  const merge = (rl, ll) => (rl || []).map((d) => { const mine = (ll || []).find((x) => x.id === d.id); return mine && mine.uri ? { ...d, uri: mine.uri } : d; });
  const r = { ...remote };
  if (remote.docs) r.docs = merge(remote.docs, local.docs);
  if (remote.photos) r.photos = merge(remote.photos, local.photos);
  return r;
}

// cursorKey: where this phone remembers how far it has fetched (cloudCursor for cloud sync).
// opts.forceSettings: take the shared settings that arrive even if this phone's are newer (first cloud sync).
export function applyRemoteChanges(s, changes, sent, serverNow, cursorKey = 'teamCursor', opts = {}) {
  const out = { ...s, sync: { dirty: { ...s.sync.dirty }, tomb: { ...s.sync.tomb } } };
  (changes || []).forEach((ch) => {
    const [kind, ...rest] = String(ch.key).split(':');
    const id = rest.join(':');
    if (kind === 'settings') {
      if (ch.data && (opts.forceSettings || Number(ch.u) > Number(s.settings.settingsU || 0))) {
        const mine = {};
        LOCAL_SETTINGS.forEach((k) => { if (k in out.settings) mine[k] = out.settings[k]; });
        out.settings = { ...out.settings, ...ch.data, ...mine, settingsU: Number(ch.u) };
        if (opts.forceSettings) delete out.sync.dirty[ch.key];
      }
      return;
    }
    if (!KINDS.includes(kind)) return;
    const list = out[kind];
    const local = list.find((x) => x.id === id);
    let localU = Math.max(Number((local && local.u) || 0), Number(out.sync.tomb[ch.key] || 0));
    // A change stamped in the future by a wrong clock on this phone must not block everyone else's changes for ever:
    // the server keeps times at most 10 minutes ahead of its own clock.
    if (opts.serverNow) localU = Math.min(localU, Number(opts.serverNow) + 600000);
    if (Number(ch.u) <= localU) return; // this phone has the same or a newer version
    if (ch.deleted) {
      out[kind] = list.filter((x) => x.id !== id);
      out.sync.tomb[ch.key] = Number(ch.u);
    } else if (ch.data) {
      const rec = keepLocalPictures({ ...ch.data, id, u: Number(ch.u) }, local);
      out[kind] = local ? list.map((x) => (x.id === id ? rec : x)) : [...list, rec];
      delete out.sync.tomb[ch.key];
    }
    delete out.sync.dirty[ch.key];
  });
  // What was sent is no longer "to send", unless it changed again while sending.
  Object.entries(sent || {}).forEach(([key, u]) => {
    const [kind, ...rest] = key.split(':');
    const id = rest.join(':');
    const cur = kind === 'settings' ? out.settings.settingsU : ((out[kind] || []).find((x) => x.id === id) || {}).u || out.sync.tomb[key];
    if (Number(cur || 0) <= Number(u)) delete out.sync.dirty[key];
  });
  let offset = out.settings.clockOffset || 0;
  if (opts.serverNow) { offset = Number(opts.serverNow) - Date.now(); setClockOffset(offset); }
  out.settings = cursorKey === 'cloudCursor'
    ? { ...out.settings, cloudCursor: serverNow, cloudLastAt: new Date().toISOString(), cloudError: '', clockOffset: offset }
    : { ...out.settings, teamCursor: serverNow, teamLastAt: new Date().toISOString(), teamError: '' };
  return out;
}

// in: bought / added · out: used up, sold, lost · repair: sent for repair · fixed: back from repair
// adjust: stock count corrected (qty is the difference, can be negative).
function applyMove(it, m, sign) {
  const q = n(m.qty) * sign;
  const qty = n(it.qty), repair = n(it.repair);
  switch (m.type) {
    case 'in': case 'adjust': return { ...it, qty: qty + q };
    case 'out': return { ...it, qty: qty - q };
    case 'repair': return { ...it, repair: Math.max(0, repair + q) };
    case 'fixed': return { ...it, repair: Math.max(0, repair - q) };
    default: return it;
  }
}

// Sorted views used by several screens.
export function useSorted() {
  const s = useStore();
  return useMemo(
    () => ({
      employees: [...s.employees].sort((a, b) => String(a.name).localeCompare(String(b.name))),
      ledger: [...s.ledger].sort(
        (a, b) => String(b.date).localeCompare(String(a.date)) || (b.ts || 0) - (a.ts || 0)
      ),
      projects: [...s.projects].sort((a, b) => String(a.bookingDate).localeCompare(String(b.bookingDate))),
      items: [...s.items].sort((a, b) => String(a.category).localeCompare(String(b.category)) || String(a.name).localeCompare(String(b.name))),
      moves: [...s.moves].sort((a, b) => String(b.date).localeCompare(String(a.date)) || (b.ts || 0) - (a.ts || 0)),
      expenses: [...s.expenses].sort((a, b) => String(b.date).localeCompare(String(a.date)) || (b.ts || 0) - (a.ts || 0)),
    }),
    [s.employees, s.ledger, s.projects, s.items, s.moves, s.expenses]
  );
}
