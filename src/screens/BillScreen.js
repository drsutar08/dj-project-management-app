import React, { useLayoutEffect, useState } from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { Screen, Btn, BtnRow, Empty, T, Icon } from '../components/ui';
import QrCode from '../components/QrCode';
import { MetaRow, Paper, ReceiptHead, SectionTitle, Signatures } from '../components/ReceiptParts';
import { pdfFileName, printHtml, sharePdf, shareText } from '../share';
import { showUpi, upiLink } from '../upi';
import { useStore } from '../store';
import { billHTML, billText, billPalette, DOC } from '../bill';
import { aadhaarForBill, allMobiles, dayName, dmy, inr, n, projMoney, qtyLabel, qtyShow, setupLines, withUnit } from '../utils';

// The receipt is a paper document: it keeps the same white look in light and dark mode,
// and matches the PDF made by billHTML() in src/bill.js.

function Field({ label, value, wide }) {
  if (!value) return null;
  return (
    <View style={[s.field, wide && { flexBasis: '100%' }]}>
      <Text style={s.fieldL}>{label}</Text>
      <Text style={s.fieldV}>{value}</Text>
    </View>
  );
}

function AmountRow({ label, value, minus, strong }) {
  return (
    <View style={[s.amt, strong && s.amtStrong]}>
      <Text style={[s.amtL, strong && { fontWeight: '800', color: DOC.ink }]}>{label}</Text>
      <Text style={[s.amtV, strong && { fontWeight: '800' }, minus && { color: DOC.good }]}>{(minus ? '− ' : '') + inr(value)}</Text>
    </View>
  );
}

// One line of the Description list: tick or cross, name, quantity.
function SetupRow({ name, qty, unit, D, last }) {
  return (
    <View style={[s.setRow, { borderBottomColor: D.line }, last && { borderBottomWidth: 0 }]}>
      <Icon name={qty ? 'checkmark' : 'close'} size={15} color={qty ? DOC.good : '#b9b6cc'} />
      <Text style={[s.setName, !qty && { color: '#b9b6cc' }]} numberOfLines={2}>{withUnit(name, unit)}</Text>
      <Text style={[s.setQty, { color: qty ? D.deep : '#b9b6cc' }]}>{qty ? qtyShow(qty, unit) : '—'}</Text>
    </View>
  );
}

