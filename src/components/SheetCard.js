import React, { useState } from 'react';
import { Linking, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Card, T, Btn, BtnRow, ConfirmBtn, Field, Icon, LinkBtn, toast } from './ui';
import { useStore } from '../store';
import { useTheme } from '../theme';
import { sheetsScript } from '../sheetsScript';
import { isSheetUrl, newSecret, syncToSheet } from '../sheetsSync';

const ago = (iso) => {
  if (!iso) return '';
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return min + ' min ago';
  const h = Math.round(min / 60);
  return h < 24 ? h + ' hour' + (h === 1 ? '' : 's') + ' ago' : Math.round(h / 24) + ' days ago';
};

function Step({ n, title, children }) {
  const c = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: 10 }}>
      <View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: c.accent, alignItems: 'center', justifyContent: 'center' }}>
        <T size={13} weight="900" color={c.accentInk}>{n}</T>
      </View>
      <View style={{ flex: 1, gap: 6, minWidth: 0 }}>
        <T weight="800">{title}</T>
        {children}
      </View>
    </View>
  );
}

// Connects the app to the user's own Google Sheet and shows the sync status.
export default function SheetCard() {
  const c = useTheme();
  const store = useStore();
  const { settings, saveSettings } = store;
  const connected = !!settings.sheetOn && isSheetUrl(settings.sheetUrl);
  const [setup, setSetup] = useState(false);
  const [url, setUrl] = useState(settings.sheetUrl || '');
  const [busy, setBusy] = useState(false);
  const secret = settings.sheetSecret;

  const start = () => {
    if (!secret) saveSettings({ sheetSecret: newSecret() });
    setSetup(true);
  };
  const copyScript = async () => {
    const s = secret || newSecret();
    if (!secret) saveSettings({ sheetSecret: s });
    try {
      await Clipboard.setStringAsync(sheetsScript(s));
      toast('Script copied. Paste it in Apps Script.');
    } catch (e) {
      toast('Couldn’t copy. Try again.');
    }
  };
  const sync = async (link) => {
    const u = String(link || settings.sheetUrl || '').trim();
    if (!isSheetUrl(u)) {
      return toast(/docs\.google\.com\/spreadsheets/.test(u)
        ? 'That is the sheet’s link. Paste the Web app link from step 3 (ends with /exec).'
        : 'Paste the Web app link. It starts with https://script.google.com/macros/s/ and ends with /exec');
    }
    setBusy(true);
    try {
      await syncToSheet(u, secret, store.exportState());
      saveSettings({ sheetUrl: u, sheetOn: true, sheetLastAt: new Date().toISOString(), sheetError: '' });
      setSetup(false);
      toast('Google Sheet updated');
    } catch (e) {
      saveSettings({ sheetError: e.message });
      toast(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Icon name="grid-outline" size={20} color={c.good} />
        <T weight="800" size={17} style={{ flex: 1 }}>Google Sheet</T>
      </View>
      <T muted size={13}>
        Keeps a Google Sheet up to date with all your data: bookings, payments, expenses, customers, staff and stock, including Aadhaar numbers. Open it on any phone or computer, or share it with your accountant.
      </T>

      {connected && !setup ? (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: settings.sheetError ? c.badBg : c.goodBg, borderRadius: 14, padding: 12 }}>
            <Icon name={settings.sheetError ? 'alert-circle' : 'checkmark-circle'} size={20} color={settings.sheetError ? c.bad : c.good} />
            <T weight="700" size={13} color={settings.sheetError ? c.bad : c.good} style={{ flex: 1 }}>
              {settings.sheetError ? settings.sheetError : 'Connected. Last updated ' + (ago(settings.sheetLastAt) || 'not yet') + '. Updates by itself about half a minute after changes, when there is internet.'}
            </T>
          </View>
          <BtnRow>
            <Btn title={busy ? 'Updating…' : 'Sync now'} onPress={() => sync()} disabled={busy} />
            <ConfirmBtn title="Disconnect" confirmTitle="Tap again to disconnect" onConfirm={() => { saveSettings({ sheetOn: false }); toast('Google Sheet disconnected'); }} />
          </BtnRow>
          <LinkBtn onPress={() => setSetup(true)}>Show set-up steps again</LinkBtn>
        </>
      ) : !setup ? (
        <Btn variant="secondary" title="Connect a Google Sheet" onPress={start} />
      ) : (
        <View style={{ gap: 14 }}>
          <Step n="1" title="Make a new Google Sheet">
            <T muted size={12.5}>Sign in with your Google account. Give the sheet a name, like “Regal Music data”.</T>
            <Btn variant="secondary" title="Open sheets.new" onPress={() => Linking.openURL('https://sheets.new').catch(() => toast('Open sheets.new in your browser.'))} />
          </Step>
          <Step n="2" title="Add the script">
            <T muted size={12.5}>In the sheet: Extensions → Apps Script. Delete what is there, paste the script, and press Save (the disk icon).</T>
            <Btn variant="secondary" title="Copy script" onPress={copyScript} />
          </Step>
          <Step n="3" title="Deploy it as a web app">
            <T muted size={12.5}>
              Deploy → New deployment → the gear icon → Web app. Set “Execute as: Me” and “Who has access: Anyone”, then Deploy. Allow access when Google asks (Advanced → Go to project). Copy the Web app URL.
            </T>
          </Step>
          <Step n="4" title="Paste the link here">
            <Field label="Web app URL" value={url} onChangeText={setUrl} placeholder="https://script.google.com/macros/s/…/exec" autoCapitalize="none" />
            {url && !isSheetUrl(url) ? (
              <T size={12} color={c.bad}>
                {/docs\.google\.com\/spreadsheets/.test(url)
                  ? 'That is the sheet’s own link. The app needs the Web app link from step 3: it starts with https://script.google.com/macros/s/ and ends with /exec'
                  : /script\.google\.com\/.*\/dev$/.test(url)
                    ? 'That is the test link (ends with /dev). Use the Web app URL from Deploy → New deployment; it ends with /exec'
                    : 'The link should start with https://script.google.com/macros/s/ and end with /exec'}
              </T>
            ) : null}
          </Step>
          <BtnRow>
            <Btn title={busy ? 'Connecting…' : 'Connect and sync'} onPress={() => sync(url)} disabled={busy} />
            <Btn variant="secondary" title="Cancel" onPress={() => setSetup(false)} />
          </BtnRow>
        </View>
      )}

      <T muted size={12.5}>
        The sheet holds customers’ Aadhaar and mobile numbers. Share it only with people you trust, and never with “Anyone with the link”. Changes made in the sheet are not sent back to the app; the app rewrites the sheet on each sync.
      </T>
    </Card>
  );
}
