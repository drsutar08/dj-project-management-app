import React from 'react';
import { View, Text, Image, StyleSheet } from 'react-native';
import { Icon } from './ui';
import { billLogo, DOC } from '../bill';

// Pieces shared by the Order receipt / Final bill (BillScreen) and the Payment receipt,
// so both always look alike. Design "B: Clean card": white paper, a thin colour edge on top,
// colour only on titles and totals. The PDF in src/bill.js follows the same layout.

// The receipt card: white paper with the receipt colour as a thin top edge.
export function Paper({ D, children }) {
  return <View style={[r.paper, { borderColor: D.line, borderTopColor: D.accent }]}>{children}</View>;
}

// Logo, business name, tagline, Regd. No., the receipt tag, phones and address.
export function ReceiptHead({ settings, D, doc }) {
  return (
    <View style={r.head}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
        <Image source={{ uri: billLogo(settings) }} style={[r.logo, { backgroundColor: D.tint }]} resizeMode="contain" accessibilityLabel="Business logo" />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[r.brand, { color: D.deep }]}>{settings.name || 'Your business'}</Text>
          {settings.tagline ? <Text style={r.tagline}>{settings.tagline}</Text> : null}
          {settings.regNo ? <Text style={r.regNo}>Regd. No. {settings.regNo}</Text> : null}
        </View>
        <Text style={[r.doc, { color: D.deep, borderColor: D.deep }]}>{doc}</Text>
      </View>
      {settings.phones || settings.address ? (
        <View style={{ gap: 3, marginTop: 10 }}>
          {settings.phones ? <View style={r.contactRow}><Icon name="call" size={13} color={DOC.muted} /><Text style={r.contact}>{settings.phones}</Text></View> : null}
          {settings.address ? <View style={r.contactRow}><Icon name="location" size={13} color={DOC.muted} /><Text style={r.contact}>{settings.address}</Text></View> : null}
        </View>
      ) : null}
    </View>
  );
}

// Three facts in one row under the header: [[label, value], …]
export function MetaRow({ items, D }) {
  return (
    <View style={[r.meta, { borderColor: D.line }]}>
      {items.map(([l, v], i) => (
        <View key={l} style={[r.metaCell, i > 0 && { borderLeftWidth: 1, borderLeftColor: D.line }]}>
          <Text style={r.metaL}>{l}</Text>
          <Text style={r.metaV} numberOfLines={1} adjustsFontSizeToFit>{v || '—'}</Text>
        </View>
      ))}
    </View>
  );
}

export function SectionTitle({ D, children }) {
  return <Text style={[r.section, { color: D.accent }]}>{children}</Text>;
}

// Customer line (with the customer's name) and the authorised signature, both lines level.
export function Signatures({ settings, customerName, D }) {
  return (
    <View style={r.sig}>
      <View style={r.sigBox}>
        <View style={r.sigTop}><Text style={[r.sigName, { color: D.deep }]} numberOfLines={1}>{customerName || ' '}</Text></View>
        <Text style={r.sigT}>Customer signature</Text>
      </View>
      <View style={r.sigBox}>
        <View style={r.sigTop}>
          {settings.signature ? <Image source={{ uri: settings.signature }} style={r.sigImg} resizeMode="contain" accessibilityLabel="Authorised signature" /> : null}
        </View>
        <Text style={r.sigT}>{settings.signTitle || 'Authorised signature'}</Text>
        {settings.signName ? <Text style={r.sigWho}>{settings.signName}</Text> : null}
      </View>
    </View>
  );
}

export const r = StyleSheet.create({
  paper: { backgroundColor: DOC.paper, borderRadius: 22, overflow: 'hidden', borderWidth: 1, borderTopWidth: 5, shadowColor: '#2a1d7a', shadowOpacity: 0.1, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 3 },
  head: { paddingHorizontal: 18, paddingTop: 16, paddingBottom: 14 },
  logo: { width: 56, height: 56, borderRadius: 14, padding: 4 },
  brand: { fontSize: 22, fontWeight: '900', letterSpacing: -0.3 },
  tagline: { color: DOC.muted, fontSize: 11.5, fontWeight: '700', letterSpacing: 1.2, textTransform: 'uppercase', marginTop: 1 },
  regNo: { color: DOC.muted, fontSize: 11.5, fontWeight: '700', marginTop: 2 },
  doc: { borderWidth: 1.5, borderRadius: 7, paddingHorizontal: 7, paddingVertical: 3, fontSize: 9.5, fontWeight: '900', letterSpacing: 0.8 },
  contactRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  contact: { flex: 1, color: DOC.muted, fontSize: 12, fontWeight: '600' },
  meta: { flexDirection: 'row', borderTopWidth: 1, borderBottomWidth: 1 },
  metaCell: { flex: 1, minWidth: 0, paddingVertical: 9, paddingHorizontal: 12 },
  metaL: { color: DOC.muted, fontSize: 10, fontWeight: '700', letterSpacing: 0.6, textTransform: 'uppercase' },
  metaV: { color: DOC.ink, fontSize: 14, fontWeight: '800', marginTop: 1, fontVariant: ['tabular-nums'] },
  section: { fontSize: 11, fontWeight: '900', letterSpacing: 1.2 },
  sig: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 20, marginTop: 12 },
  sigBox: { flex: 1, alignItems: 'center' },
  sigTop: { height: 58, width: '100%', alignItems: 'center', justifyContent: 'flex-end' },
  sigImg: { width: '100%', height: 54, marginBottom: 2 },
  sigWho: { color: DOC.ink, fontSize: 11.5, fontWeight: '700', marginTop: 2 },
  sigName: { fontSize: 13, fontWeight: '700', fontStyle: 'italic', marginBottom: 4 },
  sigT: { alignSelf: 'stretch', textAlign: 'center', borderTopWidth: 1, borderTopColor: DOC.ink, paddingTop: 4, color: DOC.muted, fontSize: 11, fontWeight: '700' },
});
