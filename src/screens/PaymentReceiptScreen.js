import React, { useLayoutEffect, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Screen, Btn, BtnRow, Empty, Icon, T, WhatsAppBtn } from '../components/ui';
import { MetaRow, Paper, ReceiptHead, SectionTitle, Signatures } from '../components/ReceiptParts';
import { useStore } from '../store';
import { billPalette, DOC, paymentHTML, paymentList, paymentText } from '../bill';
import { pdfFileName, printHtml, sharePdf, shareText, openWhatsApp } from '../share';
import { dmy, inr, n, projMoney } from '../utils';

// A small receipt for one payment (the advance, or any later payment).
// Same look as the order receipt (see src/components/ReceiptParts.js) and the PDF from paymentHTML().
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
  const left = Math.max(0, m.net - upto);
  const pct = m.net > 0 ? Math.min(100, Math.round((upto / m.net) * 100)) : 100;
  const html = () => paymentHTML(p, settings, ledger, pay);
  const text = () => paymentText(p, settings, ledger, pay);
  const line = (l, v, color, strong) => (v ? (
    <View key={l} style={[s.kv, strong && { borderTopWidth: 1, borderTopColor: D.accentSoft, marginTop: 2, paddingTop: 8 }]}>
      <Text style={[s.kvL, strong && { color: DOC.ink, fontWeight: '800' }]}>{l}</Text>
      <Text style={[s.kvV, color && { color }, strong && { fontWeight: '900', fontSize: 15 }]}>{v}</Text>
    </View>
  ) : null);

  return (
    <Screen>
      <Paper D={D}>
        <ReceiptHead settings={settings} D={D} doc="PAYMENT RECEIPT" />
        <MetaRow D={D} items={[['Receipt No.', pay.no], ['Date', dmy(pay.date)], ['Paid by', pay.mode || 'Cash']]} />

        {/* Green tick and the amount */}
        <View style={s.ok}>
          <View style={s.tick}><Icon name="checkmark" size={26} color={DOC.good} /></View>
          <Text style={s.okL}>PAYMENT RECEIVED</Text>
          <Text style={s.amount}>{inr(pay.amount)}</Text>
        </View>

        {/* How much of the bill is paid */}
        <View style={s.bar}>
          <View style={[s.track, { backgroundColor: D.line }]}><View style={[s.fill, { width: pct + '%' }]} /></View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
            <Text style={s.barT}>{inr(upto)} paid of {inr(m.net)}</Text>
            <Text style={s.barT}>{left > 0 ? inr(left) + ' left' : 'Fully paid'}</Text>
          </View>
        </View>

        <View style={{ paddingHorizontal: 18, paddingTop: 10 }}>
          {line('Received from', p.customerName)}
          {line('Mobile', p.mobile)}
          {line('Paid by', pay.mode || 'Cash')}
          {line('Note', pay.note)}
          {line('For booking', 'Sl. No. ' + p.serial + ' · ' + dmy(p.bookingDate))}
        </View>

        <View style={[s.tot, { backgroundColor: D.tint }]}>
          <SectionTitle D={D}>ACCOUNT</SectionTitle>
          {line('Bill total', inr(m.net))}
          {line('Paid till this receipt', inr(upto), DOC.good)}
          {line('Balance after this payment', inr(left), left > 0 ? D.deep : DOC.good, true)}
        </View>

        <View style={{ paddingHorizontal: 18, paddingBottom: 16 }}>
          <Signatures settings={settings} customerName={p.customerName} D={D} />
        </View>
      </Paper>
      <Btn title={busy ? 'Making PDF…' : 'Share receipt as PDF'} disabled={busy} onPress={async () => { setBusy(true); await sharePdf(html(), 'Share receipt', pdfFileName(pay.no, p.customerName, p.bookingDate, settings)); setBusy(false); }} />
      {p.mobile ? <WhatsAppBtn title={'Send to ' + (p.customerName || 'customer')} onPress={() => openWhatsApp(p.mobile, text())} /> : null}
      <BtnRow>
        <Btn variant="secondary" title="Print" onPress={() => printHtml(html())} />
        <Btn variant="secondary" title="Send as text" onPress={() => shareText(text())} />
      </BtnRow>
      <T muted size={12.5}>Receipt numbers start with the booking’s Sl. No. ({p.serial}-1, {p.serial}-2, …), one for each payment.</T>
    </Screen>
  );
}

const s = StyleSheet.create({
  ok: { alignItems: 'center', gap: 4, paddingTop: 18, paddingHorizontal: 18 },
  tick: { width: 48, height: 48, borderRadius: 24, backgroundColor: DOC.goodBg, alignItems: 'center', justifyContent: 'center', marginBottom: 2 },
  okL: { color: DOC.muted, fontSize: 10.5, fontWeight: '800', letterSpacing: 1 },
  amount: { color: DOC.ink, fontSize: 34, fontWeight: '900', fontVariant: ['tabular-nums'] },
  bar: { paddingHorizontal: 18, paddingTop: 12, gap: 6 },
  track: { height: 9, borderRadius: 99, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 99, backgroundColor: DOC.good },
  barT: { color: DOC.muted, fontSize: 11.5, fontWeight: '700', fontVariant: ['tabular-nums'] },
  kv: { flexDirection: 'row', justifyContent: 'space-between', gap: 10, paddingVertical: 6 },
  kvL: { color: DOC.muted, fontWeight: '600', fontSize: 13.5 },
  kvV: { color: DOC.ink, fontWeight: '700', fontSize: 13.5, flexShrink: 1, textAlign: 'right', fontVariant: ['tabular-nums'] },
  tot: { borderRadius: 16, marginHorizontal: 18, marginTop: 10, paddingHorizontal: 14, paddingTop: 12, paddingBottom: 6 },
});
