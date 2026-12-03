(() => {
"use strict";
const $ = id => document.getElementById(id);
const ls = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} }
};
const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
const SVGNS = "http://www.w3.org/2000/svg";
const sv = (t, attrs) => { const e = document.createElementNS(SVGNS, t); for (const k in attrs || {}) e.setAttribute(k, attrs[k]); return e; };
const fmt = n => (Number(n) || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
const fmtK = n => { const a = Math.abs(n); return a >= 1e6 ? (n / 1e6).toFixed(a >= 1e7 ? 0 : 1) + "M" : a >= 1e3 ? (n / 1e3).toFixed(a >= 1e4 ? 0 : 1) + "K" : fmt(n); };
function toast(m, ms) { const t = el("div", "toast", m); document.body.append(t); setTimeout(() => t.remove(), ms || 2500); }

const ACCOUNTS = [
  { id: "rajhi_co_old", name: "الراجحي – الشركة (القديم)", short: "راجحي قديم" },
  { id: "rajhi_co_new", name: "الراجحي – الشركة (الجديد)", short: "راجحي جديد" },
  { id: "rajhi_personal", name: "الراجحي – شخصي", short: "راجحي شخصي" },
  { id: "ahli_personal", name: "الأهلي – شخصي", short: "أهلي شخصي" },
  { id: "cash_khaled", name: "صندوق خالد", short: "صندوق خالد" }
];
const accName = id => ACCOUNTS.find(a => a.id === id)?.name || "";
const accShort = id => ACCOUNTS.find(a => a.id === id)?.short || "";
const TYPES = { in: "وارد", out: "صادر", transfer: "تحويل" };
const MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const monthLabel = ym => { const [y, m] = ym.split("-"); return `${MONTHS[+m - 1] || m} ${y}`; };
const monthShort = ym => { const [y, m] = ym.split("-"); return `${MONTHS[+m - 1] || m}`; };

/* ---------- theme ---------- */
const th = ls.get("theme"); if (th) document.documentElement.dataset.theme = th;
$("themeBtn").onclick = () => {
  const cur = document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  const nx = cur === "dark" ? "light" : "dark"; document.documentElement.dataset.theme = nx; ls.set("theme", nx); draw();
};

/* ---------- link / setup ---------- */
const link = () => ls.get("syncLink", "").trim();
function parts(l) { try { const u = new URL(l); const key = u.searchParams.get("key"); return key ? { u, key } : null; } catch { return null; } }
function showSetup(msg) {
  $("setup").hidden = false; $("app").hidden = true; $("loading").hidden = true;
  $("linkIn").value = link(); $("setupMsg").textContent = msg || ""; $("setupMsg").className = "status" + (msg ? " err" : "");
}
$("copyCode").onclick = async () => {
  try {
    const code = await (await fetch("apps-script/Code.gs", { cache: "no-store" })).text();
    await navigator.clipboard.writeText(code); $("copyCode").textContent = "تم النسخ ✓";
  } catch { window.open("apps-script/Code.gs", "_blank"); }
};
$("connectBtn").onclick = async () => {
  const v = $("linkIn").value.trim().replace(/\s+/g, "");
  if (!parts(v)) { $("setupMsg").textContent = "الرابط غير صحيح. انسخ رابط المزامنة كاملًا (فيه ?key=)."; $("setupMsg").className = "status err"; return; }
  ls.set("syncLink", v); $("setupMsg").className = "status"; $("setupMsg").textContent = "جارٍ الاتصال…";
  const ok = await load(); if (ok) { $("setup").hidden = true; }
};
$("linkBtn").onclick = () => showSetup();

/* ---------- data ---------- */
let all = [], sheetUrl = "", loadedAt = 0;
async function load(silent) {
  const p = parts(link()); if (!p) { showSetup(); return false; }
  if (!silent) { $("loading").hidden = !$("app").hidden ? true : false; }
  $("refreshBtn").classList.add("spin");
  try {
    const u = new URL(p.u); u.searchParams.set("action", "list"); u.searchParams.set("t", Date.now());
    const res = await fetch(u.toString());
    const j = await res.json();
    if (!j.ok) throw new Error(j.error || "failed");
    all = (j.records || []).map(norm); sheetUrl = j.sheetUrl || ""; loadedAt = Date.now();
    $("sheetBtn").hidden = !sheetUrl;
    $("setup").hidden = true; $("app").hidden = false; $("loading").hidden = true;
    fillSelects(); draw(); stamp();
    return true;
  } catch (e) {
    console.error(e);
    if (!all.length) showSetup(e.message === "auth" ? "المفتاح في الرابط غير صحيح." : "تعذّر الاتصال بالرابط. تأكد من النشر بخيار (أي شخص) ومن نسخ الرابط كاملًا.");
    else toast("تعذّر التحديث");
    return false;
  } finally { $("refreshBtn").classList.remove("spin"); }
}
function stamp() {
  if (!loadedAt) return;
  const d = new Date(loadedAt);
  $("updated").textContent = `${all.length} عملية · آخر تحديث ${d.toLocaleTimeString("ar-SA-u-nu-latn", { hour: "2-digit", minute: "2-digit" })}`;
}
function norm(r) {
  const t = TYPES[r.direction] ? r.direction : "out";
  const counter = r.counterparty || (t === "in" ? r.sender : r.beneficiary) || r.party || "";
  const from = t === "in" ? counter : accName(r.from_account);
  const to = t === "out" ? counter : accName(r.to_account);
  const files = Object.entries(r.drive?.files || {}).map(([key, f]) => ({ key, ...f }));
  return { ...r, type: t, counter, from: from || "", to: to || "", fromShort: t === "in" ? counter : accShort(r.from_account), toShort: t === "out" ? counter : accShort(r.to_account),
    amount: Number(r.amount) || 0, cc: r.cost_center || "", month: (r.date || "").slice(0, 7), files };
}
$("refreshBtn").onclick = () => load(true);
$("sheetBtn").onclick = () => sheetUrl && window.open(sheetUrl, "_blank");
setInterval(() => { if (!document.hidden && link() && !$("app").hidden) load(true); }, 120000);
setInterval(stamp, 30000);

/* ---------- filters ---------- */
const st = { period: ls.get("dPeriod", "year"), from: "", to: "", type: "", acc: "", cc: "", q: "", group: ls.get("dGroup", "month"), sort: { k: "date", dir: -1 }, limit: 200, closed: new Set() };
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
function periodRange(p) {
  const n = new Date(), y = n.getFullYear(), m = n.getMonth();
  if (p === "month") return [iso(new Date(y, m, 1)), iso(new Date(y, m + 1, 0))];
  if (p === "prev") return [iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))];
  if (p === "q") return [iso(new Date(y, m - 2, 1)), iso(new Date(y, m + 1, 0))];
  if (p === "year") return [iso(new Date(y, 0, 1)), iso(new Date(y, 11, 31))];
  return ["", ""];
}
function setPeriod(p) {
  st.period = p; ls.set("dPeriod", p);
  [st.from, st.to] = periodRange(p); $("dFrom").value = st.from; $("dTo").value = st.to;
  for (const b of $("periodSeg").children) b.setAttribute("aria-pressed", String(b.dataset.p === p));
}
$("periodSeg").onclick = e => { const b = e.target.closest("button"); if (!b) return; setPeriod(b.dataset.p); draw(); };
for (const id of ["dFrom", "dTo"]) $(id).onchange = () => {
  st.from = $("dFrom").value; st.to = $("dTo").value; st.period = "custom";
  for (const b of $("periodSeg").children) b.setAttribute("aria-pressed", "false"); draw();
};
$("typeSeg").onclick = e => { const b = e.target.closest("button"); if (!b) return; st.type = b.dataset.t; syncSeg(); draw(); };
function syncSeg() { for (const b of $("typeSeg").children) b.setAttribute("aria-pressed", String(b.dataset.t === st.type)); }
$("accSel").onchange = () => { st.acc = $("accSel").value; draw(); };
$("ccSel").onchange = () => { st.cc = $("ccSel").value; draw(); };
let qt; $("q").oninput = () => { clearTimeout(qt); qt = setTimeout(() => { st.q = $("q").value.trim().toLowerCase(); draw(); }, 200); };
$("groupSel").onchange = () => { st.group = $("groupSel").value; ls.set("dGroup", st.group); st.closed.clear(); drawTable(); };
$("resetBtn").onclick = () => { st.type = ""; st.acc = ""; st.cc = ""; st.q = ""; $("q").value = ""; $("accSel").value = ""; $("ccSel").value = ""; syncSeg(); setPeriod("all"); draw(); };
function fillSelects() {
  const a = $("accSel"), c = $("ccSel"), av = a.value, cv = c.value;
  a.replaceChildren(new Option("كل الحسابات", "")); for (const x of ACCOUNTS) a.append(new Option(x.name, x.id)); a.value = av;
  const ccs = [...new Set(["الرياض", "المكلا", ...all.map(r => r.cc).filter(Boolean)])];
  c.replaceChildren(new Option("كل مراكز التكلفة", "")); for (const x of ccs) c.append(new Option(x, x)); c.append(new Option("بدون مركز", "__none")); c.value = cv;
}
function match(r, opts) {
  const o = opts || {};
  if (!o.ignoreDate) { if (st.from && r.date < st.from) return false; if (st.to && r.date > st.to) return false; }
  if (!o.ignoreType && st.type && r.type !== st.type) return false;
  if (st.acc && r.from_account !== st.acc && r.to_account !== st.acc) return false;
  if (st.cc === "__none" ? r.cc : st.cc && r.cc !== st.cc) return false;
  if (st.q && ![r.counter, r.from, r.to, r.reference, r.note, r.bayan, r.raw, r.cc, String(r.amount)].some(v => String(v || "").toLowerCase().includes(st.q))) return false;
  return true;
}