function BillPreview({ p, settings, ledger, onAddUpi }) {
  const m = projMoney(p, ledger);
  const fin = p.status === 'final';
  const setup = setupLines(p, settings);
  const sound = setup.sound.filter((l) => l.qty);
  const fx = setup.fx;
  const day = dayName(p.bookingDate);
  const received = m.paid - n(p.advance);
  const time = ([p.startTime, p.endTime].filter(Boolean).join(' – ') + (p.shift ? ` (${p.shift})` : '')).trim();
  const route = [p.from, p.to].filter(Boolean).join(' → ');
  const paid = m.balance <= 0;
  const D = billPalette(settings); // the receipt colour chosen in Settings

  return (
    <Paper D={D}>
      <ReceiptHead settings={settings} D={D} doc={fin ? 'FINAL BILL' : 'ORDER RECEIPT'} />
      <MetaRow D={D} items={[
        [fin ? 'Bill No.' : 'Sl. No.', fin ? p.billNo || p.serial : p.serial],
        ['Date', dmy(fin ? p.billDate : p.receiptDate)],
        ['Programme', dmy(p.bookingDate)],
      ]} />

      <View style={s.body}>
        {/* Customer & programme */}
        <SectionTitle D={D}>BOOKING DETAILS</SectionTitle>
        <View style={s.grid}>
          <Field label="Name" value={p.customerName} />
          <Field label="Age" value={p.age ? String(p.age) : ''} />
          <Field label="Father’s name" value={p.fatherName} />
          <Field label="Mobile" value={allMobiles(p).join(', ')} />
          <Field label="Address" value={p.address} wide />
          <Field label="Programme date" value={[dmy(p.bookingDate), day].filter(Boolean).join(', ')} />
          <Field label="Time" value={time} />
          <Field label="Programme" value={[p.segment, p.eventType].filter(Boolean).join(' · ')} />
          <Field label="Type" value={p.programmeType} />
          <Field label="From → To" value={route} wide />
          <Field label="Aadhaar No." value={aadhaarForBill(p.aadhaar, settings)} />
          <Field label="PAN" value={p.pan} />
        </View>

        {/* Description: sound setup and effects, with how many of each */}
        {sound.length || fx.length ? (
          <>
            <SectionTitle D={D}>DESCRIPTION</SectionTitle>
            {[['Sound setup', sound], ['Effects', fx]].map(([title, list]) =>
              list.length ? (
                <View key={title}>
                  <Text style={s.setH}>{title}</Text>
                  {list.map((l, i) => <SetupRow key={l.name} {...l} D={D} last={i === list.length - 1} />)}
                </View>
              ) : null
            )}
          </>
        ) : null}

        {/* Amounts, with the balance at the bottom */}
        <View style={[s.tot, { backgroundColor: D.tint }]}>
          <SectionTitle D={D}>PAYMENT</SectionTitle>
          <AmountRow label="Package amount" value={m.total} />
          {(p.extras || []).map((x, i) => <AmountRow key={i} label={x.label} value={x.amount} />)}
          {m.disc ? <AmountRow label="Discount" value={m.disc} minus /> : null}
          {(p.extras || []).length || m.disc ? <AmountRow label="Net amount" value={m.net} strong /> : null}
          <AmountRow label="Advance" value={p.advance} minus />
          {received > 0 ? <AmountRow label="Received" value={received} minus /> : null}
          <View style={[s.balRow, { borderTopColor: D.accentSoft }]}>
            <Text style={[s.balL, { color: paid ? DOC.good : DOC.ink }]}>{paid ? 'PAID IN FULL' : 'BALANCE DUE'}</Text>
            <Text style={[s.balV, { color: paid ? DOC.good : D.deep }]}>{inr(Math.max(0, m.balance))}</Text>
          </View>
        </View>

        {/* Scan to pay the balance by UPI */}
        {showUpi(settings, m.balance) ? (
          <View style={[s.upi, { borderColor: D.line }]}>
            <QrCode value={upiLink(settings, m.balance, 'Sl ' + p.serial + ' ' + (p.customerName || ''))} size={108} />
            <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
              <Text style={[s.upiH, { color: D.deep }]}>Scan to pay {inr(m.balance)}</Text>
              <Text style={s.upiT}>Any UPI app: GPay, PhonePe, Paytm, BHIM</Text>
              <Text style={s.upiId} selectable>{settings.upiId}</Text>
              {settings.upiName ? <Text style={s.upiT}>{settings.upiName}</Text> : null}
            </View>
          </View>
        ) : m.balance > 0 && onAddUpi ? (
          // Only on screen (never in the PDF): explain why there is no QR code yet.
          <Pressable onPress={onAddUpi} accessibilityRole="button" style={({ pressed }) => [s.upiHint, { borderColor: D.accent, opacity: pressed ? 0.75 : 1 }]}>
            <Icon name="qr-code-outline" size={30} color={D.accent} />
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text style={[s.upiH, { color: D.deep, fontSize: 14 }]}>Add a UPI QR code to this bill</Text>
              <Text style={s.upiT}>
                {settings.upiId ? '“' + settings.upiId + '” doesn’t look like a UPI ID. Fix it in Settings.' : 'Save your UPI ID in Settings → Business details. Customers can then scan and pay ' + inr(m.balance) + '.'}
              </Text>
            </View>
            <Icon name="chevron-forward" size={18} color={D.accent} />
          </Pressable>
        ) : null}

        {/* Rules */}
        {settings.rulesTitle || (settings.rules || []).length ? (
          <View style={[s.rules, { backgroundColor: D.tint }]}>
            {settings.rulesTitle ? <Text style={[s.rulesH, { color: D.deep }]}>{settings.rulesTitle}</Text> : null}
            {(settings.rules || []).map((x, i) => (
              <View key={i} style={{ flexDirection: 'row', gap: 6 }}>
                <Text style={[s.ruleN, { color: D.accent }]}>{i + 1}.</Text>
                <Text style={s.rule}>{x}</Text>
              </View>
            ))}
          </View>
        ) : null}

        <Signatures settings={settings} customerName={p.customerName} D={D} />
      </View>
    </Paper>
  );
}

