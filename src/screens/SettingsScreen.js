import React, { useState } from 'react';
import { Share, View, Image, Pressable } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { Screen, Card, Field, FSec, Btn, BtnRow, ConfirmBtn, T, Icon, Chips, opts, toast } from '../components/ui';
import { useStore } from '../store';
import { useTheme } from '../theme';
import { nextSerial, serialPrefix, textToUnits, unitsToText } from '../utils';
import { BILL_COLORS, billLogo, billPalette, isHexColor, normHex } from '../bill';
import { bioAvailable, hashPin, PIN_LENGTH } from '../lock';
import { isUpiId } from '../upi';
import { LANGS } from '../i18n';
import ListEditor from '../components/ListEditor';
import { DEFAULT_SETTINGS } from '../defaults';
import appConfig from '../../app.json';
import { readSession, saasEnabled, signOut, useAppInfo, useCredits } from '../saas';
import { syncNow } from '../cloudSync';
import { daysSince } from '../backup';

// The version shown at the bottom of this screen, read from app.json (the same values the build uses).
const APP_NAME = appConfig.expo.name;
const APP_VERSION = appConfig.expo.version + (appConfig.expo.android && appConfig.expo.android.versionCode ? ' (' + appConfig.expo.android.versionCode + ')' : '');
import BackupCard from '../components/BackupCard';
import EffectsCard from '../components/EffectsCard';
import { askPermission, DEFAULT_REMIND_AT, notificationsSupported } from '../reminders';

const REMIND_TIMES = [['17:00', '5 PM'], ['18:00', '6 PM'], ['19:00', '7 PM'], ['20:00', '8 PM'], ['21:00', '9 PM']];

// Phone notifications for programmes and balances.
function RemindersCard() {
  const c = useTheme();
  const { settings, saveSettings } = useStore();
  const on = !!settings.remindersOn;
  const toggle = async (v) => {
    if (v && !(await askPermission())) return toast('Allow notifications for this app in your phone settings.');
    saveSettings({ remindersOn: v });
    toast(v ? 'Reminders on' : 'Reminders off');
  };
  return (
    <Card style={{ gap: 12 }}>
      <T weight="800" size={17}>Reminders</T>
      <T muted size={13}>The evening before each programme, the phone reminds you who, when and where. The morning after, it reminds you if the customer still owes money.</T>
      {notificationsSupported ? (
        <>
          <Chips options={opts([[false, 'Off'], [true, 'On']])} value={on} onChange={toggle} />
          {on ? (
            <>
              <T muted size={12.5} weight="700">Remind me the evening before at</T>
              <Chips options={opts(REMIND_TIMES)} value={settings.remindAt || DEFAULT_REMIND_AT} onChange={(v) => saveSettings({ remindAt: v })} />
              <T muted size={12.5} weight="700">Balance reminder the morning after</T>
              <Chips options={opts([[true, 'On'], [false, 'Off']])} value={settings.remindBalance !== false} onChange={(v) => saveSettings({ remindBalance: v })} />
            </>
          ) : null}
        </>
      ) : (
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', backgroundColor: c.surface2, borderRadius: 12, padding: 12 }}>
          <Icon name="phone-portrait-outline" size={18} color={c.muted} />
          <T muted size={12.5} style={{ flex: 1 }}>Phone notifications work in the phone app. Here, today’s and tomorrow’s programmes and balances due are shown on the Home screen.</T>
        </View>
      )}
    </Card>
  );
}