/* ---------- KPIs ---------- */
function sums(rows) {
  const s = { in: 0, out: 0, transfer: 0, n: rows.length };
  for (const r of rows) s[r.type] += r.amount;
  return s;
}
function prevRange() {
  if (!st.from || !st.to) return null;
  const a = new Date(st.from), b = new Date(st.to), days = Math.round((b - a) / 864e5) + 1;
  if (st.period === "month" || st.period === "prev") { const pa = new Date(a.getFullYear(), a.getMonth() - 1, 1), pb = new Date(a.getFullYear(), a.getMonth(), 0); return [iso(pa), iso(pb)]; }
  if (st.period === "year") return [iso(new Date(a.getFullYear() - 1, 0, 1)), iso(new Date(a.getFullYear() - 1, 11, 31))];
  const pb = new Date(a); pb.setDate(pb.getDate() - 1); const pa = new Date(pb); pa.setDate(pa.getDate() - days + 1);
  return [iso(pa), iso(pb)];
}
function drawKpis(rows) {
  const s = sums(rows), box = $("kpis"); box.replaceChildren();
  const pr = prevRange(); let ps = null;
  if (pr) ps = sums(all.filter(r => match(r, { ignoreDate: true }) && r.date >= pr[0] && r.date <= pr[1]));
  const delta = (cur, prev) => {
    if (!ps) return ""; if (!prev) return cur ? "جديد مقارنة بالفترة السابقة" : "";
    const d = (cur - prev) / prev * 100; return `${d >= 0 ? "▲" : "▼"} ${Math.abs(d).toFixed(0)}% عن الفترة السابقة`;
  };
  const tile = (label, val, color, d, hero, unit) => {
    const k = el("div", "kpi" + (hero ? " hero" : "")); const sm = el("small");
    if (color) { const i = el("i"); i.style.background = color; sm.append(i); } sm.append(label);
    const b = el("b", "num", fmt(val)); if (unit) b.append(el("span", null, unit));
    k.append(sm, b); if (d) k.append(el("div", "delta", d)); box.append(k);
  };
  tile("الوارد", s.in, "var(--c-in)", delta(s.in, ps?.in), false, "ر.س");
  tile("الصادر", s.out, "var(--c-out)", delta(s.out, ps?.out), false, "ر.س");
  tile("الصافي (وارد − صادر)", s.in - s.out, null, ps ? `الفترة السابقة: ${fmt(ps.in - ps.out)}` : "", true, "ر.س");
  tile("تحويلات بين الحسابات", s.transfer, "var(--c-tr)", "", false, "ر.س");
  tile("عدد العمليات", s.n, null, ps ? `الفترة السابقة: ${ps.n}` : "", false);
}

