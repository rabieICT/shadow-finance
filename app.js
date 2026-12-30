"use strict";
// B.I.S Intelligence on the phone (finance/phone.py). Read only: signs in with Google, downloads this user's
// encrypted copy from Google Drive, opens it with the phone code and shows the pages Shadow rendered for them. Nothing
// is sent anywhere else; nothing can be changed. The copy and the key (never the code) stay on this phone until
// Sign out. Google's pass to read the copy (about an hour) is kept too, so Update asks Google again only after it.
const CFG = window.SHADOW_PHONE || {};
const SCOPE = "https://www.googleapis.com/auth/drive.readonly";
const API = "https://www.googleapis.com/drive/v3";
const $ = (s) => document.querySelector(s);
let copy = null, current = "";

// ── A small store on the phone (IndexedDB): the encrypted file and the key made from the phone code ──────────────
const store = (mode, fn) => new Promise((ok, no) => {
  const open = indexedDB.open("shadow-finance", 1);
  open.onupgradeneeded = () => open.result.createObjectStore("kv");
  open.onerror = () => no(open.error);
  open.onsuccess = () => {
    const tx = open.result.transaction("kv", mode), r = fn(tx.objectStore("kv"));
    tx.oncomplete = () => ok(r && r.result);
    tx.onerror = () => no(tx.error);
  };
});
const load = (k) => store("readonly", (s) => s.get(k));
const save = (k, v) => store("readwrite", (s) => s.put(v, k));
const wipe = () => store("readwrite", (s) => s.clear());

// ── The file: SSF1 · salt (16) · iterations (4) · nonce (12) · AES-GCM of the deflated JSON ──────────────────────
function parts(buf) {
  const b = new Uint8Array(buf);
  if (b.length < 40 || String.fromCharCode(...b.slice(0, 4)) !== "SSF1") throw new Error("This is not a B.I.S Intelligence copy.");
  return { head: b.slice(0, 4), salt: b.slice(4, 20), iter: new DataView(buf).getUint32(20), nonce: b.slice(24, 36),
           data: b.slice(36), saltHex: [...b.slice(4, 20)].map((x) => x.toString(16).padStart(2, "0")).join("") };
}
async function keyFrom(code, p) {
  const raw = new TextEncoder().encode(code.toUpperCase().replace(/[^A-Z0-9]/g, ""));
  const base = await crypto.subtle.importKey("raw", raw, "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: p.salt, iterations: p.iter }, base,
                                 { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
}
async function unseal(buf, key) {
  const p = parts(buf);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: p.nonce, additionalData: p.head }, key, p.data);
  const text = await new Response(new Blob([plain]).stream().pipeThrough(new DecompressionStream("deflate"))).text();
  return JSON.parse(text);
}

