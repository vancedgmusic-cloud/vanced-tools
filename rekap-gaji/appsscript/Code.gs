/**
 * Rekapitulasi Gaji — Mobile (Web App) — data online bersama
 * by Hanno
 *
 * Data disimpan di Google Sheet "Rekap Gaji — Data Online" di Drive pemilik.
 *  - Sheet "Data"    : A1 = versi, B1 = waktu simpan, A2 = JSON state terbaru
 *  - Sheet "Riwayat" : log setiap simpan (waktu, versi, total bruto, perangkat, JSON) — untuk pemulihan
 *
 * Deploy: Terapkan > Kelola deployment > Edit > Versi baru
 *   Jalankan sebagai : Saya
 *   Yang memiliki akses : Siapa saja
 */
var PROP_SHEET_ID = 'REKAP_SHEET_ID';
var MAX_HISTORY_ROWS = 300;

function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.api === 'get') return json_(apiGet());
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Rekapitulasi Gaji — Mobile')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/* Dipakai oleh APK & GitHub Pages (fetch POST text/plain) */
function doPost(e) {
  var body = {};
  try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) {}
  if (body.action === 'save') return json_(apiSave(body));
  return json_(apiGet());
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function book_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty(PROP_SHEET_ID);
  var ss = null;
  if (id) { try { ss = SpreadsheetApp.openById(id); } catch (err) { ss = null; } }
  if (!ss) {
    ss = SpreadsheetApp.create('Rekap Gaji — Data Online');
    var d = ss.getSheets()[0];
    d.setName('Data');
    d.getRange('A1:B2').setValues([[0, ''], ['', '']]);
    var h = ss.insertSheet('Riwayat');
    h.appendRow(['Waktu', 'Versi', 'Total Bruto', 'Perangkat', 'Data JSON']);
    h.setFrozenRows(1);
    props.setProperty(PROP_SHEET_ID, ss.getId());
  }
  return ss;
}

/* Jalankan sekali dari editor untuk memberi izin & membuat Sheet */
function setup() {
  var ss = book_();
  Logger.log('Sheet data: ' + ss.getUrl());
  return ss.getUrl();
}

function apiGet() {
  try {
    var d = book_().getSheetByName('Data');
    var v = Number(d.getRange('A1').getValue()) || 0;
    var raw = joinChunks_(d.getRange('A2:J2').getValues()[0]);
    var state = null;
    if (raw) { try { state = JSON.parse(raw); } catch (err) { state = null; } }
    return { ok: true, version: v, savedAt: String(d.getRange('B1').getValue() || ''), state: state };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
}

function apiSave(body) {
  var lock = LockService.getScriptLock();
  try { lock.waitLock(15000); } catch (err) { return { ok: false, busy: true, error: 'Server sibuk, coba lagi' }; }
  try {
    var ss = book_();
    var d = ss.getSheetByName('Data');
    var cur = Number(d.getRange('A1').getValue()) || 0;
    var base = Number(body.baseVersion);
    if (!body.force && base !== cur) {
      var latest = apiGet();
      latest.ok = false; latest.conflict = true;
      return latest;
    }
    var state = body.state;
    if (!state || !Array.isArray(state.months)) return { ok: false, error: 'Data tidak valid' };
    // Aplikasi versi lama tidak mengirim catatan pemakaian: pertahankan yang sudah tersimpan
    if (!Array.isArray(state.usage)) {
      var old = apiGet();
      if (!old.ok) return old;
      if (old.state && Array.isArray(old.state.usage)) state.usage = old.state.usage;
    }
    var text = JSON.stringify(state);
    if (text.length > 400000) return { ok: false, error: 'Data terlalu besar' };
    var chunks = splitChunks_(text);
    var next = cur + 1;
    var now = new Date();
    var stamp = Utilities.formatDate(now, 'Asia/Makassar', 'yyyy-MM-dd HH:mm:ss');
    d.getRange('A1:B1').setValues([[next, stamp]]);
    var row = chunks.slice();
    while (row.length < 10) row.push('');
    d.getRange('A2:J2').setValues([row]);
    var h = ss.getSheetByName('Riwayat');
    h.appendRow([stamp, next, grossOf_(state), String(body.device || '').slice(0, 60)].concat(chunks));
    var extra = h.getLastRow() - 1 - MAX_HISTORY_ROWS;
    if (extra > 0) h.deleteRows(2, extra);
    return { ok: true, version: next, savedAt: stamp };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  } finally {
    lock.releaseLock();
  }
}

/* Satu sel Sheet maksimal 50.000 karakter: data besar dipecah ke beberapa sel.
   Potongan lanjutan diberi awalan "~" agar tidak dibaca sebagai rumus/angka. */
function splitChunks_(text) {
  var out = [];
  for (var i = 0; i < text.length; i += 45000) out.push((i ? '~' : '') + text.slice(i, i + 45000));
  return out;
}
function joinChunks_(cells) {
  return cells.map(function (c, i) { c = String(c || ''); return i && c.charAt(0) === '~' ? c.slice(1) : c; }).join('');
}

function grossOf_(state) {
  var t = 0;
  (state.months || []).forEach(function (m) {
    (m.items || []).forEach(function (it) { if (typeof it.nominal === 'number') t += it.nominal; });
  });
  return t;
}
