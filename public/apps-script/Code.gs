/**
 * سجل التحويلات — قمم تك
 * Google Apps Script backend: stores every operation as a row in this Google Sheet
 * and its attachments / voice notes in Google Drive.
 *
 * Setup (once): open script.new (or Extensions → Apps Script in a Sheet) → paste this file → Deploy → New deployment →
 * Web app → Execute as: Me → Who has access: Anyone → Deploy → open the Web app URL once
 * to see your private sync link (shown one time only).
 */
const SHEET_NAME = "التحويلات";
const ROOT_FOLDER = "سجل التحويلات - قمم";
const HEAD = ["id", "التاريخ", "النوع", "المبلغ", "العملة", "من", "إلى", "مركز التكلفة", "المرجع", "الوصف", "البيان", "المرفقات", "الصوت", "آخر تحديث", "json"];
const TYPES = { in: "وارد", out: "صادر", transfer: "تحويل" };
const ACC = { rajhi_co_old: "الراجحي – الشركة (القديم)", rajhi_co_new: "الراجحي – الشركة (الجديد)", rajhi_personal: "الراجحي – شخصي", ahli_personal: "الأهلي – شخصي", cash_khaled: "صندوق خالد" };

/** The spreadsheet: the one this script is attached to, or one it creates in your Drive (when made from script.new). */
function ss_() {
  try { const a = SpreadsheetApp.getActive(); if (a) return a; } catch (e) {}
  const p = PropertiesService.getScriptProperties();
  const id = p.getProperty("SHEET_ID");
  if (id) { try { return SpreadsheetApp.openById(id); } catch (e) {} }
  const ss = SpreadsheetApp.create("سجل التحويلات");
  p.setProperty("SHEET_ID", ss.getId());
  return ss;
}
function token_() {
  const p = PropertiesService.getScriptProperties();
  let t = p.getProperty("TOKEN");
  if (!t) { t = Utilities.getUuid().replace(/-/g, "") + Utilities.getUuid().replace(/-/g, "").slice(0, 8); p.setProperty("TOKEN", t); }
  return t;
}
/** Run from the editor if you lose the link: the Web app URL will show it once more. */
function resetLink() { PropertiesService.getScriptProperties().deleteProperty("SHOWN"); }
/** Run from the editor to invalidate the old link and make a new one. */
function newLink() { const p = PropertiesService.getScriptProperties(); p.deleteProperty("TOKEN"); p.deleteProperty("SHOWN"); token_(); }

function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function doGet(e) {
  const k = e && e.parameter && e.parameter.key;
  if (!k) {
    const p = PropertiesService.getScriptProperties();
    if (p.getProperty("SHOWN")) {
      return HtmlService.createHtmlOutput('<div dir="rtl" style="font-family:Tahoma;padding:24px">تم عرض رابط الربط سابقًا. لإظهاره مرة ثانية: من محرر Apps Script شغّل الدالة <b>resetLink</b> ثم افتح هذا الرابط.</div>');
    }
    p.setProperty("SHOWN", "1");
    sheet_(); root_();
    const link = ScriptApp.getService().getUrl() + "?key=" + token_();
    return HtmlService.createHtmlOutput(
      '<div dir="rtl" style="font-family:Tahoma;padding:24px;max-width:640px">' +
      '<h2 style="color:#0b4c52">رابط المزامنة جاهز ✓</h2>' +
      '<p>انسخ الرابط والصقه في لوحة البيانات وفي تطبيق الجوال. لا تشاركه مع أحد، وهذه الصفحة تظهر مرة واحدة فقط.</p>' +
      '<textarea id="l" readonly style="width:100%;height:90px;direction:ltr;font-size:13px">' + link + '</textarea>' +
      '<p><button onclick="var t=document.getElementById(\'l\');t.select();document.execCommand(\'copy\');this.textContent=\'تم النسخ ✓\'" style="background:#067a80;color:#fff;border:0;border-radius:8px;padding:10px 18px;font-size:15px">نسخ الرابط</button></p></div>'
    ).setTitle("رابط المزامنة");
  }
  if (k !== token_()) return json_({ ok: false, error: "auth" });
  const action = e.parameter.action || "ping";
  if (action === "list") return json_({ ok: true, records: list_(), sheetUrl: ss_().getUrl() });
  return json_({ ok: true });
}

function doPost(e) {
  let body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: "bad_json" }); }
  if (!body || body.key !== token_()) return json_({ ok: false, error: "auth" });
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    if (body.action === "upsert") return json_(upsert_(body));
    if (body.action === "delete") return json_(del_(body.id));
    return json_({ ok: true });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  } finally { lock.releaseLock(); }
}