// App lock (PIN, fingerprint).
function PrivacyCard() {
  const c = useTheme();
  const { settings, saveSettings } = useStore();
  const on = !!settings.lockPin;
  const [mode, setMode] = useState(''); // '' | 'set' | 'off'
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [cur, setCur] = useState('');
  const [bio, setBio] = useState(false);
  React.useEffect(() => { bioAvailable().then(setBio); }, []);
  const reset = () => { setMode(''); setA(''); setB(''); setCur(''); };
  const okPin = (v) => new RegExp('^\\d{' + PIN_LENGTH + '}$').test(v);

  const savePin = async () => {
    if (on && (await hashPin(cur)) !== settings.lockPin) return toast('Current PIN is wrong.');
    if (!okPin(a)) return toast('Enter ' + PIN_LENGTH + ' digits.');
    if (a !== b) return toast('The two PINs don’t match.');
    saveSettings({ lockPin: await hashPin(a) });
    reset();
    toast(on ? 'PIN changed' : 'App lock is on');
  };
  const turnOff = async () => {
    if ((await hashPin(cur)) !== settings.lockPin) return toast('Current PIN is wrong.');
    saveSettings({ lockPin: '', lockBio: false });
    reset();
    toast('App lock is off');
  };

  return (
    <Card style={{ gap: 12 }}>
      <T weight="800" size={17}>Privacy & app lock</T>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: on ? c.goodBg : c.surface2, borderRadius: 14, padding: 12 }}>
        <Icon name={on ? 'lock-closed' : 'lock-open-outline'} size={20} color={on ? c.good : c.muted} />
        <T weight="700" color={on ? c.good : c.muted} style={{ flex: 1 }}>
          {on ? 'App lock is on. The app asks for the PIN when it opens, and after a minute away.' : 'App lock is off. Anyone with this phone can open the app.'}
        </T>
      </View>
      {mode ? (
        <View style={{ gap: 10 }}>
          {on ? <Field label="Current PIN" value={cur} onChangeText={setCur} keyboardType="number-pad" secureTextEntry maxLength={PIN_LENGTH} /> : null}
          {mode === 'set' ? (
            <FRowLike>
              <Field label={'New ' + PIN_LENGTH + '-digit PIN'} value={a} onChangeText={setA} keyboardType="number-pad" secureTextEntry maxLength={PIN_LENGTH} />
              <Field label="Repeat PIN" value={b} onChangeText={setB} keyboardType="number-pad" secureTextEntry maxLength={PIN_LENGTH} />
            </FRowLike>
          ) : null}
          <BtnRow>
            {mode === 'set' ? <Btn title={on ? 'Save new PIN' : 'Turn on app lock'} onPress={savePin} /> : <Btn variant="danger" title="Turn off app lock" onPress={turnOff} />}
            <Btn variant="secondary" title="Cancel" onPress={reset} />
          </BtnRow>
          {mode === 'set' ? <T muted size={12.5}>If you forget the PIN, the app can’t be opened without clearing its data. Keep a backup (below) and remember the PIN.</T> : null}
        </View>
      ) : (
        <BtnRow>
          <Btn variant={on ? 'secondary' : 'primary'} title={on ? 'Change PIN' : 'Set a PIN'} onPress={() => setMode('set')} />
          {on ? <Btn variant="danger" title="Turn off" onPress={() => setMode('off')} /> : null}
        </BtnRow>
      )}
      {on && bio ? (
        <View style={{ gap: 8 }}>
          <T muted size={12.5} weight="700">Fingerprint / face unlock</T>
          <Chips options={opts([[false, 'PIN only'], [true, 'Allow fingerprint']])} value={!!settings.lockBio} onChange={(v) => saveSettings({ lockBio: v })} />
        </View>
      ) : null}
    </Card>
  );
}
const FRowLike = ({ children }) => <View style={{ flexDirection: 'row', gap: 12 }}>{children}</View>;


// Signatures are stored inside the app data (and backups) as an image data URL, so keep them small.
const MAX_SIGNATURE_CHARS = 600000; // about 450 KB of image
const SIGNATURE_WIDTH = 900; // pixels: sharp on print, small to store

