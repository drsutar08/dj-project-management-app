import React, { useLayoutEffect, useState } from 'react';
import { isLive } from '../utils';
import { Alert, View } from 'react-native';
import { Screen, Card, Field, DateField, FRow, FSec, Chips, opts, Btn, ConfirmBtn, T, QtyRow, YesNoRow, Icon, LinkBtn, RemoveBtn, toast } from '../components/ui';
import { Pressable } from 'react-native';
import { UNIT_CHOICES, addItemChange, makePackage, savePackageChange, removePackageChange, splitPackage } from '../effects';
import { useStore } from '../store';
import { EVENTS, PROGRAMME_TYPES } from '../defaults';
import { clashesFor, itemAvail, qtyOf, customerKey, customersOf, dayName, dmy, inr, n, nextSerial, setupLines, slotsOn, today, uid, withUnit, YESNO } from '../utils';
import { useTheme } from '../theme';
import { useRole } from '../teamSync';
import { refundBookingCredit, useBookingCredit, useCredits } from '../saas';

const CUSTOMER_FIELDS = ['customerName', 'age', 'fatherName', 'address', 'mobile', 'aadhaar', 'pan'];

// Night first (most programmes), then Day; keep the current one if both are taken or both free.
function freeShift(projects, date, exceptId, current) {
  const s = slotsOn(projects, date, exceptId);
  if (!s[current || 'Night'].length) return current || 'Night';
  if (!s.Night.length) return 'Night';
  if (!s.Day.length) return 'Day';
  return current || 'Night';
}

