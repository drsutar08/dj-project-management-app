import React, { useState } from 'react';
import { View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Card, T, Btn, BtnRow, ConfirmBtn, Field, Icon, toast } from './ui';
import { useStore } from '../store';
import { useTheme } from '../theme';
import { isSheetUrl } from '../sheetsSync';
import { makeJoinCode, newDeviceId, readJoinCode, syncTeam } from '../teamSync';
import { shareText } from '../share';

const ago = (iso) => {
  if (!iso) return 'not yet';
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return min + ' min ago';
  const h = Math.round(min / 60);
  return h < 24 ? h + ' h ago' : Math.round(h / 24) + ' days ago';
};

// Two phones for one business: the owner shares a join code; the manager's phone joins with it.
export default function TeamCard() {
  const c = useTheme();
  const store = useStore();
  const { settings, saveSettings } = store;
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState('');
  const [joinInfo, setJoinInfo] = useState(null);
  const sheetReady = !!settings.sheetOn && isSheetUrl(settings.sheetUrl) && !!settings.sheetSecret;
  const manager = settings.role === 'manager';
  const sharing = !!settings.teamOn && sheetReady;
  const waiting = Object.keys((store.sync && store.sync.dirty) || {}).length;

  const syncNow = async () => {
    setBusy(true);
    try {
      const r = await syncTeam(store.exportState());
      store.applyRemote(r.changes, r.sent, r.now);
      toast(r.changes.length || r.sentCount ? 'Phones in step' : 'Already up to date');
    } catch (e) {
      saveSettings({ teamError: e.message });
      toast(e.message);
    } finally {
      setBusy(false);
    }
  };
  const status = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: settings.teamError ? c.badBg : c.goodBg, borderRadius: 14, padding: 12 }}>
      <Icon name={settings.teamError ? 'alert-circle' : 'sync'} size={20} color={settings.teamError ? c.bad : c.good} />
      <T weight="700" size={13} color={settings.teamError ? c.bad : c.good} style={{ flex: 1 }}>
        {settings.teamError ? settings.teamError : 'In step with the other phone. Last exchange ' + ago(settings.teamLastAt) + (waiting ? ' · ' + waiting + ' change' + (waiting === 1 ? '' : 's') + ' waiting to send' : '') + '.'}
      </T>
    </View>
  );

  // ---------- Manager phone ----------
  if (manager && sharing) {
    return (
      <Card style={{ gap: 12 }}>
        <T weight="800" size={17}>Two phones</T>
        <T muted size={13}>This is a manager phone for {settings.name || 'the business'}. Bookings, payments, staff, stock and expenses are shared with the owner’s phone. Profit & loss, business settings and deleting are on the owner’s phone only.</T>
        {status}
        <Btn title={busy ? 'Syncing…' : 'Sync now'} onPress={syncNow} disabled={busy} />
        <ConfirmBtn
          title="Leave and clear this phone"
          confirmTitle="Tap again: removes the business data from this phone"
          onConfirm={() => { store.resetForJoin({ role: 'owner', teamOn: false, sheetOn: false, sheetUrl: '', sheetSecret: '', deviceId: newDeviceId() }); toast('This phone has left the business'); }}
        />
      </Card>
    );
  }

  // ---------- Owner phone, sharing on ----------
  if (sharing) {
    const joinCode = makeJoinCode(settings);
    return (
      <Card style={{ gap: 12 }}>
        <T weight="800" size={17}>Two phones</T>
        {status}
        <T weight="800">Add the manager’s phone</T>
        <T muted size={12.5}>1. Install this app on the manager’s phone. 2. There: Settings → Two phones → Join a business with a code. 3. Paste this code.</T>
        <View style={{ backgroundColor: c.surface2, borderRadius: 12, padding: 10 }}>
          <T size={11.5} selectable numberOfLines={3}>{joinCode}</T>
        </View>
        <BtnRow>
          <Btn variant="secondary" title="Copy code" onPress={async () => { try { await Clipboard.setStringAsync(joinCode); toast('Join code copied'); } catch (e) { toast('Couldn’t copy.'); } }} />
          <Btn variant="secondary" title="Send code" onPress={() => shareText('Join ' + (settings.name || 'the business') + ' in Regal Music Manager:\n\n' + joinCode)} />
        </BtnRow>
        <T muted size={12.5}>The code lets a phone read and change all business data, including Aadhaar numbers. Send it only to your manager, directly.</T>
        <BtnRow>
          <Btn title={busy ? 'Syncing…' : 'Sync now'} onPress={syncNow} disabled={busy} />
          <ConfirmBtn title="Stop sharing" confirmTitle="Tap again to stop" onConfirm={() => { saveSettings({ teamOn: false }); toast('Sharing stopped on this phone'); }} />
        </BtnRow>
      </Card>
    );
  }

  // ---------- Not sharing yet ----------
  const startSharing = () => {
    saveSettings({ teamOn: true, role: 'owner', teamCursor: 0, teamError: '' });
    store.markAllForSync();
    toast('Sharing on. Now add the manager’s phone.');
  };
  const checkCode = () => {
    try { setJoinInfo(readJoinCode(code)); } catch (e) { toast(e.message); }
  };
  const join = () => {
    store.resetForJoin({ name: joinInfo.business, sheetUrl: joinInfo.url, sheetSecret: joinInfo.secret, sheetOn: true, teamOn: true, role: 'manager', teamCursor: 0, deviceId: newDeviceId() });
    setJoinInfo(null);
    setCode('');
    toast('Joined. Getting the business data…');
  };

  return (
    <Card style={{ gap: 12 }}>
      <T weight="800" size={17}>Two phones</T>
      <T muted size={13}>Use the app on the owner’s phone and a manager’s phone. Both see and add bookings, payments, staff, stock and expenses. The data travels through your Google Sheet, so it needs internet; without it, changes wait and are sent later.</T>
      {sheetReady ? (
        <Btn title="Share with a second phone" onPress={startSharing} />
      ) : (
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', backgroundColor: c.surface2, borderRadius: 12, padding: 12 }}>
          <Icon name="information-circle-outline" size={18} color={c.muted} />
          <T muted size={12.5} style={{ flex: 1 }}>On the owner’s phone, connect the Google Sheet first (above). Then this card shows a join code for the manager.</T>
        </View>
      )}
      <T weight="800" style={{ marginTop: 4 }}>Join a business with a code</T>
      {joinInfo ? (
        <View style={{ gap: 10, borderWidth: 1.5, borderColor: c.bad, borderRadius: 16, padding: 12 }}>
          <T weight="800">Join {joinInfo.business || 'this business'} as manager?</T>
          <T size={13} color={c.bad}>Everything now on this phone is replaced by the business data from the owner. Make a backup first if you need it.</T>
          <BtnRow>
            <ConfirmBtn title="Join and replace" confirmTitle="Tap again to join" onConfirm={join} />
            <Btn variant="secondary" title="Cancel" onPress={() => setJoinInfo(null)} />
          </BtnRow>
        </View>
      ) : (
        <>
          <Field label="Join code from the owner" value={code} onChangeText={setCode} placeholder="RMJOIN1:…" autoCapitalize="none" multiline />
          <Btn variant="secondary" title="Join" onPress={checkCode} />
        </>
      )}
    </Card>
  );
}