function sheet_() {
  const ss = ss_();
  let sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME, 0);
    sh.getRange(1, 1, 1, HEAD.length).setValues([HEAD]).setFontWeight("bold").setBackground("#0b4c52").setFontColor("#ffffff");
    sh.setFrozenRows(1); sh.setRightToLeft(true);
    sh.hideColumns(1); sh.hideColumns(HEAD.length);
    sh.getRange("D:D").setNumberFormat("#,##0.00");
    [100, 60, 110, 60, 200, 200, 100, 140, 320, 320, 260, 200, 140].forEach((w, i) => sh.setColumnWidth(i + 2, w));
  }
  return sh;
}
function root_() {
  const it = DriveApp.getFoldersByName(ROOT_FOLDER);
  return it.hasNext() ? it.next() : DriveApp.createFolder(ROOT_FOLDER);
}
function findRow_(sh, id) {
  const last = sh.getLastRow(); if (last < 2) return 0;
  const ids = sh.getRange(2, 1, last - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) if (ids[i][0] === id) return i + 2;
  return 0;
}
function folderName_(r) {
  const t = r.direction || "out";
  const other = t === "in" ? r.counterparty : t === "out" ? r.counterparty : (ACC[r.from_account] || "") + " إلى " + (ACC[r.to_account] || "");
  return [r.date || "", TYPES[t] || "", r.amount || "", other || ""].join(" ").replace(/[\\/:*?"<>|]+/g, " ").slice(0, 80);
}

function upsert_(body) {
  const r = body.record; if (!r || !r.id) return { ok: false, error: "no_record" };
  const sh = sheet_();
  const row = findRow_(sh, r.id);
  let prev = {};
  if (row) { try { prev = JSON.parse(sh.getRange(row, HEAD.length).getValue() || "{}"); } catch (e) { prev = {}; } }
  const drive = prev.drive || { folder: null, files: {} };
  // folder per operation
  let folder = null;
  if (drive.folder) { try { folder = DriveApp.getFolderById(drive.folder); if (folder.isTrashed()) folder = null; } catch (e) { folder = null; } }
  const files = body.files || [];
  const keep = body.keep || [];
  if (!folder && (files.length || keep.length)) { folder = root_().createFolder(folderName_(r)); drive.folder = folder.getId(); }
  if (folder) { try { folder.setName(folderName_(r)); } catch (e) {} }
  // new files
  for (const f of files) {
    const blob = Utilities.newBlob(Utilities.base64Decode(f.data), f.type || "application/octet-stream", f.name || f.key);
    const df = folder.createFile(blob);
    drive.files[f.key] = { id: df.getId(), url: df.getUrl(), name: f.name, type: f.type, kind: f.kind || "" };
  }
  // removed files
  Object.keys(drive.files).forEach(key => {
    if (keep.indexOf(key) < 0) { try { DriveApp.getFileById(drive.files[key].id).setTrashed(true); } catch (e) {} delete drive.files[key]; }
  });
  const rec = Object.assign({}, r, { drive: drive, syncedAt: new Date().toISOString() });
  const t = r.direction || "out";
  const from = t === "in" ? (r.counterparty || "") : (ACC[r.from_account] || "");
  const to = t === "out" ? (r.counterparty || "") : (ACC[r.to_account] || "");
  const links = kindFilter => Object.keys(drive.files).filter(k => kindFilter(drive.files[k])).map(k => drive.files[k].url).join("\n");
  const isAudio = f => /^audio|webm|mp4a|m4a/.test(f.type || "") || f.kind === "voice" || f.kind === "audio";
  const vals = [r.id, r.date || "", TYPES[t] || t, Number(r.amount) || 0, r.currency || "SAR", from, to, r.cost_center || "", r.reference || "",
    r.note || "", r.bayan || "", links(f => !isAudio(f)), links(isAudio), new Date(), JSON.stringify(rec)];
  if (row) sh.getRange(row, 1, 1, vals.length).setValues([vals]);
  else sh.appendRow(vals);
  return { ok: true, files: drive.files };
}

function del_(id) {
  const sh = sheet_(); const row = findRow_(sh, id);
  if (!row) return { ok: true };
  try {
    const prev = JSON.parse(sh.getRange(row, HEAD.length).getValue() || "{}");
    if (prev.drive && prev.drive.folder) DriveApp.getFolderById(prev.drive.folder).setTrashed(true);
  } catch (e) {}
  sh.deleteRow(row);
  return { ok: true };
}

function list_() {
  const sh = sheet_(); const last = sh.getLastRow(); if (last < 2) return [];
  return sh.getRange(2, HEAD.length, last - 1, 1).getValues()
    .map(v => { try { return JSON.parse(v[0]); } catch (e) { return null; } })
    .filter(Boolean);
}
