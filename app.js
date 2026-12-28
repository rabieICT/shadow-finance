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
    if (!window.google || !google.accounts) return no(new Error("Google sign-in did not load: check the internet."));
    google.accounts.oauth2.initTokenClient({
      client_id: CFG.clientId, scope: SCOPE, prompt: "", login_hint: (kept && kept.email) || "",
      callback: (r) => {
        if (r.error) return no(new Error(r.error_description || r.error));
        save("google", { token: r.access_token, until: Date.now() + (Number(r.expires_in) || 3600) * 1000,
                         email: (kept && kept.email) || "" }).catch(() => {}).finally(() => ok(r.access_token));
      },
      error_callback: (e) => no(new Error(e.type === "popup_closed" ? "Sign-in closed." : "Sign-in failed.")),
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
    toast(e.message);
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
  $("[data-title]").textContent = tab ? tab[1] : "";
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

// ── Home: one tile per section, Finance apart from People and attendance (director's choice, 2026-11-29) and from
// Research and documents (2026-12-27) ──────────────────────────────────────────────────────────────────────────
function homeMode(on) {
  $("#home").hidden = !on; $("#page").hidden = on;
  $("[data-brand]").hidden = !on; $("[data-back]").hidden = on; $("[data-title]").hidden = on;
  $("[data-home]").setAttribute("aria-current", on ? "page" : "false");
}
function tile([, title, icon, urls, colour]) {
  const a = document.createElement("a");
  a.href = "#"; a.className = `ph-tile ${colour || ""}`; a.dataset.urls = JSON.stringify(urls);
  a.innerHTML = `<svg class="icon" aria-hidden="true"><use href="sprite.svg#i-${icon}"></use></svg>`;
  a.append(Object.assign(document.createElement("span"), { textContent: title }));
  return a;
}
function home() {
  closeCard();
  current = "";
  const tabs = copy.tabs.filter(([, , , urls]) => Object.keys(urls).length), box = $("#home");
  box.replaceChildren();
  if (copy.schools.length > 1) {                 // the school the tiles open
    const sw = Object.assign(document.createElement("div"), { className: "ph-schools" });
    for (const [code, label] of copy.schools) {
      const b = Object.assign(document.createElement("button"), { type: "button", textContent: label });
      b.dataset.school = code;
      b.setAttribute("aria-pressed", code === school ? "true" : "false");
      sw.append(b);
    }
    box.append(sw);
  }
  for (const [label, mine] of [["Finance", tabs.filter((t) => !["fin-pe", "fin-mo"].includes(t[4]))],
                               ["People and attendance", tabs.filter((t) => t[4] === "fin-pe")],
                               ["Research and documents", tabs.filter((t) => t[4] === "fin-mo")]]) {
    if (!mine.length) continue;
    const grid = Object.assign(document.createElement("div"), { className: "ph-tiles" });
    grid.append(...mine.map(tile));
    box.append(Object.assign(document.createElement("h2"), { className: "ph-group", textContent: label }), grid);
  }
  if (window.ShadowInventory) {                  // its own door (inventory.js): email + password, live from Supabase
    const grid = Object.assign(document.createElement("div"), { className: "ph-tiles" }), a = tile([, "School Inventory", "box", {}, "fin-inv"]);
    delete a.dataset.urls; a.dataset.invOpen = "";
    grid.append(a);
    box.append(Object.assign(document.createElement("h2"), { className: "ph-group", textContent: "School Inventory" }), grid);
  }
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
  $("[data-who]").textContent = copy.name;
  const made = new Date(copy.made);
  $("[data-made]").textContent = "Updated " + made.toLocaleDateString("en-GB") + " " + made.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  window.ShadowFinanceOpen = true;              // the inventory's crest button comes back here
  school = school || (copy.schools.find(([c]) => c === "bis-algiers") || copy.schools[0] || [""])[0];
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
  if (buf) await openBlob(buf, false).catch(() => screen("welcome"));
  else if (window.ShadowInventory && window.ShadowInventory.signedIn()) window.ShadowInventory.open();   // inventory only
  else screen("welcome");
})();
