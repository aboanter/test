(() => {
"use strict";
const $ = id => document.getElementById(id);
const ls = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} }
};
const GEMINI_MODELS = ["gemini-2.5-flash", "gemini-3-flash-preview", "gemini-2.5-flash-lite", "gemini-3.5-flash-lite"];
const COST_CENTERS = ["الرياض", "المكلا"];
const ACCOUNTS = [
  { id: "rajhi_co_old", name: "الراجحي – الشركة (القديم)", short: "راجحي قديم" },
  { id: "rajhi_co_new", name: "الراجحي – الشركة (الجديد)", short: "راجحي جديد" },
  { id: "rajhi_personal", name: "الراجحي – شخصي", short: "راجحي شخصي" },
  { id: "ahli_personal", name: "الأهلي – شخصي", short: "أهلي شخصي" },
  { id: "cash_khaled", name: "صندوق خالد", short: "صندوق خالد" }
];
const ACC_IDS = ACCOUNTS.map(x => x.id);
const accName = id => ACCOUNTS.find(x => x.id === id)?.name || "";
const accShort = id => ACCOUNTS.find(x => x.id === id)?.short || "";
const TYPES = { in: "وارد", out: "صادر", transfer: "تحويل" };
/* Find our own accounts mentioned in text, in order of appearance. */
function accountsIn(t) {
  const n = QExtract.norm(t || ""), hits = [];
  const add = (id, i) => { if (id && !hits.some(h => h.id === id)) hits.push({ id, i }); };
  let m; const re = /(صندوق|الصندوق|كاش|نقدا|نقدي)|(الاهلي|اهلي|snb)|(الراجحي|راجحي)/g;
  while ((m = re.exec(n))) {
    if (m[1]) add("cash_khaled", m.index);
    else if (m[2]) add("ahli_personal", m.index);
    else {
      const nxt = n.slice(m.index + m[0].length).search(/راجحي|الاهلي|صندوق/);
      const win = n.slice(m.index, nxt < 0 ? m.index + 40 : m.index + m[0].length + Math.min(nxt, 40));
      if (/قديم/.test(win)) add("rajhi_co_old", m.index);
      else if (/جديد/.test(win)) add("rajhi_co_new", m.index);
      else if (/شخصي|حسابي/.test(win) && !/شركه/.test(win)) add("rajhi_personal", m.index);
      else hits.push({ id: null, i: m.index });
    }
  }
  return hits.sort((x, y) => x.i - y.i);
}
function costCenterIn(t) {
  const n = QExtract.norm(t || "");
  if (/(^|[^ا-ي])(المكلا|مكلا)/.test(n)) return "المكلا";
  if (/(^|\s)(فرع\s+|مركز\s+)?الرياض/.test(n.replace(/بنك\s+الرياض/g, ""))) return "الرياض";
  return null;
}
const cfg = () => ({ key: ls.get("gemKey", "").trim(), model: ls.get("gemModel", GEMINI_MODELS[0]) });

/* ---------------- theme ---------------- */
const th = ls.get("theme"); if (th) document.documentElement.dataset.theme = th;
function applyThemeColor() {
  const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
  document.querySelector('meta[name="theme-color"]').setAttribute("content", bg || "#0f6b52");
}
applyThemeColor();
$("themeBtn").onclick = () => {
  const cur = document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  const nx = cur === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = nx; ls.set("theme", nx); applyThemeColor();
};

/* ---------------- helpers ---------------- */
const fmt = n => (Number(n) || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
const todayISO = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
function toast(msg, ms) { const t = el("div", "toast", msg); document.body.append(t); setTimeout(() => t.remove(), ms || 2400); }
function setStatus(msg, err) { const s = $("status"); s.hidden = !msg; s.textContent = msg || ""; s.classList.toggle("err", !!err); }
function progress(p) { $("bar").hidden = p == null; $("barFill").style.width = Math.round((p || 0) * 100) + "%"; }
const toAscii = s => QExtract.digits(String(s ?? ""));
const blobToB64 = b => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1]); r.onerror = rej; r.readAsDataURL(b); });
const b64ToBlob = (b64, type) => { const bin = atob(b64); const a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return new Blob([a], { type }); };

