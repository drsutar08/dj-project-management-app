// Sends all the app's data to the user's Google Sheet (one direction: app → sheet).
// Each sync rewrites every tab with the current data, so the sheet always matches the app.
import { useEffect, useMemo, useRef } from 'react';
import { isLive } from './utils';
import { useStore } from './store';
import { paymentList } from './bill';
import { allMobiles, bookingPL, customersOf, dayName, empMoney, n, projMoney, qtyLabel, setupLines, withUnit, YESNO } from './utils';

const AUTO_DELAY_MS = 30 * 1000; // wait for a pause in changes before syncing
const ORDER = ['Summary', 'Bookings', 'Payments', 'Expenses', 'Customers', 'Staff', 'Staff ledger', 'Stock', 'Stock history'];

// Numbers that must stay text (leading zeros, 12-digit Aadhaar): the leading ' tells Sheets so.
const txt = (v) => (v === undefined || v === null || v === '' ? '' : "'" + String(v));
const num = (v) => Math.round(n(v) * 100) / 100;
const isoOrBlank = (v) => v || '';

export function newSecret() {
  const abc = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 24; i++) s += abc[Math.floor(Math.random() * abc.length)];
  return s;
}

export const isSheetUrl = (u) => /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(String(u || '').trim());

export function buildSheets(state) {
  const { settings, projects = [], employees = [], ledger = [], expenses = [], items = [], moves = [] } = state;
  const d = { projects, ledger, expenses, moves, items };
  const proj = (id) => projects.find((p) => p.id === id);
  const emp = (id) => employees.find((e) => e.id === id) || {};
  const item = (id) => items.find((x) => x.id === id) || {};

  const bookings = [[
    'Sl. No.', 'Booking date', 'Programme date', 'Day', 'Shift', 'Start', 'End', 'Status',
    'Customer', 'Age', 'Father’s name', 'Mobile', 'Other numbers', 'Aadhaar', 'PAN', 'Address', 'From', 'To',
    'Segment', 'Event', 'Programme type', 'Sound setup', 'Effects',
    'Package amount', 'Extra charges', 'Discount', 'Bill total', 'Paid', 'Balance',
    'Staff wages', 'Expenses', 'Stock used', 'Profit', 'Bill No.', 'Bill date', 'Documents', 'Notes',
  ]];
  projects.forEach((p) => {
    const m = projMoney(p, ledger);
    const pl = bookingPL(p, d);
    const { sound, fx } = setupLines(p, settings);
    const list = (ls) => ls.filter((l) => l.qty).map((l) => (l.unit === YESNO ? l.name : withUnit(l.name, l.unit) + ' ×' + qtyLabel(l.qty))).join(', ');
    bookings.push([
      txt(p.serial), isoOrBlank(p.receiptDate), isoOrBlank(p.bookingDate), dayName(p.bookingDate), p.shift || '', p.startTime || '', p.endTime || '', p.status || 'booked',
      p.customerName || '', p.age || '', p.fatherName || '', txt(p.mobile), txt((p.altMobiles || []).join(', ')), txt(p.aadhaar), p.pan || '', p.address || '', p.from || '', p.to || '',
      p.segment || '', p.eventType || '', p.programmeType || '', list(sound), list(fx),
      num(m.total), num(m.extras), num(m.disc), num(m.net), num(m.paid), num(m.balance),
      num(pl.wages), num(pl.expenses), num(pl.stockUsed), num(pl.profit), txt(p.billNo), isoOrBlank(p.billDate), (p.docs || []).length, p.notes || '',
    ]);
  });

  const payments = [['Receipt No.', 'Date', 'Sl. No.', 'Customer', 'Amount', 'Paid by', 'Note']];
  projects.forEach((p) => paymentList(p).forEach((x) => payments.push([txt(x.no), isoOrBlank(x.date), txt(p.serial), p.customerName || '', num(x.amount), x.mode || 'Cash', x.note || ''])));

  const exp = [['Date', 'Type', 'Amount', 'Paid by', 'For booking (Sl. No.)', 'Customer', 'Note', 'Bill photos']];
  expenses.forEach((e) => {
    const p = e.projectId ? proj(e.projectId) : null;
    exp.push([isoOrBlank(e.date), e.category || '', num(e.amount), e.mode || '', p ? txt(p.serial) : 'General', p ? p.customerName || '' : '', e.note || '', (e.photos || []).length]);
  });

  const customers = [['Customer', 'Mobile', 'Father’s name', 'Address', 'Aadhaar', 'PAN', 'Bookings', 'Total business', 'Paid', 'Due', 'Last programme']];
  customersOf(projects, ledger).forEach((c) => customers.push([c.customerName || '', txt(c.mobile), c.fatherName || '', c.address || '', txt(c.aadhaar), c.pan || '', c.bookings.length, num(c.spent), num(c.paid), num(c.due), isoOrBlank(c.last)]));

  const staff = [['Name', 'Role', 'Phone', 'Pay type', 'Rate', 'Aadhaar', 'Bank / UPI', 'Address', 'Joined', 'Working', 'Earned', 'Wages paid', 'Advances', 'To pay']];
  employees.forEach((e) => {
    const m = empMoney(e.id, ledger);
    staff.push([e.name || '', e.role || '', txt(e.phone), e.payType || '', num(e.rate), txt(e.aadhaar), e.bank || '', e.address || '', isoOrBlank(e.joined), e.active === false ? 'No' : 'Yes', num(m.earned), num(m.wagesPaid), num(m.advances), num(m.due)]);
  });

  const staffLedger = [['Date', 'Staff', 'Entry', 'Amount', 'For booking (Sl. No.)', 'Paid by', 'Note']];
  ledger.forEach((l) => {
    const p = l.projectId ? proj(l.projectId) : null;
    staffLedger.push([isoOrBlank(l.date), emp(l.empId).name || 'Removed staff', l.kind === 'earn' ? 'Work' : l.advance ? 'Advance' : 'Wage payment', num(l.amount), p ? txt(p.serial) : '', l.kind === 'earn' ? '' : l.mode || 'Cash', l.note || '']);
  });

  const stock = [['Item', 'Category', 'Type', 'Unit', 'Total owned', 'In repair', 'Usable', 'Warn at', 'Cost per unit', 'Stock value', 'Brand / model', 'Serial No.', 'Details', 'Notes']];
  items.forEach((it) => stock.push([
    it.name || '', it.category || '', it.kind === 'consumable' ? 'Consumable' : 'Equipment', it.unit || '', num(it.qty), num(it.repair), num(n(it.qty) - n(it.repair)), num(it.minQty), num(it.cost), num(n(it.qty) * n(it.cost)),
    it.brand || '', txt(it.serialNo), Object.entries(it.specs || {}).map(([k, v]) => k + ': ' + v).join(', '), it.notes || '',
  ]));

  const TYPES = { in: 'Stock in', out: 'Used / out', repair: 'Sent for repair', fixed: 'Back from repair', adjust: 'Count corrected' };
  const history = [['Date', 'Item', 'Change', 'Quantity', 'For booking (Sl. No.)', 'Cost', 'Note']];
  moves.forEach((mv) => {
    const p = mv.projectId ? proj(mv.projectId) : null;
    history.push([isoOrBlank(mv.date), item(mv.itemId).name || 'Removed item', TYPES[mv.type] || mv.type, num(mv.qty), p ? txt(p.serial) : '', num(mv.cost), mv.note || '']);
  });

  const due = projects.filter((p) => isLive(p)).reduce((a, p) => a + Math.max(0, projMoney(p, ledger).balance), 0);
  const summary = [
    ['DJ Khata', 'Data from the app'],
    ['Business', settings.name || ''],
    ['Last updated from the app', new Date().toISOString().replace('T', ' ').slice(0, 19) + ' (UTC)'],
    ['Bookings', projects.length],
    ['Customers owe', num(due)],
    ['Staff', employees.length],
    ['Stock items', items.length],
    ['Expenses entered', expenses.length],
    ['', ''],
    ['This sheet is rewritten by the app on every sync. Edits made here are not sent back to the app.', ''],
  ];

  return { Summary: summary, Bookings: bookings, Payments: payments, Expenses: exp, Customers: customers, Staff: staff, 'Staff ledger': staffLedger, Stock: stock, 'Stock history': history };
}

