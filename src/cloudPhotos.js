// Photos in the cloud: booking documents, expense bill photos, the logo and the signature are copied to the
// business's private folder in Supabase Storage (bucket "photos", folder = business id), so every phone of the
// business sees them. Each phone keeps its own copy of the file; the records only carry the cloud path.
import { useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';
import * as FileSystem from 'expo-file-system';
import { PICTURE_FIELDS, useStore } from './store';
import { authHeaders, saasEnabled } from './saas';
import { SAAS_URL } from './saasConfig';

const BUCKET = 'photos';
const EVERY_MS = 60 * 1000;
const AFTER_CHANGE_MS = 3 * 1000;
const MAX_TRIES = 3; // per picture while the app is open; tried again next time it opens
const DIR = FileSystem.documentDirectory ? FileSystem.documentDirectory + 'booking-docs/' : null;
const web = Platform.OS === 'web' || !DIR;
const base = () => SAAS_URL.replace(/\/+$/, '') + '/storage/v1/object/';
const safe = (v) => String(v || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80);

// Short fingerprint of a picture's text, so a changed logo gets a new name.
function fingerprint(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36) + text.length.toString(36);
}
const mimeOf = (dataUri) => (String(dataUri).startsWith('data:image/png') ? 'image/png' : 'image/jpeg');

async function upload(path, { fileUri, dataUri }, mime) {
  const h = await authHeaders();
  if (!h) throw new Error('offline');
  const headers = { apikey: h.apikey, Authorization: h.Authorization, 'Content-Type': mime, 'x-upsert': 'true' };
  const url = base() + BUCKET + '/' + path;
  if (web) {
    const blob = await (await fetch(dataUri || fileUri)).blob();
    const res = await fetch(url, { method: 'POST', headers, body: blob });
    if (!res.ok) throw new Error('upload ' + res.status);
    return;
  }
  let from = fileUri;
  if (!from && dataUri) {
    from = FileSystem.cacheDirectory + 'up-' + safe(path) + (mime === 'image/png' ? '.png' : '.jpg');
    await FileSystem.writeAsStringAsync(from, String(dataUri).split(',')[1] || '', { encoding: FileSystem.EncodingType.Base64 });
  }
  const res = await FileSystem.uploadAsync(url, from, { httpMethod: 'POST', uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT, headers });
  if (dataUri) FileSystem.deleteAsync(from, { idempotent: true }).catch(() => {});
  if (res.status < 200 || res.status >= 300) throw new Error('upload ' + res.status);
}

// Downloads a cloud picture. asData: return a data: URI (logo, signature, and every picture in a browser);
// otherwise save it as a file in the app's folder and return the file's address.
async function download(path, { asData, fileName, mime = 'image/jpeg' }) {
  const h = await authHeaders();
  if (!h) throw new Error('offline');
  const headers = { apikey: h.apikey, Authorization: h.Authorization };
  const url = base() + 'authenticated/' + BUCKET + '/' + path;
  if (web) {
    const res = await fetch(url, { headers });
    if (!res.ok) throw new Error('download ' + res.status);
    const blob = await res.blob();
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).replace(/^data:[^;,]*/, 'data:' + mime));
      r.onerror = () => reject(new Error('read'));
      r.readAsDataURL(blob);
    });
  }
  const dest = asData ? FileSystem.cacheDirectory + 'dl-' + safe(path) : DIR + fileName;
  if (!asData) await FileSystem.makeDirectoryAsync(DIR, { intermediates: true }).catch(() => {});
  const res = await FileSystem.downloadAsync(url, dest, { headers });
  if (res.status < 200 || res.status >= 300) {
    await FileSystem.deleteAsync(dest, { idempotent: true }).catch(() => {});
    throw new Error('download ' + res.status);
  }
  if (!asData) return dest;
  const b64 = await FileSystem.readAsStringAsync(dest, { encoding: FileSystem.EncodingType.Base64 });
  FileSystem.deleteAsync(dest, { idempotent: true }).catch(() => {});
  return 'data:' + mime + ';base64,' + b64;
}

// Removes a picture's cloud copy (when it is deleted on this phone). Best effort.
export async function deleteCloudPhoto(path) {
  if (!path || !saasEnabled()) return;
  try {
    const h = await authHeaders();
    if (!h) return;
    await fetch(base() + BUCKET + '/' + path, { method: 'DELETE', headers: { apikey: h.apikey, Authorization: h.Authorization } });
  } catch (e) {}
}

