// Backup file and restore.
// A backup is one .json file with everything: bookings, staff, stock, expenses, settings,
// the signature, and the booking documents and expense bill photos (stored inside the file).
// It does not carry the app lock PIN, so restoring on another phone never locks you out.
import { Platform } from 'react-native';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as DocumentPicker from 'expo-document-picker';

export const BACKUP_APP = 'regal-music-manager';
export const BACKUP_VERSION = 2;
export const BACKUP_EVERY_DAYS = 7;
const DOC_DIR = FileSystem.documentDirectory ? FileSystem.documentDirectory + 'booking-docs/' : null;
const isFile = (uri) => typeof uri === 'string' && uri.startsWith('file:');
const pad = (x) => String(x).padStart(2, '0');
const stamp = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// Every picture that lives in a separate file on the phone: booking documents and bill photos.
function pictures(data) {
  const list = [];
  (data.projects || []).forEach((p) => (p.docs || []).forEach((d) => list.push(d)));
  (data.expenses || []).forEach((e) => (e.photos || []).forEach((ph) => list.push(ph)));
  return list;
}

export function counts(data) {
  const pics = pictures(data);
  return {
    bookings: (data.projects || []).length,
    staff: (data.employees || []).length,
    items: (data.items || []).length,
    expenses: (data.expenses || []).length,
    pictures: pics.length,
  };
}

// Builds the backup file text. Pictures saved as files are read in and stored inside the backup.
export async function buildBackup(state) {
  const data = JSON.parse(JSON.stringify(state));
  delete data.settings.lockPin;
  delete data.settings.lockBio;
  const files = {};
  let missing = 0;
  for (const pic of pictures(data)) {
    if (!isFile(pic.uri)) continue; // already inside the data (browser, or older photos)
    try {
      files[pic.id] = await FileSystem.readAsStringAsync(pic.uri, { encoding: FileSystem.EncodingType.Base64 });
      pic.uri = 'backup:' + pic.id;
    } catch (e) {
      missing += 1; // file was removed from the phone; keep the entry without a picture
      pic.uri = '';
    }
  }
  const backup = { app: BACKUP_APP, version: BACKUP_VERSION, createdAt: new Date().toISOString(), business: data.settings.name || '', data, files };
  return { text: JSON.stringify(backup), counts: counts(data), missing };
}

// Saves the backup: share sheet on a phone (Drive, WhatsApp, email, Files), download in a browser.
export async function saveBackup(state) {
  const { text, counts: c, missing } = await buildBackup(state);
  const name = ((state.settings.name || 'Business').replace(/[^A-Za-z0-9]+/g, '-') + '-backup-' + stamp() + '.json').replace(/-+/g, '-');
  if (Platform.OS === 'web') {
    const blob = new Blob([text], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  } else {
    const uri = FileSystem.cacheDirectory + name;
    await FileSystem.writeAsStringAsync(uri, text);
    if (!(await Sharing.isAvailableAsync())) throw new Error('no-share');
    await Sharing.shareAsync(uri, { mimeType: 'application/json', dialogTitle: 'Save backup', UTI: 'public.json' });
  }
  return { name, counts: c, missing, size: text.length };
}

// Reads a backup chosen by the user. Returns the text, or null if they cancelled.
export async function pickBackupText() {
  const res = await DocumentPicker.getDocumentAsync({ type: ['application/json', 'text/plain', '*/*'], copyToCacheDirectory: true, multiple: false });
  if (res.canceled || !res.assets || !res.assets[0]) return null;
  const a = res.assets[0];
  if (Platform.OS === 'web') {
    if (a.file && a.file.text) return a.file.text();
    return (await fetch(a.uri)).text();
  }
  return FileSystem.readAsStringAsync(a.uri);
}

// Checks a backup and returns what's in it. Accepts new backup files and older plain backups.
export function readBackup(text) {
  let raw;
  try {
    raw = JSON.parse(String(text || '').trim());
  } catch (e) {
    throw new Error('This file isn’t a backup from this app.');
  }
  const isNew = raw && raw.app === BACKUP_APP && raw.data;
  const data = isNew ? raw.data : raw;
  if (!data || !Array.isArray(data.projects) || !Array.isArray(data.employees) || !Array.isArray(data.ledger)) {
    throw new Error('This file isn’t a backup from this app.');
  }
  return { data, files: (isNew && raw.files) || {}, createdAt: isNew ? raw.createdAt : null, business: (isNew && raw.business) || (data.settings && data.settings.name) || '', counts: counts(data) };
}

// Puts the pictures back (as files on a phone, inline in a browser) and returns the data to load.
export async function preparedData(backup) {
  const data = JSON.parse(JSON.stringify(backup.data));
  if (DOC_DIR && Platform.OS !== 'web') await FileSystem.makeDirectoryAsync(DOC_DIR, { intermediates: true }).catch(() => {});
  for (const pic of pictures(data)) {
    if (!String(pic.uri || '').startsWith('backup:')) continue;
    const b64 = backup.files[pic.id];
    if (!b64) { pic.uri = ''; continue; }
    if (Platform.OS === 'web' || !DOC_DIR) pic.uri = 'data:image/jpeg;base64,' + b64;
    else {
      const dest = DOC_DIR + pic.id + '.jpg';
      await FileSystem.writeAsStringAsync(dest, b64, { encoding: FileSystem.EncodingType.Base64 });
      pic.uri = dest;
    }
  }
  return data;
}

export const daysSince = (isoTime) => (isoTime ? Math.floor((Date.now() - new Date(isoTime).getTime()) / 86400000) : null);
