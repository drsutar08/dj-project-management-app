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

import { makePackage, savePackageChange, removePackageChange } from '../src/effects.js';

test('packages: keep only counts above zero, need a name and something to save', () => {
  const p = makePackage('  Wedding   Night ', { Sharpy: 2, Smoke: 0, Fog: '1,5' }, '25,000');
  assert.equal(p.name, 'Wedding Night');
  assert.deepEqual(p.qty, { Sharpy: 2, Fog: 1.5 });
  assert.equal(p.total, 25000);
  assert.equal(makePackage('', { Sharpy: 1 }, 100), null);
  assert.equal(makePackage('Empty', { Sharpy: 0 }, 100), null);
});

test('packages: saving the same name again updates it, remove deletes it', () => {
  const a = makePackage('Basic', { Sharpy: 1 }, 5000);
  const s1 = { packages: savePackageChange({}, a).packages };
  const b = makePackage('basic', { Sharpy: 3 }, 9000);
  const s2 = { packages: savePackageChange(s1, b).packages };
  assert.equal(s2.packages.length, 1);
  assert.equal(s2.packages[0].id, a.id);
  assert.equal(s2.packages[0].total, 9000);
  assert.deepEqual(removePackageChange(s2, a.id).packages, []);
});

import { isLive } from '../src/utils.js';

test('enquiries are not real bookings: they never clash, block slots, or use stock', () => {
  const enq = { id: 'e', status: 'enquiry', bookingDate: '2027-02-15', shift: 'Night', gear: [{ itemId: 'i1', qty: 9 }] };
  assert.equal(isLive(enq), false);
  assert.equal(isLive({ status: 'cancel' }), false);
  assert.equal(isLive({ status: 'booked' }), true);
  assert.deepEqual(clashesFor([enq], { id: 'new', bookingDate: '2027-02-15', shift: 'Night' }), []);
  assert.equal(slotsOn([enq], '2027-02-15', 'x').Night.length, 0);
  assert.equal(itemAvail({ id: 'i1', qty: 10, repair: 0 }, [enq], '2027-02-15', 'x').free, 10);
});

import { freeDates } from '../src/utils.js';

test('freeDates: groups days by which slots are free, skips past days, ignores enquiries and cancelled', () => {
  const projects = [
    { id: '1', bookingDate: '2027-02-03', shift: 'Night' },
    { id: '2', bookingDate: '2027-02-04', shift: 'Day' },
    { id: '3', bookingDate: '2027-02-05', shift: 'Day' },
    { id: '4', bookingDate: '2027-02-05', shift: 'Night' },
    { id: '5', bookingDate: '2027-02-06', shift: 'Night', status: 'cancel' },
    { id: '6', bookingDate: '2027-02-07', shift: 'Night', status: 'enquiry' },
  ];
  const f = freeDates(projects, '2027-02', '2027-02-02');
  assert.equal(f.both.includes(1), false); // past
  assert.deepEqual(f.day, [3]);
  assert.deepEqual(f.night, [4]);
  assert.equal(f.both.includes(5), false); // fully booked
  assert.ok(f.both.includes(6) && f.both.includes(7));
});

import { splitPackage } from '../src/effects.js';

test('splitPackage: keeps items still in the lists (any case) and reports deleted ones', () => {
  const settings = { soundSetup: ['Line array'], services: ['Smoke', 'CO₂'] };
  const pk = { qty: { 'line array': 2, Smoke: 1, Laser: 3 } };
  const r = splitPackage(settings, pk);
  assert.deepEqual(r.qty, { 'Line array': 2, Smoke: 1 });
  assert.deepEqual(r.missing, ['Laser']);
});
