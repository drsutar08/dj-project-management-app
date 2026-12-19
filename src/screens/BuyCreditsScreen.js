import React, { useEffect, useRef, useState } from 'react';
import { AppState, Linking, Platform, View } from 'react-native';
import { Screen, Card, Btn, Chips, T, WhatsAppBtn, toast } from '../components/ui';
import QrCode from '../components/QrCode';
import { useTheme } from '../theme';
import { inr } from '../utils';
import { openWhatsApp } from '../share';
import { upiLink } from '../upi';
import { appInfo, checkOnlinePayment, myPurchases, readSession, refreshAccount, startOnlinePayment, useCredits } from '../saas';
import { useStore } from '../store';
import { pdfFileName, sharePdf } from '../share';
import { creditReceiptHTML, receiptNumber } from '../creditReceipt';

const POLL_MS = 4000;
const WAIT_MAX_MS = 20 * 60 * 1000;

// Buy booking credits.
// Online (Razorpay, when switched on): pay by UPI, card or net banking; credits are added automatically.
// Otherwise / as a backup: pay the DJ Khata team's UPI ID, send the screenshot on WhatsApp, credits added by hand.
export default function BuyCreditsScreen() {
  const c = useTheme();
  const credits = useCredits();
  const [info, setInfo] = useState(null);
  const [session, setSession] = useState(null);
  const [pack, setPack] = useState(null);
  const [checking, setChecking] = useState(false);
  const [paying, setPaying] = useState(false);
  const [wait, setWait] = useState(null); // { paymentId, url, started, credits, amount }
  const [done, setDone] = useState(null); // { added }
  const [error, setError] = useState('');
  const timer = useRef(null);
  const { settings } = useStore();
  const [purchases, setPurchases] = useState(null);
  const loadPurchases = () => myPurchases().then(setPurchases);
  useEffect(() => { loadPurchases(); }, []);

  useEffect(() => {
    appInfo(true).then((i) => { setInfo(i); if (i && i.packs && i.packs.length) setPack(i.packs[Math.min(1, i.packs.length - 1)]); });
    readSession().then(setSession);
  }, []);

  // While a payment is open: check every few seconds, and straight away when the person comes back to the app.
  const check = async (w = wait, quiet) => {
    if (!w) return;
    const r = await checkOnlinePayment(w.paymentId);
    if (r.status === 'paid') {
      setWait(null);
      setDone({ added: r.added || w.credits });
      await refreshAccount();
      loadPurchases();
      toast((r.added || w.credits) + ' credits added. Thank you!');
    } else if (r.status === 'expired' || r.status === 'cancelled' || r.status === 'failed') {
      setWait(null);
      setError('That payment was not completed. You can try again.');
    } else if (!quiet) {
      toast('Not paid yet. Finish the payment, then come back here.');
    }
  };
  useEffect(() => {
    if (!wait) return undefined;
    timer.current = setInterval(() => {
      if (Date.now() - wait.started > WAIT_MAX_MS) { clearInterval(timer.current); return; }
      check(wait, true);
    }, POLL_MS);
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') check(wait, true); });
    return () => { clearInterval(timer.current); sub.remove(); };
  }, [wait && wait.paymentId]);

  const price = info ? Number(info.price_per_credit) || 0 : 0;
  const total = pack ? pack * price : 0;
  const user = (session && session.username) || '';
  const online = !!(info && info.online_payments);
  const note = 'DJ Khata ' + user + ' ' + (pack || '') + ' credits';
  const link = info && info.upi_id ? upiLink({ upiId: info.upi_id, upiName: info.payee_name || 'DJ Khata' }, total, note) : '';
  const proof = 'DJ Khata credits\nBusiness: ' + ((session && session.business) || '') + '\nUsername: ' + user + '\nPack: ' + (pack || '') + ' credits (' + inr(total) + ')\nPaid by UPI. Screenshot attached.';

  const openPage = (url) => {
    if (Platform.OS === 'web' && typeof window !== 'undefined') window.open(url, '_blank');
    else Linking.openURL(url).catch(() => toast('Couldn’t open the payment page.'));
  };
  const payOnline = async () => {
    setError('');
    setDone(null);
    setPaying(true);
    const r = await startOnlinePayment(pack);
    setPaying(false);
    if (!r.ok) { setError(r.error); return; }
    const w = { paymentId: r.paymentId, url: r.url, started: Date.now(), credits: pack, amount: r.amount };
    setWait(w);
    openPage(r.url);
  };

  const checkManual = async () => {
    setChecking(true);
    const before = credits ? credits.credits : null;
    const r = await refreshAccount();
    setChecking(false);
    const now = r && r.session ? r.session.credits : null;
    if (now == null) toast('Couldn’t check. Connect to the internet and try again.');
    else if (before != null && now > before) toast((now - before) + ' credits added. You have ' + now + ' now.');
    else toast('No new credits yet. They are added after your payment is checked.');
  };

  return (
    <Screen>
      <Card style={{ gap: 6, alignItems: 'center' }}>
        <T muted weight="700">Booking credits left</T>
        <T size={40} weight="900" color={credits && credits.credits <= 0 ? c.bad : c.accent}>{credits ? Math.max(0, credits.credits) : '—'}</T>
        <T muted size={13} style={{ textAlign: 'center' }}>1 credit = 1 new booking. Editing bookings is always free.</T>
      </Card>

      {!info ? (
        <Card><T muted>Connect to the internet to see prices.</T></Card>
      ) : (
        <>
          <Card style={{ gap: 12 }}>
            <T weight="800" size={17}>{online ? 'Choose a pack' : '1. Choose a pack'}</T>
            <Chips options={(info.packs || []).map((n) => ({ value: n, label: n + ' credits' }))} value={pack} onChange={(v) => { setPack(v); setDone(null); }} />
            {pack ? (
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
                <T muted>{pack + ' credits × ' + inr(price)}</T>
                <T size={24} weight="900">{inr(total)}</T>
              </View>
            ) : null}
          </Card>

          {online ? (
            <Card style={{ gap: 12 }}>
              {done ? (
                <View style={{ alignItems: 'center', gap: 6, paddingVertical: 6 }}>
                  <T size={34}>✓</T>
                  <T weight="900" size={18} color={c.good}>{done.added + ' credits added'}</T>
                  <T muted size={13} style={{ textAlign: 'center' }}>You can save new bookings now.</T>
                </View>
              ) : wait ? (
                <>
                  <T weight="800" size={17}>Waiting for your payment…</T>
                  <T muted size={13}>Finish paying {inr(Number(wait.amount) || total)} on the Razorpay page, then come back to this app. Credits are added by themselves.</T>
                  <Btn title="Check payment" onPress={() => check(wait)} />
                  <Btn variant="secondary" title="Open the payment page again" onPress={() => openPage(wait.url)} />
                </>
              ) : (
                <>
                  <T weight="800" size={17}>Pay online</T>
                  <T muted size={13}>UPI (GPay, PhonePe, Paytm), card or net banking. Credits are added as soon as you pay.</T>
                  <Btn title={paying ? 'Opening payment…' : 'Pay ' + inr(total) + ' now'} onPress={payOnline} disabled={paying || !pack} />
                </>
              )}
              {error ? <T size={13} weight="700" color={c.bad}>{error}</T> : null}
            </Card>
          ) : null}

          {purchases && purchases.length ? (
            <Card style={{ gap: 4 }}>
              <T weight="800" size={17} style={{ marginBottom: 4 }}>Your purchases</T>
              {purchases.slice(0, 10).map((p, i) => (
                <View key={p.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderTopWidth: i ? 1 : 0, borderTopColor: c.line }}>
                  <View style={{ flex: 1 }}>
                    <T weight="700">{inr(Number(p.amount_paise) / 100) + ' · ' + p.credits + ' credits'}</T>
                    <T muted size={12}>{new Date(p.paid_at || p.created_at).toLocaleDateString() + ' · ' + receiptNumber(p)}</T>
                  </View>
                  <Btn variant="secondary" title="Receipt" onPress={() => sharePdf(creditReceiptHTML(p, settings, info), 'Share receipt', pdfFileName(receiptNumber(p), settings.name, new Date(p.paid_at || p.created_at).toISOString().slice(0, 10)))} style={{ flex: 0, paddingHorizontal: 14 }} />
                </View>
              ))}
            </Card>
          ) : null}

          {link || !online ? (
            <Card style={{ gap: 12 }}>
              <T weight="800" size={17}>{online ? 'Or pay by UPI and send the screenshot' : '2. Pay ' + (pack ? inr(total) : '')}</T>
              {link ? (
                <>
                  <View style={{ alignItems: 'center', gap: 6 }}>
                    <QrCode value={link} size={online ? 150 : 180} />
                    <T muted size={12.5}>{'Scan with any UPI app · ' + info.upi_id}</T>
                  </View>
                  {Platform.OS !== 'web' ? <Btn variant="secondary" title={'Pay ' + inr(total) + ' with a UPI app'} onPress={() => Linking.openURL(link).catch(() => toast('No UPI app found on this phone. Scan the QR code from another phone.'))} /> : null}
                </>
              ) : (
                <T muted>{info.whatsapp ? 'Message the DJ Khata team on WhatsApp to pay.' : 'Ask the DJ Khata team how to pay.'}</T>
              )}
              {info.note ? <T muted size={12.5}>{info.note}</T> : null}
            </Card>
          ) : null}

          {link || !online ? (
            <Card style={{ gap: 12 }}>
              <T weight="800" size={17}>{online ? 'Then send the payment screenshot' : '3. Send the payment screenshot'}</T>
              {info.whatsapp ? <WhatsAppBtn title="Send on WhatsApp" onPress={() => openWhatsApp(info.whatsapp, proof)} /> : <T muted>Send it to the DJ Khata team.</T>}
              <T muted size={12.5}>Credits for UPI payments are added after the payment is checked. Then tap the button below.</T>
              <Btn variant={online ? 'secondary' : 'primary'} title={checking ? 'Checking…' : 'Check for new credits'} onPress={checkManual} disabled={checking} />
            </Card>
          ) : null}
        </>
      )}
    </Screen>
  );
}