/* ---------------- IndexedDB ---------------- */
const DB = (() => {
  let p;
  const open = () => p || (p = new Promise((res, rej) => {
    const r = indexedDB.open("qimam-transfers", 1);
    r.onupgradeneeded = () => { r.result.createObjectStore("records", { keyPath: "id" }); r.result.createObjectStore("files"); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const tx = async (store, mode, fn) => { const db = await open(); return new Promise((res, rej) => { const t = db.transaction(store, mode); const s = t.objectStore(store); const out = fn(s); t.oncomplete = () => res(out && out.result !== undefined ? out.result : out); t.onerror = () => rej(t.error); }); };
  return {
    all: () => tx("records", "readonly", s => s.getAll()),
    put: r => tx("records", "readwrite", s => s.put(r)),
    del: id => tx("records", "readwrite", s => s.delete(id)),
    putFile: (id, b) => tx("files", "readwrite", s => s.put(b, id)),
    getFile: id => tx("files", "readonly", s => s.get(id)),
    delFile: id => tx("files", "readwrite", s => s.delete(id))
  };
})();
if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});

/* ---------------- state ---------------- */
let records = [], attachments = [], draft = null, lastDocText = "";
const clips = { r_: null, e_: null };
const voices = { r_: [], e_: [] };       // voice notes recorded while dictating the description
let pendingVoices = [];   // voice clip per form: {blob, type, key?, removed?}

/* draft text */
$("voiceText").value = ls.get("draftText", "");
let dt; $("voiceText").addEventListener("input", () => { clearTimeout(dt); dt = setTimeout(() => ls.set("draftText", $("voiceText").value), 400); });

/* ---------------- attachments ---------------- */
const canvasToBlob = (c, type, q) => new Promise(r => c.toBlob(r, type || "image/jpeg", q || 0.9));
async function loadImage(blob) {
  const url = URL.createObjectURL(blob);
  try { return await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; }); }
  finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
async function normalizeImage(file, maxSide) {
  const img = await loadImage(file);
  const scale = Math.min(1, (maxSide || 2400) / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement("canvas");
  c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
  const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
  return canvasToBlob(c, "image/jpeg", 0.9);
}
function pdfLib() { const l = window.pdfjsLib; if (l && !l.GlobalWorkerOptions.workerSrc) l.GlobalWorkerOptions.workerSrc = "vendor/pdfjs/pdf.worker.min.js"; return l; }
async function pdfOpen(blob) { return pdfLib().getDocument({ data: await blob.arrayBuffer(), isEvalSupported: false }).promise; }
async function pdfRender(pdf, n, width) {
  const page = await pdf.getPage(n); const v1 = page.getViewport({ scale: 1 });
  const vp = page.getViewport({ scale: Math.min(3, (width || 1800) / v1.width) });
  const c = document.createElement("canvas"); c.width = vp.width; c.height = vp.height;
  const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: x, viewport: vp }).promise; return c;
}
async function pdfText(pdf) {
  const out = [];
  for (let n = 1; n <= Math.min(pdf.numPages, 3); n++) {
    const page = await pdf.getPage(n); const tc = await page.getTextContent();
    const rows = [];
    for (const it of tc.items) {
      if (!it.str || !it.str.trim()) continue;
      const y = Math.round(it.transform[5]), xpos = it.transform[4];
      let row = rows.find(r => Math.abs(r.y - y) < 4); if (!row) rows.push(row = { y, items: [] });
      row.items.push({ x: xpos, s: it.str });
    }
    rows.sort((a, b) => b.y - a.y);
    for (const r of rows) out.push(r.items.sort((a, b) => b.x - a.x).map(i => i.s.normalize("NFKC")).join(" ").replace(/\s{2,}/g, " "));
  }
  return out.join("\n");
}
/* Detect the real type from the file's first bytes — WhatsApp often hands files over with no / wrong type */
async function sniff(f) {
  let h = new Uint8Array(0);
  try { h = new Uint8Array(await f.slice(0, 32).arrayBuffer()); } catch {}
  const s = String.fromCharCode(...h);
  if (s.startsWith("%PDF")) return "application/pdf";
  if (h[0] === 0xFF && h[1] === 0xD8) return "image/jpeg";
  if (s.startsWith("\x89PNG")) return "image/png";
  if (s.startsWith("GIF8")) return "image/gif";
  if (s.startsWith("RIFF") && s.slice(8, 12) === "WEBP") return "image/webp";
  if (s.slice(4, 8) === "ftyp" && /heic|heix|hevc|mif1|msf1|avif/.test(s.slice(8, 32))) return "image/heic";
  if (/\.pdf$/i.test(f.name || "")) return "application/pdf";
  if (/^image\//.test(f.type || "")) return f.type;
  return "";
}
let fileSink = null;   // when a record sheet is open, new attachments go there
async function addFile(f, name) {
  const real = await sniff(f);
  const pdf = real === "application/pdf";
  if (!pdf && !/^image\//.test(real)) { toast(`نوع الملف غير مدعوم (${f.type || "بدون نوع"}، ${f.size} بايت)`, 4000); return; }
  if (f.type !== real) f = new File([f], name || f.name || (pdf ? "document.pdf" : "image"), { type: real });
  setStatus("تجهيز المرفق…");
  try {
    let stored, thumb;
    if (pdf) { stored = f.type === "application/pdf" ? f : new Blob([f], { type: "application/pdf" }); try { thumb = await canvasToBlob(await pdfRender(await pdfOpen(stored), 1, 300), "image/jpeg", 0.75); } catch { thumb = null; } }
    else { stored = await normalizeImage(f, 2400); thumb = stored; }
    const item = { blob: stored, kind: pdf ? "pdf" : "image", type: stored.type, name: name || f.name || (pdf ? "document.pdf" : "image.jpg"), thumbUrl: thumb ? URL.createObjectURL(thumb) : "" };
    if (fileSink) fileSink(item); else { attachments.push(item); renderAtt(); }
    setStatus("");
  } catch (err) { console.error(err); setStatus("تعذّر قراءة الملف.", true); }
}
const ICON = {
  doc: '<svg viewBox="0 0 24 24"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M7 5v14l11-7z"/></svg>'
};
function renderAtt() {
  const box = $("attList"); box.replaceChildren(); box.hidden = !attachments.length;
  attachments.forEach((at, i) => {
    const chip = el("div", "att");
    if (at.thumbUrl) { const im = el("img"); im.src = at.thumbUrl; im.alt = ""; chip.append(im); }
    else { const p = el("div", "pdf-ic", "PDF"); chip.append(p); }
    chip.append(el("span", null, at.name));
    const an = el("button", "icon-btn sm"); an.title = "تحويل المستند إلى نص"; an.setAttribute("aria-label", an.title); an.innerHTML = ICON.doc;
    an.onclick = () => analyzeAttachment(i, an);
    const rm = el("button", "icon-btn sm"); rm.title = "إزالة المرفق"; rm.setAttribute("aria-label", rm.title); rm.innerHTML = ICON.x;
    rm.onclick = () => { if (at.thumbUrl) URL.revokeObjectURL(at.thumbUrl); attachments.splice(i, 1); renderAtt(); };
    chip.append(an, rm); box.append(chip);
  });
}
async function analyzeAttachment(i, btn) {
  const at = attachments[i]; if (!at) return;
  btn.disabled = true; const sp = el("div", "spin"); btn.replaceChildren(sp);
  try {
    let txt = "";
    if (cfg().key && navigator.onLine) {
      try { setStatus("Gemini يقرأ المستند…"); txt = await gemDocText(at); } catch (e) { console.warn(e); toast(gemErrorText(e) + " سأقرأه محليًا.", 3000); }
    }
    if (!txt) { setStatus("قراءة المستند…"); txt = await readDocLocally(at); }
    txt = (txt || "").trim();
    if (!txt) { toast("ما قدرت أقرأ نص من المستند"); return; }
    const ta = $("voiceText"); ta.value = (ta.value.trim() ? ta.value.trim() + "\n" : "") + txt; ta.dispatchEvent(new Event("input"));
    lastDocText = txt; toast("تم وضع نص المستند في المربع");
  } catch (e) { console.error(e); toast("تعذّر قراءة المستند"); }
  finally { setStatus(""); progress(null); btn.disabled = false; btn.innerHTML = ICON.doc; }
}
$("fileIn").onchange = async e => { const fs = [...e.target.files]; e.target.value = ""; for (const f of fs) await addFile(f); };
/* paste from WhatsApp / Photos / Files */
document.addEventListener("paste", async e => {
  const cd = e.clipboardData; if (!cd) return;
  let files = [...(cd.files || [])];
  if (!files.length) files = [...(cd.items || [])].filter(i => i.kind === "file").map(i => i.getAsFile()).filter(Boolean);
  if (!files.length) {
    const types = [...(cd.types || [])];
    if (types.some(t => /pdf|com\.adobe/i.test(t))) { e.preventDefault(); pdfPasteHelp(); }
    return;                              // plain text pastes normally into the box
  }
  e.preventDefault(); for (const f of files) await addFile(f);
});
function pdfPasteHelp() {
  const s = openSheet("إرفاق PDF من الواتساب");
  const ol = el("ol", "status"); ol.style.paddingInlineStart = "20px"; ol.style.margin = "0"; ol.style.fontSize = "15px"; ol.style.lineHeight = "1.9";
  for (const t of ["Safari لا يسمح بلصق ملفات PDF، الصور فقط.", "في الواتساب: اضغط مطولًا على الملف ← مشاركة ← حفظ في الملفات.", "في التطبيق: زر المشبك 📎 ← استعراض ← اختر الملف."]) ol.append(el("li", null, t));
  const go = el("button", "primary"); go.append(el("span", null, "📎 إرفاق من الملفات"));
  go.onclick = () => { s.close(); $("fileIn").click(); };
  s.body.append(ol, go);
}
$("pasteBtn").onclick = () => pasteFromClipboard();
async function pasteFromClipboard() {
  if (!navigator.clipboard?.read) { toast("اضغط مطولًا في مربع النص واختر لصق"); $("voiceText").focus(); return; }
  try {
    const items = await navigator.clipboard.read(); let n = 0;
    for (const it of items) {
      const t = it.types.find(x => x === "application/pdf" || x.startsWith("image/")) || it.types.find(x => !/^text\//.test(x));
      if (t) { const b = await it.getType(t); await addFile(new File([b], /pdf/i.test(t) ? "document.pdf" : "whatsapp-" + Date.now(), { type: b.type || "" })); n++; }
      else if (it.types.includes("text/plain")) {
        const s = (await (await it.getType("text/plain")).text()).trim();
        if (s) { const ta = $("voiceText"); ta.value = (ta.value.trim() ? ta.value.trim() + "\n" : "") + s; ta.dispatchEvent(new Event("input")); n++; }
      }
    }
    if (!n) {
      const all = items.flatMap(i => i.types);
      if (!all.length || all.some(t => /pdf|adobe/i.test(t)) || all.every(t => /^text\//.test(t))) pdfPasteHelp();
      else toast("نوع غير مدعوم في الحافظة: " + all.join("، "), 4000);
    }
  } catch (e) { console.warn(e); pdfPasteHelp(); }
}
function clearAttach() { attachments.forEach(x => x.thumbUrl && URL.revokeObjectURL(x.thumbUrl)); attachments = []; renderAtt(); }
$("clearBtn").onclick = () => { pendingVoices = []; if (typeof renderPendingVoices === "function") renderPendingVoices(); $("voiceText").value = ""; ls.del("draftText"); clearAttach(); setStatus(""); lastDocText = ""; };

/* ---------------- OCR (on-device, free) ---------------- */
let ocrWorker = null;
async function getOcr() {
  if (ocrWorker) return ocrWorker;
  ocrWorker = await Tesseract.createWorker("ara+eng", 1, {
    workerPath: new URL("vendor/tesseract/worker.min.js", location.href).href,
    corePath: new URL("vendor/tesseract/core/", location.href).href,
    langPath: new URL("vendor/tessdata/", location.href).href,
    gzip: true,
    logger: m => { if (m.status === "recognizing text") progress(0.3 + m.progress * 0.7); else if (m.progress != null) progress(m.progress * 0.3); }
  });
  return ocrWorker;
}
async function ocr(blobOrCanvas) {
  setStatus("قراءة المستند…"); progress(0.02);
  const w = await getOcr();
  let src = blobOrCanvas;
  if (src instanceof Blob) {   // upscale small screenshots for better Arabic OCR
    const img = await loadImage(src);
    const scale = img.naturalWidth < 1400 ? 1400 / img.naturalWidth : 1;
    const c = document.createElement("canvas"); c.width = img.naturalWidth * scale; c.height = img.naturalHeight * scale;
    const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
    src = c;
  }
  const { data } = await w.recognize(src);
  return data.text || "";
}
async function readDocLocally(a) {
  if (a.kind === "pdf") {
    const pdf = await pdfOpen(a.blob);
    const t = await pdfText(pdf);
    if (t.replace(/\s/g, "").length > 40) return t;
    return ocr(await pdfRender(pdf, 1, 2000));
  }
  return ocr(a.blob);
}

/* ---------------- Gemini (free tier, user's own key) ---------------- */
const SCHEMA = {
  type: "OBJECT",
  properties: {
    transcript: { type: "STRING" }, note: { type: "STRING" }, amount: { type: "NUMBER", nullable: true },
    currency: { type: "STRING" }, date: { type: "STRING", nullable: true }, reference: { type: "STRING", nullable: true },
    direction: { type: "STRING", enum: ["in", "out", "transfer"] },
    from_account: { type: "STRING", enum: ACC_IDS, nullable: true }, to_account: { type: "STRING", enum: ACC_IDS, nullable: true },
    counterparty: { type: "STRING", nullable: true },
    cost_center: { type: "STRING", nullable: true },
    bank: { type: "STRING", nullable: true }, mismatch: { type: "STRING", nullable: true }
  },
  required: ["note", "direction", "currency"]
};
function gemPrompt(text, hasAudio, hasDoc) {
  return `أنت مساعد محاسبي يسجّل التحويلات البنكية لشركة سعودية. تاريخ اليوم ${todayISO()} (توقيت الرياض).
المدخلات:
${hasAudio ? "- تسجيل صوتي باللهجة السعودية مرفق. اكتب نصه بدقة في transcript." : ""}
- ملاحظة مكتوبة: """${text || "(لا يوجد)"}"""
- ${hasDoc ? "مستند بنكي مرفق (صورة أو PDF)." : "لا يوجد مستند."}

أعد JSON حسب المخطط:
- transcript: نص التسجيل الصوتي حرفيًا بعربية صحيحة (فارغ إن لم يوجد صوت).
- note: صياغة عربية واضحة ونظيفة لما قاله أو كتبه (جملة أو جملتين)، صحّح الأخطاء واحذف الحشو، ولا تضف معلومة غير موجودة. إن لم يوجد كلام فاكتب وصفًا قصيرًا من المستند.
- amount رقم فقط. currency رمز العملة (SAR افتراضيًا).
- date بصيغة YYYY-MM-DD: من المستند إن وُجد، وإلا من الكلام (مثل "أمس") محسوبًا من تاريخ اليوم. حوّل الهجري إلى ميلادي.
- reference: رقم المرجع/العملية حرفيًا من المستند أو الكلام. لا تخمّن؛ إن لم يظهر فـ null.
كل عملية حركة فلوس من ثلاثة أنواع (direction):
  • in (وارد): فلوس دخلت من عميل أو جهة خارجية إلى أحد حساباتنا. أمثلة: "تم استلام"، "استلمت"، "فلان حوّل لنا/لي"، "حوّل إلى حسابي"، "من قبل/من طرف فلان".
  • out (صادر): فلوس خرجت من أحد حساباتنا لمصروف أو لجهة خارجية (إيجار، رواتب، فواتير، مورد...).
  • transfer (تحويل): نقل بين حساباتنا نحن فقط (بنك إلى بنك، سحب من البنك إلى صندوق خالد، إيداع من الصندوق إلى البنك).
حساباتنا (from_account / to_account) واحد من هذه المعرّفات فقط:
  rajhi_co_old = حساب الشركة في الراجحي القديم
  rajhi_co_new = حساب الشركة في الراجحي الجديد
  rajhi_personal = حساب خالد الشخصي في الراجحي
  ahli_personal = حساب خالد الشخصي في البنك الأهلي (أي ذكر للأهلي)
  cash_khaled = صندوق خالد (الصندوق، كاش، نقدًا)
- in: counterparty = العميل أو الجهة اللي حوّلت (شخص أو مؤسسة، مع جهته إن ذُكرت)، to_account = الحساب اللي استلم، from_account = null.
- out: from_account = الحساب اللي دفع، counterparty = المصروف أو المستفيد (مثال: "إيجار المكتب – محمد")، to_account = null.
- transfer: from_account و to_account من حساباتنا، counterparty = null.
- إذا قال "الراجحي" لحساب الشركة بدون قديم/جديد، أو لم يتضح الحساب، فضع null ولا تخمّن.
- الشخص الذي "فتح النظام" أو "أرسل الفاتورة" ليس طرفًا في الحركة.
- cost_center: مركز التكلفة، واحد من: ${COST_CENTERS.join("، ")}، إن ذُكر (لا تعتبر "بنك الرياض" مركز تكلفة)، وإلا null.
- bank: اسم البنك الظاهر في المستند إن وُجد.
- المستند مقدَّم على الكلام. إن اختلف المبلغ أو التاريخ أو الاسم بينهما، أو كان المستند ليس إشعار تحويل، أو لم يظهر مبلغ، فاكتب ذلك باختصار بالعربية في mismatch، وإلا null.
- الأرقام بالإنجليزية.`;
}
async function gemCall(parts, signal) {
  const { key, model } = cfg();
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST", signal,
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: { temperature: 0.1, responseMimeType: "application/json", responseSchema: SCHEMA } })
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(j?.error?.message || ("HTTP " + res.status)); e.status = res.status; throw e; }
  const txt = j?.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("") || "";
  return JSON.parse(txt);
}
async function gemExtract(text, audioWav, a) {
  const parts = [{ text: gemPrompt(text, !!audioWav, !!a) }];
  if (audioWav) parts.push({ inline_data: { mime_type: "audio/wav", data: await blobToB64(audioWav) } });
  if (a) parts.push({ inline_data: { mime_type: a.kind === "pdf" ? "application/pdf" : "image/jpeg", data: await blobToB64(a.blob) } });
  return gemCall(parts);
}
async function gemText(parts) {
  const { key, model } = cfg();
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: { temperature: 0 } })
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(j?.error?.message || ("HTTP " + res.status)); e.status = res.status; throw e; }
  return (j?.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("").trim();
}
async function gemDocText(at) {
  return gemText([{ text: "انسخ النص الموجود في هذا المستند البنكي كما هو بالضبط، سطرًا بسطر، بالعربية والإنجليزية كما يظهر، والأرقام بالإنجليزية. لا تلخّص ولا تشرح ولا تضف شيئًا." },
    { inline_data: { mime_type: at.kind === "pdf" ? "application/pdf" : "image/jpeg", data: await blobToB64(at.blob) } }]);
}
function gemErrorText(e) {
  if (e.status === 400 && /key/i.test(e.message)) return "مفتاح Gemini غير صحيح.";
  if (e.status === 403) return "مفتاح Gemini مرفوض أو غير مفعّل.";
  if (e.status === 429) return "وصلت حد Gemini المجاني مؤقتًا.";
  if (e.status === 404) return "نموذج Gemini غير متاح، غيّره من الإعدادات.";
  if (!navigator.onLine) return "لا يوجد إنترنت.";
  return "تعذّر الاتصال بـ Gemini.";
}

