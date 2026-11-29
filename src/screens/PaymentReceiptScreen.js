import React, { useLayoutEffect, useState } from 'react';
import { View, Text, Image, StyleSheet } from 'react-native';
import { Screen, Btn, BtnRow, Empty, Icon, T, WhatsAppBtn } from '../components/ui';
import { useStore } from '../store';
import { billLogo, billPalette, DOC, paymentHTML, paymentList, paymentText } from '../bill';
import { printHtml, sharePdf, shareText, openWhatsApp } from '../share';
import { dmy, inr, n, projMoney } from '../utils';

const sigLine = { alignSelf: 'stretch', textAlign: 'center', borderTopWidth: 1, borderTopColor: DOC.ink, paddingTop: 4, color: DOC.muted, fontSize: 11, fontWeight: '700' };

// A small receipt for one payment (the advance, or any later payment).
export default function PaymentReceiptScreen({ navigation, route }) {
  const { projects, settings, ledger } = useStore();
  const p = projects.find((x) => x.id === route.params.id);
  const [busy, setBusy] = useState(false);
  const pay = p ? paymentList(p).find((x) => x.no === route.params.no) : null;

  useLayoutEffect(() => { if (pay) navigation.setOptions({ title: 'Receipt No. ' + pay.no }); }, [navigation, pay && pay.no]);
  if (!p || !pay) return <Screen><Empty title="Payment not found" text="It may have been removed from the booking." /></Screen>;

  const D = billPalette(settings);
  const m = projMoney(p, ledger);
  const all = paymentList(p);
  const upto = all.slice(0, all.findIndex((x) => x.no === pay.no) + 1).reduce((a, x) => a + n(x.amount), 0);
  const html = () => paymentHTML(p, settings, ledger, pay);
  const text = () => paymentText(p, settings, ledger, pay);
  const line = (l, v) => (v ? (
    <View key={l} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10, paddingVertical: 6 }}>
      <Text style={{ color: DOC.muted, fontWeight: '600' }}>{l}</Text>
      <Text style={{ color: DOC.ink, fontWeight: '700', flexShrink: 1, textAlign: 'right' }}>{v}</Text>
    </View>
  ) : null);

  return (
    <Screen>
      <View style={[h.bill, { borderColor: D.line }]}>
        {/* Business band: same as the order receipt */}
        <View style={[h.band, { backgroundColor: D.deep }]}>
          <View style={[h.bandCircle, { backgroundColor: D.accent }]} />
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
            <Image source={{ uri: billLogo(settings) }} style={h.logo} resizeMode="contain" accessibilityLabel="Business logo" />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={h.brand}>{settings.name || 'Your business'}</Text>
              {settings.tagline ? <Text style={h.tagline}>{settings.tagline}</Text> : null}
              {settings.regNo ? <Text style={h.regNo}>Regd. No. {settings.regNo}</Text> : null}
            </View>
            <Text style={[h.docType, { color: D.deep }]}>PAYMENT RECEIPT</Text>
          </View>
          {settings.phones ? (
            <View style={h.contactRow}><Icon name="call" size={13} color="rgba(255,255,255,0.88)" /><Text style={h.contact}>{settings.phones}</Text></View>
          ) : null}
          {settings.address ? (
            <View style={h.contactRow}><Icon name="location" size={13} color="rgba(255,255,255,0.88)" /><Text style={h.contact}>{settings.address}</Text></View>
          ) : null}
        </View>
        <View style={[h.metaRow, { backgroundColor: D.tint, borderBottomColor: D.line }]}>
          <View>
            <Text style={h.metaL}>Receipt No.</Text>
            <Text style={h.metaV}>{pay.no}</Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={h.metaL}>Date</Text>
            <Text style={h.metaV}>{dmy(pay.date) || '—'}</Text>
          </View>
        </View>
        <View style={{ padding: 16, gap: 6 }}>
          <View style={{ backgroundColor: D.tint, borderRadius: 14, padding: 14, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ color: DOC.muted, fontWeight: '800', fontSize: 12, letterSpacing: 0.8 }}>AMOUNT RECEIVED</Text>
            <Text style={{ color: D.deep, fontWeight: '900', fontSize: 26 }}>{inr(pay.amount)}</Text>
          </View>
          {line('Received from', p.customerName)}
          {line('Paid by', pay.mode || 'Cash')}
          {line('Note', pay.note)}
          {line('For booking', 'Sl. No. ' + p.serial + ' · ' + dmy(p.bookingDate))}
          {line('Bill total', inr(m.net))}
          {line('Paid till this receipt', inr(upto))}
          {line('Balance after this payment', inr(Math.max(0, m.net - upto)))}

          {/* Signatures: both lines level, like the bill */}
          <View style={{ flexDirection: 'row', gap: 20, marginTop: 18 }}>
            <View style={{ flex: 1, alignItems: 'center' }}>
              <View style={{ height: 58, width: '100%', alignItems: 'center', justifyContent: 'flex-end' }}>
                <Text style={{ color: D.deep, fontSize: 13, fontWeight: '700', fontStyle: 'italic', marginBottom: 4 }} numberOfLines={1}>{p.customerName || ' '}</Text>
              </View>
              <Text style={sigLine}>Customer signature</Text>
            </View>
            <View style={{ flex: 1, alignItems: 'center' }}>
              <View style={{ height: 58, width: '100%', alignItems: 'center', justifyContent: 'flex-end' }}>
                {settings.signature ? <Image source={{ uri: settings.signature }} style={{ width: '100%', height: 54, marginBottom: 2 }} resizeMode="contain" accessibilityLabel="Authorised signature" /> : null}
              </View>
              <Text style={sigLine}>{settings.signTitle || 'Authorised signature'}</Text>
              {settings.signName ? <Text style={{ color: DOC.ink, fontSize: 11.5, fontWeight: '700', marginTop: 2 }}>{settings.signName}</Text> : null}
            </View>
          </View>
        </View>
      </View>
      <Btn title={busy ? 'Making PDF…' : 'Share receipt as PDF'} disabled={busy} onPress={async () => { setBusy(true); await sharePdf(html(), 'Share receipt'); setBusy(false); }} />
      {p.mobile ? <WhatsAppBtn title={'Send to ' + (p.customerName || 'customer')} onPress={() => openWhatsApp(p.mobile, text())} /> : null}
      <BtnRow>
        <Btn variant="secondary" title="Print" onPress={() => printHtml(html())} />
        <Btn variant="secondary" title="Send as text" onPress={() => shareText(text())} />
      </BtnRow>
      <T muted size={12.5}>Receipt numbers start with the booking’s Sl. No. ({p.serial}-1, {p.serial}-2, …), one for each payment.</T>
    </Screen>
  );
}

