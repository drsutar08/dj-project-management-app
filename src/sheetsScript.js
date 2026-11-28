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

// Opening the link in a browser shows this, so you can check the deployment works.
function doGet() {
  return out({ ok: true, app: 'regal-music-sheet' });
}

function out(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
`;
}