/* ---------- charts (hand-drawn SVG, one scale per chart) ---------- */
const tip = $("tip");
function showTip(e, html) { tip.replaceChildren(...html); tip.hidden = false; moveTip(e); }
function moveTip(e) { const x = e.clientX, y = e.clientY, w = tip.offsetWidth, h = tip.offsetHeight; tip.style.left = Math.min(innerWidth - w - 8, Math.max(8, x - w / 2)) + "px"; tip.style.top = (y - h - 14 < 8 ? y + 16 : y - h - 14) + "px"; }
const hideTip = () => { tip.hidden = true; };
function tipRows(title, rows) {
  const out = [el("b", null, title)];
  for (const [label, val, color] of rows) { const r = el("div", "r"); const a = el("span"); if (color) { const i = el("i"); i.style.background = color; a.append(i); } a.append(label); r.append(a, el("span", "num", val)); out.push(r); }
  return out;
}
function niceMax(v) { if (v <= 0) return 1; const p = Math.pow(10, Math.floor(Math.log10(v))); const n = v / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p; }
const cssv = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

function chartMonthly(rows) {
  const box = $("chMonthly").querySelector(".plot"); box.replaceChildren();
  const by = new Map();
  for (const r of rows) { if (r.type === "transfer" || !r.month) continue; const m = by.get(r.month) || { in: 0, out: 0 }; m[r.type] += r.amount; by.set(r.month, m); }
  let months = [...by.keys()].sort();
  if (!months.length) { box.append(el("div", "empty", "لا توجد بيانات في هذه الفترة")); return; }
  // fill gaps, keep last 18 months
  const fill = []; let [y, m] = months[0].split("-").map(Number); const [ly, lm] = months[months.length - 1].split("-").map(Number);
  while (y < ly || (y === ly && m <= lm)) { fill.push(`${y}-${String(m).padStart(2, "0")}`); m++; if (m > 12) { m = 1; y++; } }
  months = fill.slice(-18);
  const W = box.clientWidth || 600, H = 240, pl = 8, pr = 46, pt = 10, pb = 28;
  const max = niceMax(Math.max(...months.map(k => Math.max(by.get(k)?.in || 0, by.get(k)?.out || 0))));
  const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, height: H, role: "img", "aria-label": "الوارد والصادر شهريًا", direction: "ltr" });
  const iw = W - pl - pr, ih = H - pt - pb, y0 = pt + ih;
  for (let i = 0; i <= 4; i++) {
    const v = max * i / 4, yy = y0 - ih * i / 4;
    svg.append(sv("line", { x1: pl, x2: W - pr, y1: yy, y2: yy, stroke: cssv("--grid"), "stroke-width": 1 }));
    const t = sv("text", { x: W - pr + 6, y: yy + 4, "text-anchor": "start" }); t.textContent = fmtK(v); svg.append(t);
  }
  const band = iw / months.length, bw = Math.max(3, Math.min(22, band * 0.32)), gap = 2;
  months.forEach((k, i) => {
    const d = by.get(k) || { in: 0, out: 0 };
    const cx = W - pr - band * (i + 0.5);   // RTL: oldest on the right
    const bar = (v, x, color) => {
      const h = v / max * ih; if (h <= 0) return;
      const r = Math.min(4, bw / 2, h);
      const p = `M${x},${y0} V${y0 - h + r} Q${x},${y0 - h} ${x + r},${y0 - h} H${x + bw - r} Q${x + bw},${y0 - h} ${x + bw},${y0 - h + r} V${y0} Z`;
      svg.append(sv("path", { d: p, fill: color }));
    };
    bar(d.in, cx - bw - gap / 2, cssv("--c-in")); bar(d.out, cx + gap / 2, cssv("--c-out"));
    const every = Math.ceil(months.length / Math.max(1, Math.floor(iw / 52)));
    if (i % every === 0) { const t = sv("text", { x: cx, y: H - 8, "text-anchor": "middle", direction: "rtl" }); t.textContent = monthShort(k); svg.append(t); }
    const hit = sv("rect", { x: cx - band / 2, y: pt, width: band, height: ih, fill: "transparent" });
    hit.addEventListener("mousemove", e => showTip(e, tipRows(monthLabel(k), [["وارد", fmt(d.in), cssv("--c-in")], ["صادر", fmt(d.out), cssv("--c-out")], ["الصافي", fmt(d.in - d.out)]])));
    hit.addEventListener("mouseleave", hideTip);
    hit.addEventListener("click", () => { const [a, b] = [k + "-01", iso(new Date(+k.slice(0, 4), +k.slice(5, 7), 0))]; st.from = a; st.to = b; st.period = "custom"; $("dFrom").value = a; $("dTo").value = b; for (const x of $("periodSeg").children) x.setAttribute("aria-pressed", "false"); draw(); });
    svg.append(hit);
  });
  svg.append(sv("line", { x1: pl, x2: W - pr, y1: y0, y2: y0, stroke: cssv("--line-strong"), "stroke-width": 1 }));
  box.append(svg);
}
function hbars(boxId, items, opts) {
  const box = $(boxId).querySelector(".plot"); box.replaceChildren();
  if (!items.length) { box.append(el("div", "empty", opts.empty || "لا توجد بيانات")); return; }
  const W = box.clientWidth || 600, rowH = 30, H = items.length * rowH + 6, labelW = Math.min(170, W * 0.34), valW = 84;
  const diverging = items.some(x => x.v < 0);
  const maxAbs = Math.max(...items.map(x => Math.abs(x.v))) || 1;
  const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, height: H, role: "img", "aria-label": opts.label, direction: "ltr" });
  const x0 = W - labelW, span = x0 - valW - 8;          // bars grow leftwards (RTL)
  const mid = diverging ? x0 - span / 2 : x0;
  const scale = diverging ? (span / 2) / maxAbs : span / maxAbs;
  if (diverging) svg.append(sv("line", { x1: mid, x2: mid, y1: 0, y2: H, stroke: cssv("--line-strong"), "stroke-width": 1 }));
  items.forEach((it, i) => {
    const y = i * rowH + 6, bh = 16, w = Math.max(2, Math.abs(it.v) * scale);
    const lab = sv("text", { x: W - 2, y: y + bh - 3, "text-anchor": "start", direction: "rtl" }); lab.textContent = it.label.length > 24 ? it.label.slice(0, 23) + "…" : it.label;
    lab.setAttribute("style", `fill:${cssv("--fg")};font-size:12.5px`); svg.append(lab);
    const color = it.v < 0 ? cssv("--neg") : (opts.color || cssv("--pos"));
    const x = diverging ? (it.v >= 0 ? mid - w : mid) : x0 - w;
    const r = Math.min(4, bh / 2, w / 2);
    svg.append(sv("rect", { x, y, width: w, height: bh, rx: r, fill: color }));
    const vt = sv("text", { x: diverging ? (it.v >= 0 ? mid - w - 6 : mid + w + 6) : x0 - w - 6, y: y + bh - 3, "text-anchor": diverging && it.v < 0 ? "start" : "end" });
    vt.textContent = (it.v < 0 ? "−" : "") + fmtK(Math.abs(it.v)); vt.setAttribute("style", `fill:${cssv("--fg")};font-weight:700`); svg.append(vt);
    const hit = sv("rect", { x: 0, y: i * rowH, width: W, height: rowH, fill: "transparent" });
    hit.style.cursor = opts.onClick ? "pointer" : "default";
    hit.addEventListener("mousemove", e => showTip(e, tipRows(it.label, it.tip || [["المبلغ", fmt(it.v)]])));
    hit.addEventListener("mouseleave", hideTip);
    if (opts.onClick) hit.addEventListener("click", () => { hideTip(); opts.onClick(it); });
    svg.append(hit);
  });
  box.append(svg);
}
function chartAccounts(rows) {
  const net = new Map(ACCOUNTS.map(a => [a.id, { in: 0, out: 0 }]));
  for (const r of rows) {
    if ((r.type === "in" || r.type === "transfer") && net.has(r.to_account)) net.get(r.to_account).in += r.amount;
    if ((r.type === "out" || r.type === "transfer") && net.has(r.from_account)) net.get(r.from_account).out += r.amount;
  }
  const items = ACCOUNTS.map(a => { const n = net.get(a.id); return { id: a.id, label: a.short, v: n.in - n.out, tip: [["دخل للحساب", fmt(n.in)], ["خرج من الحساب", fmt(n.out)], ["الصافي", fmt(n.in - n.out)]] }; })
    .filter(x => net.get(x.id).in || net.get(x.id).out);
  hbars("chAccounts", items, { label: "صافي الحركة لكل حساب", empty: "لا توجد حركة على الحسابات", onClick: it => { st.acc = it.id; $("accSel").value = it.id; draw(); } });
}
function chartTop(rows, type, boxId, color) {
  const m = new Map();
  for (const r of rows) if (r.type === type) { const k = (r.counter || "بدون اسم").trim(); const o = m.get(k) || { v: 0, n: 0 }; o.v += r.amount; o.n++; m.set(k, o); }
  const items = [...m.entries()].sort((a, b) => b[1].v - a[1].v).slice(0, 8).map(([k, o]) => ({ label: k, v: o.v, tip: [["المبلغ", fmt(o.v)], ["العمليات", String(o.n)]] }));
  hbars(boxId, items, { label: boxId, color, empty: "لا توجد عمليات من هذا النوع", onClick: it => { st.q = it.label.toLowerCase(); $("q").value = it.label; draw(); } });
}

