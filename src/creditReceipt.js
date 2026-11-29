// Receipt for a DJ Khata credit purchase (paid online), shared as a PDF from the Buy credits screen.
// Seller details and GST come from the admin panel (Settings → Receipts); the buyer is this business.
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const money = (n) => '₹' + Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (t) => new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

export function receiptNumber(pay) {
  return 'DJK-' + new Date(pay.paid_at || pay.created_at).toISOString().slice(0, 10).replace(/-/g, '') + '-' + String(pay.id).slice(0, 6).toUpperCase();
}

export function creditReceiptHTML(pay, settings, info) {
  const total = Number(pay.amount_paise) / 100;
  const rate = Number((info && info.gst_percent) || 0);
  const gstOn = rate > 0 && info && info.seller_gstin;
  const taxable = gstOn ? total / (1 + rate / 100) : total;
  const tax = total - taxable;
  const seller = (info && info.seller_name) || 'DJ Khata';
  return `<!doctype html><html><head><meta charset="utf-8"><style>
@page{size:A4;margin:14mm}
body{font-family:"Noto Sans",Helvetica,Arial,sans-serif;color:#14113a;font-size:13px;margin:0}
.top{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #5a2ee6;padding-bottom:14px}
h1{margin:0;font-size:24px;color:#3a1fb8}
.muted{color:#6d698d}
.tag{border:1.5px solid #3a1fb8;color:#3a1fb8;border-radius:6px;padding:3px 8px;font-weight:800;font-size:11px;letter-spacing:.06em}
.grid{display:flex;gap:30px;margin:18px 0}
.grid div{flex:1}
small{display:block;color:#6d698d;font-size:10.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;margin-bottom:3px}
table{width:100%;border-collapse:collapse;margin-top:6px}
th{text-align:left;font-size:11px;color:#6d698d;border-bottom:1px solid #ece8f8;padding:8px 0}
td{padding:10px 0;border-bottom:1px solid #f1eefa}
.r{text-align:right}
.total td{font-weight:900;font-size:16px;border-bottom:0;color:#3a1fb8}
.foot{margin-top:28px;color:#6d698d;font-size:11px}
</style></head><body>
<div class="top">
  <div><h1>${esc(seller)}</h1>${info && info.seller_address ? `<div class="muted">${esc(info.seller_address)}</div>` : ''}${gstOn ? `<div class="muted">GSTIN ${esc(info.seller_gstin)}</div>` : ''}</div>
  <span class="tag">${gstOn ? 'TAX INVOICE' : 'PAYMENT RECEIPT'}</span>
</div>
<div class="grid">
  <div><small>Receipt No.</small><b>${esc(receiptNumber(pay))}</b></div>
  <div><small>Date</small><b>${esc(day(pay.paid_at || pay.created_at))}</b></div>
  <div><small>Payment ref.</small><b>${esc(pay.razorpay_payment_id || '—')}</b></div>
</div>
<div><small>Billed to</small><b>${esc(settings.name || 'Your business')}</b>${settings.address ? `<div class="muted">${esc(settings.address)}</div>` : ''}${settings.phones ? `<div class="muted">${esc(settings.phones)}</div>` : ''}${settings.gstin ? `<div class="muted">GSTIN ${esc(settings.gstin)}</div>` : ''}</div>
<table>
  <tr><th>Item</th><th class="r">Qty</th><th class="r">Amount</th></tr>
  <tr><td>DJ Khata booking credits (1 credit = 1 booking)</td><td class="r">${esc(pay.credits)}</td><td class="r">${money(taxable)}</td></tr>
  ${gstOn ? `<tr><td colspan="2">GST @ ${esc(rate)}%</td><td class="r">${money(tax)}</td></tr>` : ''}
  <tr class="total"><td colspan="2">Total paid</td><td class="r">${money(total)}</td></tr>
</table>
<div class="foot">Paid online. This is a computer-generated receipt and needs no signature.</div>
</body></html>`;
}