// Header styles: the same as the order receipt (BillScreen), so both look alike.
const h = StyleSheet.create({
  bill: { backgroundColor: '#fff', borderRadius: 22, overflow: 'hidden', borderWidth: 1, shadowColor: '#2a1d7a', shadowOpacity: 0.1, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 3 },
  band: { padding: 18, gap: 4, overflow: 'hidden' },
  bandCircle: { position: 'absolute', width: 180, height: 180, borderRadius: 90, right: -60, top: -80, opacity: 0.55 },
  logo: { width: 56, height: 56, borderRadius: 12, backgroundColor: '#ffffff', padding: 4 },
  brand: { color: '#fff', fontSize: 24, fontWeight: '900', letterSpacing: -0.3 },
  tagline: { color: 'rgba(255,255,255,0.75)', fontSize: 12, fontWeight: '700', letterSpacing: 1.2, textTransform: 'uppercase', marginTop: 1 },
  regNo: { color: 'rgba(255,255,255,0.75)', fontSize: 11.5, fontWeight: '700', marginTop: 3 },
  docType: { backgroundColor: '#fff', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4, fontSize: 10, fontWeight: '900', letterSpacing: 0.8, overflow: 'hidden' },
  contactRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  contact: { flex: 1, color: 'rgba(255,255,255,0.88)', fontSize: 12, fontWeight: '600' },
  metaRow: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 18, paddingVertical: 10, borderBottomWidth: 1 },
  metaL: { color: DOC.muted, fontSize: 10.5, fontWeight: '700', letterSpacing: 0.6, textTransform: 'uppercase' },
  metaV: { color: DOC.ink, fontSize: 16, fontWeight: '800', marginTop: 1 },
});