export default function BillScreen({ navigation, route }) {
  const { projects, settings, ledger } = useStore();
  const p = projects.find((x) => x.id === route.params.id);
  const [busy, setBusy] = useState(false);

  useLayoutEffect(() => {
    if (p) navigation.setOptions({ title: p.status === 'final' ? 'Bill No. ' + (p.billNo || p.serial) : 'Receipt preview' });
  }, [navigation, p]);

  if (!p) return <Screen><Empty title="Bill not found" /></Screen>;

  const html = () => billHTML(p, settings, ledger);
  const onPdf = async () => { setBusy(true); await sharePdf(html(), 'Share bill', pdfFileName(p.status === 'final' ? p.billNo || p.serial : p.serial, p.customerName, p.bookingDate, settings)); setBusy(false); };

  return (
    <Screen>
      <BillPreview p={p} settings={settings} ledger={ledger} onAddUpi={() => navigation.navigate('Settings', { section: 'profile' })} />
      <Btn title={busy ? 'Making PDF…' : 'Share bill as PDF'} onPress={onPdf} disabled={busy} />
      <BtnRow>
        <Btn variant="secondary" title="Print" onPress={() => printHtml(html())} />
        <Btn variant="secondary" title="Send as text" onPress={() => shareText(billText(p, settings, ledger))} />
      </BtnRow>
      <T muted size={12.5}>The PDF looks the same as this preview. Send it on WhatsApp or save it to your phone.</T>
    </Screen>
  );
}

const s = StyleSheet.create({
  body: { padding: 18, gap: 10 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 10, columnGap: 12, marginBottom: 6 },
  field: { flexBasis: '46%', flexGrow: 1, minWidth: 0 },
  fieldL: { color: DOC.muted, fontSize: 10.5, fontWeight: '700', letterSpacing: 0.5, textTransform: 'uppercase' },
  fieldV: { color: DOC.ink, fontSize: 14, fontWeight: '700', marginTop: 1 },
  setH: { color: DOC.muted, fontSize: 11.5, fontWeight: '800', marginTop: 2, marginBottom: 2 },
  setRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, borderBottomWidth: 1 },
  setName: { flex: 1, color: DOC.ink, fontSize: 13.5, fontWeight: '600' },
  setQty: { fontSize: 14, fontWeight: '800', fontVariant: ['tabular-nums'] },
  tot: { borderRadius: 16, paddingHorizontal: 14, paddingTop: 12, paddingBottom: 10, marginTop: 6 },
  amt: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6, gap: 10 },
  amtStrong: { borderTopWidth: 1, borderTopColor: DOC.line },
  amtL: { color: DOC.muted, fontSize: 13.5, fontWeight: '600', flexShrink: 1 },
  amtV: { color: DOC.ink, fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] },
  balRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderTopWidth: 1, marginTop: 4, paddingTop: 10 },
  balL: { fontSize: 12, fontWeight: '900', letterSpacing: 1 },
  balV: { fontSize: 24, fontWeight: '900', fontVariant: ['tabular-nums'] },
  upi: { flexDirection: 'row', alignItems: 'center', gap: 14, borderWidth: 1, borderRadius: 16, padding: 12, backgroundColor: '#ffffff' },
  upiHint: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1.5, borderStyle: 'dashed', borderRadius: 14, padding: 12, backgroundColor: '#ffffff' },
  upiH: { fontSize: 15, fontWeight: '900' },
  upiT: { color: DOC.muted, fontSize: 12, fontWeight: '600' },
  upiId: { color: DOC.ink, fontSize: 13.5, fontWeight: '800', marginTop: 2 },
  rules: { borderRadius: 14, padding: 12, gap: 4 },
  rulesH: { fontSize: 13, fontWeight: '800', marginBottom: 2 },
  ruleN: { fontSize: 11.5, fontWeight: '800', lineHeight: 18 },
  rule: { flex: 1, color: DOC.ink, fontSize: 11.5, lineHeight: 18 },
});