// ── Google sign-in and Drive (read only) ────────────────────────────────────────────────────────────────────────
// The pass Google gives (about an hour) is kept on the phone and used again; after that Google is asked again with the
// user's email already filled in and no question asked again (prompt ""): its window opens and closes by itself.
async function token(fresh) {
  const kept = await load("google").catch(() => null);
  if (!fresh && kept && kept.token && kept.until > Date.now() + 60000) return kept.token;
  return new Promise((ok, no) => {
    const fail = (text) => no(Object.assign(new Error(text), { signin: true }));
    if (!window.google || !google.accounts) return fail("Google sign-in did not load: check the internet.");
    google.accounts.oauth2.initTokenClient({
      client_id: CFG.clientId, scope: SCOPE, prompt: "", login_hint: (kept && kept.email) || "",
      callback: (r) => {
        if (r.error) return fail(r.error_description || r.error);
        save("google", { token: r.access_token, until: Date.now() + (Number(r.expires_in) || 3600) * 1000,
                         email: (kept && kept.email) || "" }).catch(() => {}).finally(() => ok(r.access_token));
      },
      error_callback: (e) => fail(e.type === "popup_closed" ? "Sign-in closed." : "Sign-in failed."),
    }).requestAccessToken();
  });
}
async function drive(tok, path) {
  for (const wait of [1500, 4000, 0]) {          // a temporary network error: try again
    const r = await fetch(API + path, { headers: { Authorization: `Bearer ${tok}` } }).catch(() => null);
    if (r && r.ok) return r;
    if (r && r.status === 401) throw Object.assign(new Error("Google sign-in expired."), { expired: true });
    if ((r && r.status < 500) || !wait) throw new Error(r ? `Google Drive said ${r.status}.` : "No internet connection.");
    await new Promise((ok) => setTimeout(ok, wait));
  }
}
async function download(fresh) {
  const tok = await token(fresh);
  try { return await fetchCopy(tok); } catch (e) {
    if (!e.expired || fresh) throw e;
    const kept = await load("google").catch(() => null);   // the kept pass was refused: ask Google once more
    await save("google", { email: (kept && kept.email) || "" });
    return download(true);
  }
}
async function fetchCopy(tok) {
  const me = (await (await drive(tok, "/about?fields=user(emailAddress)")).json()).user.emailAddress.toLowerCase();
  const kept = await load("google").catch(() => null);
  if (kept && kept.email !== me) await save("google", { ...kept, email: me });   // filled in next time Google is asked
  const name = `Finance - ${me}.ssf`.replace(/'/g, "\\'");
  const q = encodeURIComponent(`name='${name}' and properties has { key='shadow' and value='finance-phone' } and trashed=false`);
  const { files } = await (await drive(tok, `/files?q=${q}&fields=files(id)&pageSize=1`)).json();
  if (!files || !files.length) throw Object.assign(new Error(`No Finance copy is shared with ${me}. Ask the director.`), { gone: true });
  return (await drive(tok, `/files/${files[0].id}?alt=media`)).arrayBuffer();
}

// ── ENG / FR and dark / light (director, 30 Dec): one choice for the whole app, the same as the School Inventory's
// (inventory.js keeps it under the same name). Every opening starts in French and day mode; a switch lasts until the
// app is closed. FR covers the home and the menus; the pages Shadow rendered stay in English. ──────────────────────
const LOOK = "bis-inventory-look", START = { lang: "fr", mode: "light" };
let look = {};
function readLook() {
  try { look = { ...START, ...JSON.parse(localStorage.getItem(LOOK) || "{}") }; } catch { look = { ...START }; }
}
const FR = {
  Hello: "Bonjour", Sections: "Rubriques", Home: "Accueil", Update: "Mettre à jour", "Trimester 1": "1er trimestre",
  "Trimester 2": "2e trimestre", "Trimester 3": "3e trimestre", of: "sur", "Children still to pay": "Enfants qui doivent encore payer",
  "Items in the inventory": "Articles dans l'inventaire", Inventory: "Inventaire", "Parent fees": "Frais des parents",
  "Expenses Journal": "Journal des dépenses", Payroll: "Paie", Reports: "Rapports", Overview: "Vue d'ensemble",
  Families: "Familles", "Fee settings": "Réglages des frais", "Staff files": "Dossiers du personnel", Suppliers: "Fournisseurs",
  "Cash box": "Caisse", Budget: "Budget", Projection: "Prévisions", "Bank matching": "Rapprochement bancaire", Import: "Import",
  Accounts: "Comptes", "Exchange rates": "Taux de change", Categories: "Catégories", "Audit trail": "Historique",
  Users: "Utilisateurs", "Staff list": "Liste du personnel", "Student list": "Liste des élèves",
  "Staff attendance": "Présences du personnel", "Student attendance": "Présences des élèves", Research: "Recherche",
  Yearbook: "Album photo", "Document library": "Bibliothèque de documents",
  "On iPhone: open the app in Safari, press Update and allow Google.":
    "Sur iPhone : ouvrez l'application dans Safari, appuyez sur Mettre à jour et autorisez Google.",
};
const tr = (s) => (look.lang === "fr" && FR[s]) || s;
function paintLook() {
  document.documentElement.dataset.mode = look.mode;
  document.documentElement.lang = look.lang;
  for (const b of document.querySelectorAll("[data-lang]")) b.classList.toggle("on", b.dataset.lang === look.lang);
  for (const x of document.querySelectorAll("[data-tr]")) x.textContent = tr(x.dataset.tr);
  const sun = $("[data-look-mode] use");
  if (sun) sun.setAttribute("href", `sprite.svg#i-${look.mode === "light" ? "moon" : "sun"}`);
  if (copy) staleBar();
}
function setLook(change) {
  readLook();
  look = { ...look, ...change };
  localStorage.setItem(LOOK, JSON.stringify(look));
  paintLook();
  if (copy && !$("#app").hidden) { if (current) show(current); else home(); }
}
readLook();
look = { ...look, ...START };                     // the opening: French and day mode again
localStorage.setItem(LOOK, JSON.stringify(look));
paintLook();

// ── An old copy (director, 30 Dec: an iPhone kept the day before's copy because Google's window was blocked) ──────
// A copy not made today gets a yellow bar with its date and the Update button. At the opening the app also updates by
// itself when Google's pass (about an hour) is still kept; otherwise Google needs a tap, so the bar asks for it.
const IPHONE = /iPhone|iPad|iPod/.test(navigator.userAgent) || navigator.standalone === true;
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const stale = () => !!copy && copy.made.slice(0, 10) !== today();
function staleBar() {
  const bar = $("[data-stale]");
  bar.hidden = !stale();
  if (bar.hidden) return;
  const made = `${copy.made.slice(8, 10)}/${copy.made.slice(5, 7)} ${copy.made.slice(11, 16)}`;
  bar.querySelector("span").textContent = look.lang === "fr" ? `Copie du ${made} : appuyez sur Mettre à jour.`
    : `Copy of ${made}: press Update.`;
  bar.querySelector("button").textContent = tr("Update");
}
async function quietUpdate() {
  const kept = await load("google").catch(() => null);
  if (!kept || !kept.token || kept.until <= Date.now() + 60000) return;
  try { await openBlob(await fetchCopy(kept.token), true); } catch { /* the yellow bar stays */ }
}

// ── Screens ─────────────────────────────────────────────────────────────────────────────────────────────────────
function screen(id) { for (const s of ["welcome", "unlock", "app", "inv-login", "inv"]) $("#" + s).hidden = s !== id; }
let toastTimer;
function toast(text) {
  const t = $("[data-toast]");
  t.textContent = text; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
}
const busy = (on) => document.body.classList.toggle("ph-busy", on);

async function openBlob(buf, fromNet) {
  const p = parts(buf), kept = await load("key");
  if (!kept || kept.salt !== p.saltHex) { await save("pending", buf); return screen("unlock"); }
  try {
    const data = await unseal(buf, kept.key);
    if (data.revoked) { await wipe(); screen("welcome"); return toast("Your access was stopped by the director."); }
    copy = data;
    if (fromNet) await save("file", buf);
    start();
  } catch { await save("pending", buf); screen("unlock"); toast("The phone code changed: type the new one."); }
}
async function refresh() {
  busy(true);
  try { await openBlob(await download(), true); } catch (e) {
    if (e.gone) { await wipe(); copy = null; screen("welcome"); }   // unshared (revoked): the old copy goes too
    else if (!copy) screen("welcome");
    toast(e.signin && IPHONE ? tr("On iPhone: open the app in Safari, press Update and allow Google.") : e.message);
  }
  finally { busy(false); }
}

// ── The pages ───────────────────────────────────────────────────────────────────────────────────────────────────
// One page = one address: path + query sorted, empty values left out (finance/phone.py `key` does the same).
function pageKey(href) {
  const u = new URL(href, "https://x" + (current || "/finance/"));
  if (u.origin !== "https://x") return null;
  const q = [...u.searchParams].filter(([, v]) => v !== "").sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  return u.pathname + (q.length ? "?" + new URLSearchParams(q).toString() : "");
}
const schoolOf = (k) => new URL(k, "https://x").searchParams.get("school");
let school = "";                                 // the school last looked at: the tiles open it
function go(k) {
  if (!k) return;
  if (/[?&]format=/.test(k)) return toast("Excel and PDF downloads are only on the computer at school.");
  if (!(k in copy.pages)) return toast("This page is not in the phone copy.");
  if (/^\/finance\/(people\/[a-z]+|fees\/student\/[^/]+)\/card\//.test(k)) return openCard(k);
  location.hash = encodeURIComponent(k);
}
function photos(root) {                          // ID photos travel once in the copy (finance/phone.py), put in place here
  for (const img of root.querySelectorAll("img[data-photo]")) {
    const src = (copy.photos || {})[img.dataset.photo];
    if (src) img.src = src; else img.remove();
  }
}
function show(k) {
  closeCard();
  current = k;
  school = schoolOf(k) || school;
  $("#page").innerHTML = copy.pages[k];          // pages rendered by Shadow itself, escaped there, then encrypted
  photos($("#page"));
  const tab = copy.tabs.find(([t]) => t === tabOf(k));
  $("[data-title]").textContent = tab ? tr(tab[1]) : "";
  homeMode(false);
  window.scrollTo(0, 0);
  const day = $("#page .pa-strip [aria-current]");   // the chosen day in the middle of the day strip
  if (day) day.parentNode.scrollLeft = day.offsetLeft - (day.parentNode.clientWidth - day.offsetWidth) / 2;
  const fees = $("#page [data-fees]");               // Parent fees: the computer page's own script (fees.js)
  if (fees && window.shadowFees) window.shadowFees(fees, (url) => go(cardKey(url)));
  if (canShare) $("#page").querySelectorAll("[data-pdf-share]").forEach((b) => { b.hidden = false; });
  const yb = $("#page [data-ybp]");                  // the yearbook: the book's own script, photos from the copy
  if (yb && window.ShadowYearbook) window.ShadowYearbook.page(yb, (p) => (copy.photos || {})[p.key]);
  filter($("#page [data-filter]"));
}
// A student's fee structure: one page whatever fee or trimester was tapped (finance/phone.py card_key).
function cardKey(url) {
  const u = new URL(url, "https://x");
  u.searchParams.delete("fee"); u.searchParams.delete("term");
  return pageKey(u.pathname + u.search);
}

// ── Library documents: the PDFs travel in the copy (finance/phone.py _files): open in the phone's own viewer, save,
// or share (WhatsApp and the others in the phone's share menu) ─────────────────────────────────────────────────────
const canShare = !!(navigator.canShare && navigator.canShare({ files: [new File([""], "x.pdf", { type: "application/pdf" })] }));
function pdfFile(box) {
  const pk = (box.dataset.pdf.match(/\/(\d+)\/pdf\//) || [])[1], b64 = (copy.files || {})[pk];
  if (!b64) return null;
  const bin = atob(b64), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new File([bytes], box.dataset.pdfName.replace(/[\\/:*?"<>|]/g, " "), { type: "application/pdf" });
}
async function pdfAction(box, what) {
  const file = pdfFile(box);
  if (!file) return toast("This document is not in the phone copy: press Update.");
  if (what === "share") {
    try { await navigator.share({ files: [file], title: file.name }); } catch { /* closed */ }
    return;
  }
  const url = URL.createObjectURL(file);
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  if (what === "open" && window.open(url, "_blank")) return;
  const a = Object.assign(document.createElement("a"), { href: url, download: file.name });   // Save (or no viewer)
  document.body.append(a); a.click(); a.remove();
}
function tabOf(k) {   // the section a page belongs to: the tab whose first page has the longest common path
  let best = "", len = 0;
  for (const [tab, , , urls] of copy.tabs) for (const u of Object.values(urls)) {
    const path = u.split("?")[0];
    if (k.startsWith(path) && path.length > len) { best = tab; len = path.length; }
  }
  return best;
}

// ── Home (design 4, director 30 Dec): greeting and the copy's date on one line each, the school switch, the boxes
// (this trimester's fees collected, children still to pay, items in the inventory), then every section as a card:
// Student list, Staff list, Parent fees, Inventory, Student and Staff attendance, Yearbook first. ─────────────────
const FIRST = ["student-list", "staff-list", "fees", "inventory", "student-attendance", "staff-attendance", "yearbook"];
function homeMode(on) {
  $("#home").hidden = !on; $("#page").hidden = on;
  $("[data-brand]").hidden = !on; $("[data-back]").hidden = on; $("[data-title]").hidden = on;
  $("[data-home]").setAttribute("aria-current", on ? "page" : "false");
}
const el = (tag, cls, text) => Object.assign(document.createElement(tag), cls ? { className: cls } : {}, text !== undefined ? { textContent: text } : {});
const svg = (icon) => `<svg class="icon" aria-hidden="true"><use href="sprite.svg#i-${icon}"></use></svg>`;
function tile([, title, icon, urls, colour]) {
  const a = el("a", `ph-tile ${colour || ""}`);
  a.href = "#"; a.dataset.urls = JSON.stringify(urls);
  a.append(el("span", "ph-ic"), el("b", "", tr(title)));
  a.firstChild.innerHTML = svg(icon);
  return a;
}
const num = (n) => Number(n).toLocaleString("fr-FR").replace(/ | /g, " ");
function stats(s) {
  const box = el("div", "ph-stats");
  if (s.kids !== undefined) {
    const pct = s.due ? Math.round((100 * s.paid) / s.due) : 0, big = el("div", "ph-big");
    const bar = el("div", "ph-bar"), fill = el("i");
    fill.style.width = `${Math.min(pct, 100)}%`;
    bar.append(fill);
    big.append(el("small", "", `${tr("Parent fees")} · ${tr(`Trimester ${s.term}`)}`), el("b", "ph-pct", s.due ? `${pct}%` : "—"),
               el("div", "", ""));
    big.lastChild.append(bar, el("span", "ph-amt", `${num(s.paid)} ${tr("of")} ${num(s.due)} DZD`));
    const left = el("div", "ph-sm fin-f");
    left.append(el("span", "ph-sm-t"), el("b", "", String(s.left)));
    left.firstChild.innerHTML = svg("users");
    left.firstChild.append(tr("Children still to pay"));
    left.lastChild.append(el("small", "", ` / ${s.kids}`));
    box.append(big, left);
  }
  if (s.items !== undefined) {
    const inv = el("div", "ph-sm fin-inv");
    inv.append(el("span", "ph-sm-t"), el("b", "", num(s.items)));
    inv.firstChild.innerHTML = svg("box");
    inv.firstChild.append(tr("Items in the inventory"));
    box.append(inv);
  }
  box.classList.toggle("ph-stats-one", s.kids === undefined);
  return box.children.length ? box : null;
}
function home() {
  closeCard();
  current = "";
  readLook(); paintLook();
  $("[data-who]").textContent = `${tr("Hello")} ${copy.name}`;
  $("[data-made]").textContent = `${copy.made.slice(0, 10).split("-").reverse().join("/")} ${copy.made.slice(11, 16)}`;
  const tabs = copy.tabs.filter(([, , , urls]) => Object.keys(urls).length), box = $("#home");
  box.replaceChildren();
  if (copy.schools.length > 1) {                 // the school the tiles and the boxes are for
    const sw = el("div", "ph-schools");
    for (const [code, label] of copy.schools) {
      const b = el("button", "", label);
      b.type = "button"; b.dataset.school = code;
      b.setAttribute("aria-pressed", code === school ? "true" : "false");
      sw.append(b);
    }
    box.append(sw);
  }
  const boxes = (copy.stats || {})[school] && stats(copy.stats[school]);
  if (boxes) box.append(boxes);
  const cards = tabs.map((t) => [t[0], tile(t)]);
  if (window.ShadowInventory) {                  // its own door (inventory.js): email + password, live from Supabase
    const a = tile([, "Inventory", "box", {}, "fin-inv"]);
    delete a.dataset.urls; a.dataset.invOpen = "";
    cards.push(["inventory", a]);
  }
  const rank = (k) => (FIRST.includes(k) ? FIRST.indexOf(k) : FIRST.length);
  cards.sort((a, b) => rank(a[0]) - rank(b[0]));   // stable: the other sections keep their order after these
  const grid = el("div", "ph-tiles");
  grid.append(...cards.map(([, a]) => a));
  box.append(el("h2", "ph-group", tr("Sections")), grid);
  homeMode(true);
  window.scrollTo(0, 0);
}

// ── A person's card: a pop-up over the page ─────────────────────────────────────────────────────────────────────
function openCard(k) {
  const sheet = $("#card");
  sheet.querySelector("[data-card-body]").innerHTML = copy.pages[k];
  photos(sheet);
  sheet.hidden = false;
  sheet.querySelector(".ph-sheet").scrollTop = 0;
  document.body.classList.add("ph-modal");
}
function closeCard() {
  const sheet = $("#card");
  if (sheet.hidden) return;
  sheet.hidden = true;
  document.body.classList.remove("ph-modal");
}

// Search a name and the category / class chips (as finance.js at school; the pages change, so it is delegated).
// Research (data-typed): nobody shows until a few letters are typed, then the names that match with their photo.
function filter(box, group) {
  if (!box) return;
  if (group !== undefined) box.dataset.group = group;
  const q = ((box.querySelector("[data-search]") || {}).value || "").trim().toLowerCase(), g = box.dataset.group || "";
  const typed = "typed" in box.dataset;
  let shown = 0;
  for (const row of box.querySelectorAll("[data-name]")) {
    row.hidden = !(row.dataset.name.includes(q) && (!g || row.dataset.g === g) && (q || !typed));
    shown += !row.hidden;
  }
  const none = box.querySelector("[data-none]"), hint = box.querySelector("[data-hint]");
  if (none) none.hidden = shown > 0 || (typed && !q);
  if (hint) hint.hidden = !!q;
}
function start() {
  window.ShadowFinanceOpen = true;              // the inventory's crest button comes back here
  school = school || (copy.schools.find(([c]) => c === "bis-algiers") || copy.schools[0] || [""])[0];
  staleBar();
  screen("app");
  const want = decodeURIComponent(location.hash.slice(1));
  if (want in copy.pages) show(want); else home();
}

// ── Wiring ──────────────────────────────────────────────────────────────────────────────────────────────────────
addEventListener("hashchange", () => {
  if (!copy) return;
  const k = decodeURIComponent(location.hash.slice(1));
  if (k in copy.pages) show(k); else if (!k) home();
});
document.addEventListener("click", (e) => {
  const t = e.target.closest(".ph-tile[data-urls]");   // the inventory's tiles are inventory.js's
  if (t) {
    e.preventDefault();
    const urls = JSON.parse(t.dataset.urls);
    return go(urls[school] || urls[Object.keys(urls).find((s) => s !== "both")] || Object.values(urls)[0]);
  }
  const lang = e.target.closest("#app [data-lang]");
  if (lang) return setLook({ lang: lang.dataset.lang });
  if (e.target.closest("[data-look-mode]")) return setLook({ mode: look.mode === "light" ? "dark" : "light" });
  const sw = e.target.closest(".ph-schools [data-school]");   // the home screen's switch (pages have data-school too)
  if (sw) { school = sw.dataset.school; return home(); }
  if (e.target.closest("[data-home]")) { e.preventDefault(); if (location.hash) location.hash = ""; return home(); }
  if (e.target.closest("[data-back]")) return history.length > 1 ? history.back() : home();
  if (e.target.closest("[data-card-close], #card [data-close], #card [data-fee-close]")) { e.preventDefault(); return closeCard(); }
  const pdf = e.target.closest("[data-pdf-open], [data-pdf-save], [data-pdf-share]");
  if (pdf) {
    e.preventDefault();
    return pdfAction(pdf.closest("[data-pdf]"), "pdfOpen" in pdf.dataset ? "open" : "pdfSave" in pdf.dataset ? "save" : "share");
  }
  if (e.target.matches("#card")) return closeCard();          // a tap on the dark shade around the card
  const chip = e.target.closest(".pp-chips button");
  if (chip) {
    chip.parentNode.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === chip));
    return filter(chip.closest("[data-filter]"), chip.dataset.g);
  }
  const a = e.target.closest("#page a[href], #card a[href]");
  if (!a) return;
  const href = a.getAttribute("href");
  if (href.startsWith("#") || /^(tel|mailto):/.test(href)) return;   // calls and emails open the phone's own apps
  e.preventDefault();
  go(pageKey(href));
});
document.addEventListener("input", (e) => { if (e.target.matches("[data-search]")) filter(e.target.closest("[data-filter]")); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeCard(); });
document.addEventListener("submit", (e) => {
  const form = e.target;
  if (form.matches("[data-unlock]")) return;
  e.preventDefault();
  if ((form.getAttribute("method") || "get").toLowerCase() !== "get") return toast("Read only.");
  const action = form.getAttribute("action") || current.split("?")[0];
  go(pageKey(action + "?" + new URLSearchParams(new FormData(form)).toString()));
});
document.addEventListener("change", (e) => {
  const el = e.target;
  if (el.matches("#page [data-go]") && el.value) go(pageKey(el.value));
  else if (el.matches("#page [data-submit]") && el.form) el.form.requestSubmit();
});
$("[data-unlock]").addEventListener("submit", async (e) => {
  e.preventDefault();
  const buf = await load("pending") || await load("file");
  if (!buf) return screen("welcome");
  busy(true);
  try {
    const p = parts(buf), key = await keyFrom(e.target.code.value, p);
    copy = await unseal(buf, key);           // fails here when the code is wrong
    await save("key", { salt: p.saltHex, key });
    await save("file", buf);
    e.target.reset();
    if (copy.revoked) { await wipe(); copy = null; screen("welcome"); return toast("Your access was stopped by the director."); }
    start();
  } catch { toast("Wrong phone code."); } finally { busy(false); }
});
document.querySelector("[data-signin]").addEventListener("click", refresh);
document.querySelectorAll("[data-refresh]").forEach((b) => b.addEventListener("click", refresh));
document.querySelector("[data-signout]").addEventListener("click", async () => {
  closeCard(); await wipe(); copy = null; location.hash = ""; window.ShadowFinanceOpen = false;
  if (window.google && google.accounts) google.accounts.id.disableAutoSelect();
  screen("welcome");
});
document.querySelector("[data-file]").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  if (f) { busy(true); try { await openBlob(await f.arrayBuffer(), true); } catch (err) { toast(err.message); } finally { busy(false); } }
});

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
(async () => {                                   // open what this phone already has, even without internet
  const buf = await load("file").catch(() => null);
  if (buf) {
    await openBlob(buf, false).catch(() => screen("welcome"));
    if (stale() && navigator.onLine) quietUpdate();
  } else if (window.ShadowInventory && window.ShadowInventory.signedIn()) window.ShadowInventory.open();   // inventory only
  else screen("welcome");
})();
