import React, { useEffect, useLayoutEffect, useState } from 'react';
import { isLive } from '../utils';
import { TextInput, View, Pressable } from 'react-native';
import { Screen, List, Empty, Chips, LinkBtn, HeaderBtn, Icon, T } from '../components/ui';
import { ProjRow } from '../components/rows';
import { useStore, useSorted } from '../store';
import { useTheme, shadow } from '../theme';
import { clashesFor, projMoney, today } from '../utils';

const FILTERS = [
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'enquiry', label: 'Enquiries' },
  { value: 'due', label: 'Balance due' },
  { value: 'done', label: 'Done' },
  { value: 'final', label: 'Billed' },
  { value: 'cancel', label: 'Cancelled' },
  { value: 'all', label: 'All' },
];

export default function BookingsScreen({ navigation, route }) {
  const c = useTheme();
  const { ledger } = useStore();
  const { projects } = useSorted();
  const [f, setF] = useState(route && route.params && route.params.filter ? route.params.filter : 'upcoming');
  const [q, setQ] = useState('');
  // Opened from Home's "All enquiries" link.
  useEffect(() => { if (route && route.params && route.params.filter) setF(route.params.filter); }, [route && route.params && route.params.filter]);

  useLayoutEffect(() => {
    navigation.setOptions({ headerRight: () => <HeaderBtn title="+ New" onPress={() => navigation.navigate('BookingForm')} /> });
  }, [navigation]);

  const td = today();
  const match = (p, k) =>
    k === 'all' ? true
      : k === 'upcoming' ? p.status === 'booked' && String(p.bookingDate) >= td
      : k === 'due' ? isLive(p) && projMoney(p, ledger).balance > 0
      : p.status === k;
  const filters = FILTERS.map((x) => ({ ...x, count: projects.filter((p) => match(p, x.value)).length }));
  let list = projects.filter((p) => match(p, f));
  if (f === 'all' || f === 'final') list = [...list].reverse();
  const qq = q.trim().toLowerCase();
  if (qq) list = list.filter((p) => [p.customerName, p.mobile, p.from, p.to, p.serial, p.fatherName].join(' ').toLowerCase().includes(qq));

  const clashCount = projects.filter((p) => isLive(p) && String(p.bookingDate) >= td && clashesFor(projects, p).length).length;
  const Shortcut = ({ icon, label, sub, onPress, warn }) => (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: warn ? c.badBg : c.plumBg, borderRadius: 16, padding: 12, opacity: pressed ? 0.8 : 1 }]}
    >
      <Icon name={icon} size={22} color={warn ? c.bad : c.accent} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <T weight="800" color={warn ? c.bad : c.plum}>{label}</T>
        {sub ? <T size={11.5} weight="600" color={warn ? c.bad : c.muted} numberOfLines={1}>{sub}</T> : null}
      </View>
    </Pressable>
  );

  return (
    <Screen>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Shortcut icon="calendar-outline" label="Calendar" sub={clashCount ? clashCount + ' bookings clash' : 'See free dates'} warn={clashCount > 0} onPress={() => navigation.navigate('Calendar')} />
        <Shortcut icon="people-circle-outline" label="Customers" sub="Repeat customers" onPress={() => navigation.navigate('Customers')} />
      </View>
      <TextInput
        value={q}
        onChangeText={setQ}
        placeholder="Search name, mobile, village, Sl. No."
        placeholderTextColor={c.muted}
        style={[{ backgroundColor: c.surface2, color: c.fg, borderRadius: 16, paddingHorizontal: 16, paddingVertical: 13, fontSize: 15 }, shadow]}
      />
      <Chips scroll options={filters}value={f} onChange={setF} />
      {list.length ? (
        <List>{list.map((p) => <ProjRow key={p.id} p={p} onPress={() => navigation.navigate('Booking', { id: p.id })} />)}</List>
      ) : (
        <Empty
          title="No bookings here"
          text={projects.length ? 'Try another filter.' : 'Add your first programme.'}
          action={projects.length ? null : '+ New booking'}
          onAction={() => navigation.navigate('BookingForm')}
        />
      )}
    </Screen>
  );
}