/* ---------------- voice ---------------- */
// Mode A (Gemini key set): record audio → WAV 16 kHz → Gemini transcribes with context.
// Mode B (no key): Safari / Chrome built-in speech recognition (ar-SA). Keyboard mic always works too.
let rec = null, recChunks = [], recStream = null, pendingAudio = null, listening = false, sr = null;
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

async function toWav16k(blob) {
  const AC = window.AudioContext || window.webkitAudioContext;
  const ac = new AC(); const buf = await ac.decodeAudioData(await blob.arrayBuffer()); ac.close?.();
  const rate = 16000, ratio = buf.sampleRate / rate, len = Math.floor(buf.length / ratio);
  const ch0 = buf.getChannelData(0), ch1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : null;
  const out = new DataView(new ArrayBuffer(44 + len * 2));
  const w = (o, s) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); out.setUint32(4, 36 + len * 2, true); w(8, "WAVE"); w(12, "fmt "); out.setUint32(16, 16, true);
  out.setUint16(20, 1, true); out.setUint16(22, 1, true); out.setUint32(24, rate, true); out.setUint32(28, rate * 2, true);
  out.setUint16(32, 2, true); out.setUint16(34, 16, true); w(36, "data"); out.setUint32(40, len * 2, true);
  for (let i = 0; i < len; i++) {
    const k = Math.floor(i * ratio); let v = ch1 ? (ch0[k] + ch1[k]) / 2 : ch0[k]; v = Math.max(-1, Math.min(1, v));
    out.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
  }
  return new Blob([out], { type: "audio/wav" });
}
let srBtn = null;
function setMicBtn(btn, on) { if (btn) btn.classList.toggle("on", on); }
function stopDictation() { if (sr) { try { sr.stop(); } catch {} } }
/* live dictation into any textarea (Safari / Chrome speech recognition, ar-SA) */
function startSR(ta, btn, partialEl) {
  if (listening) stopDictation();
  sr = new SR(); sr.lang = "ar-SA"; sr.interimResults = true; sr.continuous = true;
  const base = ta.value.trim(); let finalTxt = ""; srBtn = btn;
  const part = t => { if (partialEl) { partialEl.hidden = !t; partialEl.textContent = t || ""; } };
  sr.onresult = e => {
    let interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) { const r = e.results[i]; if (r.isFinal) finalTxt += r[0].transcript + " "; else interim += r[0].transcript; }
    ta.value = (base ? base + " " : "") + finalTxt.trim(); part(interim);
    ta.dispatchEvent(new Event("input"));
  };
  sr.onerror = e => { if (/not-allowed|service-not-allowed/.test(e.error)) toast("التعرف الصوتي غير متاح هنا. استخدم مايك الكيبورد.", 3500); };
  sr.onend = () => { listening = false; setMicBtn(srBtn, false); part(""); };
  try { sr.start(); listening = true; setMicBtn(btn, true); } catch { listening = false; setMicBtn(btn, false); }
}
let vRec = null, vStream = null, vActive = false, vSrFailed = false, vTextBefore = "";
async function startVoiceNote() {
  const btn = $("micBtn"); vSrFailed = false; vTextBefore = $("voiceText").value;
  let canRec = !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
  if (canRec) {
    try { vStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } }); }
    catch { canRec = false; }
  }
  vActive = true; btn.classList.add("on");
  if (canRec) {
    const type = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", ""].find(t => !t || MediaRecorder.isTypeSupported(t));
    const chunks = [], t0 = Date.now();
    vRec = new MediaRecorder(vStream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 24000 });
    vRec.ondataavailable = e => e.data.size && chunks.push(e.data);
    vRec.onstop = async () => {
      vStream.getTracks().forEach(t => t.stop());
      const blob = new Blob(chunks, { type: vRec.mimeType || type || "audio/mp4" });
      if (blob.size < 1500) return;
      pendingVoices.push({ blob, type: blob.type, secs: Math.round((Date.now() - t0) / 1000) });
      renderPendingVoices();
      const gotText = $("voiceText").value.trim() !== vTextBefore.trim();
      if (!gotText && cfg().key && navigator.onLine) {   // live dictation didn't run alongside recording → Gemini writes it
        setStatus("Gemini يكتب كلامك…");
        try {
          const txt = await gemText([{ text: "اكتب نص هذا التسجيل الصوتي حرفيًا بعربية صحيحة (لهجة سعودية)، بدون تلخيص أو إضافة. الأرقام بالإنجليزية." }, { inline_data: { mime_type: "audio/wav", data: await blobToB64(await toWav16k(blob)) } }]);
          if (txt) { const ta = $("voiceText"); ta.value = (ta.value.trim() ? ta.value.trim() + " " : "") + txt; ta.dispatchEvent(new Event("input")); }
        } catch (e) { toast(gemErrorText(e)); }
        finally { setStatus(""); }
      }
    };
    vRec.start();
  }
  if (SR) {
    startSR($("voiceText"), null, $("partial"));
    sr.onerror = e => { vSrFailed = true; if (!canRec && /not-allowed|service-not-allowed/.test(e.error)) toast("التعرف الصوتي غير متاح هنا. استخدم مايك الكيبورد.", 3500); };
  } else if (!canRec) { vActive = false; btn.classList.remove("on"); $("voiceText").focus(); toast("استخدم مايك الكيبورد"); }
}
function stopVoiceNote() {
  vActive = false; $("micBtn").classList.remove("on");
  stopDictation();
  if (vRec && vRec.state === "recording") vRec.stop();
}
$("micBtn").onclick = () => { if (vActive) stopVoiceNote(); else startVoiceNote(); };
function renderPendingVoices() {
  const box = $("voiceList"); box.replaceChildren(); box.hidden = !pendingVoices.length;
  pendingVoices.forEach((v, i) => {
    const row = el("div", "clip-row"); const url = URL.createObjectURL(v.blob);
    const au = el("audio"); au.controls = true; au.src = url; au.preload = "metadata";
    const rm = el("button", "icon-btn sm"); rm.title = "حذف التسجيل"; rm.setAttribute("aria-label", rm.title); rm.innerHTML = ICON.x;
    rm.onclick = () => { URL.revokeObjectURL(url); pendingVoices.splice(i, 1); renderPendingVoices(); };
    row.append(au, rm); box.append(row);
  });
}
function refreshMic() { $("micBtn").hidden = false; }
refreshMic();
/* compressed voice clip (AAC/Opus ~24 kbps) for "البيان" */
let clipRec = null, clipStream = null, clipForm = null;
async function toggleClip(p, btn) {
  if (clipRec && clipRec.state === "recording") { clipRec.stop(); return; }
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { toast("التسجيل الصوتي غير مدعوم هنا"); return; }
  if (listening) stopDictation();
  try { clipStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } }); }
  catch { toast("لم يُسمح بالمايك. فعّله من إعدادات Safari.", 3500); return; }
  const type = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", ""].find(t => !t || MediaRecorder.isTypeSupported(t));
  const chunks = []; clipForm = p;
  clipRec = new MediaRecorder(clipStream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 24000 });
  clipRec.ondataavailable = e => e.data.size && chunks.push(e.data);
  const t0 = Date.now(); const tick = setInterval(() => { btn.title = "إيقاف التسجيل " + Math.round((Date.now() - t0) / 1000) + "ث"; }, 500);
  clipRec.onstop = async () => {
    clearInterval(tick); btn.classList.remove("on"); btn.title = "تسجيل مقطع صوتي";
    clipStream.getTracks().forEach(t => t.stop());
    const blob = new Blob(chunks, { type: clipRec.mimeType || type || "audio/mp4" });
    if (blob.size < 1500) return;
    clips[p] = { blob, type: blob.type, secs: Math.round((Date.now() - t0) / 1000) };
    renderClip(p);
  };
  clipRec.start(); btn.classList.add("on"); btn.title = "إيقاف التسجيل";
}
function renderVoices(p) {
  const box = $(p + "vlist"); if (!box) return; box.replaceChildren();
  const list = voices[p].filter(v => !v.removed); box.hidden = !list.length;
  if (list.length) box.append(el("label", null, "الملاحظة الصوتية"));
  voices[p].forEach((v, i) => {
    if (v.removed) return;
    const row = el("div", "clip-row"); const url = URL.createObjectURL(v.blob);
    const au = el("audio"); au.controls = true; au.src = url; au.preload = "metadata";
    const rm = el("button", "icon-btn sm"); rm.title = "حذف التسجيل"; rm.setAttribute("aria-label", rm.title); rm.innerHTML = ICON.x;
    rm.onclick = () => { URL.revokeObjectURL(url); if (v.key) v.removed = true; else voices[p].splice(i, 1); renderVoices(p); };
    const toB = el("button", "ghost sm", "نص ← البيان"); toB.onclick = () => transcribeBlob(v.blob, p + "bayan", toB);
    const toN = el("button", "ghost sm", "نص ← الوصف"); toN.onclick = () => transcribeBlob(v.blob, p + "note", toN);
    const r2 = el("div", "row"); r2.append(toB, toN);
    row.append(au, rm, r2); box.append(row);
  });
}
async function transcribeBlob(blob, targetId, btn) {
  if (!cfg().key) { toast("تحويل التسجيل لنص يحتاج تفعيل Gemini (زر ✨)", 3500); return; }
  if (!navigator.onLine) { toast("لا يوجد إنترنت"); return; }
  const lbl = btn.textContent; btn.disabled = true; btn.textContent = "جارٍ التحويل…";
  try {
    const txt = await gemText([{ text: "اكتب نص هذا التسجيل الصوتي حرفيًا بعربية صحيحة (لهجة سعودية)، بدون تلخيص أو إضافة. الأرقام بالإنجليزية." }, { inline_data: { mime_type: "audio/wav", data: await blobToB64(await toWav16k(blob)) } }]);
    if (!txt) { toast("ما طلع نص من التسجيل"); return; }
    const ta = $(targetId); ta.value = (ta.value.trim() ? ta.value.trim() + "\n" : "") + txt; ta.dispatchEvent(new Event("input"));
    toast("أُضيف النص");
  } catch (e) { console.warn(e); toast(gemErrorText(e)); }
  finally { btn.disabled = false; btn.textContent = lbl; }
}
async function transcribeClip(p, field, btn) {
  const c = clips[p]; if (!c) return;
  if (!cfg().key) { toast("تحويل المقطع لنص يحتاج تفعيل Gemini (زر ✨)", 3500); return; }
  if (!navigator.onLine) { toast("لا يوجد إنترنت"); return; }
  const lbl = btn.textContent; btn.disabled = true; btn.textContent = "جارٍ التحويل…";
  try {
    const wav = await toWav16k(c.blob);
    const txt = await gemText([{ text: "اكتب نص هذا التسجيل الصوتي حرفيًا بعربية صحيحة (لهجة سعودية)، بدون تلخيص أو إضافة. الأرقام بالإنجليزية." }, { inline_data: { mime_type: "audio/wav", data: await blobToB64(wav) } }]);
    if (!txt) { toast("ما طلع نص من المقطع"); return; }
    const ta = $(p + field); ta.value = (ta.value.trim() ? ta.value.trim() + "\n" : "") + txt; ta.dispatchEvent(new Event("input"));
    toast(field === "bayan" ? "أُضيف النص للبيان" : "أُضيف النص للوصف");
  } catch (e) { console.warn(e); toast(gemErrorText(e)); }
  finally { btn.disabled = false; btn.textContent = lbl; }
}
function fmtSecs(s) { s = Math.max(0, Math.round(s || 0)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); }
function renderClip(p) {
  const box = $(p + "clip"); if (!box) return; box.replaceChildren();
  const c = clips[p]; box.hidden = !c || c.removed;
  if (!c || c.removed) return;
  const url = URL.createObjectURL(c.blob);
  const au = el("audio"); au.controls = true; au.src = url; au.preload = "metadata";
  const rm = el("button", "icon-btn sm"); rm.title = "حذف المقطع"; rm.setAttribute("aria-label", rm.title); rm.innerHTML = ICON.x;
  rm.onclick = () => { URL.revokeObjectURL(url); clips[p] = c.key ? { ...c, removed: true } : null; renderClip(p); };
  const toB = el("button", "ghost sm", "نص ← البيان"); toB.title = "تحويل المقطع إلى نص وإضافته للبيان"; toB.onclick = () => transcribeClip(p, "bayan", toB);
  const toN = el("button", "ghost sm", "نص ← الوصف"); toN.title = "تحويل المقطع إلى نص وإضافته للوصف"; toN.onclick = () => transcribeClip(p, "note", toN);
  const row2 = el("div", "row"); row2.append(toB, toN);
  box.append(au, rm, row2);
}