// Logo printed next to the business name on bills and receipts: none, the app logo, or the user's own.
const LOGO_WIDTH = 400; // pixels: sharp on the bill, small to store
function LogoCard() {
  const c = useTheme();
  const { settings, saveSettings } = useStore();
  const [busy, setBusy] = useState(false);
  const mode = settings.logoMode === 'custom' && settings.logo ? 'custom' : settings.logoMode === 'app' || !settings.logo ? 'app' : 'custom';
  const D = billPalette(settings);
  const logo = billLogo(settings);

  const upload = async () => {
    setBusy(true);
    try {
      const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 1 });
      if (res.canceled || !res.assets || !res.assets[0]) return;
      const a = res.assets[0];
      const resize = a.width && a.width > LOGO_WIDTH ? [{ resize: { width: LOGO_WIDTH } }] : [];
      // PNG keeps a transparent background, so the logo sits cleanly on the white tile.
      const out = await manipulateAsync(a.uri, resize, { format: SaveFormat.PNG, base64: true });
      const uri = out.base64 ? 'data:image/png;base64,' + out.base64 : out.uri;
      if (!String(uri).startsWith('data:image/')) return toast('That file could not be read as a picture. Try a PNG or JPG.');
      if (uri.length > MAX_SIGNATURE_CHARS) return toast('That logo is too large. Crop it closer, or use a smaller picture.');
      saveSettings({ logo: uri, logoMode: 'custom' });
      toast('Logo saved. It shows on every bill and receipt.');
    } catch (e) {
      toast('Couldn’t read that picture. Try another one, PNG or JPG.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ gap: 12 }}>
      <FSec>Logo</FSec>
      <T muted size={13}>Shows next to your business name on every bill, payment receipt and PDF.</T>
      <Chips
        options={opts([['app', 'App logo'], ['custom', 'My own logo']])}
        value={mode}
        onChange={(v) => { if (v === 'custom' && !settings.logo) return upload(); saveSettings({ logoMode: v }); }}
      />
      {/* Preview of the bill header */}
      <View style={{ backgroundColor: D.deep, borderRadius: 16, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        {logo ? <Image source={{ uri: logo }} style={{ width: 52, height: 52, borderRadius: 12, backgroundColor: '#ffffff', padding: 4 }} resizeMode="contain" accessibilityLabel="Logo preview" /> : null}
        <T color="#ffffff" weight="900" size={18} numberOfLines={1} style={{ flex: 1 }}>{settings.name || 'Your business'}</T>
      </View>
      {mode === 'custom' ? (
        <BtnRow>
          <Btn variant="secondary" title={busy ? 'Opening photos…' : settings.logo ? 'Change logo' : 'Upload logo'} onPress={upload} disabled={busy} />
          {settings.logo ? <ConfirmBtn title="Remove" confirmTitle="Tap again to remove" onConfirm={() => { saveSettings({ logo: '', logoMode: 'app' }); toast('Logo removed. The app logo is used instead.'); }} /> : null}
        </BtnRow>
      ) : null}
      {mode === 'custom' ? <T muted size={12.5}>A square logo with a plain or transparent background looks best. It is resized for you.</T> : null}
    </View>
  );
}

// Pick the colour of the receipt / bill (header band, titles, balance bar). Applies straight away.
function ReceiptColorCard() {
  const c = useTheme();
  const { settings, saveSettings } = useStore();
  const current = settings.billColor || 'purple';
  const isCustom = !BILL_COLORS.some((x) => x.key === current);
  const [code, setCode] = useState(isCustom ? current : '');
  const D = billPalette(settings);

  const choose = (v) => saveSettings({ billColor: v });
  const onCode = (v) => {
    setCode(v);
    if (isHexColor(v)) choose(normHex(v));
  };

  return (
    <View style={{ gap: 12 }}>
      <FSec>Colour</FSec>
      <T muted size={13}>The colour of the bill’s header, titles and balance bar, on screen and in the PDF.</T>

      {/* Live preview of the header */}
      <View style={{ borderRadius: 16, overflow: 'hidden', borderWidth: 1, borderColor: D.line }}>
        <View style={{ backgroundColor: D.deep, paddingHorizontal: 14, paddingVertical: 12, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', overflow: 'hidden' }}>
          <View style={{ position: 'absolute', width: 110, height: 110, borderRadius: 55, right: -34, top: -50, backgroundColor: D.accent, opacity: 0.55 }} />
          <T color="#ffffff" weight="900" size={17} numberOfLines={1} style={{ flex: 1 }}>{settings.name || 'Your business'}</T>
          <View style={{ backgroundColor: '#ffffff', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 3 }}>
            <T color={D.deep} weight="900" size={9}>ORDER RECEIPT</T>
          </View>
        </View>
        <View style={{ backgroundColor: '#ffffff', padding: 12, gap: 8 }}>
          <T color={D.accent} weight="900" size={10} style={{ letterSpacing: 1 }}>BOOKING DETAILS</T>
          <View style={{ backgroundColor: D.accent, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, flexDirection: 'row', justifyContent: 'space-between' }}>
            <T color="#ffffff" weight="900" size={11}>BALANCE DUE</T>
            <T color="#ffffff" weight="900" size={14}>₹9,000</T>
          </View>
        </View>
      </View>

      {/* Ready-made colours */}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        {BILL_COLORS.map((x) => {
          const on = current === x.key;
          return (
            <Pressable
              key={x.key}
              onPress={() => { setCode(''); choose(x.key); }}
              accessibilityRole="button"
              accessibilityLabel={x.label + ' receipt colour'}
              accessibilityState={{ selected: on }}
              style={{ alignItems: 'center', gap: 4, width: 62 }}
            >
              <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: x.deep, alignItems: 'center', justifyContent: 'center', borderWidth: 3, borderColor: on ? c.fg : 'transparent' }}>
                <View style={{ position: 'absolute', width: 22, height: 22, borderRadius: 11, right: 2, top: 2, backgroundColor: x.accent, opacity: 0.9 }} />
                {on ? <Icon name="checkmark" size={20} color="#ffffff" /> : null}
              </View>
              <T size={11} weight={on ? '800' : '600'} color={on ? c.fg : c.muted} numberOfLines={1}>{x.label}</T>
            </Pressable>
          );
        })}
      </View>

      <Field
        label="Or your own colour code (like #0a7d3c)"
        value={code}
        onChangeText={onCode}
        placeholder="#0a7d3c"
        autoCapitalize="none"
      />
      {code && !isHexColor(code) ? <T size={12} color={c.bad}>Write 6 letters or numbers after #, like #0a7d3c.</T> : null}
      {isCustom && isHexColor(code) ? <T muted size={12}>Very light colours are made darker so the white text on the bill stays easy to read.</T> : null}
    </View>
  );
}

// Upload, preview and remove the authorised signature printed on every receipt and bill.
function SignatureCard() {
  const c = useTheme();
  const { settings, saveSettings } = useStore();
  const [name, setName] = useState(settings.signName || '');
  const [title, setTitle] = useState(settings.signTitle || '');
  const [busy, setBusy] = useState(false);

  const pick = async () => {
    setBusy(true);
    try {
      const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, quality: 1 });
      if (res.canceled || !res.assets || !res.assets[0]) return;
      const a = res.assets[0];
      // Phone photos are several MB. Shrink to signature size and compress, so any normal photo works.
      // (In a browser the picker ignores crop and quality, so this step does the work there too.)
      const resize = a.width && a.width > SIGNATURE_WIDTH ? [{ resize: { width: SIGNATURE_WIDTH } }] : [];
      const out = await manipulateAsync(a.uri, resize, { compress: 0.7, format: SaveFormat.JPEG, base64: true });
      const uri = out.base64 ? `data:image/jpeg;base64,${out.base64}` : out.uri;
      if (!String(uri).startsWith('data:image/')) return toast('That file could not be read as a picture. Try a PNG or JPG.');
      if (uri.length > MAX_SIGNATURE_CHARS) return toast('That picture is still too large. Crop it closer to the signature.');
      saveSettings({ signature: uri });
      toast('Signature saved. It will appear on every receipt.');
    } catch (e) {
      toast('Couldn’t read that picture. Try another photo, or a PNG or JPG file.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ gap: 12 }}>
      <FSec>Authorised signature</FSec>
      <T muted size={13}>Sign on white paper with a dark pen, take a photo, and crop it close to the signature. It prints above “Authorised signature” on every receipt and bill.</T>
      <Pressable
        onPress={pick}
        disabled={busy}
        accessibilityRole="button"
        accessibilityLabel={settings.signature ? 'Change signature' : 'Upload signature'}
        style={({ pressed }) => ({ height: 120, borderRadius: 16, borderWidth: 1.5, borderStyle: 'dashed', borderColor: c.accent2, backgroundColor: '#ffffff', alignItems: 'center', justifyContent: 'center', padding: 10, opacity: pressed ? 0.75 : 1 })}
      >
        {settings.signature ? (
          <Image source={{ uri: settings.signature }} style={{ width: '100%', height: '100%' }} resizeMode="contain" accessibilityLabel="Your signature" />
        ) : (
          <View style={{ alignItems: 'center', gap: 6 }}>
            <Icon name="cloud-upload-outline" size={30} color={c.accent} />
            <T size={13} weight="700" color="#6d698d">Tap to upload your signature</T>
            <T size={11.5} color="#8b88a6">Any photo or PNG / JPG. It is resized for you.</T>
          </View>
        )}
      </Pressable>
      <BtnRow>
        <Btn title={busy ? 'Opening photos…' : settings.signature ? 'Change signature' : 'Upload signature'} onPress={pick} disabled={busy} />
        {settings.signature ? (
          <ConfirmBtn title="Remove" confirmTitle="Tap again to remove" onConfirm={() => { saveSettings({ signature: '' }); toast('Signature removed'); }} />
        ) : null}
      </BtnRow>
      <View style={{ gap: 8 }}>
        <T muted size={12.5} weight="700">Title printed under the line</T>
        <Chips
          options={opts([['', 'Authorised signature'], ['Proprietor', 'Proprietor'], ['Manager', 'Manager']])}
          value={title}
          onChange={(v) => { setTitle(v); saveSettings({ signTitle: v }); }}
        />
      </View>
      <Field
        label="Name under the signature (optional)"
        value={name}
        onChangeText={(v) => { setName(v); saveSettings({ signName: v.trim() }); }}
        placeholder="Owner or manager name"
        autoCapitalize="words"
      />
    </View>
  );
}

// Logo, colour and signature together: everything about how bills and receipts look.
function BillLookCard() {
  return (
    <Card style={{ gap: 18 }}>
      <T weight="800" size={17}>Bill & receipt look</T>
      <LogoCard />
      <ReceiptColorCard />
      <SignatureCard />
    </Card>
  );
}

// Rules printed at the bottom of every bill, edited like the Effects list.
function BillRulesCard() {
  const { settings, saveSettings } = useStore();
  const [title, setTitle] = useState(settings.rulesTitle || '');
  return (
    <Card style={{ gap: 12 }}>
      <T weight="800" size={17}>Bill rules</T>
      <T muted size={13}>Printed at the bottom of every bill, numbered.</T>
      <Field label="Rules heading" value={title} onChangeText={(v) => { setTitle(v); saveSettings({ rulesTitle: v.trim() }); }} placeholder="Terms & conditions" />
      <ListEditor k="rules" placeholder="e.g. Advance is not refundable." long />
    </Card>
  );
}

// ---------- Sections (each opens as its own screen from the menu) ----------
function NumbersSection({ projects }) {
  const c = useTheme();
  const { settings, saveSettings } = useStore();
  const [prefix, setPrefix] = useState(settings.serialPrefix || '');
  const savePrefix = () => { saveSettings({ serialPrefix: String(prefix || '').trim().toUpperCase() }); toast('Booking numbers saved'); };
  return (
    <Card style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
        <Field label="Prefix" value={prefix} onChangeText={setPrefix} placeholder={serialPrefix({ name: settings.name })} autoCapitalize="characters" />
        <Pressable onPress={savePrefix} accessibilityRole="button" accessibilityLabel="Save prefix"
          style={({ pressed }) => ({ width: 76, height: 48, borderRadius: 14, backgroundColor: c.accent, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.8 : 1 })}>
          <T weight="800" color={c.accentInk}>Save</T>
        </Pressable>
      </View>
      <T muted size={12.5}>
        Next booking number: <T size={12.5} weight="800" color={c.accent}>{nextSerial(projects, { name: settings.name, serialPrefix: prefix })}</T>. Leave empty to use your business initials with DJ. Numbers count up from 1 for each prefix.
      </T>
    </Card>
  );
}

function ListsSection() {
  return (
    <Card style={{ gap: 24 }}>
      <ListEditor k="segments" title="Business segments" hint="Shown as choices on every booking." placeholder="e.g. Wedding band" suggestions={DEFAULT_SETTINGS.segments} />
      <ListEditor k="roles" title="Staff roles" hint="Choices when adding staff." placeholder="e.g. Generator operator" suggestions={DEFAULT_SETTINGS.roles} />
      <ListEditor k="invCategories" title="Stock categories" hint="Groups for your stock items." placeholder="e.g. Fog machines" suggestions={DEFAULT_SETTINGS.invCategories} />
      <ListEditor k="expenseCategories" title="Expense types" hint="Choices when adding an expense." placeholder="e.g. Staff food" suggestions={DEFAULT_SETTINGS.expenseCategories} />
    </Card>
  );
}

function AadhaarSection() {
  const { settings, saveSettings } = useStore();
  return (
    <Card style={{ gap: 10 }}>
      <T muted size={13}>How much of the customer’s Aadhaar number prints on bills and receipts.</T>
      <Chips options={opts([[false, 'Full number'], [true, 'Last 4 digits only']])} value={!!settings.maskAadhaar} onChange={(v) => saveSettings({ maskAadhaar: v })} />
    </Card>
  );
}

function AppearanceSection() {
  const { settings, saveSettings } = useStore();
  return (
    <Card style={{ gap: 10 }}>
      <T muted size={12.5} weight="700">Theme</T>
      <Chips options={opts([['light', 'Light'], ['dark', 'Dark'], ['system', 'Follow phone']])} value={settings.theme || 'light'} onChange={(v) => saveSettings({ theme: v })} />
      <T muted size={12.5} weight="700">Language</T>
      <Chips options={opts(LANGS)} value={settings.lang || 'en'} onChange={(v) => saveSettings({ lang: v })} />
      <T muted size={12}>Screens, buttons and messages change language. Bills and receipts stay in English, with your own rules as written.</T>
    </Card>
  );
}

function ProfileSection({ navigation }) {
  const { settings, saveSettings } = useStore();
  const [f, setF] = useState({ ...settings });
  const set = (k) => (v) => setF((s) => ({ ...s, [k]: v }));
  const onSave = () => {
    if (String(f.upiId || '').trim() && !isUpiId(f.upiId)) return toast('UPI ID should look like name@bank, for example yourname@okaxis.');
    const review = String(f.reviewLink || '').trim();
    if (review && !/^https?:\/\/\S+$/i.test(review)) return toast('The review link should start with https://, like the link from your Google Maps listing.');
    const gstin = String(f.gstin || '').trim().toUpperCase();
    if (gstin && !/^[0-9]{2}[A-Z0-9]{13}$/.test(gstin)) return toast('A GSTIN has 15 letters and numbers, like 21ABCDE1234F1Z5.');
    saveSettings({
      name: String(f.name || '').trim(), tagline: String(f.tagline || '').trim(), regNo: String(f.regNo || '').trim(), phones: String(f.phones || '').trim(), address: String(f.address || '').trim(),
      upiId: String(f.upiId || '').trim(), upiName: String(f.upiName || '').trim(), gstin, reviewLink: review,
    });
    toast('Business profile saved');
    navigation.goBack();
  };
  return (
    <Card style={{ gap: 14 }}>
      <Field label="Business name" value={f.name} onChangeText={set('name')} />
      <Field label="Tagline" value={f.tagline} onChangeText={set('tagline')} />
      <Field label="Regd. No. (optional)" value={f.regNo} onChangeText={set('regNo')} placeholder="Registration number printed on the bill" />
      <Field label="Mobile numbers" value={f.phones} onChangeText={set('phones')} />
      <Field label="Address" value={f.address} onChangeText={set('address')} multiline />
      <Field label="GSTIN (optional)" value={f.gstin} onChangeText={(v) => set('gstin')(v.toUpperCase())} placeholder="Printed on your DJ Khata credit receipts" autoCapitalize="characters" maxLength={15} />
      <FSec>UPI payment (QR on the bill)</FSec>
      <Field label="UPI ID" value={f.upiId} onChangeText={set('upiId')} placeholder="yourname@okaxis" autoCapitalize="none" />
      <Field label="Name shown in the UPI app (optional)" value={f.upiName} onChangeText={set('upiName')} placeholder="Same as business name" />
      <T muted size={12.5}>When set, every bill with a balance due shows a QR code. The customer scans it with any UPI app and the amount is filled in.</T>
      <FSec>Customer reviews</FSec>
      <Field label="Review link (optional)" value={f.reviewLink} onChangeText={set('reviewLink')} placeholder="https://g.page/r/…" autoCapitalize="none" keyboardType="url" />
      <T muted size={12.5}>Your Google Maps review link. After a programme, the “Ask for a review” button on the booking sends a thank-you with this link.</T>
      <Btn title="Save business profile" onPress={onSave} />
    </Card>
  );
}

function CloudSection() {
  const c = useTheme();
  const store = useStore();
  const s = store.settings;
  const [busy, setBusy] = useState(false);
  const pending = Object.keys((store.sync && store.sync.dirty) || {}).length;
  const go = async () => {
    setBusy(true);
    try { await syncNow(store); toast('Synced'); } catch (e) { toast(e.message); }
    setBusy(false);
  };
  return (
    <Card style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: s.cloudError ? c.warnBg : c.goodBg, borderRadius: 14, padding: 12 }}>
        <Icon name={s.cloudError ? 'cloud-offline-outline' : 'cloud-done-outline'} size={22} color={s.cloudError ? c.warn : c.good} />
        <T weight="700" style={{ flex: 1 }} color={s.cloudError ? c.warn : c.good}>
          {s.cloudError ? s.cloudError : s.cloudLastAt ? 'Synced ' + ago(s.cloudLastAt) : 'Starting the first sync…'}
        </T>
      </View>
      <T muted size={13}>Bookings, staff, payments, expenses, stock and these settings are saved to your DJ Khata account. Every phone logged in to this business sees the same data, and a new phone gets everything after logging in.</T>
      {pending ? <T muted size={12.5}>{pending + ' change' + (pending === 1 ? '' : 's') + ' waiting to be sent.'}</T> : null}
      <Btn title={busy ? 'Syncing…' : 'Sync now'} onPress={go} disabled={busy} />
      <T muted size={12}>Photos (documents, bill photos, signature, logo) are saved to the cloud too, so every phone sees them. Keep making backups as well.</T>
    </Card>
  );
}
const ago = (t) => {
  const m = Math.round((Date.now() - new Date(t).getTime()) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return m + ' min ago';
  if (m < 1440) return Math.round(m / 60) + ' h ago';
  return Math.round(m / 1440) + ' days ago';
};

function InviteSection() {
  const c = useTheme();
  const info = useAppInfo();
  const [session, setSession] = useState(null);
  React.useEffect(() => { readSession().then(setSession); }, []);
  const n = info ? Number(info.referral_credits) || 0 : 0;
  const code = (session && session.username) || '';
  const msg = 'I use DJ Khata for bookings, bills, staff and stock of my DJ business. Install DJ Khata and use my referral code ' + code + ' when you sign up' + (n ? ' to get ' + n + ' extra free bookings' : '') + '.';
  return (
    <Card style={{ gap: 12 }}>
      <T muted size={13}>{n ? 'When a business signs up with your code, it gets ' + n + ' extra free bookings, and you get ' + n + ' credits when it makes its first booking.' : 'Share DJ Khata with other DJ and sound businesses.'}</T>
      <View style={{ alignItems: 'center', gap: 4, backgroundColor: c.heroBg, borderRadius: 16, padding: 16 }}>
        <T muted size={12} weight="700">Your referral code</T>
        <T size={26} weight="900" color={c.accent} selectable>{code || '—'}</T>
      </View>
      <Btn title="Share invite" onPress={() => Share.share({ message: msg }).catch(() => {})} disabled={!code} />
    </Card>
  );
}

const SECTIONS = {
  profile: 'Business profile', effects: 'Effects & sound', look: 'Bill & receipt look', rules: 'Bill rules',
  appearance: 'Appearance', reminders: 'Reminders', lock: 'App lock', backup: 'Backup & restore',
  numbers: 'Booking numbers', lists: 'Lists for forms', aadhaar: 'Aadhaar on bills', cloud: 'Cloud sync', invite: 'Invite & earn',
};

// Log out, on one line. The first tap asks to tap again, so it can't happen by accident.
function LogoutButton() {
  const c = useTheme();
  const [armed, setArmed] = useState(false);
  const timer = React.useRef(null);
  React.useEffect(() => () => clearTimeout(timer.current), []);
  const press = async () => {
    if (!armed) {
      setArmed(true);
      timer.current = setTimeout(() => setArmed(false), 3000);
      return;
    }
    clearTimeout(timer.current);
    await signOut();
    toast('Logged out');
  };
  return (
    <Pressable onPress={press} accessibilityRole="button" accessibilityLabel={armed ? 'Tap again to log out' : 'Log out'}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: armed ? c.bad : c.badBg, borderRadius: 12, paddingHorizontal: 14, height: 40, opacity: pressed ? 0.8 : 1 })}>
      <Icon name="log-out-outline" size={17} color={armed ? '#ffffff' : c.bad} />
      <T weight="800" size={13.5} color={armed ? '#ffffff' : c.bad} numberOfLines={1}>{armed ? 'Tap again' : 'Log out'}</T>
    </Pressable>
  );
}