// Sends everything to the sheet. Returns { ok, at } or throws an Error with a plain message.
export async function syncToSheet(url, secret, state) {
  const body = JSON.stringify({ secret, order: ORDER, sheets: buildSheets(state) });
  let res;
  try {
    // text/plain avoids a browser pre-check that Google Apps Script does not answer.
    res = await fetch(String(url).trim(), { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body, redirect: 'follow' });
  } catch (e) {
    throw new Error('No internet, or Google could not be reached. It will try again on the next change.');
  }
  let out = null;
  try { out = await res.json(); } catch (e) {}
  if (!out) throw new Error('The sheet link did not answer. Check the web app is deployed with access “Anyone”.');
  if (out.error === 'wrong-key') throw new Error('The sheet has a different key. Copy the script again and paste it into Apps Script.');
  if (!out.ok) throw new Error('Google Sheet error: ' + String(out.error || 'unknown').slice(0, 120));
  return out;
}

// Runs in the background: syncs about 30 seconds after data stops changing, and once at start.
export function SheetAutoSync() {
  const store = useStore();
  const { settings, saveSettings } = store;
  const timer = useRef(null);
  const busy = useRef(false);
  // The owner's phone keeps the report tabs up to date; a manager phone only exchanges changes.
  const on = settings.sheetOn && settings.role !== 'manager' && isSheetUrl(settings.sheetUrl) && settings.sheetSecret;
  // A fingerprint of the data, worked out only when the data changes. Photos are left out (big,
  // and not sent anyway), and so is the sync status itself, so recording a sync doesn't start another.
  const key = useMemo(() => {
    if (!on) return '';
    const skip = new Set(['uri', 'signature', 'sheetLastAt', 'sheetError', 'lastBackupAt', 'ts']);
    return JSON.stringify([store.projects, store.employees, store.ledger, store.expenses, store.items, store.moves, settings], (k, v) => (skip.has(k) ? undefined : v));
  }, [on, store.projects, store.employees, store.ledger, store.expenses, store.items, store.moves, settings]);
  useEffect(() => {
    if (!on) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      if (busy.current) return;
      busy.current = true;
      try {
        await syncToSheet(settings.sheetUrl, settings.sheetSecret, store.exportState());
        saveSettings({ sheetLastAt: new Date().toISOString(), sheetError: '' });
      } catch (e) {
        saveSettings({ sheetError: e.message });
      } finally {
        busy.current = false;
      }
    }, AUTO_DELAY_MS);
    return () => clearTimeout(timer.current);
  }, [key]);
  return null;
}