/* ---------------- extraction ---------------- */
$("goBtn").onclick = async () => {
  const text = $("voiceText").value.trim();
  if (!text) { setStatus(attachments.length ? "اضغط زر المستند على المرفق لتحويله إلى نص أولًا، أو اكتب الوصف." : "سجّل أو اكتب الوصف أولًا.", true); return; }
  if (vActive) { stopVoiceNote(); await new Promise(r => setTimeout(r, 400)); } else if (listening) stopDictation();
  const btn = $("goBtn"); btn.disabled = true;
  const label = btn.querySelector("span"); label.textContent = "جارٍ الاستخراج…";
  const sp = el("div", "spin"); btn.prepend(sp); btn.querySelector("svg").hidden = true;
  setStatus(""); lastDocText = "";
  let r = null, engine = "local";
  try {
    if (cfg().key && navigator.onLine) {
      try {
        setStatus("Gemini يحلل…"); progress(0.15);
        const g = await gemExtract(text, null, null);
        engine = "gemini";
        r = {
          note: String(g.note || text || ""), amount: g.amount == null ? null : Number(toAscii(g.amount)),
          currency: g.currency || "SAR", date: /^\d{4}-\d{2}-\d{2}$/.test(g.date || "") ? g.date : todayISO(),
          reference: g.reference || null, direction: TYPES[g.direction] ? g.direction : "out",
          from_account: ACC_IDS.includes(g.from_account) ? g.from_account : null,
          to_account: ACC_IDS.includes(g.to_account) ? g.to_account : null,
          counterparty: g.counterparty || null,
          cost_center: COST_CENTERS.includes(g.cost_center) ? g.cost_center : costCenterIn(text),
          bank: g.bank || null, mismatch: g.mismatch || null
        };
      } catch (e) { console.warn(e); toast(gemErrorText(e) + " سأستخدم المحرك المحلي.", 3200); }
    }
    if (!r) {
      const docText = "";
      r = QExtract.extract(text, docText);
      r.cost_center = costCenterIn(text);
      const accs = accountsIn(text + "\n" + (docText || "")).filter(h => h.id);
      const isTr = accs.length >= 2 || /(تحويل داخلي|سحبت|سحب\s|اودعت|ايداع نقدي|نقلت)/.test(QExtract.norm(text));
      if (isTr && accs.length >= 1) {
        r.direction = "transfer"; r.from_account = accs[0]?.id || null; r.to_account = accs[1]?.id || null; r.counterparty = null;
        if (!r.to_account && /(صندوق|كاش|سحب)/.test(QExtract.norm(text))) { r.to_account = "cash_khaled"; if (r.from_account === "cash_khaled") r.from_account = null; }
      } else if (r.direction === "in") { r.counterparty = r.sender || r.party; r.to_account = accs[0]?.id || null; r.from_account = null; }
      else {
        r.counterparty = r.beneficiary || r.party; r.from_account = accs[0]?.id || null; r.to_account = null;
        if (!r.counterparty) {   // "دفعت 1500 ريال إيجار المكتب من الصندوق" → "إيجار المكتب"
          const mm = /(?:ريال|ر\.س|SAR)\s+(?:حق\s+|مقابل\s+|ل)?(.{3,40}?)(?=\s+(?:من|في|على|عن|بتاريخ|اليوم|امس|أمس)(?:\s|$)|[.،,]|$)/.exec(text);
          if (mm) r.counterparty = mm[1].trim();
        }
      }
    }
    draft = { ...r, raw: text, engine };
    showReview();
    setStatus("");
  } catch (e) {
    console.error(e); setStatus("صار خطأ أثناء القراءة. حاول مرة ثانية.", true);
  } finally {
    progress(null); btn.disabled = false; sp.remove(); btn.querySelector("svg").hidden = false; label.textContent = "استخراج";
  }
};

