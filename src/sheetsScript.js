// The Google Apps Script the user pastes into their Google Sheet (Extensions → Apps Script).
// It receives the app's data and writes one tab per table. The secret key stops anyone else
// who finds the web-app link from writing to the sheet.
export function sheetsScript(secret) {
  return `// Regal Music Manager – receives data from the app and writes it into this Google Sheet.
// Paste all of this into Extensions → Apps Script, then Deploy → New deployment → Web app.
const SECRET = '${secret}';

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents);
    if (body.secret !== SECRET) return out({ ok: false, error: 'wrong-key' });
    if (body.action === 'sync') return out(syncPhones(body));
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const order = body.order || Object.keys(body.sheets);
    order.forEach(function (name, i) {
      const rows = body.sheets[name] || [];
      let sh = ss.getSheetByName(name);
      if (!sh) sh = ss.insertSheet(name, i);
      sh.clearContents();
      if (!rows.length) return;
      const width = rows.reduce(function (w, r) { return Math.max(w, r.length); }, 1);
      const data = rows.map(function (r) { const x = r.slice(); while (x.length < width) x.push(''); return x; });
      sh.getRange(1, 1, data.length, width).setValues(data);
      sh.getRange(1, 1, 1, width).setFontWeight('bold').setBackground('#ece6ff');
      sh.setFrozenRows(1);
    });
    return out({ ok: true, sheets: order.length, at: new Date().toISOString() });
  } catch (err) {
    return out({ ok: false, error: String(err) });
  }
}

// Two phones: keeps the shared copy in a hidden "_sync" tab (one row per record).
// A change is kept only if it is newer than what is stored. One phone at a time (lock).
function syncPhones(body) {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let sh = ss.getSheetByName('_sync');
    if (!sh) {
      sh = ss.insertSheet('_sync');
      sh.getRange(1, 1, 1, 5).setValues([['key', 'changed', 'stored', 'deleted', 'data']]);
      sh.hideSheet();
    }
    const last = sh.getLastRow();
    const rows = last > 1 ? sh.getRange(2, 1, last - 1, 5).getValues() : [];
    // Always later than anything stored, so "what changed since my last sync" never misses a change
    // made in the same millisecond by the other phone.
    const now = rows.reduce(function (m, r) { return Math.max(m, Number(r[2]) + 1); }, Date.now());
    const at = {};
    rows.forEach(function (r, i) { at[r[0]] = i; });
    let changed = false;
    (body.changes || []).forEach(function (c) {
      const row = [c.key, Number(c.u), now, c.deleted ? 1 : 0, c.deleted ? '' : JSON.stringify(c.data)];
      const i = at[c.key];
      if (i === undefined) { rows.push(row); at[c.key] = rows.length - 1; changed = true; }
      else if (Number(rows[i][1]) < Number(c.u)) { rows[i] = row; changed = true; }
    });
    if (changed && rows.length) {
      sh.getRange(2, 1, rows.length, 5).setNumberFormat('@'); // keep the data column as plain text
      sh.getRange(2, 1, rows.length, 5).setValues(rows.map(function (r) { return [String(r[0]), String(r[1]), String(r[2]), String(r[3]), String(r[4])]; }));
    }
    const since = Number(body.since || 0);
    const back = rows
      .filter(function (r) { return Number(r[2]) > since; })
      .map(function (r) { return { key: String(r[0]), u: Number(r[1]), deleted: String(r[3]) === '1', data: r[4] ? JSON.parse(r[4]) : null }; });
    return { ok: true, now: now, changes: back };
  } finally {
    lock.releaseLock();
  }
}

// Opening the link in a browser shows this, so you can check the deployment works.
function doGet() {
  return out({ ok: true, app: 'regal-music-sheet', version: 2 });
}

function out(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
`;
}
