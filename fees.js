/* Parent fees page (director's design V1, 2026-12-04): fee columns shown by tick box (and the extra columns Ref,
   parent email and phone, note: 2026-12-24), status filter with counts, class and name filter, the balance of each row
   from the ticked fees, the totals line of the rows shown, the Excel link (the table as shown), the recap by fee
   (7 views), and the fee structure pop-up. Fee presets (2026-12-27): the Special pricing filter and the label next to
   a name that opens the preset menu; column headers sort the table (Class = the usual order). Ticks and the recap view are remembered in this browser. No inline styles (CSP): sizes are set here.
   The phone app runs it too (finance/phone_site/app.js), each time the page is shown, with its own card pop-up (openCard). */
window.shadowFees = (page, openCard) => {
  const $$ = (sel, el = page) => [...el.querySelectorAll(sel)];
  const fmt = (v) => Math.round(v).toLocaleString("fr-FR").replace(/[  ]/g, " ");
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const WORST = ["late", "soon", "notdue", "paid"], EXTRA = ["ref", "email", "phone", "note"];
  const COLS = "shadow-fees-cols", VIEW = "shadow-fees-view";
  let status = "";
  const preTicks = $$("[data-pp-f]");
  const preOn = () => new Set(preTicks.filter((t) => t.checked).map((t) => t.value));

  // ── tick boxes: which columns are shown ──
  const ticks = $$("[data-col]");
  try {
    const saved = JSON.parse(localStorage.getItem(COLS) || "null");
    if (saved) ticks.forEach((t) => { t.checked = saved.includes(t.dataset.col); });
  } catch { /* first visit */ }
  const shownCols = () => ticks.filter((t) => t.checked).map((t) => t.dataset.col);

  function apply() {
    const cols = shownCols();
    $$("[data-c]").forEach((el) => el.classList.toggle("pf-hide", !cols.includes(el.dataset.c)));
    const klass = page.querySelector("[data-klass]").value, q = page.querySelector("[data-q]").value.trim().toLowerCase();
    const counts = { "": 0, paid: 0, soon: 0, late: 0, off: 0, left: 0, nl: 0, pre: 0 };   // off = exempt (2026-12-24)
    const pre = preOn();
    let shown = 0;
    for (const row of $$("[data-row]")) {
      const cells = $$("[data-cell]", row).filter((c) => cols.includes(c.dataset.c) && c.dataset.st !== "na");
      let st = row.dataset.offkey || WORST.find((w) => cells.some((c) => c.dataset.st === w)) || "paid";
      if (!row.dataset.offkey && cells.length && cells.every((c) => c.dataset.st === "off")) st = "off";
      const left = cells.reduce((a, c) => a + (c.dataset.st === "off" ? 0 : Number(c.dataset.left) || 0), 0);
      const bal = row.querySelector("[data-bal]");
      const quiet = ["off", "left", "nl"].includes(st);   // nothing expected: exempt, left the school, not on the list
      row.dataset.balv = quiet ? 0 : Math.max(left, 0);
      bal.innerHTML = quiet ? `<b class="pf-b-${st}">${row.dataset.off || "Exempt"}</b>` : left <= 0 ? '<b class="pf-b-paid">✓ 0</b>'
        : `<b class="pf-b-${st}">${fmt(left)}</b>`;
      const match = (!klass || row.dataset.klass === klass) && (!q || row.dataset.name.includes(q));
      if (match) { counts[""] += 1; if (st in counts) counts[st] += 1; if (row.dataset.pre) counts.pre += 1; }
      const on = match && (!status || st === status) && (!pre.size || pre.has(row.dataset.pre));
      row.hidden = !on;
      shown += on;
    }
    $$("[data-count]").forEach((b) => { b.textContent = counts[b.dataset.count] ?? 0; });
    page.querySelector("[data-none]").hidden = shown > 0;
    const tot = { bal: 0 };   // the totals line: the rows shown (a left amount never below 0)
    for (const row of $$("[data-row]").filter((r) => !r.hidden)) {
      $$("[data-sum]", row).forEach((c) => {
        const v = Number(c.dataset.v) || 0, k = c.dataset.sum;
        tot[k] = (tot[k] || 0) + (k.endsWith("-l") ? Math.max(v, 0) : v);
      });
      tot.bal += Number(row.dataset.balv) || 0;
    }
    $$("[data-tot]").forEach((td) => { td.textContent = fmt(tot[td.dataset.tot] || 0); });
    page.querySelector("[data-tot-n]").textContent = `${shown} student${shown === 1 ? "" : "s"}`;
    const extra = cols.filter((c) => EXTRA.includes(c)).length;
    page.querySelector("[data-colcount]").textContent = extra ? `+${extra}` : "";
    const link = page.querySelector("[data-export-link]");
    if (link) {
      link.dataset.base ??= link.getAttribute("href");
      link.href = `${link.dataset.base}&${new URLSearchParams({ cols: cols.join(","), klass, q, st: status, pre: [...pre].join(",") })}`;
    }
    drawRecap();
  }
  ticks.forEach((t) => t.addEventListener("change", () => { localStorage.setItem(COLS, JSON.stringify(shownCols())); apply(); }));
  page.querySelector("[data-klass]").addEventListener("change", apply);
  page.querySelector("[data-q]").addEventListener("input", apply);
  $$("[data-st]").filter((b) => b.classList.contains("pf-lg")).forEach((b) => b.addEventListener("click", () => {
    status = b.dataset.st;
    if (!status) preTicks.forEach((t) => { t.checked = false; });   // Show all clears Special pricing too
    $$(".pf-lg").forEach((x) => x.classList.toggle("on", x === b));
    page.querySelector(".pp-filter")?.classList.toggle("on", preOn().size > 0);
    apply();
  }));
  preTicks.forEach((t) => t.addEventListener("change", () => {
    page.querySelector(".pp-filter").classList.toggle("on", preOn().size > 0);
    apply();
  }));

  // ── column headers sort the rows: numbers high to low, words A to Z, the same header again = the other way;
  // Class = back to the usual order (the order of the page) ──
  const body = page.querySelector(".pf-table tbody"), none = page.querySelector("[data-none]");
  $$("[data-row]").forEach((r, i) => { r.dataset.i = i; });
  const heads = $$("[data-sorts] > th");
  const valueOf = (row, i, kind) => {
    const td = row.children[i];
    if (kind === "text") return (td?.textContent || "").trim().toLowerCase();
    if (td?.hasAttribute("data-bal")) return Number(row.dataset.balv) || 0;
    return td && td.dataset.v !== undefined ? Number(td.dataset.v) || 0 : -Infinity;   // "—" goes last
  };
  heads.forEach((th, i) => th.addEventListener("click", () => {
    const kind = th.dataset.sort, rows = $$("[data-row]");
    const dir = kind === "class" ? "" : th.dataset.dir === "down" ? "up" : "down";
    heads.forEach((h) => { delete h.dataset.dir; });
    if (dir) th.dataset.dir = dir;
    const sign = dir === "up" ? -1 : 1;
    rows.sort((a, b) => {
      if (kind === "class") return a.dataset.i - b.dataset.i;
      const x = valueOf(a, i, kind), y = valueOf(b, i, kind);
      if (kind === "text") {   // A to Z (empty last), then the usual order
        if (!x !== !y) return x ? -1 : 1;
        return sign * x.localeCompare(y, "fr") || a.dataset.i - b.dataset.i;
      }
      return sign * (y - x) || a.dataset.i - b.dataset.i;   // high to low
    });
    rows.forEach((r) => body.insertBefore(r, none));
  }));

  // ── the label next to a name: the payment preset menu (only what is due changes; payments are never touched) ──
  const menu = document.querySelector("[data-pp-menu]");
  if (menu) {
    let code = "";
    page.addEventListener("click", (e) => {
      const chip = e.target.closest("[data-pp-set]");
      if (!chip) return;
      e.stopPropagation();
      code = chip.dataset.ppSet;
      menu.querySelectorAll("[data-pre]").forEach((b) => b.classList.toggle("on", b.dataset.pre === chip.dataset.now));
      const r = chip.getBoundingClientRect();
      menu.style.left = `${Math.min(r.left, innerWidth - 230)}px`;
      menu.style.top = `${r.bottom + 4}px`;
      menu.hidden = false;
      menu.querySelector("button.on, button")?.focus();
    });
    document.addEventListener("click", (e) => { if (!menu.contains(e.target)) menu.hidden = true; });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") menu.hidden = true; });
    addEventListener("scroll", () => { menu.hidden = true; }, { passive: true });
    menu.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-pre]");
      if (!b) return;
      const data = new FormData();
      data.append("code", code);
      data.append("preset", b.dataset.pre);
      data.append("csrfmiddlewaretoken", menu.querySelector("[name=csrfmiddlewaretoken]").value);
      const res = await fetch(menu.dataset.url, { method: "POST", body: data, headers: { "X-Requested-With": "fetch" } });
      if (res.ok) location.reload();
      else { menu.querySelector("p").textContent = "Could not change the preset."; }
    });
  }

  // ── recap by fee ──
  const recapBox = page.querySelector("[data-recap]");
  const data = JSON.parse(page.querySelector("#pf-recap-data").textContent);
  let view = localStorage.getItem(VIEW) || "rings";
  const amt = (f) => `<div class="pf-amt"><span class="pf-g">${fmt(f.paid)}${f.bought ? "" : " DZD"}</span>${f.bought ? "" : `<span class="pf-of">/ ${fmt(f.price)}</span>`}</div>`;
  const lft = (f) => f.bought ? '<div class="small">bought this year</div>'
    : `<div class="pf-lft${f.price - f.paid > 0 ? "" : " zero"}">${f.price - f.paid > 0 ? `${fmt(f.price - f.paid)} DZD left` : "✓ all paid"}</div>`;
  const pct = (f) => (f.bought ? 100 : f.price ? Math.round((f.paid / f.price) * 100) : 0);
  const VIEWS = {
    none: () => "",
    cards: (r) => `<div class="pf-cards">${r.map((f) => `<div class="pf-fc pf-k-${f.key}"><h4>${esc(f.label)}${f.bought ? "" : `<em>${pct(f)}%</em>`}</h4>${amt(f)}${f.bought ? "" : `<div class="pf-mini"><span data-w="${pct(f)}"></span></div>`}${lft(f)}</div>`).join("")}</div>`,
    rings: (r) => `<div class="pf-rings">${r.map((f) => `<div class="pf-ring pf-k-${f.key}"><div class="pf-dn" data-p="${pct(f)}">${f.bought ? "✓" : `${pct(f)}%`}</div><div><h4>${esc(f.label)}</h4>${amt(f)}${lft(f)}</div></div>`).join("")}</div>`,
    wide: (r) => `<div class="pf-wide">${r.map((f) => `<div class="pf-wcol pf-k-${f.key}" data-flex="${f.price || f.paid}"><b>${esc(f.label)}</b><div class="pf-wseg"><span data-w="${pct(f)}"></span></div>${amt(f)}${lft(f)}</div>`).join("")}</div><div class="pf-wkey"><span>Full colour = collected, stripes = still to pay; each piece is as wide as the fee's total.</span></div>`,
    table: (r) => `<table class="pf-rt"><thead><tr><th>Fee</th><th>Collected / price</th><th>Left</th><th>Collected</th><th>Students still owing</th></tr></thead><tbody>${r.map((f) => `<tr class="pf-k-${f.key}"><td>${esc(f.label)}</td><td>${amt(f)}</td><td>${f.bought ? '<span class="small">bought this year</span>' : lft(f)}</td><td>${f.bought ? "" : `<span class="pf-pb"><span data-w="${pct(f)}"></span></span>${pct(f)}%`}</td><td>${f.bought ? "" : `<span class="pf-owe${f.owe ? "" : " zero"}">${f.owe ? `${f.owe} student${f.owe > 1 ? "s" : ""}` : "none"}</span>`}</td></tr>`).join("")}</tbody></table>`,
    bars: (r) => r.map((f) => `<div class="pf-hb pf-k-${f.key}"><b><i></i>${esc(f.label)}</b><div class="pf-track"><span data-w="${pct(f)}"></span></div><div class="r">${amt(f)}${lft(f)}</div></div>`).join(""),
    donut: (r) => {
      const tot = r.reduce((a, f) => a + (f.price || f.paid), 0) || 1, paid = r.reduce((a, f) => a + f.paid, 0);
      const all = { price: tot, paid, bought: false };
      return `<div class="pf-dwrap"><div class="pf-donut" data-donut><div>${amt(all)}${lft(all)}<span class="small">${Math.round((paid / tot) * 100)}% collected</span></div></div><div>${r.map((f) => `<div class="pf-dl2 pf-k-${f.key}"><i></i><b>${esc(f.label)}</b><span>${amt(f)}${lft(f)}</span></div>`).join("")}</div></div>`;
    },
  };
  function drawRecap() {
    const cols = shownCols(), r = data.filter((f) => cols.includes(f.key) && (f.price || f.paid));
    $$("[data-view]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === view)));
    page.querySelector("[data-rtitle]").hidden = view === "none";
    recapBox.innerHTML = (VIEWS[view] || VIEWS.rings)(r);
    $$("[data-w]", recapBox).forEach((el) => { el.style.width = `${el.dataset.w}%`; });
    $$("[data-p]", recapBox).forEach((el) => el.style.setProperty("--p", el.dataset.p));
    $$("[data-flex]", recapBox).forEach((el) => { el.style.flex = `${el.dataset.flex} 1 0`; });
    const donut = recapBox.querySelector("[data-donut]");
    if (donut) {   // one coloured piece per fee for what was collected, grey for what is left
      const tot = r.reduce((a, f) => a + (f.price || f.paid), 0) || 1;
      let at = 0;
      const stops = r.map((f) => { const a = at; at += (f.paid / tot) * 100; return `var(--fee-${f.key}) ${a}% ${at}%`; });
      donut.style.background = `conic-gradient(${[...stops, `rgba(255,255,255,.07) ${at}% 100%`].join(",")})`;
    }
  }
  $$("[data-view]").forEach((b) => b.addEventListener("click", () => { view = b.dataset.view; localStorage.setItem(VIEW, view); drawRecap(); }));

  // ── fee structure pop-up (read only for a read-only user: no boxes) ──
  const dialog = document.querySelector("[data-fee-dialog]");
  if (openCard) page.addEventListener("click", (e) => { const cell = e.target.closest("[data-fee-card]"); if (cell) openCard(cell.dataset.feeCard); });
  else if (dialog) {
    const body = dialog.querySelector("[data-fee-body]");
    const num = (v) => Number(String(v).replace(/[\s  ]/g, "").replace(",", ".")) || 0;
    const live = (form) => {   // a preview: Shadow works out the final amounts when the card is saved
      const sib = num(form.sibling_discount.value), school = num(form.school_discount.value);
      let due = 0, paid = 0;
      for (const tr of form.querySelectorAll("[data-line]")) {
        const line = tr.dataset.line, ex = tr.querySelector(".pf-ex").checked;   // exempt: nothing to pay
        const price = ex ? 0 : num(form.elements[line].value), p = num(form.elements["paid_" + line].value);
        const off = line === "tuition1" ? Math.min(sib, price) : 0;
        const left = price - off - p;
        due += price - off; paid += p;
        tr.classList.toggle("ex", ex);
        tr.querySelector("[data-left]").innerHTML = ex ? "Exempt" : left > 0 ? `<span class="pf-red">${fmt(left)}</span>` : '<span class="pf-g">✓</span>';
      }
      // a corrected paid amount needs a reason (the imported amount stays on the payment)
      form.querySelector("[data-paid-reason]").hidden = ![...form.querySelectorAll(".pf-paid")].some((i) => num(i.value) !== num(i.dataset.was));
      due = form.dataset.exempt ? 0 : Math.max(due - school, 0);
      form.querySelector("[data-sum-due]").textContent = fmt(due);
      form.querySelector("[data-sum-disc]").textContent = sib + school ? `after ${fmt(sib + school)} discount` : "";
      form.querySelector("[data-sum-paid]").textContent = fmt(paid);
      form.querySelector("[data-sum-left]").textContent = fmt(Math.max(due - paid, 0));
    };
    page.addEventListener("click", async (e) => {
      const cell = e.target.closest("[data-fee-card]");
      if (!cell) return;
      body.innerHTML = '<p class="muted pf-card">Loading…</p>';
      dialog.showModal();
      try {
        const res = await fetch(cell.dataset.feeCard, { headers: { "X-Requested-With": "fetch" } });
        if (!res.ok) throw new Error("Could not open the fee structure.");
        body.innerHTML = await res.text();
      } catch (err) {
        body.innerHTML = `<p class="pf-err pf-card">${esc(err.message)}</p>`;
        return;
      }
      body.querySelectorAll("[data-fee-close]").forEach((b) => b.addEventListener("click", () => dialog.close()));
      const form = body.querySelector("[data-fee-form]");
      if (!form) return;
      form.addEventListener("input", (ev) => { ev.target.classList.add("chg"); live(form); });
      form.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const box = form.querySelector("[data-fee-error]");
        const res = await fetch(form.action, { method: "POST", body: new FormData(form), headers: { "X-Requested-With": "fetch" } });
        const out = await res.json().catch(() => ({ error: "Could not save." }));
        if (out.ok) { location.reload(); return; }
        box.textContent = out.error || "Could not save."; box.hidden = false;
      });
      live(form);
      form.querySelector("tr.hi input")?.focus();
    });
    dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
    dialog.addEventListener("close", () => { body.innerHTML = ""; });
  }
  // ── the payment type menu stays open while ticking: each tick reloads the page (the filter counts everywhere), so
  // the open menu and the scroll position are kept for the next page (director, 2026-12-24) ──
  const KEEP = "shadow-fees-keep";
  for (const d of document.querySelectorAll("[data-keep-open]")) {
    d.addEventListener("change", () => sessionStorage.setItem(KEEP, JSON.stringify({ menu: d.dataset.keepOpen, y: scrollY })));
  }
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEEP) || "null");
    sessionStorage.removeItem(KEEP);
    const d = kept && document.querySelector(`[data-keep-open="${kept.menu}"]`);
    if (d) { d.open = true; scrollTo(0, kept.y); }
  } catch { /* nothing kept */ }
  apply();
};
const feesPage = document.querySelector("[data-fees]");
if (feesPage) window.shadowFees(feesPage);