/* ---------------- review / edit form ---------------- */
const KEYS = ["amount", "direction", "date", "currency", "cost_center", "reference", "note", "bayan"];
const accOptions = () => `<option value="">— اختر —</option>` + ACCOUNTS.map(x => `<option value="${x.id}">${x.name}</option>`).join("");
function fieldsHTML(p) {
  return `
  <div class="f"><label for="${p}amount">المبلغ</label><input id="${p}amount" class="num" inputmode="decimal"></div>
  <div class="f"><label for="${p}direction">النوع</label><select id="${p}direction"><option value="in">وارد</option><option value="out">صادر</option><option value="transfer">تحويل بين حساباتي</option></select></div>
  <div class="f"><label for="${p}date">التاريخ</label><div class="date-wrap"><input id="${p}date" type="date" dir="ltr"><span class="date-show" id="${p}date_show"></span></div></div>
  <div class="f"><label for="${p}currency">العملة</label><input id="${p}currency" class="num"></div>
  <div class="f"><label id="${p}from_lbl" for="${p}from_acc">من</label><select id="${p}from_acc">${accOptions()}</select><input id="${p}from_txt" hidden></div>
  <div class="f"><label id="${p}to_lbl" for="${p}to_acc">إلى</label><select id="${p}to_acc">${accOptions()}</select><input id="${p}to_txt" hidden></div>
  <div class="f"><label for="${p}cost_center">مركز التكلفة</label><select id="${p}cost_center"><option value="">—</option>${COST_CENTERS.map(c => `<option>${c}</option>`).join("")}</select></div>
  <div class="f"><label for="${p}reference">المرجع</label><input id="${p}reference" class="num"></div>
  <div class="f wide"><label for="${p}note">الوصف</label><textarea id="${p}note"></textarea></div>
  <div class="f wide vlist" id="${p}vlist" hidden></div>
  <div class="f wide bayan">
    <div class="lbl-row"><label for="${p}bayan">البيان</label>
      <button type="button" class="icon-btn sm mic" id="${p}bayan_mic" title="إملاء البيان" aria-label="إملاء البيان"><svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button>
      <button type="button" class="icon-btn sm rec" id="${p}bayan_rec" title="تسجيل مقطع صوتي" aria-label="تسجيل مقطع صوتي"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="6" fill="currentColor" stroke="none"/></svg></button>
    </div>
    <textarea id="${p}bayan" class="bayan-ta"></textarea>
    <div class="partial" id="${p}bayan_partial" hidden></div>
    <div class="status" id="${p}clip_status" hidden></div>
    <div class="clip-row" id="${p}clip" hidden></div>
  </div>`;
}
function syncType(p) {
  const t = $(p + "direction").value;
  const fromIsAcc = t !== "in", toIsAcc = t !== "out";
  $(p + "from_acc").hidden = !fromIsAcc; $(p + "from_txt").hidden = fromIsAcc;
  $(p + "to_acc").hidden = !toIsAcc; $(p + "to_txt").hidden = toIsAcc;
  $(p + "from_lbl").textContent = t === "in" ? "من (العميل)" : "من حساب";
  $(p + "from_lbl").htmlFor = p + (fromIsAcc ? "from_acc" : "from_txt");
  $(p + "to_lbl").textContent = t === "out" ? "إلى (المصروف / المستفيد)" : "إلى حساب";
  $(p + "to_lbl").htmlFor = p + (toIsAcc ? "to_acc" : "to_txt");
  for (const id of ["from_acc", "to_acc"]) { const s = $(p + id); s.classList.toggle("missing", !s.hidden && !s.value); }
}
function legacy(x) {   // records saved before accounts existed
  if (x.counterparty == null) x.counterparty = (x.direction === "in" ? x.sender : x.beneficiary) || x.party || "";
  return x;
}
function fillForm(p, d) {
  const x = legacy({ ...d });
  for (const k of KEYS) $(p + k).value = x[k] ?? "";
  $(p + "from_acc").value = x.from_account || ""; $(p + "to_acc").value = x.to_account || "";
  $(p + "from_txt").value = x.direction === "in" ? x.counterparty || "" : "";
  $(p + "to_txt").value = x.direction === "out" ? x.counterparty || "" : "";
  $(p + "direction").onchange = () => syncType(p);
  for (const id of ["from_acc", "to_acc"]) $(p + id).onchange = () => syncType(p);
  syncType(p); bindDate(p);
  $(p + "bayan_mic").onclick = () => {
    if (listening && srBtn === $(p + "bayan_mic")) { stopDictation(); return; }
    if (SR) startSR($(p + "bayan"), $(p + "bayan_mic"), $(p + "bayan_partial")); else { $(p + "bayan").focus(); toast("استخدم مايك الكيبورد"); }
  };
  $(p + "bayan_rec").onclick = () => toggleClip(p, $(p + "bayan_rec"));
  renderClip(p); renderVoices(p);
}
function showDate(p) { const v = $(p + "date").value; const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v); $(p + "date_show").textContent = m ? `${m[3]}/${m[2]}/${m[1]}` : ""; }
function bindDate(p) { const i = $(p + "date"); i.oninput = i.onchange = () => showDate(p); showDate(p); }
function readForm(p) {
  const o = {}; for (const k of KEYS) o[k] = $(p + k).value.trim();
  o.amount = Number(toAscii(o.amount).replace(/[^\d.]/g, "")) || 0;
  o.currency = o.currency || "SAR"; o.date = o.date || todayISO();
  const t = o.direction;
  o.from_account = t !== "in" ? $(p + "from_acc").value || null : null;
  o.to_account = t !== "out" ? $(p + "to_acc").value || null : null;
  o.counterparty = t === "in" ? $(p + "from_txt").value.trim() : t === "out" ? $(p + "to_txt").value.trim() : "";
  o.party = t === "transfer" ? `${accName(o.from_account) || "؟"} ← ${accName(o.to_account) || "؟"}` : o.counterparty;
  o.sender = t === "in" ? o.counterparty : accName(o.from_account);
  o.beneficiary = t === "out" ? o.counterparty : accName(o.to_account);
  o.bank = draft?.bank || o.bank || "";
  return o;
}
$("revFields").innerHTML = fieldsHTML("r_");
$("r_amount").addEventListener("input", e => e.target.classList.remove("missing"));
function showReview() {
  clips.r_ = null; voices.r_ = pendingVoices.slice();
  const eg = $("revEngine"), ai = draft.engine === "gemini";
  eg.className = "engine " + (ai ? "ai" : "local");
  eg.textContent = ai ? "✨ Gemini" : (cfg().key ? "⚠︎ تعذّر Gemini، استُخدم المحرك المحلي" : "⚠︎ بدون ذكاء اصطناعي، اضغط لتفعيل Gemini");
  eg.title = ai ? "تمت القراءة بالذكاء الاصطناعي" : "تفعيل Gemini";
  eg.onclick = ai ? null : openSettings;
  fillForm("r_", draft);
  $("r_amount").classList.toggle("missing", !draft.amount);
  $("revMismatch").hidden = !draft.mismatch; $("revMismatch").textContent = draft.mismatch ? "⚠︎ " + draft.mismatch : "";
  $("rawBtn").hidden = !lastDocText;
  $("review").hidden = false; $("review").scrollIntoView({ behavior: "smooth", block: "start" });
}
$("rawBtn").onclick = () => { const s = openSheet("النص المقروء من المستند"); s.body.append(el("div", "raw", lastDocText)); };
$("discardBtn").onclick = () => { $("review").hidden = true; draft = null; clips.r_ = null; };
$("saveBtn").onclick = async () => {
  const btn = $("saveBtn"); btn.disabled = true;
  try {
    const d = readForm("r_");
    const id = (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
    const atts = [];
    for (const [n, at] of attachments.entries()) { const key = `${id}:${n}`; await DB.putFile(key, at.blob); atts.push({ key, kind: at.kind, name: at.name, type: at.type }); }
    let audio = null;
    if (clips.r_ && !clips.r_.removed) { const key = `${id}:audio`; await DB.putFile(key, clips.r_.blob); audio = { key, type: clips.r_.type, secs: clips.r_.secs }; }
    const vs = [];
    for (const [n, v] of voices.r_.entries()) { const key = `${id}:voice${n}`; await DB.putFile(key, v.blob); vs.push({ key, type: v.type, secs: v.secs }); }
    const rec = { id, ...d, raw: draft?.raw || "", mismatch: draft?.mismatch || "", engine: draft?.engine || "local", attachments: atts, audio, voices: vs, createdAt: Date.now() };
    await DB.put(rec);
    records.push(rec); refreshMonths(); render(); syncEnqueue("upsert", id);
    $("review").hidden = true; draft = null; clips.r_ = null; voices.r_ = []; pendingVoices = []; renderPendingVoices(); $("clearBtn").onclick();
    toast("تم الحفظ");
  } catch (e) { console.error(e); toast("تعذّر الحفظ"); }
  finally { btn.disabled = false; }
};

function fileKeys(r) {
  const ks = (r.attachments || []).map(x => x.key);
  if (r.attachment) ks.push(r.id);          // legacy single attachment
  if (r.audio?.key) ks.push(r.audio.key);
  for (const v of r.voices || []) ks.push(v.key);
  return ks;
}
function attList(r) { return (r.attachments || []).concat(r.attachment ? [{ key: r.id, kind: r.attachment.kind, name: r.attachment.name }] : []); }

/* ---------------- list ---------------- */
const MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const monthOf = r => (r.date || "").slice(0, 7);
const monthLabel = ym => { const [y, m] = ym.split("-"); return `${MONTHS[+m - 1] || m} ${y}`; };
function sorted() { return records.slice().sort((a, b) => (b.date || "").localeCompare(a.date || "") || (b.createdAt || 0) - (a.createdAt || 0)); }
function filtered() {
  const q = $("q").value.trim().toLowerCase(), m = $("monthSel").value;
  return sorted().filter(r => (!m || monthOf(r) === m) && (!q || [r.party, r.counterparty, accName(r.from_account), accName(r.to_account), r.cost_center, r.reference, r.note, r.bayan, String(r.amount)].some(v => String(v || "").toLowerCase().includes(q))));
}
let monthsInit = false;
function refreshMonths() {
  const sel = $("monthSel"), cur = sel.value;
  const ms = [...new Set(records.map(monthOf).filter(Boolean))].sort().reverse();
  sel.replaceChildren(new Option("كل الشهور", ""));
  for (const m of ms) sel.append(new Option(monthLabel(m), m));
  if (!monthsInit) { const saved = ls.get("monthFilter", ""); sel.value = ms.includes(saved) ? saved : ""; monthsInit = true; }
  else sel.value = ms.includes(cur) ? cur : "";
}
const clipSVG = '<svg viewBox="0 0 24 24"><path d="M21 11.5 12.6 20a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4L15.6 7"/></svg>';
function render() {
  const rows = filtered();
  const sum = dir => rows.filter(r => (r.direction || "out") === dir).reduce((a, r) => a + (Number(r.amount) || 0), 0);
  $("sPeriod").textContent = $("monthSel").value ? monthLabel($("monthSel").value) : "كل الشهور";
  $("sOut").textContent = fmt(sum("out")); $("sIn").textContent = fmt(sum("in")); $("sCount").textContent = rows.length;
  const tb = $("tbody"), cards = $("cards"); tb.replaceChildren(); cards.replaceChildren();
  $("empty").hidden = rows.length > 0;
  if (!rows.length) $("empty").replaceChildren(el("b", null, records.length ? "لا نتائج" : "لا توجد تحويلات بعد"), document.createTextNode(records.length ? "غيّر البحث أو الشهر" : "سجّل أول تحويل من الأعلى"));
  for (const r of rows) {
    const dir = TYPES[r.direction] ? r.direction : "out";
    const amtTxt = (dir === "in" ? "+" : dir === "out" ? "−" : "⇄ ") + fmt(r.amount) + " " + (r.currency || "");
    const accTxt = dir === "in" ? (r.to_account ? "← " + accShort(r.to_account) : "") : dir === "out" ? (r.from_account ? "من " + accShort(r.from_account) : "") : "";
    const title = dir === "transfer" ? `${accShort(r.from_account) || "؟"} ← ${accShort(r.to_account) || "؟"}` : (legacy({ ...r }).counterparty || r.party);
    const tr = document.createElement("tr");
    const tdD = el("td", "num", r.date || ""); tdD.style.whiteSpace = "nowrap";
    const tdP = el("td"); tdP.append(el("div", null, title || "—"), el("span", "pill " + dir, TYPES[dir]));
    if (r.cost_center) tdP.append(" ", el("span", "pill cc", r.cost_center));
    const nAtt = attList(r).length;
    const tdC = el("td", "clip"); if (nAtt) { tdC.innerHTML = clipSVG; tdC.title = nAtt + " مرفق"; } if (r.audio) tdC.append(" 🎙");
    tr.append(tdD, el("td", "amt " + dir, amtTxt), tdP, el("td", "note", accTxt || "—"), el("td", "ref", r.reference || "—"), el("td", "note", r.note || ""), tdC);
    tr.onclick = () => openRecord(r); tb.append(tr);
    const c = el("div", "rc"); c.tabIndex = 0;
    const m = el("div", "m"); m.append(el("span", "num", r.date || ""));
    if (accTxt) m.append(el("span", "pill acc", accTxt));
    if (r.cost_center) m.append(el("span", "pill cc", r.cost_center));
    if (r.reference) m.append(el("span", "ref", r.reference));
    if (nAtt) { const s = el("span", "clip"); s.innerHTML = clipSVG; if (nAtt > 1) s.append(String(nAtt)); m.append(s); }
    if (r.audio || r.voices?.length) m.append(el("span", null, "🎙"));
    c.append(el("div", "p", title || r.note || "—"), el("div", "amt " + dir, amtTxt), m);
    if (title && r.note) { const n = el("div", "m", r.note); n.style.gridColumn = "1/-1"; c.append(n); }
    c.onclick = () => openRecord(r); c.onkeydown = e => { if (e.key === "Enter") openRecord(r); };
    cards.append(c);
  }
}
$("q").oninput = render; $("monthSel").onchange = () => { ls.set("monthFilter", $("monthSel").value); render(); };

/* ---------------- sheets ---------------- */
function openSheet(title) {
  const bg = el("div", "sheet-bg"), sh = el("div", "sheet");
  const head = el("div", "row"); const x = el("button", "icon-btn"); x.title = "إغلاق"; x.setAttribute("aria-label", "إغلاق");
  x.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  head.append(el("h2", null, title), x); sh.append(head); bg.append(sh); document.body.append(bg);
  const urls = [];
  const api = { body: sh, urls, onClose: null };
  api.close = () => { urls.forEach(u => URL.revokeObjectURL(u)); bg.remove(); if (api.onClose) api.onClose(); };
  x.onclick = api.close; bg.onclick = e => { if (e.target === bg) api.close(); };
  return api;
}
async function openRecord(r) {
  const s = openSheet(r.party || "تحويل");
  /* attachments: existing (can remove) + new ones (attach / paste) */
  const existing = [];
  for (const at of attList(r)) { const blob = await DB.getFile(at.key).catch(() => null); if (blob) existing.push({ ...at, blob, removed: false }); }
  const staged = [];
  const attBox = el("div", "atts"); s.body.append(attBox);
  const attRow = el("div", "row");
  const fin = el("input"); fin.type = "file"; fin.accept = "image/*,application/pdf"; fin.multiple = true; fin.hidden = true;
  fin.onchange = async () => { const fs = [...fin.files]; fin.value = ""; for (const f of fs) await addFile(f); };
  const bAtt = el("button", "icon-btn"); bAtt.title = "إرفاق مستند"; bAtt.setAttribute("aria-label", bAtt.title);
  bAtt.innerHTML = '<svg viewBox="0 0 24 24"><path d="M21 11.5 12.6 20a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4L15.6 7"/></svg>';
  bAtt.onclick = () => fin.click();
  const bPaste = el("button", "icon-btn"); bPaste.title = "لصق مرفق من الحافظة"; bPaste.setAttribute("aria-label", bPaste.title);
  bPaste.innerHTML = '<svg viewBox="0 0 24 24"><rect x="8" y="3" width="8" height="4" rx="1"/><path d="M8 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/></svg>';
  bPaste.onclick = () => pasteFromClipboard();
  attRow.append(bAtt, bPaste, fin); s.body.append(attRow);
  function renderSheetAtt() {
    attBox.replaceChildren();
    const show = (it, onRemove, isNew) => {
      const url = URL.createObjectURL(it.blob); s.urls.push(url);
      const wrap = el("div", "sheet-att");
      if (it.kind === "pdf") {
        const a = el("a", "ghost", "📄 " + (it.name || "مستند PDF")); a.href = url; a.target = "_blank"; a.rel = "noopener";
        Object.assign(a.style, { display: "flex", alignItems: "center", textDecoration: "none", flex: "1", color: "var(--accent)", minHeight: "48px" }); wrap.append(a);
      } else { const img = el("img", "doc-prev"); img.src = url; img.alt = it.name || "المستند"; img.onclick = () => window.open(url, "_blank"); wrap.append(img); }
      if (isNew) wrap.append(el("span", "pill transfer new-tag", "جديد"));
      const rm = el("button", "icon-btn sm rm"); rm.title = "إزالة المرفق"; rm.setAttribute("aria-label", rm.title); rm.innerHTML = ICON.x;
      rm.onclick = onRemove; wrap.append(rm); attBox.append(wrap);
    };
    existing.forEach(it => { if (!it.removed) show(it, () => { it.removed = true; renderSheetAtt(); }, false); });
    staged.forEach((it, i) => show(it, () => { staged.splice(i, 1); renderSheetAtt(); }, true));
  }
  renderSheetAtt();
  fileSink = item => { staged.push(item); renderSheetAtt(); toast("أُضيف المرفق — اضغط حفظ التعديل"); };
  s.onClose = () => { fileSink = null; };
  clips.e_ = null;
  if (r.audio?.key) { const b = await DB.getFile(r.audio.key).catch(() => null); if (b) clips.e_ = { blob: b, type: r.audio.type, key: r.audio.key, secs: r.audio.secs }; }
  voices.e_ = [];
  for (const v of r.voices || []) { const b = await DB.getFile(v.key).catch(() => null); if (b) voices.e_.push({ blob: b, type: v.type, key: v.key, secs: v.secs }); }
  if (r.mismatch) s.body.append(el("div", "mismatch", "⚠︎ " + r.mismatch));
  const f = el("div", "fields"); f.innerHTML = fieldsHTML("e_"); s.body.append(f); fillForm("e_", r);
  if (r.raw) s.body.append(el("div", "status", "النص الأصلي: " + r.raw));
  const act = el("div", "row"); const save = el("button", "primary"); save.append(el("span", null, "حفظ التعديل"));
  const del = el("button", "ghost danger", "حذف"); act.append(save, del); s.body.append(act);
  save.onclick = async () => {
    save.disabled = true;
    try {
      Object.assign(r, readForm("e_"));
      const c = clips.e_;
      if (c?.removed) { if (r.audio?.key) await DB.delFile(r.audio.key).catch(() => {}); r.audio = null; }
      else if (c && !c.key) { const key = `${r.id}:audio`; await DB.putFile(key, c.blob); r.audio = { key, type: c.type, secs: c.secs }; }
      for (const it of existing) if (it.removed) { await DB.delFile(it.key).catch(() => {}); if (it.key === r.id) r.attachment = null; }
      r.attachments = (r.attachments || []).filter(x => !existing.some(it => it.removed && it.key === x.key));
      for (const [n, it] of staged.entries()) { const key = `${r.id}:a${Date.now()}_${n}`; await DB.putFile(key, it.blob); r.attachments.push({ key, kind: it.kind, name: it.name, type: it.type }); }
      for (const v of voices.e_) if (v.removed && v.key) await DB.delFile(v.key).catch(() => {});
      r.voices = voices.e_.filter(v => !v.removed && v.key).map(v => ({ key: v.key, type: v.type, secs: v.secs }));
      await DB.put(r); refreshMonths(); render(); syncEnqueue("upsert", r.id); toast("تم التعديل"); s.close();
    }
    catch { toast("تعذّر التعديل"); save.disabled = false; }
  };
  let armed = false;
  del.onclick = async () => {
    if (!armed) { armed = true; del.textContent = "اضغط مرة ثانية للتأكيد"; setTimeout(() => { armed = false; del.textContent = "حذف"; }, 3500); return; }
    try { await DB.del(r.id); for (const k of fileKeys(r)) await DB.delFile(k).catch(() => {}); records = records.filter(x => x.id !== r.id); refreshMonths(); render(); syncEnqueue("delete", r.id); toast("تم الحذف"); s.close(); }
    catch { toast("تعذّر الحذف"); }
  };
}

/* ---------------- settings (Gemini) ---------------- */
function openSettings() {
  const s = openSheet("الذكاء الاصطناعي (Gemini)");
  const c = cfg();
  const f = el("div", "fields");
  f.innerHTML = `
    <div class="f wide"><label for="g_key">مفتاح Gemini API</label><input id="g_key" class="num" autocomplete="off" spellcheck="false" placeholder="AIza…"></div>
    <div class="f wide"><label for="g_model">النموذج</label><select id="g_model"></select></div>`;
  s.body.append(f);
  $("g_key").value = c.key;
  for (const m of GEMINI_MODELS) $("g_model").append(new Option(m, m)); $("g_model").value = c.model;
  const steps = el("ol", "status");
  steps.style.paddingInlineStart = "20px"; steps.style.margin = "0";
  for (const t of ["افتح aistudio.google.com/apikey وسجّل بحساب Google.", "اضغط Create API key وانسخه.", "الصقه هنا واضغط حفظ. المفتاح يبقى على جوالك فقط.", "تنبيه: في الباقة المجانية قد تستخدم Google البيانات المرسلة لتحسين خدماتها."]) steps.append(el("li", null, t));
  s.body.append(steps);
  const link = el("a", "ghost", "فتح Google AI Studio"); link.href = "https://aistudio.google.com/apikey"; link.target = "_blank"; link.rel = "noopener";
  Object.assign(link.style, { display: "flex", alignItems: "center", justifyContent: "center", textDecoration: "none" });
  s.body.append(link);
  const out = el("div", "status"); out.hidden = true; s.body.append(out);
  const row = el("div", "row"); const save = el("button", "primary"); save.append(el("span", null, "حفظ واختبار"));
  const off = el("button", "ghost danger", "إيقاف"); row.append(save, off); s.body.append(row);
  save.onclick = async () => {
    const k = $("g_key").value.trim(); if (!k) { out.hidden = false; out.textContent = "الصق المفتاح أولًا."; return; }
    ls.set("gemKey", k); ls.set("gemModel", $("g_model").value);
    save.disabled = true; out.hidden = false; out.classList.remove("err"); out.textContent = "اختبار…";
    try { await gemCall([{ text: 'أعد JSON: note="تم" و direction="out" و currency="SAR"' }]); out.textContent = "✓ يعمل"; updateAiDot(); setTimeout(s.close, 700); }
    catch (e) { out.classList.add("err"); out.textContent = gemErrorText(e) + " (" + e.message.slice(0, 120) + ")"; }
    finally { save.disabled = false; }
  };
  off.onclick = () => { ls.del("gemKey"); updateAiDot(); toast("تم الإيقاف، المحرك المحلي فقط"); s.close(); };
}
function updateAiDot() { $("aiBtn").classList.toggle("on-ai", !!cfg().key); $("aiBtn").classList.toggle("need-ai", !cfg().key); $("aiBtn").title = cfg().key ? "Gemini مفعّل" : "تفعيل Gemini (اختياري)"; }

/* ---------------- menu / export / backup ---------------- */
$("moreBtn").onclick = e => { e.stopPropagation(); $("menu").hidden = !$("menu").hidden; };
document.addEventListener("click", e => { if (!$("menu").hidden && !$("menu").contains(e.target)) $("menu").hidden = true; });
async function shareOrDownload(blob, filename) {
  const file = new File([blob], filename, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: filename }); return; } catch (e) { if (e.name === "AbortError") return; }
  }
  const url = URL.createObjectURL(blob); const a = el("a"); a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