// ---------- The menu ----------
function MenuRow({ icon, tone, title, sub, onPress, first }) {
  const c = useTheme();
  const tones = { purple: [c.plumBg, c.plum], green: [c.goodBg, c.good], amber: [c.warnBg, c.warn], red: [c.badBg, c.bad], blue: [c.surface2, c.accent] };
  const [bg, fg] = tones[tone] || tones.purple;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={title}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingHorizontal: 14, borderTopWidth: first ? 0 : 1, borderTopColor: c.line, backgroundColor: pressed ? c.surface2 : c.surface })}>
      <View style={{ width: 38, height: 38, borderRadius: 12, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} size={20} color={fg} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <T weight="700">{title}</T>
        <T muted size={12.5} numberOfLines={1}>{sub}</T>
      </View>
      <Icon name="chevron-forward" size={18} color={c.muted} />
    </Pressable>
  );
}

function MenuGroup({ title, children }) {
  const c = useTheme();
  const rows = React.Children.toArray(children).filter(Boolean);
  return (
    <View style={{ gap: 6 }}>
      <T muted size={12} weight="800" style={{ letterSpacing: 0.8, textTransform: 'uppercase', marginLeft: 4 }}>{title}</T>
      <View style={{ borderWidth: 1, borderColor: c.line, borderRadius: 18, overflow: 'hidden', backgroundColor: c.surface }}>
        {rows.map((r, i) => React.cloneElement(r, { first: i === 0 }))}
      </View>
    </View>
  );
}