/* ---------- table ---------- */
const sortVal = (r, k) => k === "amount" ? r.amount : k === "type" ? TYPES[r.type] : k === "cc" ? r.cc : k === "from" ? r.from : k === "to" ? r.to : (r[k] || "");
document.querySelectorAll("th[data-k]").forEach(th => th.onclick = () => {
  const k = th.dataset.k; st.sort = { k, dir: st.sort.k === k ? -st.sort.dir : (k === "date" || k === "amount" ? -1 : 1) }; drawTable();
});
function groupKey(r) {
  switch (st.group) {
    case "month": return [r.month, r.month ? monthLabel(r.month) : "بدون تاريخ"];
    case "type": return [r.type, TYPES[r.type]];
    case "account": { const a = r.type === "in" ? r.to_account : r.from_account; return [a || "~", accName(a) || "بدون حساب"]; }
    case "cc": return [r.cc || "~", r.cc || "بدون مركز تكلفة"];
    case "party": return [r.type === "transfer" ? "~transfer" : (r.counter || "~"), r.type === "transfer" ? "تحويلات بين الحسابات" : (r.counter || "بدون اسم")];
    default: return ["", ""];
  }
}
let curRows = [];
function drawTable() {
  const rows = curRows.slice().sort((a, b) => { const x = sortVal(a, st.sort.k), y = sortVal(b, st.sort.k); return (x > y ? 1 : x < y ? -1 : (b.createdAt || 0) - (a.createdAt || 0)) * st.sort.dir; });
  document.querySelectorAll("th[data-k]").forEach(th => th.setAttribute("aria-sort", th.dataset.k === st.sort.k ? (st.sort.dir > 0 ? "ascending" : "descending") : "none"));
  $("groupSel").value = st.group;
  $("countLbl").textContent = `(${rows.length})`;
  const tb = $("tbody"); tb.replaceChildren();
  const recRow = r => {
    const tr = el("tr", "rec");
    const amt = el("td", "amt", (r.type === "in" ? "+" : r.type === "out" ? "−" : "⇄ ") + fmt(r.amount));
    amt.style.color = r.type === "in" ? "var(--accent)" : r.type === "out" ? "var(--neg)" : "var(--c-tr)";
    const tp = el("td"); tp.append(el("span", "pill " + r.type, TYPES[r.type]));
    const nf = r.files.length, na = r.files.filter(f => /audio|voice/.test(f.kind || f.type || "")).length;
    tr.append(el("td", "num", r.date || ""), tp, amt, el("td", null, r.from || "—"), el("td", null, r.to || "—"), el("td", "cc", r.cc || "—"), el("td", "ref", r.reference || ""), el("td", "desc", r.note || ""),
      el("td", "files", (nf - na ? "📎" + (nf - na > 1 ? nf - na : "") : "") + (na ? " 🎙" : "")));
    tr.onclick = () => openDrawer(r); return tr;
  };
  let shown = 0;
  if (!st.group) {
    for (const r of rows) { if (shown >= st.limit) break; tb.append(recRow(r)); shown++; }
  } else {
    const groups = new Map();
    for (const r of rows) { const [k, label] = groupKey(r); if (!groups.has(k)) groups.set(k, { label, rows: [] }); groups.get(k).rows.push(r); }
    let keys = [...groups.keys()];
    if (st.group === "month") keys.sort((a, b) => b.localeCompare(a));
    else keys.sort((a, b) => sums(groups.get(b).rows).n - sums(groups.get(a).rows).n);
    for (const k of keys) {
      const g = groups.get(k), s = sums(g.rows), closed = st.closed.has(k);
      const tr = el("tr", "grp" + (closed ? " closed" : "")); const td = el("td"); td.colSpan = 9;
      td.append(el("span", "chev", "▾"), " ", g.label, el("span", "gs", `${s.n} عملية`));
      if (s.in) td.append(el("span", "gs", `وارد ${fmt(s.in)}`)); if (s.out) td.append(el("span", "gs", `صادر ${fmt(s.out)}`)); if (s.transfer) td.append(el("span", "gs", `تحويل ${fmt(s.transfer)}`));
      if (s.in && s.out) td.append(el("span", "gs", `الصافي ${fmt(s.in - s.out)}`));
      tr.append(td); tr.onclick = () => { closed ? st.closed.delete(k) : st.closed.add(k); drawTable(); };
      tb.append(tr);
      if (!closed) for (const r of g.rows) { if (shown >= st.limit) break; tb.append(recRow(r)); shown++; }
      if (shown >= st.limit) break;
    }
  }
  if (!rows.length) { const tr = el("tr"); const td = el("td", null, "لا توجد عمليات تطابق الفلاتر"); td.colSpan = 9; td.style.textAlign = "center"; td.style.color = "var(--muted)"; td.style.padding = "30px"; tr.append(td); tb.append(tr); }
  $("moreBox").hidden = rows.length <= st.limit;
}
$("moreBtn").onclick = () => { st.limit += 300; drawTable(); };

