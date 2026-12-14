import React, { useLayoutEffect, useState } from 'react';
import { isLive } from '../utils';
import { Screen, Card, MoneyRow, List, Empty, Row, Tile, Chips, opts, WhatsAppBtn, Btn } from '../components/ui';
import { daysSince } from '../backup';
import { useStore } from '../store';
import { useTheme } from '../theme';
import { openWhatsApp, reminderText } from '../share';
import { dmy, inr, projMoney, today } from '../utils';

// A customer who was reminded less than this many days ago is not reminded again.
const REMIND_AGAIN_DAYS = 3;

// Every booking where the customer still owes money, with a one-tap WhatsApp reminder on each.
export default function DuesScreen({ navigation }) {
  const c = useTheme();
  const { projects, ledger, settings, saveProject } = useStore();
  const [f, setF] = useState('past');
  useLayoutEffect(() => navigation.setOptions({ title: 'Balances due' }), [navigation]);

  const td = today();
  const all = projects
    .filter((p) => isLive(p) && p.bookingDate)
    .map((p) => ({ p, due: projMoney(p, ledger).balance }))
    .filter((x) => x.due > 0);
  const pastList = all.filter((x) => x.p.bookingDate < td).sort((a, b) => String(a.p.bookingDate).localeCompare(String(b.p.bookingDate)));
  const nextList = all.filter((x) => x.p.bookingDate >= td).sort((a, b) => String(a.p.bookingDate).localeCompare(String(b.p.bookingDate)));
  const list = f === 'past' ? pastList : nextList;
  // Opens WhatsApp with the reminder and remembers when it was sent.
  const remind = (p) => {
    openWhatsApp(p.mobile, reminderText(p, settings, ledger));
    saveProject({ ...p, remindedAt: new Date().toISOString() });
  };
  const ago = (p) => { const d = daysSince(p.remindedAt); return d == null ? '' : d < 1 ? ' · reminded today' : ' · reminded ' + d + 'd ago'; };
  // Overdue customers with a number who have not been reminded lately: sent one after another with the button below.
  const queue = pastList.filter((x) => x.p.mobile && (daysSince(x.p.remindedAt) == null || daysSince(x.p.remindedAt) >= REMIND_AGAIN_DAYS));
  const sum = (l) => l.reduce((a, x) => a + x.due, 0);

  return (
    <Screen>
      <Card style={{ gap: 8 }}>
        <MoneyRow label="After the programme (overdue)" value={inr(sum(pastList))} color={pastList.length ? c.bad : undefined} />
        <MoneyRow label="Upcoming programmes" value={inr(sum(nextList))} />
        <MoneyRow total label="Total to collect" value={inr(sum(all))} color={all.length ? c.bad : undefined} />
      </Card>
      {queue.length ? (
        <Btn title={'Send next reminder · ' + queue.length + ' left (' + (queue[0].p.customerName || 'customer') + ')'} onPress={() => remind(queue[0].p)} />
      ) : null}
      <Chips options={opts([['past', 'Overdue · ' + pastList.length], ['next', 'Upcoming · ' + nextList.length]])} value={f} onChange={setF} />
      {list.length ? (
        <List>
          {list.map(({ p, due }) => (
            <Row
              key={p.id}
              onPress={() => navigation.navigate('Booking', { id: p.id })}
              left={<Tile icon="cash-outline" t={f === 'past' ? 'bad' : 'warn'} />}
              title={p.customerName || 'Customer'}
              sub={'Programme ' + dmy(p.bookingDate) + (p.mobile ? ago(p) : ' · no mobile number')}
              right={inr(due)}
              rightColor={c.bad}
              rightSub="due"
              extra={p.mobile ? <WhatsAppBtn compact title={'Send reminder to ' + (p.customerName || 'customer')} onPress={() => remind(p)} /> : null}
            />
          ))}
        </List>
      ) : (
        <Empty title={f === 'past' ? 'Nothing overdue' : 'No balances on upcoming programmes'} text="Balances show here once a booking has money left to collect." />
      )}
    </Screen>
  );
}