export default function SettingsScreen({ navigation, route }) {
  const { settings, projects } = useStore();
  const c = useTheme();
  const section = route && route.params && route.params.section;
  const credits = useCredits();
  const info = useAppInfo();
  const [session, setSession] = useState(null);
  React.useEffect(() => { readSession().then(setSession); }, [credits && credits.credits]);
  React.useLayoutEffect(() => { navigation.setOptions({ title: section ? SECTIONS[section] || 'Business details' : 'Business details' }); }, [navigation, section]);

  // One section on its own screen
  if (section) {
    return (
      <Screen>
        {section === 'profile' ? <ProfileSection navigation={navigation} /> : null}
        {section === 'effects' ? <EffectsCard /> : null}
        {section === 'look' ? <BillLookCard /> : null}
        {section === 'rules' ? <BillRulesCard /> : null}
        {section === 'appearance' ? <AppearanceSection /> : null}
        {section === 'reminders' ? <RemindersCard /> : null}
        {section === 'lock' ? <PrivacyCard /> : null}
        {section === 'backup' ? <BackupCard /> : null}
        {section === 'numbers' ? <NumbersSection projects={projects} /> : null}
        {section === 'lists' ? <ListsSection /> : null}
        {section === 'aadhaar' ? <AadhaarSection /> : null}
        {section === 'cloud' ? <CloudSection /> : null}
        {section === 'invite' ? <InviteSection /> : null}
      </Screen>
    );
  }

  // Status lines under each row
  const open = (s) => () => navigation.push('Settings', { section: s });
  const s = settings;
  const effects = (s.soundSetup || []).length + (s.services || []).length;
  const colour = (BILL_COLORS.find((x) => x.key === (s.billColor || 'purple')) || { label: 'Own colour' }).label;
  const ownLogo = s.logoMode !== 'app' && !!s.logo;
  const backupDays = daysSince(s.lastBackupAt);
  const theme = { light: 'Light', dark: 'Dark', system: 'Follows phone' }[s.theme || 'light'];
  const lang = (LANGS.find((x) => x[0] === (s.lang || 'en')) || LANGS[0])[1];
  const remindAt = (REMIND_TIMES.find((x) => x[0] === (s.remindAt || DEFAULT_REMIND_AT)) || [0, s.remindAt])[1];
  const logo = billLogo(s);
  const refN = info ? Number(info.referral_credits) || 0 : 0;

  return (
    <Screen>
      {/* Your business */}
      <Pressable onPress={open('profile')} accessibilityRole="button" accessibilityLabel="Edit business profile"
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: c.heroBg, borderRadius: 20, padding: 16, opacity: pressed ? 0.85 : 1 })}>
        <Image source={{ uri: logo }} style={{ width: 58, height: 58, borderRadius: 16, backgroundColor: '#ffffff' }} resizeMode="contain" accessibilityLabel="Business logo" />
        <View style={{ flex: 1, minWidth: 0 }}>
          <T size={18} weight="900" numberOfLines={1}>{s.name || 'Your business'}</T>
          <T muted size={12.5} weight="600" numberOfLines={1}>{[s.tagline, s.phones].filter(Boolean).join(' · ') || 'Add your name, phone numbers and address'}</T>
        </View>
        <View style={{ backgroundColor: c.surface, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8 }}>
          <T weight="800" size={13} color={c.accent}>Edit</T>
        </View>
      </Pressable>

      {/* Credits */}
      {saasEnabled() && credits ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderColor: credits.credits <= 3 ? c.warn : c.line, backgroundColor: credits.credits <= 3 ? c.warnBg : c.surface, borderRadius: 18, padding: 14 }}>
          <View style={{ flex: 1 }}>
            <T muted size={12} weight="700">Booking credits left</T>
            <T size={26} weight="900" color={credits.credits <= 0 ? c.bad : c.accent}>{Math.max(0, credits.credits)}</T>
            {credits.pending ? <T muted size={12}>{credits.pending + ' saved offline, counted when online'}</T> : null}
          </View>
          <Pressable onPress={() => navigation.navigate('BuyCredits')} accessibilityRole="button"
            style={({ pressed }) => ({ backgroundColor: c.accent, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 12, opacity: pressed ? 0.85 : 1 })}>
            <T weight="800" color={c.accentInk}>Buy credits</T>
          </Pressable>
        </View>
      ) : null}

      <MenuGroup title="Your business">
        <MenuRow icon="storefront-outline" tone="purple" title="Business profile" sub={s.upiId ? 'Name, mobile, address · UPI ' + s.upiId : 'Name, mobile, address, UPI ID'} onPress={open('profile')} />
        <MenuRow icon="musical-notes-outline" tone="blue" title="Effects & sound" sub={effects + ' item' + (effects === 1 ? '' : 's')} onPress={open('effects')} />
        <MenuRow icon="color-palette-outline" tone="red" title="Bill & receipt look" sub={[ownLogo ? 'Own logo' : 'App logo', colour, s.signature ? 'Signature added' : 'No signature'].join(' · ')} onPress={open('look')} />
        {saasEnabled() ? <MenuRow icon="gift-outline" tone="green" title="Invite & earn" sub={refN ? 'Get ' + refN + ' credits for each business you invite' : 'Share DJ Khata with other businesses'} onPress={open('invite')} /> : null}
        <MenuRow icon="list-outline" tone="amber" title="Bill rules" sub={(s.rules || []).length ? (s.rules || []).length + ' rule' + ((s.rules || []).length === 1 ? '' : 's') + (s.rulesTitle ? ' · ' + s.rulesTitle : '') : 'No rules yet'} onPress={open('rules')} />
      </MenuGroup>

      <MenuGroup title="App">
        <MenuRow icon="contrast-outline" tone="purple" title="Appearance" sub={theme + ' · ' + lang} onPress={open('appearance')} />
        <MenuRow icon="notifications-outline" tone="green" title="Reminders" sub={s.remindersOn ? 'On · evening before at ' + remindAt : 'Off'} onPress={open('reminders')} />
        <MenuRow icon="lock-closed-outline" tone="blue" title="App lock" sub={s.lockPin ? 'PIN on' + (s.lockBio ? ' · fingerprint allowed' : '') : 'No PIN set'} onPress={open('lock')} />
        {saasEnabled() ? <MenuRow icon={s.cloudError ? 'cloud-offline-outline' : 'cloud-done-outline'} tone={s.cloudError ? 'amber' : 'green'} title="Cloud sync" sub={s.cloudError ? 'Not synced · ' + s.cloudError : s.cloudLastAt ? 'On · synced ' + ago(s.cloudLastAt) : 'Starting…'} onPress={open('cloud')} /> : null}
        <MenuRow icon="cloud-download-outline" tone="amber" title="Backup & restore" sub={backupDays == null ? 'No backup yet' : backupDays === 0 ? 'Last backup today' : 'Last backup ' + backupDays + ' day' + (backupDays === 1 ? '' : 's') + ' ago'} onPress={open('backup')} />
      </MenuGroup>

      <MenuGroup title="More">
        <MenuRow icon="pricetag-outline" tone="purple" title="Booking numbers" sub={'Next ' + nextSerial(projects, s)} onPress={open('numbers')} />
        <MenuRow icon="albums-outline" tone="blue" title="Lists for forms" sub="Segments, staff roles, stock, expenses" onPress={open('lists')} />
        <MenuRow icon="card-outline" tone="red" title="Aadhaar on bills" sub={s.maskAadhaar ? 'Last 4 digits only' : 'Full number'} onPress={open('aadhaar')} />
      </MenuGroup>

      {saasEnabled() && session ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: 1, borderColor: c.line, borderRadius: 18, paddingHorizontal: 16, paddingVertical: 10 }}>
          <T muted size={13} style={{ flex: 1 }} numberOfLines={1}>Logged in as <T size={13} weight="800">{session.username}</T></T>
          <LogoutButton />
        </View>
      ) : null}

      {/* App version, so it is easy to tell which build is installed. */}
      <View style={{ alignItems: 'center', paddingVertical: 10, gap: 2 }}>
        <T muted size={12.5} weight="700">{APP_NAME}</T>
        <T muted size={12}>Version {APP_VERSION}</T>
      </View>
    </Screen>
  );
}