/* ---------- details drawer ---------- */
function openDrawer(r) {
  const bg = el("div", "drawer-bg"), d = el("aside", "drawer"); d.setAttribute("role", "dialog");
  const head = el("div"); head.style.cssText = "display:flex;align-items:center;gap:10px";
  const x = el("button", "icon-btn"); x.title = "إغلاق"; x.setAttribute("aria-label", "إغلاق"); x.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  head.append(el("h2", null, r.type === "transfer" ? `${accShort(r.from_account)} ← ${accShort(r.to_account)}` : (r.counter || TYPES[r.type])), x);
  const big = el("div", "amt", (r.type === "in" ? "+" : r.type === "out" ? "−" : "⇄ ") + fmt(r.amount) + " " + (r.currency || "SAR"));
  big.style.cssText = `font-size:28px;text-align:right;color:${r.type === "in" ? "var(--accent)" : r.type === "out" ? "var(--neg)" : "var(--c-tr)"}`;
  const dl = el("dl", "dl");
  for (const [k, v] of [["النوع", TYPES[r.type]], ["التاريخ", r.date], ["من", r.from], ["إلى", r.to], ["مركز التكلفة", r.cc], ["المرجع", r.reference]]) { if (!v) continue; dl.append(el("dt", null, k), el("dd", null, v)); }
  d.append(head, big, dl);
  for (const [k, v] of [["الوصف", r.note], ["البيان", r.bayan], ["النص الأصلي", r.raw]]) if (v) d.append(el("div", "sec", k), el("div", "box", v));
  if (r.files.length) {
    d.append(el("div", "sec", "المرفقات والتسجيلات (Google Drive)"));
    const fl = el("div", "files-list");
    for (const f of r.files) {
      const isA = /audio|voice/.test(f.kind || "") || /^audio/.test(f.type || ""), isImg = /^image/.test(f.type || "");
      if (isImg && f.id) { const im = el("img"); im.alt = f.name || ""; im.loading = "lazy"; im.src = `https://drive.google.com/thumbnail?id=${encodeURIComponent(f.id)}&sz=w800`; im.onerror = () => im.remove(); fl.append(im); }
      const a = el("a", null, (isA ? "🎙 " : /pdf/.test(f.type || "") ? "📄 " : "🖼 ") + (f.name || "ملف")); a.href = /^https:\/\//.test(f.url || "") ? f.url : "#"; a.target = "_blank"; a.rel = "noopener";
      fl.append(a);
    }
    d.append(fl);
  }
  const close = () => { bg.remove(); d.remove(); document.removeEventListener("keydown", esc); };
  const esc = e => { if (e.key === "Escape") close(); };
  x.onclick = close; bg.onclick = close; document.addEventListener("keydown", esc);
  document.body.append(bg, d); x.focus();
}

