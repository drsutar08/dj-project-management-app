// Run with: npm test   (Node's built-in test runner, no extra packages)
import test from 'node:test';
import assert from 'node:assert/strict';
import { projMoney, empMoney, clashesFor, slotsOn, itemAvail, bookingPL, qtyOf, withUnit, YESNO } from '../src/utils.js';

test('projMoney: total, extras, discount, payments and balance', () => {
  const m = projMoney({ id: 'a', total: 10000, advance: 2000, extras: [{ amount: 500 }], discount: 300, payments: [{ amount: 1500 }] }, []);
  assert.equal(m.net, 10200);
  assert.equal(m.paid, 3500);
  assert.equal(m.balance, 6700);
});

test('projMoney: text amounts and missing fields count as numbers / zero', () => {
  const m = projMoney({ id: 'a', total: '8000', advance: '1,000' }, []);
  assert.equal(m.net, 8000);
  assert.ok(Number.isFinite(m.balance));
  assert.equal(projMoney({ id: 'b' }, []).balance, 0);
});

test('projMoney: only this booking’s labour counts toward profit', () => {
  const ledger = [
    { kind: 'earn', projectId: 'a', amount: 1000 },
    { kind: 'earn', projectId: 'b', amount: 700 },
    { kind: 'pay', projectId: 'a', amount: 400 },
  ];
  const m = projMoney({ id: 'a', total: 5000 }, ledger);
  assert.equal(m.labour, 1000);
  assert.equal(m.profit, 4000);
});

test('projMoney: overpaid booking gives a negative balance', () => {
  assert.equal(projMoney({ id: 'a', total: 1000, advance: 1500 }, []).balance, -500);
});

test('empMoney: wages earned less wages paid, advances tracked separately', () => {
  const ledger = [
    { empId: 'e1', kind: 'earn', amount: 3000 },
    { empId: 'e1', kind: 'pay', amount: 1000 },
    { empId: 'e1', kind: 'pay', amount: 500, advance: true },
    { empId: 'e2', kind: 'earn', amount: 9999 },
  ];
  const m = empMoney('e1', ledger);
  assert.equal(m.earned, 3000);
  assert.equal(m.wagesPaid, 1000);
  assert.equal(m.advanceLeft, 0); // covered by earned wages
});

test('clashesFor: same date and same shift clash; different shift or date does not', () => {
  const all = [
    { id: '1', bookingDate: '2027-02-15', shift: 'Night' },
    { id: '2', bookingDate: '2027-02-15', shift: 'Day' },
    { id: '3', bookingDate: '2027-02-16', shift: 'Night' },
  ];
  const ids = (p) => clashesFor(all, p).map((x) => x.id);
  assert.deepEqual(ids({ id: 'new', bookingDate: '2027-02-15', shift: 'Night' }), ['1']);
  assert.deepEqual(ids({ id: 'new', bookingDate: '2027-02-17', shift: 'Night' }), []);
  assert.deepEqual(ids({ id: '1', bookingDate: '2027-02-15', shift: 'Night' }), []); // not against itself
});

test('clashesFor: cancelled bookings never clash', () => {
  const all = [{ id: '1', bookingDate: '2027-02-15', shift: 'Night', status: 'cancel' }];
  assert.deepEqual(clashesFor(all, { id: 'new', bookingDate: '2027-02-15', shift: 'Night' }), []);
});

test('slotsOn: a booking with no shift blocks both Day and Night', () => {
  const s = slotsOn([{ id: '1', bookingDate: '2027-02-15' }], '2027-02-15', 'x');
  assert.equal(s.Day.length, 1);
  assert.equal(s.Night.length, 1);
});

test('itemAvail: free = owned - in repair - booked that day (cancelled and billed ignored)', () => {
  const it = { id: 'i1', qty: 10, repair: 2 };
  const day = '2027-02-15';
  const projects = [
    { id: 'a', bookingDate: day, gear: [{ itemId: 'i1', qty: 3 }] },
    { id: 'b', bookingDate: day, status: 'cancel', gear: [{ itemId: 'i1', qty: 5 }] },
    { id: 'c', bookingDate: day, status: 'final', gear: [{ itemId: 'i1', qty: 5 }] },
    { id: 'd', bookingDate: '2027-02-16', gear: [{ itemId: 'i1', qty: 5 }] },
  ];
  assert.equal(itemAvail(it, projects, day, 'zzz').free, 5);
  assert.equal(itemAvail(it, projects, day, 'a').free, 8); // editing booking a: its own gear is not double counted
});

test('bookingPL: a cancelled booking keeps only what was paid', () => {
  const p = { id: 'a', total: 10000, advance: 2000, status: 'cancel', bookingDate: '2027-02-15' };
  const r = bookingPL(p, { ledger: [], expenses: [], moves: [], items: [] });
  assert.equal(r.income, 2000);
});

test('setup counts and units', () => {
  assert.equal(qtyOf({ qty: { Smoke: 3 } }, 'Smoke'), 3);
  assert.equal(qtyOf({ services: ['Smoke'] }, 'Smoke'), 1); // older bookings
  assert.equal(qtyOf({ qty: {} }, 'Smoke'), 0);
  assert.equal(withUnit('Paper Spray', 'Kg'), 'Paper Spray (Kg)');
  assert.equal(withUnit('Side display', YESNO), 'Side display');
});
