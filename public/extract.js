/* Qimam Transfers — free, on-device extraction engine.
   Reads an Arabic (Saudi) spoken/typed note and/or the text of a bank document
   and returns {amount, currency, date, reference, party, direction, bank, note, mismatch}. */
(function (root) {
  "use strict";

  /* ---------- normalisation ---------- */
  const AR_DIGITS = "٠١٢٣٤٥٦٧٨٩", FA_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
  function digits(s) {
    return String(s || "")
      .replace(/[٠-٩]/g, d => AR_DIGITS.indexOf(d))
      .replace(/[۰-۹]/g, d => FA_DIGITS.indexOf(d))
      .replace(/٫/g, ".").replace(/[٬،]/g, m => (m === "٬" ? "," : "،"));
  }
  function norm(s) {
    return digits(s)
      .replace(/[ً-ْٰـ]/g, "")   // tashkeel + tatweel
      .replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي")
      .replace(/ؤ/g, "و").replace(/ئ/g, "ي")
      .replace(/[‎‏‪-‮⁦-⁩]/g, "")
      .toLowerCase();
  }
  const rev = s => [...s].reverse().join("");
  function normMap(s) {
    let t = "", map = [];
    const arr = [...String(s || "")]; let pos = 0;
    for (const ch of arr) { const n = norm(ch); for (let k = 0; k < n.length; k++) { t += n[k]; map.push(pos); } pos += ch.length; }
    return { t, map };
  }
  function restore(ns, orig) {
    if (!ns) return ns;
    const { t, map } = normMap(orig); const i = t.indexOf(ns);
    if (i < 0) return ns;
    const a = map[i], b = map[i + ns.length - 1];
    const s = String(orig); let end = b + 1; while (end < s.length && /[\u064B-\u0652\u0670\u0640]/.test(s[end])) end++;
    return s.slice(a, end);
  }

  /* ---------- Arabic number words ---------- */
  const UNITS = {
    "صفر": 0, "واحد": 1, "وحده": 1, "واحده": 1, "اثنين": 2, "اثنان": 2, "اثنتين": 2, "اثنتان": 2, "ثنين": 2, "اتنين": 2,
    "ثلاث": 3, "ثلاثه": 3, "تلات": 3, "تلاته": 3, "اربع": 4, "اربعه": 4, "خمس": 5, "خمسه": 5,
    "ست": 6, "سته": 6, "سبع": 7, "سبعه": 7, "ثمان": 8, "ثماني": 8, "ثمانيه": 8, "ثمن": 8, "تمن": 8, "تمانيه": 8,
    "تسع": 9, "تسعه": 9, "عشر": 10, "عشره": 10
  };
  const TEENS = {
    "احدعش": 11, "احدعشر": 11, "حدعش": 11, "اثنعش": 12, "اثناعشر": 12, "ثنعش": 12, "اطنعش": 12,
    "ثلطعش": 13, "ثلاثطعش": 13, "تلطعش": 13, "اربعطعش": 14, "اربطعش": 14, "خمسطعش": 15, "ستطعش": 16,
    "سبعطعش": 17, "ثمنطعش": 18, "تمنطعش": 18, "تسعطعش": 19
  };
  const TENS = {
    "عشرين": 20, "عشرون": 20, "ثلاثين": 30, "ثلاثون": 30, "تلاتين": 30, "اربعين": 40, "اربعون": 40,
    "خمسين": 50, "خمسون": 50, "ستين": 60, "ستون": 60, "سبعين": 70, "سبعون": 70,
    "ثمانين": 80, "ثمانون": 80, "تمانين": 80, "تسعين": 90, "تسعون": 90
  };
  const HUND_WORDS = ["مئه", "مائه", "ميه", "ميت", "مية"];
  function hundredValue(w) {
    if (HUND_WORDS.includes(w)) return 100;
    if (/^(مئتين|مئتان|ميتين|مائتين|مائتان|متين)$/.test(w)) return 200;
    const m = w.match(/^(ثلاث|تلات|اربع|خمس|ست|سبع|ثمان|ثماني|تمن|تسع)(مئه|مائه|ميه|مية)$/);
    if (m) return UNITS[m[1]] * 100;
    return null;
  }
  // returns {value, kind} or null
  function wordValue(w) {
    if (w in TEENS) return { v: TEENS[w], k: "n" };
    if (w in TENS) return { v: TENS[w], k: "n" };
    if (w in UNITS) return { v: UNITS[w], k: "n" };
    const h = hundredValue(w); if (h != null) return { v: h, k: "n" };
    if (/^(الف|الاف|ألف|آلاف|الوف)$/.test(w)) return { v: 1000, k: "m" };
    if (/^(الفين|الفان)$/.test(w)) return { v: 2000, k: "n" };
    if (/^(مليون|ملايين|ملاين)$/.test(w)) return { v: 1e6, k: "m" };
    if (/^(مليونين)$/.test(w)) return { v: 2e6, k: "n" };
    if (/^(k|ك)$/.test(w)) return { v: 1000, k: "m" };
    if (/^(نص|نصف)$/.test(w)) return { v: 0.5, k: "half" };
    if (/^(ربع)$/.test(w)) return { v: 0.25, k: "half" };
    return null;
  }
  /* Find every number (digits or words) in normalised text.
     Returns [{value, start, end, raw, words:boolean}] */
  function findNumbers(t) {
    const out = [];
    const tokRe = /[0-9][0-9,]*(?:\.[0-9]+)?|[a-zء-ي]+/g;
    const toks = []; let m;
    while ((m = tokRe.exec(t))) toks.push({ s: m[0], i: m.index, e: m.index + m[0].length });
    let i = 0;
    while (i < toks.length) {
      let total = 0, cur = 0, lastScale = 1, used = 0, start = -1, end = -1, hadWord = false, j = i;
      while (j < toks.length) {
        let s = toks[j].s;
        // gap between tokens must be only spaces
        if (used && /[^\s]/.test(t.slice(end, toks[j].i))) break;
        let connector = false;
        if (/^و./.test(s) && !/^[0-9]/.test(s) && !(s in UNITS) && wordValue(s.slice(1))) { s = s.slice(1); connector = true; }
        if (s === "و") { if (used) { j++; continue; } else break; }
        let val = null;
        if (/^[0-9]/.test(s)) {
          if (used && cur && !connector) break;              // "5000 1409" → two numbers
          const clean = s.replace(/,(?=\d{3}\b)/g, "").replace(/,/g, "");
          val = { v: parseFloat(clean), k: "n", d: true };
        } else val = wordValue(s);
        if (!val) break;
        if (!used && val.k !== "n") { if (val.k === "m" && /^(k|ك)$/.test(s)) break; if (val.k === "half") break; }
        if (!used) start = toks[j].i;
        if (val.k === "n") {
          if (cur && !connector && !val.d && val.v < 100 && cur % 100 === 0 && cur >= 100) cur += val.v; // "مية خمسين"
          else if (cur && !connector && !val.d && cur < 10 && val.v === 10) cur += 10;            // "خمس عشر"
          else if (cur && !connector && !val.d) { if (val.v >= 100 && cur < 100) cur *= val.v; else cur += val.v; }
          else cur += val.v;
          if (!val.d) hadWord = true;
        } else if (val.k === "m") {
          total += (cur || 1) * val.v; lastScale = val.v; cur = 0; hadWord = true;
        } else if (val.k === "half") {
          if (!used) break;
          if (cur >= 100) cur += 100 * val.v; else if (cur > 0) cur += val.v; else total += lastScale * val.v;
          hadWord = true;
        }
        used++; end = toks[j].e; j++;
      }
      if (used) {
        const value = total + cur;
        out.push({ value, start, end, raw: t.slice(start, end), words: hadWord });
        i = j;
      } else i++;
    }
    return out;
  }

  /* ---------- dates ---------- */
  const GREG_MONTHS = [
    ["يناير", "كانون الثاني", "jan"], ["فبراير", "شباط", "feb"], ["مارس", "اذار", "mar"], ["ابريل", "نيسان", "apr"],
    ["مايو", "ايار", "may"], ["يونيو", "حزيران", "jun"], ["يوليو", "تموز", "jul"], ["اغسطس", "اب", "aug"],
    ["سبتمبر", "ايلول", "sep"], ["اكتوبر", "تشرين الاول", "oct"], ["نوفمبر", "تشرين الثاني", "nov"], ["ديسمبر", "كانون الاول", "dec"]
  ];
  const HIJRI_MONTHS = ["محرم", "صفر", "ربيع الاول", "ربيع الثاني", "جمادي الاولي", "جمادي الاخره", "رجب", "شعبان", "رمضان", "شوال", "ذو القعده", "ذو الحجه"];
  const pad = n => String(n).padStart(2, "0");
  const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  function riyadhToday(now) {
    const d = new Date((now || Date.now()) + 3 * 3600e3);
    return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  }
  function validYMD(y, m, d) {
    if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
    const dt = new Date(y, m - 1, d);
    return dt.getMonth() === m - 1 ? dt : null;
  }
  let hijriFmt = null;
  function hijriToGreg(hy, hm, hd) {
    try {
      hijriFmt = hijriFmt || new Intl.DateTimeFormat("en-u-ca-islamic-umalqura-nu-latn", { year: "numeric", month: "numeric", day: "numeric", timeZone: "UTC" });
      const base = Date.UTC(2024, 6, 7); // ≈ 1 Muharram 1446
      const approx = base + ((hy - 1446) * 354.367 + (hm - 1) * 29.53 + (hd - 1)) * 864e5;
      for (let off = -20; off <= 20; off++) {
        const t = approx + off * 864e5;
        const p = {}; for (const x of hijriFmt.formatToParts(new Date(t))) p[x.type] = x.value;
        if (+p.year === hy && +p.month === hm && +p.day === hd) { const g = new Date(t); return new Date(g.getUTCFullYear(), g.getUTCMonth(), g.getUTCDate()); }
      }
    } catch (e) {}
    return null;
  }
  function fixYear(y, today) {
    y = +y; if (y < 100) y += y > 50 ? 1900 : 2000;
    return y;
  }
  /* returns [{date: Date, index, strength}] */
  function findDates(t, now) {
    const today = riyadhToday(now), out = [];
    const add = (d, i, s) => { if (d) out.push({ date: d, index: i, strength: s }); };
    let m;
    // yyyy-mm-dd / yyyy/mm/dd
    const r1 = /\b(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})\b/g;
    while ((m = r1.exec(t))) { const y = +m[1]; add(y >= 1300 && y < 1600 ? hijriToGreg(y, +m[2], +m[3]) : validYMD(y, +m[2], +m[3]), m.index, 3); }
    // dd-mm-yyyy / dd/mm/yy
    const r2 = /\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})\b/g;
    while ((m = r2.exec(t))) {
      if (/\d[\/\-.]$/.test(t.slice(0, m.index))) continue;
      const y = fixYear(m[3], today);
      add(y >= 1300 && y < 1600 ? hijriToGreg(y, +m[2], +m[1]) : (validYMD(y, +m[2], +m[1]) || validYMD(y, +m[1], +m[2])), m.index, 3);
    }
    // "13 اكتوبر 2026" / "13 oct 2026" / "اكتوبر 13"
    GREG_MONTHS.forEach((names, mi) => names.forEach(nm => {
      const re = new RegExp(`(\\d{1,2})\\s*(?:من\\s*)?(?:شهر\\s*)?${nm}[a-z]*\\.?,?\\s*(\\d{4})?`, "g");
      while ((m = re.exec(t))) {
        let y = m[2] ? +m[2] : today.getFullYear();
        let d = validYMD(y, mi + 1, +m[1]);
        if (d && !m[2] && d > today) d = validYMD(y - 1, mi + 1, +m[1]);
        add(d, m.index, 2);
      }
      const re2 = new RegExp(`\\b${nm}[a-z]*\\.?\\s+(\\d{1,2}),?\\s+(\\d{4})`, "g");
      while ((m = re2.exec(t))) add(validYMD(+m[2], mi + 1, +m[1]), m.index, 2);
    }));
    HIJRI_MONTHS.forEach((nm, mi) => {
      const re = new RegExp(`(\\d{1,2})\\s*(?:من\\s*)?(?:شهر\\s*)?${nm}\\s*(\\d{4})?`, "g");
      while ((m = re.exec(t))) { const hy = m[2] ? +m[2] : 1448; add(hijriToGreg(hy, mi + 1, +m[1]), m.index, 2); }
    });
    // relative
    const rel = (re, days) => { const mm = re.exec(t); if (mm) { const d = new Date(today); d.setDate(d.getDate() - days); add(d, mm.index, 1); } };
    rel(/(قبل\s*امس|اول\s*امس|قبل\s*البارح)/, 2);
    if (!/(قبل\s*امس|اول\s*امس|قبل\s*البارح)/.test(t)) rel(/(^|\s)(امس|امبارح|البارح|البارحه|yesterday)(\s|$|[.,،])/, 1);
    rel(/(^|\s)(اليوم|الحين|today)(\s|$|[.,،])/, 0);
    m = /قبل\s+(\d+|يومين|ثلاث|تلات|اربع|خمس|ست|سبع)\s*(ايام|يوم)?/.exec(t);
    if (m && !/امس/.test(m[0])) {
      const map = { "يومين": 2, "ثلاث": 3, "تلات": 3, "اربع": 4, "خمس": 5, "ست": 6, "سبع": 7 };
      const n = /^\d+$/.test(m[1]) ? +m[1] : map[m[1]];
      if (n && n < 60) { const d = new Date(today); d.setDate(d.getDate() - n); add(d, m.index, 1); }
    }
    const WD = { "الاحد": 0, "الاثنين": 1, "الثلاثاء": 2, "الثلاثا": 2, "الاربعاء": 3, "الاربعا": 3, "الخميس": 4, "الجمعه": 5, "السبت": 6 };
    m = /(?:يوم\s+)(الاحد|الاثنين|الثلاثاء|الثلاثا|الاربعاء|الاربعا|الخميس|الجمعه|السبت)/.exec(t);
    if (m) { const d = new Date(today); let diff = (d.getDay() - WD[m[1]] + 7) % 7; if (diff === 0) diff = 7; if (/(اليوم)/.test(t)) diff = diff; d.setDate(d.getDate() - diff); add(d, m.index, 1); }
    return out;
  }

  /* ---------- dictionaries ---------- */
  const BANKS = [
    ["مصرف الراجحي", /راجحي|al ?rajhi|alrajhi/],
    ["البنك الأهلي السعودي", /الاهلي|snb|saudi national bank|alahli|ncb/],
    ["بنك الرياض", /بنك الرياض|riyad ?bank/],
    ["البنك السعودي الأول", /ساب|السعودي الاول|\bsab\b|sabb/],
    ["بنك البلاد", /البلاد|bank ?albilad|albilad/],
    ["مصرف الإنماء", /الانماء|alinma/],
    ["بنك الجزيرة", /الجزيره|bank ?aljazira|aljazira/],
    ["البنك العربي الوطني", /العربي الوطني|\banb\b|arab national/],
    ["البنك السعودي للاستثمار", /للاستثمار|\bsaib\b/],
    ["البنك السعودي الفرنسي", /الفرنسي|fransi|\bbsf\b/],
    ["بنك الخليج الدولي", /الخليج الدولي|\bgib\b|meem/],
    ["STC Bank", /stc ?bank|اس تي سي|stc pay/],
    ["D360", /d360|دي ?360/]
  ];
  const CURRENCIES = [["SAR", /ريال|رس\b|ر\.س|sar\b|ريالات/], ["USD", /دولار|usd|\$/], ["EUR", /يورو|eur|€/], ["AED", /درهم|aed/], ["YER", /ريال يمني|yer/]];
  const OUT_RE = /(حولت|حوّلت|دفعت|سددت|ارسلت|رسلت|عطيت|اعطيت|صرفت|شريت|اشتريت|حولنا|دفعنا|سددنا|سداد|تحويل الي|تحويل صادر|حواله صادره|outgoing|debit|transfer to|sent)/;
  const IN_RE = /(استلام|تم استلام|استلمنا|من قبل|من طرف|حول لنا|حولو لنا|حولوا لنا|دفع لنا|سدد لنا|الي حسابي|لحسابي|في حسابي|الي حسابنا|لحسابنا|نزل في حسابي|نزل لي|استلمت|وصلني|وصلتني|جاني|جتني|حول لي|حولي لي|حولو لي|حولوا لي|دفع لي|دفعو لي|استلمنا|وصلنا|تحويل وارد|حواله وارده|ايداع|incoming|credit|received|deposit)/;
  const FILLERS = /(^|\s)(يعني|اه+|ام+|امم+|ااا+|اوكي|طيب|uh+|um+|hmm+|eh+)(?=\s|$|[.,،])/gi;

  /* ---------- helpers ---------- */
  function lines(text) { return digits(text).split(/\r?\n/).map(l => l.trim()).filter(Boolean); }
  function labelHit(nl, labels) {
    for (const lb of labels) { if (nl.includes(lb)) return lb; const r = rev(lb); if (lb.length > 3 && nl.includes(r)) return r; }
    return null;
  }
  /* For documents: value on the same line as a label (either side), or on the next line. */
  function labelValues(text, labels, pick) {
    const ls = lines(text), res = [];
    for (let i = 0; i < ls.length; i++) {
      const nl = norm(ls[i]); const hit = labelHit(nl, labels);
      if (!hit) continue;
      const rest = nl.replace(hit, " ").replace(/[:：\-–|]/g, " ").trim();
      let v = pick(rest, ls[i]);
      if (v == null && i + 1 < ls.length) v = pick(norm(ls[i + 1]).replace(/[:：]/g, " ").trim(), ls[i + 1]);
      if (v == null && i > 0) v = pick(norm(ls[i - 1]).replace(/[:：]/g, " ").trim(), ls[i - 1]);
      if (v != null) res.push(v);
    }
    return res;
  }
  function currencyIn(t) { for (const [c, re] of CURRENCIES) if (re.test(t)) return c; return null; }
  function bankIn(t) { if (!t) return null; for (const [n, re] of BANKS) if (re.test(t)) return n; return null; }
  function cleanName(s) {
    return String(s || "").replace(/[:：|•]/g, " ").replace(/\s+/g, " ").trim()
      .replace(/^(الاستاذ|الأستاذ|السيد|الاخ|الأخ|ا\/|أ\/)\s+/, "").slice(0, 60) || null;
  }

  /* ---------- amount ---------- */
  function amountFromText(t, isDoc) {
    const nums = findNumbers(t);
    let best = null, bestScore = -1e9;
    for (const n of nums) {
      if (!(n.value > 0)) continue;
      const before = t.slice(Math.max(0, n.start - 25), n.start), after = t.slice(n.end, n.end + 14);
      let s = 0;
      if (/^\s*(ريال|رس\b|ر\.س|sar|ريالات|دولار|usd|درهم|\$|ك\b|k\b)/.test(after)) s += 6;
      if (/(sar|ر\.س|ريال|\$)\s*$/.test(before)) s += 5;
      if (/(مبلغ|بمبلغ|المبلغ|قيمه|بقيمه|amount|total|الاجمالي)\s*[:：]?\s*(sar|ر\.س|ريال)?\s*$/.test(before)) s += 6;
      if (/(مرجع|رقم|ref|iban|ايبان|حساب|account|جوال|هاتف|سجل|هويه|no\.?|#)\s*[:：#]?\s*$/.test(before)) s -= 10;
      if (/^\s*[\/\-.]\s*\d/.test(after) || /\d\s*[\/\-.]\s*$/.test(before)) s -= 10; // part of date
      if (/^\s*(يوم|ايام|ساعه|سنه|شهر|:)/.test(after)) s -= 6;
      if (/(الساعه|time)\s*$/.test(before)) s -= 6;
      if (!n.words && /^\d{8,}$/.test(n.raw.replace(/[,.]/g, ""))) s -= 8;   // long ids
      if (n.value >= 1900 && n.value <= 2100 && !n.words && !/[,.]/.test(n.raw)) s -= 3; // years
      if (n.value >= 1400 && n.value <= 1500 && !n.words && !/[,.]/.test(n.raw)) s -= 2;
      if (/\.\d{2}$/.test(n.raw)) s += 2;
      if (n.words) s += 1;
      if (isDoc && s <= 0) s -= 2;
      if (s > bestScore) { bestScore = s; best = n; }
    }
    if (!best) return null;
    if (isDoc && bestScore < 2) return null;
    if (!isDoc && bestScore < -3) return null;
    return Math.round(best.value * 100) / 100;
  }

  /* ---------- reference ---------- */
  const REF_LABELS = ["الرقم المرجعي", "رقم المرجع", "المرجع", "مرجع", "رقم العمليه", "رقم الحواله", "رقم التحويل", "رقم الطلب", "رقم الايصال",
    "reference number", "reference no", "reference", "ref no", "ref.", "ref:", "transaction id", "transaction no", "trx", "rrn"];
  function pickRef(rest) {
    const toks = rest.split(/\s+/).filter(x => /\d/.test(x) && /^[a-z0-9\-\/]{4,40}$/i.test(x) && !/^sa\d{20,}/i.test(x));
    // dates shouldn't count
    const c = toks.filter(x => !/^\d{1,4}[\/\-.]\d{1,2}[\/\-.]\d{1,4}$/.test(x));
    if (!c.length) return null;
    c.sort((a, b) => b.length - a.length);
    return c[0].toUpperCase();
  }
  function refFromVoice(t) {
    const m = /(?:المرجع|مرجع|رقم العمليه|رقم الحواله|رقم التحويل|ref(?:erence)?)\s*(?:رقم|هو|حقها|حقه)?\s*[:：]?\s*([a-z]{0,4}[0-9][0-9\s\-]{2,40})/i.exec(t);
    if (!m) return null;
    const v = m[1].replace(/[\s\-]+/g, "").toUpperCase();
    return v.length >= 4 ? v : null;
  }

  /* ---------- party ---------- */
  const PARTY_STOP = /^(مبلغ|بمبلغ|ريال|ريالات|رس|بخصوص|عن|مقابل|عشان|علشان|لاجل|حق|ايجار|اجار|فاتوره|راتب|رواتب|رسوم|قسط|دفعه|سلفه|مصاريف|قيمه|اليوم|امس|امبارح|البارح|المرجع|والمرجع|مرجع|رقم|في|على|علي|عبر|من|بتاريخ|تاريخ|شهر|يوم|وذلك|و|اللي|الي|كاش|نقدا|تحويل|حواله|بنك|مصرف|حساب|sar|حول|حولت|حوّل|دفع|ارسل|سدد|قام|بتحويل|بتحويلها|بتحويله|وهو|وهي|عباره|الذي|التي|تم)$/;
  function partyFromVoice(t, dir) {
    // work on a token list of the normalised text
    const toks = []; const re = /\S+/g; let m;
    while ((m = re.exec(t))) toks.push({ s: m[0].replace(/[.,،؟!]+$/, ""), raw: m[0], i: m.index });
    let startTok = -1, cutPrefix = 0;
    if (dir === "in") {
      for (let k = 0; k < toks.length; k++) if (/^(من|عند)$/.test(toks[k].s) && k + 1 < toks.length) {
        if (/^(حسابي|حسابنا|بنك|مصرف)$/.test(toks[k + 1].s)) continue;
        startTok = k + 1; if (/^(قبل|طرف)$/.test(toks[startTok].s) && startTok + 1 < toks.length) startTok++;
        break;
      }
      if (startTok < 0) {   // "محمد العتيبي حول لي ..." → name before the verb
        for (let k = 1; k < toks.length; k++) {
          if (/^(حول|حوّل|دفع|ارسل|سدد|عطاني|حولي|حولو|حولوا|دفعو)$/.test(toks[k].s) && (/^(لي|لنا)$/.test(toks[k + 1]?.s || "") || /^(لي|لنا)/.test(toks[k].s))) {
            let a = k - 1; const stopB = /^(اليوم|امس|امبارح|و|تم|قد|لقد|يعني|طيب|اه|\d.*)$/;
            if (stopB.test(toks[a].s)) break;
            while (a - 1 >= 0 && k - a < 4 && !stopB.test(toks[a - 1].s) && !PARTY_STOP.test(toks[a - 1].s)) a--;
            return { start: toks[a].i, end: toks[k - 1].i + toks[k - 1].s.length, addA: false };
          }
        }
      }
    } else {
      for (let k = 0; k < toks.length; k++) {
        const w = toks[k].s;
        if (/^(الي|حق|للاخ|للاستاذ)$/.test(w) && k + 1 < toks.length) { startTok = k + 1; break; }
        if (/^لل./.test(w)) { startTok = k; cutPrefix = 1; break; }       // للكهربا → الكهربا
        if (/^ل[^ا\s]./.test(w) || /^لا[^\s]{2,}/.test(w) && !/^(لان|لازم|لاجل|لاني)$/.test(w)) { startTok = k; cutPrefix = 1; break; }
      }
    }
    if (startTok < 0) return null;
    const parts = [];
    for (let k = startTok; k < toks.length && parts.length < (dir === "in" ? 6 : 4); k++) {
      let w = toks[k].s; let ofs = 0;
      if (k === startTok && cutPrefix) { w = w.slice(1); ofs = 1; if (w.startsWith("ل")) { w = "ا" + w; } }
      if (!w) break;
      const bare = w.replace(/^و(?=..)/, "");
      if (k > startTok && (PARTY_STOP.test(w) || PARTY_STOP.test(bare))) break;
      if (/\d/.test(w) || wordValue(w) || wordValue(bare)) break;
      if (k === startTok && PARTY_STOP.test(w)) return null;
      parts.push({ w, i: toks[k].i + ofs, e: toks[k].i + toks[k].s.length });
      if (/[.,،؟!]$/.test(toks[k].raw)) break;
    }
    if (!parts.length) return null;
    const first = parts[0], last = parts[parts.length - 1];
    const addA = cutPrefix && t[first.i] === "ل";               // "للكهربا" → "الكهربا"
    return last.e - first.i >= 2 ? { start: first.i, end: last.e, addA } : null;
  }
  const PARTY_OUT_LABELS = ["اسم المستفيد", "المستفيد", "المحول اليه", "المحول له", "beneficiary name", "beneficiary", "recipient", "to:", "payee", "اسم الجهه"];
  const PARTY_IN_LABELS = ["اسم المحول", "المرسل", "المحول من", "sender", "from:", "remitter", "ordering"];
  function pickName(rest) {
    const s = rest.replace(/\b(sa\d{10,}|\d{5,})\b/gi, " ").replace(/[0-9]/g, " ").replace(/\s+/g, " ").trim();
    if (!s || s.length < 3) return null;
    if (/^(اسم|الاسم|name|المستفيد)$/.test(s)) return null;
    return s;
  }

  /* ---------- note cleaning ---------- */
  function cleanNote(raw) {
    let s = digits(raw || "").replace(FILLERS, " ").replace(/\s+([.,،؟!])/g, "$1").replace(/\s{2,}/g, " ").trim();
    // collapse immediate word repetitions ("حولت حولت")
    s = s.replace(/(^|\s)(\S+)(\s+\2)+(?=\s|$)/g, "$1$2");
    if (s && !/[.!؟?]$/.test(s)) s += ".";
    return s;
  }

  /* ---------- main ---------- */
  function extract(voiceRaw, docRaw, opts) {
    opts = opts || {};
    const now = opts.now || Date.now();
    const v = norm(voiceRaw || ""), dRaw = docRaw || "", d = norm(dRaw);
    const hasDoc = d.replace(/\s/g, "").length > 15;
    const r = { note: cleanNote(voiceRaw), amount: null, currency: "SAR", date: null, reference: null, party: null, direction: "out", bank: null, mismatch: null, source: {} };

    // direction
    const inV = IN_RE.test(v), outV = OUT_RE.test(v);
    const strongIn = /(تم استلام|استلام|استلمت|استلمنا|الي حسابي|لحسابي|الي حسابنا|لحسابنا|حول لي|حول لنا|من قبل|من طرف|وصلني|وصلنا)/.test(v);
    const strongOut = /(^|\s)(حولت|دفعت|سددت|ارسلت|عطيت|اعطيت|حولنا|دفعنا|سددنا)(\s|$)/.test(v) && !/(حولت|دفعت)\s+(لي|لنا)/.test(v);
    if ((inV && !outV) || (strongIn && !strongOut)) r.direction = "in";
    else if (!v && hasDoc && IN_RE.test(d) && !OUT_RE.test(d)) r.direction = "in";

    // voice
    const vAmount = v ? amountFromText(v, false) : null;
    const vDates = v ? findDates(v, now) : [];
    const vDate = vDates.sort((a, b) => b.strength - a.strength)[0]?.date || null;
    const vRef = v ? refFromVoice(v) : null;
    const origSlice = p => {
      if (!p) return null;
      const { map } = normMap(voiceRaw); const o = String(voiceRaw);
      let end = (map[p.end - 1] ?? o.length - 1) + 1; while (end < o.length && /[\u064B-\u0652\u0670\u0640]/.test(o[end])) end++;
      return (p.addA ? "ا" : "") + o.slice(map[p.start], end);
    };
    let vParty = null, vSender = null, vBenef = null;
    if (v) {
      if (r.direction === "in") { vSender = origSlice(partyFromVoice(v, "in")); vBenef = origSlice(partyFromVoice(v, "out")); vParty = vSender; }
      else { vBenef = origSlice(partyFromVoice(v, "out")); vParty = vBenef; }
    }

    // document
    let dAmount = null, dDate = null, dRef = null, dParty = null;
    if (hasDoc) {
      const amtLabels = ["مبلغ التحويل", "المبلغ المحول", "المبلغ", "مبلغ", "القيمه", "الاجمالي", "transfer amount", "amount", "total"];
      const vals = labelValues(dRaw, amtLabels, (rest) => amountFromText(rest.replace(/(sar|ر\.س|ريال)/g, " ريال "), false));
      dAmount = vals.find(x => x != null && x > 0) ?? amountFromText(d, true);
      const dateVals = labelValues(dRaw, ["تاريخ العمليه", "تاريخ التحويل", "تاريخ التنفيذ", "التاريخ", "transaction date", "value date", "date"], (rest) => findDates(rest, now)[0]?.date || null);
      dDate = dateVals[0] || findDates(d, now).filter(x => x.strength >= 2).sort((a, b) => a.index - b.index)[0]?.date || null;
      dRef = labelValues(dRaw, REF_LABELS, pickRef)[0] || null;
      dParty = labelValues(dRaw, r.direction === "in" ? PARTY_IN_LABELS : PARTY_OUT_LABELS, pickName)[0] || null;
      if (dParty) dParty = cleanName(restore(String(dParty), dRaw));
      if (!r.note || r.note === ".") {
        r.note = (r.direction === "in" ? "تحويل وارد" : "تحويل صادر") + (dParty ? " إلى " + dParty : "") + ".";
        if (r.direction === "in" && dParty) r.note = "تحويل وارد من " + dParty + ".";
      }
      const isTransferDoc = /(تحويل|حواله|ايصال|اشعار|transfer|payment|receipt|سداد|عمليه)/.test(d);
      if (!dAmount && !isTransferDoc) r.mismatch = "المستند لا يبدو إشعار تحويل، ولم يظهر فيه مبلغ.";
      else if (!dAmount) r.mismatch = "لم أجد المبلغ في المستند.";
    }

    r.amount = dAmount ?? vAmount;
    const date = dDate || vDate || riyadhToday(now);
    r.date = iso(date);
    r.reference = dRef || vRef;
    r.party = cleanName(dParty || vParty);
    r.sender = r.direction === "in" ? cleanName(dParty || vSender) : null;
    r.beneficiary = r.direction === "in" ? cleanName(vBenef) : cleanName(dParty || vBenef);
    r.currency = currencyIn(hasDoc ? d : v) || currencyIn(v) || "SAR";
    r.bank = bankIn(d) || bankIn(v);
    r.source = { amount: dAmount != null ? "doc" : vAmount != null ? "voice" : null, date: dDate ? "doc" : vDate ? "voice" : "today" };

    // compare voice vs doc
    const notes = r.mismatch ? [r.mismatch] : [];
    if (dAmount != null && vAmount != null && Math.abs(dAmount - vAmount) > 0.009)
      notes.push(`المبلغ في كلامك ${vAmount} وفي المستند ${dAmount}.`);
    if (dDate && vDate && iso(dDate) !== iso(vDate))
      notes.push(`التاريخ في كلامك ${iso(vDate)} وفي المستند ${iso(dDate)}.`);
    if (dRef && vRef && dRef !== vRef) notes.push(`المرجع في كلامك ${vRef} وفي المستند ${dRef}.`);
    r.mismatch = notes.length ? notes.join(" ") : null;
    return r;
  }

  const api = { extract, findNumbers, findDates, norm, digits, hijriToGreg, cleanNote };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.QExtract = api;
})(typeof window !== "undefined" ? window : globalThis);
