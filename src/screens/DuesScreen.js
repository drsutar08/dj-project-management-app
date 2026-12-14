import React, { useLayoutEffect, useState } from 'react';
import { Screen, Card, MoneyRow, List, Empty, Row, Tile, Chips, opts, WhatsAppBtn } from '../components/ui';
import { useStore } from '../store';
import { useTheme } from '../theme';
import { openWhatsApp, reminderText } from '../share';
import { dmy, inr, projMoney, today } from '../utils';

// Every booking where the customer still owes money, with a one-tap WhatsApp reminder on each.
export default function DuesScreen({ navigation }) {
  const c = useTheme();
  const { projects, ledger, settings } = useStore();
  const [f, setF] = useState('past');
  useLayoutEffect(() => navigation.setOptions({ title: 'Balances due' }), [navigation]);

  const td = today();
  const all = projects
    .filter((p) => p.status !== 'cancel' && p.bookingDate)
    .map((p) => ({ p, due: projMoney(p, ledger).balance }))
    .filter((x) => x.due > 0);
  const pastList = all.filter((x) => x.p.bookingDate < td).sort((a, b) => String(a.p.bookingDate).localeCompare(String(b.p.bookingDate)));
  const nextList = all.filter((x) => x.p.bookingDate >= td).sort((a, b) => String(a.p.bookingDate).localeCompare(String(b.p.bookingDate)));
  const list = f === 'past' ? pastList : nextList;
  const sum = (l) => l.reduce((a, x) => a + x.due, 0);

  return (
    <Screen>
      <Card style={{ gap: 8 }}>
        <MoneyRow label="After the programme (overdue)" value={inr(sum(pastList))} color={pastList.length ? c.bad : undefined} />
        <MoneyRow label="Upcoming programmes" value={inr(sum(nextList))} />
        <MoneyRow total label="Total to collect" value={inr(sum(all))} color={all.length ? c.bad : undefined} />
      </Card>
      <Chips options={opts([['past', 'Overdue · ' + pastList.length], ['next', 'Upcoming · ' + nextList.length]])} value={f} onChange={setF} />
      {list.length ? (
        <List>
          {list.map(({ p, due }) => (
            <Row
              key={p.id}
              onPress={() => navigation.navigate('Booking', { id: p.id })}
              left={<Tile icon="cash-outline" t={f === 'past' ? 'bad' : 'warn'} />}
              title={p.customerName || 'Customer'}
              sub={'Programme ' + dmy(p.bookingDate) + (p.mobile ? '' : ' · no mobile number')}
              right={inr(due)}
              rightColor={c.bad}
              rightSub="due"
              extra={p.mobile ? <WhatsAppBtn compact title={'Send reminder to ' + (p.customerName || 'customer')} onPress={() => openWhatsApp(p.mobile, reminderText(p, settings, ledger))} /> : null}
            />
          ))}
        </List>
      ) : (
        <Empty title={f === 'past' ? 'Nothing overdue' : 'No balances on upcoming programmes'} text="Balances show here once a booking has money left to collect." />
      )}
    </Screen>
  );
}