export default function BookingFormScreen({ navigation, route }) {
  const c = useTheme();
  const role = useRole();
  const { projects, settings, saveProject, deleteProject, ledger, saveSettings, items } = useStore();
  const [newItem, setNewItem] = useState({ list: '', name: '', unit: '' });
  const customers = customersOf(projects, ledger);
  const existing = route.params?.id ? projects.find((p) => p.id === route.params.id) : null;
  const newSerial = nextSerial(projects, settings); // like RM-DJ-1

  const [p, setP] = useState(() => {
    const base = existing ? { ...existing } : {
      serial: newSerial, receiptDate: today(), segment: settings.segments[0] || 'DJ', eventType: '', programmeType: '',
      customerName: '', age: '', fatherName: '', address: '', mobile: '', aadhaar: '', pan: '', bookingDate: route.params?.date || '', from: '', to: '',
      startTime: '', endTime: '', shift: 'Night', services: [], qty: {}, total: '', advance: '', notes: '', altMobiles: [],
      status: route.params?.enquiry ? 'enquiry' : 'booked', extras: [], payments: [], discount: 0,
    };
    if (route.params?.enquiry && !existing) base.serial = '';
    // Converting an enquiry into a real booking: it gets a serial number and uses a credit when saved.
    if (existing && route.params?.convert && existing.status === 'enquiry') { base.status = 'booked'; base.serial = newSerial; base.receiptDate = today(); }
    // "New booking" from a customer's page: start with their details.
    const cust = !existing && route.params?.customer ? customers.find((x) => x.key === route.params.customer) : null;
    if (cust) CUSTOMER_FIELDS.forEach((f) => { if (cust[f]) base[f] = String(cust[f]); });
    // Fill counts for older bookings that only had a list of included effects.
    const { sound, fx } = setupLines(base, settings);
    const qty = {};
    [...sound, ...fx].forEach((l) => { if (l.qty) qty[l.name] = l.qty; });
    // New booking: start from the default counts saved in Settings.
    if (!existing) Object.entries(settings.itemDefaults || {}).forEach(([k, v]) => { if (!qty[k] && Number(v) > 0) qty[k] = v; });
    // A new booking for a date: take whichever of Night / Day is still free.
    if (!existing && base.bookingDate) base.shift = freeShift(projects, base.bookingDate, '__new', base.shift);
    return { ...base, qty, age: base.age ? String(base.age) : '', altMobiles: [...(base.altMobiles || [])] };
  });
  const set = (k) => (v) => setP((s) => ({ ...s, [k]: v }));
  // Repeat customer: a known mobile number on a new booking offers to fill in their details.
  const known = !existing && String(p.mobile || '').replace(/\D/g, '').length >= 10
    ? customers.find((x) => x.key === customerKey(p) && x.key.startsWith('m'))
    : null;
  const canFill = known && CUSTOMER_FIELDS.some((f) => known[f] && !String(p[f] || '').trim());
  const fillFromKnown = () => setP((s) => {
    const next = { ...s };
    CUSTOMER_FIELDS.forEach((f) => { if (known[f] && !String(s[f] || '').trim()) next[f] = String(known[f]); });
    return next;
  });
  const clashes = clashesFor(projects, { ...p, id: existing ? existing.id : '__new' });
  const slots = slotsOn(projects, p.bookingDate, existing ? existing.id : '__new');
  // Booked Day / Night slots on every date, for the calendar (this booking itself left out).
  const bookedMarks = {};
  projects.forEach((x) => {
    if (!isLive(x) || !x.bookingDate || (existing && x.id === existing.id)) return;
    const mk = bookedMarks[x.bookingDate] || (bookedMarks[x.bookingDate] = {});
    if (x.shift === 'Day' || !x.shift) mk.day = true;
    if (x.shift === 'Night' || !x.shift) mk.night = true;
  });
  const slotText = (k) => (slots[k].length ? slots[k].map((x) => x.customerName || 'Sl. ' + x.serial).join(', ') : 'free');
  // New booking: when the date changes, move to the free slot if the current one is taken.
  const onDate = (d) => setP((s) => ({ ...s, bookingDate: d, shift: existing ? s.shift : freeShift(projects, d, '__new', s.shift) }));
  const setAlt = (i) => (v) => setP((s) => ({ ...s, altMobiles: s.altMobiles.map((x, j) => (j === i ? v : x)) }));
  // New booking: copy the programme setup (counts, type, times, amount) from the most recent booking. Customer and dates stay as they are.
  const last = existing ? null : projects.filter((x) => isLive(x)).reduce((a, x) => (!a || String(x.receiptDate || '') >= String(a.receiptDate || '') ? x : a), null);
  const copyLast = () => {
    const q = {};
    const { sound, fx } = setupLines(last, settings);
    [...sound, ...fx].forEach((l) => { if (l.qty) q[l.name] = l.qty; });
    setP((s) => ({
      ...s, qty: q, segment: last.segment || s.segment, eventType: last.eventType || '', programmeType: last.programmeType || '',
      startTime: last.startTime || '', endTime: last.endTime || '', total: last.total ? String(last.total) : s.total,
    }));
    toast('Copied setup from ' + (last.customerName || 'Sl. ' + last.serial));
  };
  // Packages: saved setups with a price. Tap one to fill the counts and total; save the current setup as a new one.
  const packages = settings.packages || [];
  const [pkgName, setPkgName] = useState(null); // null = closed, string = naming a new package
  const applyPackage = (pk) => {
    const { qty, missing } = splitPackage(settings, pk);
    setP((s) => ({ ...s, qty, total: pk.total ? String(pk.total) : s.total }));
    toast(missing.length ? 'Applied ' + pk.name + '. Skipped ' + missing.join(', ') + ' (no longer in your lists).' : 'Applied ' + pk.name);
  };
  const savePackage = () => {
    const pk = makePackage(pkgName, p.qty, p.total);
    if (!pk) return toast(String(pkgName || '').trim() ? 'Set at least one count first.' : 'Type a package name first.');
    saveSettings(savePackageChange(settings, pk));
    setPkgName(null);
    toast('Saved package ' + pk.name);
  };
  const setQty = (name) => (v) => setP((s) => ({ ...s, qty: { ...s.qty, [name]: v } }));

  useLayoutEffect(() => navigation.setOptions({ title: existing ? (existing.status === 'enquiry' ? 'Enquiry' : 'Edit booking') : route.params?.enquiry ? 'New enquiry' : 'New booking' }), [navigation, existing]);

  const { sound, fx } = setupLines(p, settings);
  // Stock check: a setup item with the same name as a stock item, asked for more than is free on that date
  // (own stock minus items in repair, minus what other bookings that day already use).
  const lowStock = !p.bookingDate ? [] : [...sound, ...fx].map((l) => {
    const want = n(p.qty[l.name]);
    const it = want > 0 ? (items || []).find((x) => x.kind !== 'consumable' && String(x.name || '').trim().toLowerCase() === l.name.toLowerCase()) : null;
    if (!it) return null;
    const usedBySetup = projects
      .filter((x) => x.id !== (existing ? existing.id : '__new') && isLive(x) && x.status !== 'final' && x.bookingDate === p.bookingDate)
      .reduce((a, x) => a + qtyOf(x, l.name), 0);
    const free = itemAvail(it, projects, p.bookingDate, existing ? existing.id : '__new').free - usedBySetup;
    return want > free ? { name: l.name, want, free: Math.max(0, free), unit: it.unit } : null;
  }).filter(Boolean);
  const day = dayName(p.bookingDate);
  // "+ Add another effect": adds it to the Settings list and sets 1 on this booking.
  const addNew = () => {
    const r = addItemChange(settings, newItem.list, newItem.name, newItem.unit);
    if (!r) return toast('Type a name first.');
    const nm = r.exists || r.name;
    if (r.change) saveSettings(r.change);
    setQty(nm)(Math.max(1, Number(p.qty[nm]) || 0));
    setNewItem({ list: '', name: '', unit: '' });
    toast(r.exists ? nm + ' is already in the list. Set to 1.' : 'Added ' + nm);
  };
  const addBox = (list, word) =>
    newItem.list === list ? (
      <View style={{ gap: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: c.line, marginTop: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
          <Field label={'New ' + word} value={newItem.name} onChangeText={(v) => setNewItem((s) => ({ ...s, name: v }))} placeholder={list === 'services' ? 'e.g. Bubble machine' : 'e.g. Line array'} autoCapitalize="words" />
          <Pressable onPress={addNew} accessibilityRole="button" accessibilityLabel={'Add ' + word}
            style={({ pressed }) => ({ width: 50, height: 48, borderRadius: 14, backgroundColor: c.accent, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.75 : 1 })}>
            <Icon name="checkmark" size={24} color={c.accentInk} />
          </Pressable>
        </View>
        <Chips scroll options={opts(UNIT_CHOICES)} value={newItem.unit} onChange={(v) => setNewItem((s) => ({ ...s, unit: v }))} />
        <LinkBtn onPress={() => setNewItem({ list: '', name: '', unit: '' })}>Cancel</LinkBtn>
      </View>
    ) : (
      <View style={{ paddingTop: 6 }}>
        <LinkBtn onPress={() => setNewItem({ list, name: '', unit: '' })}>{'+ Add another ' + word}</LinkBtn>
      </View>
    );

  const isEnq = p.status === 'enquiry';
  const converting = !!existing && existing.status === 'enquiry' && !isEnq;
  // An enquiry has no serial number and uses no credit until it is turned into a booking.
  const setStatus = (v) => setP((s) => ({ ...s, status: v, serial: v === 'enquiry' ? '' : s.serial || newSerial }));
  const credits = useCredits();
  const [saving, setSaving] = useState(false);
  const onSave = async (confirmed) => {
    if (saving) return;
    if (!p.customerName.trim()) return Alert.alert('Customer name needed', 'Enter the customer’s name.');
    if (!isEnq && !p.bookingDate) return Alert.alert('Programme date needed', 'Enter the programme date, like 15.2.2027.');
    if (!isEnq && !(n(p.total) > 0)) return Alert.alert('Amount needed', 'Enter the total amount.');
    // Converting an enquiry: check the date and the gear first, before a credit is used.
    if (converting && confirmed !== true && (clashes.length || lowStock.length)) {
      const why = [
        clashes.length ? 'Already booked on ' + dmy(p.bookingDate) + ': ' + clashes.map((x) => x.customerName || 'Sl. ' + x.serial).join(', ') + '.' : '',
        lowStock.length ? 'Not enough stock: ' + lowStock.map((x) => x.name + ' (need ' + x.want + ', ' + x.free + ' free)').join(', ') + '.' : '',
      ].filter(Boolean).join('\n');
      return Alert.alert('Check before converting', why, [{ text: 'Go back', style: 'cancel' }, { text: 'Convert anyway', onPress: () => onSave(true) }]);
    }
    // Keep only counts above zero; "services" stays the list of included items for older screens.
    const qty = {};
    Object.entries(p.qty || {}).forEach(([k, v]) => { if (n(v) > 0) qty[k] = n(v); });
    // A new booking uses 1 DJ Khata credit (prepaid). The id is made first so the same booking is never charged twice.
    const newId = existing ? existing.id : p.id || uid();
    let offline = false;
    if ((!existing || converting) && !isEnq) {
      setSaving(true);
      const r = await useBookingCredit(newId);
      setSaving(false);
      if (!r.ok && r.reason === 'no_credits') { toast('No booking credits left. Buy credits to save new bookings.'); return navigation.navigate('BuyCredits'); }
      if (!r.ok) return Alert.alert(r.title, r.message);
      offline = !!r.offline;
    }
    const id = saveProject({
      ...p,
      id: newId,
      qty,
      services: Object.keys(qty),
      customerName: p.customerName.trim(),
      age: p.age ? n(p.age) : '',
      address: String(p.address || '').trim(),
      pan: String(p.pan || '').toUpperCase(),
      altMobiles: (p.altMobiles || []).map((x) => String(x).trim()).filter(Boolean),
      total: n(p.total),
      advance: n(p.advance),
    });
    toast(isEnq ? 'Enquiry saved' : converting ? 'Converted to booking' : existing ? 'Booking updated' : offline ? 'Booking saved. 1 credit is used when you’re back online.' : 'Booking saved');
    if (existing) navigation.goBack();
    else navigation.replace('Booking', { id });
  };

  return (
    <Screen>
      {/* Stacked, not side by side: on a phone the date label and calendar button don't fit in half the width. */}
      {!existing || existing.status === 'enquiry' ? (
        <View style={{ gap: 8 }}>
          <Chips options={opts([['booked', 'Booking'], ['enquiry', 'Enquiry (not confirmed)']])} value={isEnq ? 'enquiry' : 'booked'} onChange={setStatus} />
          {isEnq ? <T muted size={12.5}>An enquiry doesn’t block the date or use a credit. Convert it to a booking when the customer confirms.</T> : null}
        </View>
      ) : null}
      {isEnq ? null : <Field label="Sl. No." value={p.serial} onChangeText={set('serial')} autoCapitalize="characters" />}
      <DateField label="Booking date" value={p.receiptDate} onChange={set('receiptDate')} />
      <View style={{ gap: 8 }}>
        <T muted size={12.5} weight="700">Segment</T>
        <Chips scroll options={opts(settings.segments)} value={p.segment} onChange={set('segment')} />
      </View>
      <View style={{ gap: 8 }}>
        <T muted size={12.5} weight="700">Event</T>
        <Chips scroll options={opts(EVENTS)} value={p.eventType} onChange={(v) => set('eventType')(p.eventType === v ? '' : v)} />
      </View>

      <FSec>Customer</FSec>
      <FRow>
        <Field label="Name" required value={p.customerName} onChangeText={set('customerName')} autoCapitalize="words" style={{ flex: 3 }} />
        <Field label="Age" value={p.age} onChangeText={set('age')} keyboardType="number-pad" style={{ flex: 1 }} />
      </FRow>
      <Field label="Father’s name" value={p.fatherName} onChangeText={set('fatherName')} autoCapitalize="words" />
      <Field label="Address" value={p.address} onChangeText={set('address')} placeholder="Village, PO, PS, district" autoCapitalize="words" />
      <Field label="Mobile No." value={p.mobile} onChangeText={set('mobile')} keyboardType="phone-pad" placeholder="Main number (WhatsApp)" />
      {(p.altMobiles || []).map((v, i) => (
        <View key={i} style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
          <Field label={'Other number ' + (i + 1)} value={v} onChangeText={setAlt(i)} keyboardType="phone-pad" placeholder="Family member, relative…" />
          <RemoveBtn onPress={() => setP((s) => ({ ...s, altMobiles: s.altMobiles.filter((_, j) => j !== i) }))} />
        </View>
      ))}
      {(p.altMobiles || []).length < 4 ? (
        <LinkBtn onPress={() => setP((s) => ({ ...s, altMobiles: [...(s.altMobiles || []), ''] }))}>+ Add another number</LinkBtn>
      ) : null}
      <Field label="Aadhaar No." value={p.aadhaar} onChangeText={set('aadhaar')} keyboardType="number-pad" />
      {known ? (
        <View style={{ backgroundColor: c.plumBg, borderRadius: 14, padding: 12, gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Icon name="person-circle-outline" size={20} color={c.accent} />
            <T size={13.5} weight="800" color={c.plum} style={{ flex: 1 }}>
              Repeat customer: {known.customerName} · {known.bookings.length} booking{known.bookings.length === 1 ? '' : 's'}, last {dmy(known.last)}
            </T>
          </View>
          {canFill ? <Btn variant="secondary" title="Fill in their details" onPress={fillFromKnown} /> : null}
        </View>
      ) : null}
      <Field label="PAN (optional)" value={p.pan} onChangeText={set('pan')} autoCapitalize="characters" />

      <FSec>Programme</FSec>
      {isEnq ? <DateField label="Follow up on" value={p.followUp || ''} onChange={set('followUp')} /> : null}
      <DateField label="Programme date" required={!isEnq} value={p.bookingDate} onChange={onDate} marks={bookedMarks} />
      <View style={{ gap: 8 }}>
        <T muted size={12.5} weight="700">Day / Night</T>
        <Chips options={opts([['Night', 'Night' + (slots.Night.length ? ' · booked' : '')], ['Day', 'Day' + (slots.Day.length ? ' · booked' : '')]])} value={p.shift} onChange={set('shift')} />
        {p.bookingDate ? (
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {['Day', 'Night'].map((k) => (
              <View key={k} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: slots[k].length ? c.warnBg : c.goodBg, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 8 }}>
                <Icon name={k === 'Day' ? 'sunny-outline' : 'moon-outline'} size={15} color={slots[k].length ? c.warn : c.good} />
                <T size={12.5} weight="700" color={slots[k].length ? c.warn : c.good} numberOfLines={1} style={{ flex: 1 }}>{k}: {slotText(k)}</T>
              </View>
            ))}
          </View>
        ) : null}
        {p.bookingDate && !slots.Day.length !== !slots.Night.length ? (
          <T muted size={12.5}>One programme in the day and one at night on the same date is fine.</T>
        ) : null}
      </View>
      {clashes.length ? (
        <View style={{ backgroundColor: c.badBg, borderRadius: 14, padding: 12, gap: 6 }} accessibilityRole="alert">
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Icon name="warning" size={18} color={c.bad} />
            <T size={13.5} weight="800" color={c.bad} style={{ flex: 1 }}>
              Already booked on {dmy(p.bookingDate)}{p.shift ? ' (' + p.shift + ')' : ''}
            </T>
          </View>
          {clashes.map((x) => (
            <T key={x.id} size={13} color={c.bad}>• Sl. No. {x.serial}: {x.customerName}{x.from ? ', ' + x.from : ''}{x.shift ? ' · ' + x.shift : ''}</T>
          ))}
          <T size={12.5} color={c.bad}>You can still save. Make sure you have enough equipment and staff for both.</T>
        </View>
      ) : null}
      <FRow>
        <Field label="From" value={p.from} onChangeText={set('from')} placeholder="Village" />
        <Field label="To" value={p.to} onChangeText={set('to')} placeholder="Village" />
      </FRow>
      <FRow>
        <Field label="Start time" value={p.startTime} onChangeText={set('startTime')} placeholder="6 PM" />
        <Field label="End time" value={p.endTime} onChangeText={set('endTime')} placeholder="10 PM" />
      </FRow>
      <View style={{ gap: 8 }}>
        <T muted size={12.5} weight="700">Programme type</T>
        <Chips options={opts(PROGRAMME_TYPES)} value={p.programmeType} onChange={(v) => set('programmeType')(p.programmeType === v ? '' : v)} />
      </View>

      <FSec>Packages</FSec>
      <Card style={{ paddingVertical: 8, gap: 4 }}>
        {packages.length ? packages.map((pk) => (
          <View key={pk.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 }}>
            <Pressable onPress={() => applyPackage(pk)} accessibilityRole="button" accessibilityLabel={'Apply package ' + pk.name}
              style={({ pressed }) => ({ flex: 1, opacity: pressed ? 0.7 : 1 })}>
              <T weight="800" numberOfLines={1}>{pk.name}</T>
              <T muted size={12.5} numberOfLines={1}>{Object.keys(pk.qty).length + ' items'}{pk.total ? ' · ' + inr(pk.total) : ''}{splitPackage(settings, pk).missing.length ? ' · ' + splitPackage(settings, pk).missing.length + ' missing' : ''}</T>
            </Pressable>
            <Btn variant="secondary" title="Apply" onPress={() => applyPackage(pk)} />
            <RemoveBtn label={'Delete package ' + pk.name} onPress={() => { saveSettings(removePackageChange(settings, pk.id)); toast('Deleted ' + pk.name); }} />
          </View>
        )) : <T muted size={13}>No packages yet. Set the counts and total below, then save them here to reuse.</T>}
        {pkgName === null ? (
          <LinkBtn onPress={() => setPkgName('')}>+ Save current setup as a package</LinkBtn>
        ) : (
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingTop: 6 }}>
            <Field label="Package name" value={pkgName} onChangeText={setPkgName} placeholder="e.g. Wedding Night" autoCapitalize="words" />
            <Pressable onPress={savePackage} accessibilityRole="button" accessibilityLabel="Save package"
              style={({ pressed }) => ({ width: 50, height: 48, borderRadius: 14, backgroundColor: c.accent, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.75 : 1 })}>
              <Icon name="checkmark" size={24} color={c.accentInk} />
            </Pressable>
          </View>
        )}
      </Card>
      {last ? <Btn variant="secondary" title={'Copy setup from last booking (' + (last.customerName || 'Sl. ' + last.serial) + ')'} onPress={copyLast} /> : null}
      <FSec>Sound setup</FSec>
      <Card style={{ paddingVertical: 8 }}>
        {sound.map((l) => (l.unit === YESNO ? <YesNoRow key={l.name} label={l.name} value={p.qty[l.name] || 0} onChange={setQty(l.name)} /> : <QtyRow key={l.name} label={withUnit(l.name, l.unit)} value={p.qty[l.name] || 0} onChange={setQty(l.name)} />))}
        {addBox('soundSetup', 'sound item')}
      </Card>

      <FSec>Effects</FSec>
      <Card style={{ paddingVertical: 8 }}>
        {fx.map((l) => (l.unit === YESNO ? <YesNoRow key={l.name} label={l.name} value={p.qty[l.name] || 0} onChange={setQty(l.name)} /> : <QtyRow key={l.name} label={withUnit(l.name, l.unit)} value={p.qty[l.name] || 0} onChange={setQty(l.name)} />))}
        {addBox('services', 'effect')}
      </Card>
      {lowStock.length ? (
        <View style={{ backgroundColor: c.warnBg, borderRadius: 14, padding: 12, gap: 4 }} accessibilityRole="alert">
          <T size={13.5} weight="800" color={c.warn}>Not enough stock on {dmy(p.bookingDate)}</T>
          {lowStock.map((x) => <T key={x.name} size={13} color={c.warn}>• {x.name}: you need {x.want}, only {x.free} free</T>)}
          <T size={12.5} color={c.warn}>You can still save. Arrange extra gear or change the count.</T>
        </View>
      ) : null}
      <T muted size={12.5} style={{ marginTop: -8 }}>Set how many of each go to the programme. 0 means not included. Both lists print on the bill.</T>

      <FSec>Amount</FSec>
      <FRow>
        <Field label={isEnq ? 'Quoted amount (₹)' : 'Total amount (₹)'} required={!isEnq} value={p.total} onChangeText={set('total')} keyboardType="decimal-pad" />
        <Field label="Advance (₹)" value={p.advance} onChangeText={set('advance')} keyboardType="decimal-pad" />
      </FRow>
      <T muted size={13}>Balance: {inr(n(p.total) - n(p.advance))}</T>
      <Field label="Notes" value={p.notes} onChangeText={set('notes')} multiline />

      <Btn title={isEnq ? 'Save enquiry' : converting ? (saving ? 'Saving…' : 'Convert to booking') : existing ? 'Save changes' : saving ? 'Saving…' : 'Save booking'} onPress={() => onSave()} disabled={saving} />
      {(!existing || converting) && !isEnq && credits ? (
        <T muted size={12.5} style={{ textAlign: 'center' }}>{'Uses 1 booking credit · ' + Math.max(0, credits.credits) + ' left'}</T>
      ) : null}
      {existing && role !== 'manager' ? (
        <ConfirmBtn
          title="Delete booking"
          confirmTitle="Tap again to delete"
          onConfirm={async () => {
            deleteProject(existing.id);
            const r = await refundBookingCredit(existing.id);
            toast(r.refunded ? 'Booking deleted. 1 credit given back.' : 'Booking deleted');
            navigation.popToTop();
          }}
        />
      ) : null}
    </Screen>
  );
}