// What needs doing now: pictures to send up and pictures to fetch.
export function photoJobs(state, businessId) {
  const jobs = [];
  Object.entries(PICTURE_FIELDS).forEach(([kind, field]) => {
    (state[kind] || []).forEach((rec) => {
      (rec[field] || []).forEach((p) => {
        if (!p || !p.id) return;
        const hasFile = !!p.uri && !String(p.uri).startsWith('backup:');
        if (hasFile && !p.cloud) jobs.push({ type: 'up', kind, recId: rec.id, pic: p, path: businessId + '/' + safe(p.id) + '.jpg' });
        else if (!p.uri && p.cloud) jobs.push({ type: 'down', kind, recId: rec.id, pic: p });
      });
    });
  });
  // Logo and signature: the business's copy (shared setting logoCloud / signatureCloud) and this phone's
  // (LogoCloudLocal / signatureCloudLocal: which cloud copy this phone has).
  [['logo', 'png'], ['signature', 'jpg']].forEach(([key, ext]) => {
    const s = state.settings || {};
    const cloud = s[key + 'Cloud'] || '';
    const have = s[key + 'CloudLocal'] || '';
    const pic = s[key] || '';
    if (cloud !== have) {
      // Another phone changed it: take theirs (or remove it).
      jobs.push({ type: cloud ? 'down-setting' : 'clear-setting', key, path: cloud });
    } else if (pic && String(pic).startsWith('data:image/')) {
      const path = businessId + '/' + key + '-' + fingerprint(pic) + '.' + (mimeOf(pic) === 'image/png' ? 'png' : 'jpg');
      if (path !== cloud) jobs.push({ type: 'up-setting', key, path, old: cloud });
    } else if (!pic && cloud) {
      jobs.push({ type: 'remove-setting', key, old: cloud }); // removed on this phone
    }
  });
  return jobs;
}

async function runJob(store, job) {
  if (job.type === 'up') {
    await upload(job.path, { fileUri: web ? null : job.pic.uri, dataUri: web ? job.pic.uri : null }, 'image/jpeg');
    store.setPicture(job.kind, job.recId, job.pic.id, { cloud: job.path });
  } else if (job.type === 'down') {
    const uri = await download(job.pic.cloud, { asData: web, fileName: safe(job.pic.id) + '.jpg' });
    store.setPicture(job.kind, job.recId, job.pic.id, { uri }, true);
  } else if (job.type === 'up-setting') {
    const pic = store.exportState().settings[job.key];
    await upload(job.path, { dataUri: pic }, mimeOf(pic));
    store.saveSettings({ [job.key + 'Cloud']: job.path, [job.key + 'CloudLocal']: job.path });
    if (job.old) deleteCloudPhoto(job.old);
  } else if (job.type === 'down-setting') {
    const uri = await download(job.path, { asData: true, mime: /\.png$/.test(job.path) ? 'image/png' : 'image/jpeg' });
    store.saveSettings({ [job.key]: uri, [job.key + 'CloudLocal']: job.path });
  } else if (job.type === 'clear-setting') {
    store.saveSettings({ [job.key]: '', [job.key + 'CloudLocal']: '' });
  } else if (job.type === 'remove-setting') {
    store.saveSettings({ [job.key + 'Cloud']: '', [job.key + 'CloudLocal']: '' });
    deleteCloudPhoto(job.old);
  }
}

const jobId = (j) => j.type + ':' + (j.pic ? j.pic.id : j.key + ':' + (j.path || ''));

// Runs in the background next to CloudSync. Waits for the first cloud sync, so this phone knows the business's
// pictures before sending its own logo or signature.
export function CloudPhotos() {
  const store = useStore();
  const latest = useRef(store);
  latest.current = store;
  const busy = useRef(false);
  const tries = useRef({});
  const on = saasEnabled();
  const s = store.settings;
  const ready = on && !!s.cloudInit && !!s.saasBusinessId;

  const run = async () => {
    if (!ready || busy.current) return;
    busy.current = true;
    try {
      const h = await authHeaders();
      if (!h || !h.businessId) return;
      for (let i = 0; i < 200; i += 1) {
        const job = photoJobs(latest.current.exportState(), h.businessId).find((j) => (tries.current[jobId(j)] || 0) < MAX_TRIES);
        if (!job) break;
        try {
          await runJob(latest.current, job);
        } catch (e) {
          tries.current[jobId(job)] = (tries.current[jobId(job)] || 0) + 1;
          if (e.message === 'offline') break;
        }
        // Let the store take in the change before looking for the next job.
        await new Promise((r) => setTimeout(r, 300));
      }
    } finally {
      busy.current = false;
    }
  };

  const timer = useRef(null);
  useEffect(() => {
    if (!ready) return undefined;
    clearTimeout(timer.current);
    timer.current = setTimeout(run, AFTER_CHANGE_MS);
    return () => clearTimeout(timer.current);
  }, [ready, store.projects, store.expenses, s.logo, s.signature, s.logoCloud, s.signatureCloud]);
  useEffect(() => {
    if (!ready) return undefined;
    const iv = setInterval(run, EVERY_MS);
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') { tries.current = {}; run(); } });
    return () => { clearInterval(iv); sub.remove(); };
  }, [ready]);
  return null;
}