function recFromTo(r0) {
  const r = legacy({ ...r0 }), t = TYPES[r.direction] ? r.direction : "out";
  return { r, t, from: (t === "in" ? r.counterparty : accName(r.from_account)) || "", to: (t === "out" ? r.counterparty : accName(r.to_account)) || "" };
}
function xlsxBuffer(rows, folders) {
  const head = ["التاريخ", "النوع", "المبلغ", "العملة", "من", "إلى", "مركز التكلفة", "المرجع", "الوصف", "البيان"].concat(folders ? ["المجلد"] : []);
  const body = rows.map(r0 => { const { r, t, from, to } = recFromTo(r0);
    return [r.date, TYPES[t], Number(r.amount) || 0, r.currency, from, to, r.cost_center || "", r.reference || "", r.note || "", r.bayan || ""].concat(folders ? [folders.get(r0.id) || ""] : []); });
  const ws = XLSX.utils.aoa_to_sheet([head, ...body]);
  ws["!cols"] = [12, 8, 14, 8, 26, 26, 12, 22, 50, 50, 40].map(w => ({ wch: w }));
  for (let i = 2; i <= body.length + 1; i++) if (ws["C" + i]) ws["C" + i].z = "#,##0.00";
  const n = body.length + 2;
  XLSX.utils.sheet_add_aoa(ws, [["", "الإجمالي صادر", { f: `SUMIF(B2:B${n - 1},"صادر",C2:C${n - 1})`, z: "#,##0.00" }], ["", "الإجمالي وارد", { f: `SUMIF(B2:B${n - 1},"وارد",C2:C${n - 1})`, z: "#,##0.00" }], ["", "الإجمالي تحويلات", { f: `SUMIF(B2:B${n - 1},"تحويل",C2:C${n - 1})`, z: "#,##0.00" }]], { origin: "A" + (n + 1) });
  const wb = XLSX.utils.book_new(); wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(wb, ws, "التحويلات");
  return XLSX.write(wb, { bookType: "xlsx", type: "array" });
}
$("exportBtn").onclick = async () => {
  const rows = filtered(); if (!rows.length) { toast("لا توجد بيانات للتصدير"); return; }
  const buf = xlsxBuffer(rows);
  await shareOrDownload(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `transfers-${$("monthSel").value || "all"}.xlsx`);
};
/* Full backup: one ZIP with an Excel sheet, a readable folder per operation (attachments, voice notes, details),
   and backup.json that the app restores from. */
