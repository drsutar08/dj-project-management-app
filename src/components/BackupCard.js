import React, { useState } from 'react';
import { View } from 'react-native';
import { Card, T, Btn, BtnRow, ConfirmBtn, Field, Icon, LinkBtn, MoneyRow, toast } from './ui';
import { useStore } from '../store';
import { useTheme } from '../theme';
import { BACKUP_EVERY_DAYS, daysSince, pickBackupText, preparedData, readBackup, saveBackup } from '../backup';
import { dmy } from '../utils';

// The calendar day of a saved time, in the phone's own time zone (the time is stored in UTC).
const isoDay = (t) => {
  if (!t) return '';
  const d = new Date(t);
  if (isNaN(d)) return '';
  const p = (x) => String(x).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
};
const ago = (days) => (days === 0 ? 'today' : days === 1 ? 'yesterday' : days + ' days ago');

// Saves a backup file and records when. Shared by Settings and the Home reminder.
export function useSaveBackup() {
  const store = useStore();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const r = await saveBackup(store.exportState());
      store.saveSettings({ lastBackupAt: new Date().toISOString() });
      toast(`Backup saved: ${r.counts.bookings} bookings${r.counts.pictures ? ', ' + r.counts.pictures + ' photos' : ''}`);
    } catch (e) {
      toast(e && e.message === 'no-share' ? 'Sharing isn’t available on this phone.' : 'Couldn’t make the backup. Try again.');
    } finally {
      setBusy(false);
    }
  };
  return [run, busy];
}

export default function BackupCard() {
  const c = useTheme();
  const { settings, saveSettings, replaceAll, importData } = useStore();
  const [save, saving] = useSaveBackup();
  const [pending, setPending] = useState(null); // backup read from a file, waiting for confirmation
  const [busy, setBusy] = useState(false);
  const [oldText, setOldText] = useState(null); // null = hidden
  const days = daysSince(settings.lastBackupAt);
  const late = days == null || days >= BACKUP_EVERY_DAYS;

  const choose = async () => {
    setBusy(true);
    try {
      const text = await pickBackupText();
      if (text == null) return;
      setPending(readBackup(text));
    } catch (e) {
      toast(e && e.message ? e.message : 'Couldn’t read that file.');
    } finally {
      setBusy(false);
    }
  };
  const restore = async () => {
    setBusy(true);
    try {
      const data = await preparedData(pending);
      replaceAll(data);
      saveSettings({ lastBackupAt: pending.createdAt || new Date().toISOString() });
      setPending(null);
      toast('Backup restored');
    } catch (e) {
      toast('Couldn’t restore this backup. Nothing was changed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card style={{ gap: 12 }}>
      <T weight="800" size={17}>Backup</T>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: late ? c.warnBg : c.goodBg, borderRadius: 14, padding: 12 }}>
        <Icon name={late ? 'alert-circle' : 'checkmark-circle'} size={20} color={late ? c.warn : c.good} />
        <T weight="700" color={late ? c.warn : c.good} style={{ flex: 1 }}>
          {days == null ? 'No backup yet. Your records are only on this phone.' : 'Last backup ' + ago(days) + ' (' + dmy(isoDay(settings.lastBackupAt)) + ').'}
        </T>
      </View>
      <T muted size={13}>
        One file with everything: bookings, staff, stock, expenses, settings, signature, documents and bill photos. Save it to Google Drive, send it to yourself on WhatsApp, or email it.
      </T>
      <Btn title={saving ? 'Making backup…' : 'Save backup file'} onPress={save} disabled={saving} />

      {pending ? (
        <View style={{ gap: 10, borderWidth: 1.5, borderColor: c.bad, borderRadius: 16, padding: 12 }}>
          <T weight="800">Restore this backup?</T>
          <Card style={{ gap: 6 }}>
            {pending.business ? <MoneyRow label="Business" value={pending.business} /> : null}
            <MoneyRow label="Made on" value={pending.createdAt ? dmy(isoDay(pending.createdAt)) : 'Older backup'} />
            <MoneyRow label="Bookings" value={String(pending.counts.bookings)} />
            <MoneyRow label="Staff" value={String(pending.counts.staff)} />
            <MoneyRow label="Stock items" value={String(pending.counts.items)} />
            <MoneyRow label="Expenses" value={String(pending.counts.expenses)} />
            <MoneyRow label="Documents & photos" value={String(pending.counts.pictures)} />
          </Card>
          <T size={13} color={c.bad}>This replaces everything on this phone with the backup. This phone’s app lock stays as it is.</T>
          <BtnRow>
            <ConfirmBtn title={busy ? 'Restoring…' : 'Replace with this backup'} confirmTitle="Tap again to replace" onConfirm={restore} />
            <Btn variant="secondary" title="Cancel" onPress={() => setPending(null)} />
          </BtnRow>
        </View>
      ) : (
        <Btn variant="secondary" title={busy ? 'Opening…' : 'Restore from backup file'} onPress={choose} disabled={busy} />
      )}

      <T muted size={12.5}>The backup has customers’ Aadhaar and mobile numbers. Keep the file private, and don’t share it in groups.</T>

      {oldText == null ? (
        <LinkBtn onPress={() => setOldText('')}>Restore an old text backup</LinkBtn>
      ) : (
        <View style={{ gap: 8 }}>
          <Field label="Paste an old backup here" value={oldText} onChangeText={setOldText} multiline />
          <BtnRow>
            <ConfirmBtn
              title="Restore pasted backup"
              confirmTitle="Tap again to replace"
              onConfirm={() => {
                try {
                  readBackup(oldText);
                  importData(oldText);
                  setOldText(null);
                  toast('Backup restored');
                } catch (e) {
                  toast(e.message || 'That backup couldn’t be read.');
                }
              }}
            />
            <Btn variant="secondary" title="Cancel" onPress={() => setOldText(null)} />
          </BtnRow>
        </View>
      )}
    </Card>
  );
}