/* ---------- Excel export of current view ---------- */
$("xlsBtn").onclick = () => {
  if (!window.XLSX || !curRows.length) { toast("لا توجد بيانات للتصدير"); return; }
  const head = ["التاريخ", "النوع", "المبلغ", "العملة", "من", "إلى", "مركز التكلفة", "المرجع", "الوصف", "البيان", "المرفقات"];
  const body = curRows.slice().sort((a, b) => (a.date < b.date ? 1 : -1)).map(r => [r.date, TYPES[r.type], r.amount, r.currency || "SAR", r.from, r.to, r.cc, r.reference || "", r.note || "", r.bayan || "", r.files.map(f => f.url).join("\n")]);
  const ws = XLSX.utils.aoa_to_sheet([head, ...body]);
  ws["!cols"] = [12, 8, 14, 8, 28, 28, 12, 22, 50, 50, 50].map(w => ({ wch: w }));
  for (let i = 2; i <= body.length + 1; i++) if (ws["C" + i]) ws["C" + i].z = "#,##0.00";
  const n = body.length + 1;
  XLSX.utils.sheet_add_aoa(ws, [[], ["", "الإجمالي وارد", { f: `SUMIF(B2:B${n},"وارد",C2:C${n})`, z: "#,##0.00" }], ["", "الإجمالي صادر", { f: `SUMIF(B2:B${n},"صادر",C2:C${n})`, z: "#,##0.00" }], ["", "الإجمالي تحويلات", { f: `SUMIF(B2:B${n},"تحويل",C2:C${n})`, z: "#,##0.00" }]], { origin: "A" + (n + 1) });
  const wb = XLSX.utils.book_new(); wb.Workbook = { Views: [{ RTL: true }] }; XLSX.utils.book_append_sheet(wb, ws, "التحويلات");
  XLSX.writeFile(wb, `transfers-${st.from || "all"}_${st.to || ""}.xlsx`);
};

/* ---------- draw ---------- */
function draw() {
  if ($("app").hidden) return;
  const rows = all.filter(r => match(r));
  curRows = rows;
  drawKpis(rows);
  chartMonthly(all.filter(r => match(r, { ignoreType: false })));
  chartAccounts(rows.filter(r => !st.type || r.type === st.type));
  chartTop(all.filter(r => match(r, { ignoreType: true })), "in", "chCustomers", cssv("--c-in"));
  chartTop(all.filter(r => match(r, { ignoreType: true })), "out", "chExpenses", cssv("--c-out"));
  drawTable();
}
let rz; addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(draw, 150); });
matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", draw);

/* ---------- boot ---------- */
setPeriod(st.period); syncSeg();
if (link()) { $("loading").hidden = false; load(); } else showSetup();
})();