const safeName = s => String(s || "").replace(/[\\/:*?"<>|\n\r\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 50);
const extOf = (type, kind) => /pdf/.test(type) || kind === "pdf" ? ".pdf" : /png/.test(type) ? ".png" : /webp/.test(type) ? ".webp" : /gif/.test(type) ? ".gif"
  : /^image/.test(type) || kind === "image" ? ".jpg" : /webm/.test(type) ? ".webm" : /ogg/.test(type) ? ".ogg" : /wav/.test(type) ? ".wav" : /audio|mp4|aac/.test(type) ? ".m4a" : ".bin";
$("backupBtn").onclick = async () => {
  $("menu").hidden = true;
  if (!records.length) { toast("لا توجد سجلات"); return; }
  if (!window.JSZip) { toast("تعذّر تحميل أداة الضغط، أعد فتح التطبيق"); return; }
  const btn = $("moreBtn"); btn.disabled = true;
  try {
    const zip = new JSZip(), out = { app: "qimam-transfers", version: 2, exportedAt: new Date().toISOString(), records: [] };
    const used = new Set(), folders = new Map(); let nFiles = 0, i = 0;
    for (const r of sorted()) {
      i++; setStatus(`تجهيز النسخة… ${i}/${records.length}`);
      const { t, from, to } = recFromTo(r);
      let folder = safeName(`${r.date || ""} ${TYPES[t]} ${fmt(r.amount)} ${t === "transfer" ? accShort(r.from_account) + " إلى " + accShort(r.to_account) : (t === "in" ? from : to)}`) || r.id;
      let f0 = folder, k = 2; while (used.has(folder)) folder = `${f0} (${k++})`; used.add(folder); folders.set(r.id, folder);
      const x = { ...r, files: [] }, names = new Set();
      const put = async (key, base) => {
        const b = await DB.getFile(key).catch(() => null); if (!b) return;
        let nm = safeName(base) || "file", n = 2; const ext = extOf(b.type);
        let name = nm.replace(/\.[a-z0-9]{2,4}$/i, "") + ext; while (names.has(name)) name = `${nm} (${n++})${ext}`; names.add(name);
        const path = `السجلات/${folder}/${name}`;
        zip.file(path, b, { compression: "STORE", binary: true }); x.files.push({ key, path, type: b.type }); nFiles++;
      };
      for (const [j, at] of attList(r).entries()) await put(at.key, at.name || `مرفق-${j + 1}`);
      for (const [j, v] of (r.voices || []).entries()) await put(v.key, `ملاحظة-صوتية-${j + 1}`);
      if (r.audio?.key) await put(r.audio.key, "البيان-صوت");
      const lines = [["التاريخ", r.date], ["النوع", TYPES[t]], ["المبلغ", `${fmt(r.amount)} ${r.currency || ""}`], ["من", from], ["إلى", to],
        ["مركز التكلفة", r.cost_center], ["المرجع", r.reference], ["الوصف", r.note], ["البيان", r.bayan], ["النص الأصلي", r.raw]]
        .filter(([, v]) => v).map(([k2, v]) => `${k2}: ${v}`).join("\n");
      zip.file(`السجلات/${folder}/التفاصيل.txt`, "﻿" + lines);
      out.records.push(x);
    }
    zip.file("التحويلات.xlsx", xlsxBuffer(sorted(), folders));
    zip.file("backup.json", JSON.stringify(out), { compression: "DEFLATE" });
    setStatus("ضغط الملف…");
    const blob = await zip.generateAsync({ type: "blob", mimeType: "application/zip" }, m => progress(m.percent / 100));
    progress(null); setStatus("");
    await shareOrDownload(blob, `qimam-transfers-backup-${todayISO()}.zip`);
    ls.set("lastBackup", String(Date.now())); checkBackup();
    toast(`النسخة جاهزة: ${records.length} عملية، ${nFiles} ملف (${(blob.size / 1048576).toFixed(1)} ميجا)`, 4000);
  } catch (e) { console.error(e); setStatus("تعذّر تجهيز النسخة الاحتياطية.", true); progress(null); }
  finally { btn.disabled = false; }
};
$("restoreBtn").onclick = () => { $("menu").hidden = true; $("restoreIn").click(); };
$("restoreIn").onchange = async e => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  try {
    const head = new Uint8Array(await f.slice(0, 4).arrayBuffer());
    const isZip = head[0] === 0x50 && head[1] === 0x4B;
    let j, zip = null;
    if (isZip) {
      if (!window.JSZip) throw 0;
      setStatus("فتح النسخة…"); zip = await JSZip.loadAsync(f);
      const bj = zip.file("backup.json"); if (!bj) throw 0;
      j = JSON.parse(await bj.async("string"));
    } else j = JSON.parse(await f.text());
    if (j.app !== "qimam-transfers" || !Array.isArray(j.records)) throw 0;
    let n = 0, nf = 0;
    for (const x of j.records) {
      if (!x.id) continue; const { file, files, ...r } = x;
      setStatus(`استرجاع… ${n + 1}/${j.records.length}`);
      if (file?.data) await DB.putFile(r.id, b64ToBlob(file.data, file.type || "application/octet-stream"));
      for (const fl of files || []) {
        if (!fl?.key) continue;
        if (fl.data) { await DB.putFile(fl.key, b64ToBlob(fl.data, fl.type || "application/octet-stream")); nf++; }
        else if (zip && fl.path && zip.file(fl.path)) { const b = await zip.file(fl.path).async("blob"); await DB.putFile(fl.key, new Blob([b], { type: fl.type || "application/octet-stream" })); nf++; }
      }
      await DB.put(r); n++;
    }
    setStatus("");
    records = await DB.all(); refreshMonths(); render(); toast(`تم استرجاع ${n} عملية و ${nf} ملف`, 3500);
    if (syncLink()) for (const r of records) syncEnqueue("upsert", r.id, true);
    syncRun();
  } catch (err) { console.error(err); setStatus(""); toast("الملف غير صالح"); }
};

/* ---------------- AI button in header ---------------- */
const aiBtn = el("button", "icon-btn"); aiBtn.id = "aiBtn"; aiBtn.setAttribute("aria-label", "إعدادات Gemini");
aiBtn.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/></svg>';
$("exportBtn").before(aiBtn); aiBtn.onclick = openSettings;
const st = document.createElement("style"); st.textContent = ".icon-btn.on-ai{color:var(--accent);border-color:var(--accent);background:var(--accent-soft)}"; document.head.append(st);
updateAiDot();

/* ---------------- weekly backup reminder ---------------- */
function checkBackup() {
  const last = +ls.get("lastBackup", "0");
  const oldest = records.reduce((m, r) => Math.min(m, r.createdAt || Date.now()), Date.now());
  const since = last || oldest, due = records.length > 0 && Date.now() - since > 7 * 864e5;
  $("moreBtn").classList.toggle("need-ai", due);
  $("moreBtn").title = due ? "حان وقت النسخة الاحتياطية" : "نسخة احتياطية";
  if (due && ls.get("backupNag", "") !== todayISO()) { ls.set("backupNag", todayISO()); setTimeout(() => toast("مر أسبوع بدون نسخة احتياطية — من ⋮ ← حفظ نسخة احتياطية", 4500), 1200); }
}

/* ---------------- sync with Khaled's own server ----------------
   Each saved / edited / deleted operation is queued and pushed to the server API.
   The server answers which files it already has, so only missing files are uploaded. */
const syncLink = () => ls.get("syncLink", "").trim();
function syncParts() {
  try {
    const u = new URL(syncLink()); const key = u.searchParams.get("key"); if (!key) return null;
    const base = (u.origin + u.pathname).replace(/\/api\/?$/, "").replace(/\/$/, "");
    return { base, key };
  } catch { return null; }
}
const syncQ = () => { try { return JSON.parse(ls.get("syncQueue", "[]")) || []; } catch { return []; } };
const syncQSet = q => ls.set("syncQueue", JSON.stringify(q));
function syncEnqueue(op, id, noRun) {
  if (!syncLink()) return;
  const q = syncQ().filter(x => x.id !== id); q.push({ op, id }); syncQSet(q);
  syncShow(); if (!noRun) syncRun();
}
let syncBusy = false, syncErr = "";
function syncShow() {
  const elx = $("syncState"); if (!elx) return;
  if (!syncLink()) { elx.hidden = true; return; }
  const n = syncQ().length; elx.hidden = false;
  elx.className = "sync " + (syncErr ? "err" : n ? "wait" : "ok");
  elx.textContent = syncErr ? "☁︎ تعذّرت المزامنة" : n ? `☁︎ ${syncBusy ? "جارٍ المزامنة" : "بانتظار المزامنة"} (${n})` : "☁︎ متزامن";
  elx.title = syncErr || (n ? "سيتم الرفع عند توفر الإنترنت" : "كل العمليات محفوظة على السيرفر");
}
async function api(method, path, body, headers) {
  const p = syncParts(); if (!p) throw new Error("no_link");
  const res = await fetch(p.base + path, { method, headers: { Authorization: "Bearer " + p.key, ...(headers || {}) }, body });
  let j = {}; try { j = await res.json(); } catch {}
  if (res.status === 401) throw new Error("auth");
  if (!res.ok || j.ok === false) throw new Error(j.error || ("HTTP " + res.status));
  return j;
}
const syncPost = body => body.action === "ping" ? api("GET", "/api/ping") : Promise.reject(new Error("bad"));
async function syncRun() {
  if (syncBusy || !syncLink() || !navigator.onLine) { syncShow(); return; }
  syncBusy = true; syncErr = ""; syncShow();
  try {
    let q = syncQ();
    while (q.length) {
      const job = q[0];
      if (job.op === "delete") await api("DELETE", "/api/records/" + encodeURIComponent(job.id));
      else {
        const r = records.find(x => x.id === job.id);
        if (r) {
          const keep = fileKeys(r), meta = {};
          for (const at of attList(r)) meta[at.key] = { name: at.name, kind: at.kind };
          (r.voices || []).forEach((v, i) => meta[v.key] = { name: `ملاحظة-صوتية-${i + 1}`, kind: "voice" });
          if (r.audio?.key) meta[r.audio.key] = { name: "البيان-صوت", kind: "audio" };
          const { sync, ...plain } = r;
          const res = await api("PUT", "/api/records/" + encodeURIComponent(r.id), JSON.stringify({ record: plain, keep }), { "Content-Type": "application/json" });
          const have = new Set(res.have || []);
          for (const k of keep) {
            if (have.has(k)) continue;
            const b = await DB.getFile(k).catch(() => null); if (!b) continue;
            const m = meta[k] || {}, name = (safeName(m.name) || "file").replace(/\.[a-z0-9]{2,4}$/i, "") + extOf(b.type, m.kind);
            await api("PUT", `/api/files/${encodeURIComponent(k)}?record=${encodeURIComponent(r.id)}&name=${encodeURIComponent(name)}&kind=${encodeURIComponent(m.kind || "")}`, b, { "Content-Type": b.type || "application/octet-stream" });
          }
          r.sync = { at: Date.now() }; await DB.put(r);
        }
      }
      q = syncQ().filter(x => !(x.id === job.id && x.op === job.op)); syncQSet(q); syncShow();
    }
  } catch (e) {
    console.warn("sync", e);
    syncErr = e.message === "auth" ? "رابط الربط غير صحيح أو تم تغييره" : navigator.onLine ? "تعذّر الاتصال بالسيرفر، سنعيد المحاولة" : "";
  } finally { syncBusy = false; syncShow(); }
}
function openSyncSettings() {
  const s = openSheet("ربط السيرفر");
  const f = el("div", "fields");
  f.innerHTML = `<div class="f wide"><label for="s_link">رابط الربط</label><textarea id="s_link" class="num" rows="3" autocomplete="off" spellcheck="false" placeholder="https://…/api?key=…"></textarea></div>`;
  s.body.append(f); $("s_link").value = syncLink();
  const steps = el("ol", "status"); steps.style.paddingInlineStart = "20px"; steps.style.margin = "0";
  for (const t of ["افتح لوحة المتابعة على سيرفرك وسجّل دخول.", "اضغط زر 🔗 وانسخ رابط الربط، والصقه هنا.", "بعد الحفظ تنرفع كل العمليات والمرفقات تلقائيًا."]) steps.append(el("li", null, t));
  s.body.append(steps);
  const out = el("div", "status"); out.hidden = true; s.body.append(out);
  const row = el("div", "row"); const save = el("button", "primary"); save.append(el("span", null, "حفظ ومزامنة الكل"));
  const off = el("button", "ghost danger", "إيقاف"); row.append(save, off); s.body.append(row);
  save.onclick = async () => {
    const v = $("s_link").value.trim().replace(/\s+/g, "");
    out.hidden = false; out.classList.remove("err");
    if (!/^https?:\/\/[^/]+.*\/api\?key=.+/.test(v)) { out.classList.add("err"); out.textContent = "الرابط غير صحيح. انسخه كاملًا من زر 🔗 في لوحة المتابعة."; return; }
    ls.set("syncLink", v); save.disabled = true; out.textContent = "اختبار الاتصال…";
    try {
      await syncPost({ action: "ping" });
      for (const r of records) syncEnqueue("upsert", r.id, true);
      out.textContent = `✓ متصل. جارٍ رفع ${records.length} عملية…`; syncRun(); setTimeout(s.close, 900);
    } catch (e) { out.classList.add("err"); out.textContent = e.message === "auth" ? "الرابط صحيح الشكل لكن المفتاح غير مطابق." : "تعذّر الاتصال: " + e.message; }
    finally { save.disabled = false; }
  };
  off.onclick = () => { ls.del("syncLink"); syncQSet([]); syncShow(); toast("أُوقفت المزامنة"); s.close(); };
}
$("syncBtn").onclick = () => { $("menu").hidden = true; openSyncSettings(); };
$("syncState").onclick = () => { syncErr = ""; syncRun(); };
syncShow();

/* ---------------- boot ---------------- */
DB.all().then(rs => { records = rs || []; refreshMonths(); render(); checkBackup(); syncRun(); }).catch(() => render());
addEventListener("online", () => syncRun());
document.addEventListener("visibilitychange", () => { if (!document.hidden) syncRun(); });
if ("serviceWorker" in navigator) addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
})();
