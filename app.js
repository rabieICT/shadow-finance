"use strict";
// School Shadow · Finance on the phone (finance/phone.py). Read only: signs in with Google, downloads this user's
// encrypted copy from Google Drive, opens it with the phone code and shows the pages Shadow rendered for them. Nothing
// is sent anywhere else; nothing can be changed. The copy and the key (never the code) stay on this phone until
// Sign out.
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
  if (b.length < 40 || String.fromCharCode(...b.slice(0, 4)) !== "SSF1") throw new Error("This is not a Shadow copy.");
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
function token() {
  return new Promise((ok, no) => {
    if (!window.google || !google.accounts) return no(new Error("Google sign-in did not load: check the internet."));
    google.accounts.oauth2.initTokenClient({
      client_id: CFG.clientId, scope: SCOPE,
      callback: (r) => (r.error ? no(new Error(r.error_description || r.error)) : ok(r.access_token)),
      error_callback: (e) => no(new Error(e.type === "popup_closed" ? "Sign-in closed." : "Sign-in failed.")),
    }).requestAccessToken();
  });
}
async function drive(tok, path) {
  for (const wait of [1500, 4000, 0]) {          // a temporary network error: try again
    const r = await fetch(API + path, { headers: { Authorization: `Bearer ${tok}` } }).catch(() => null);
    if (r && r.ok) return r;
    if ((r && r.status < 500) || !wait) throw new Error(r ? `Google Drive said ${r.status}.` : "No internet connection.");
    await new Promise((ok) => setTimeout(ok, wait));
  }
}
async function download() {
  const tok = await token();
  const me = (await (await drive(tok, "/about?fields=user(emailAddress)")).json()).user.emailAddress.toLowerCase();
  const name = `Finance - ${me}.ssf`.replace(/'/g, "\\'");
  const q = encodeURIComponent(`name='${name}' and properties has { key='shadow' and value='finance-phone' } and trashed=false`);
  const { files } = await (await drive(tok, `/files?q=${q}&fields=files(id)&pageSize=1`)).json();
  if (!files || !files.length) throw Object.assign(new Error(`No Finance copy is shared with ${me}. Ask the director.`), { gone: true });
  return (await drive(tok, `/files/${files[0].id}?alt=media`)).arrayBuffer();
}

// ── Screens ─────────────────────────────────────────────────────────────────────────────────────────────────────
function screen(id) { for (const s of ["welcome", "unlock", "app"]) $("#" + s).hidden = s !== id; }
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
function go(k) {
  if (!k) return;
  if (/[?&]format=/.test(k)) return toast("Excel and PDF downloads are only on the computer at school.");
  if (!(k in copy.pages)) return toast("This page is not in the phone copy.");
  location.hash = encodeURIComponent(k);
}
function show(k) {
  current = k;
  $("#page").innerHTML = copy.pages[k];          // pages rendered by Shadow itself, escaped there, then encrypted
  const school = schoolOf(k);
  for (const a of document.querySelectorAll("[data-tabs] a")) {
    const urls = JSON.parse(a.dataset.urls), mine = Object.values(urls).includes(k) || a.dataset.tab === tabOf(k);
    a.setAttribute("aria-current", mine ? "page" : "false");
    a.dataset.go = urls[school] || urls[Object.keys(urls).find((s) => s !== "both")] || Object.values(urls)[0];
  }
  window.scrollTo(0, 0);
}
function tabOf(k) {   // the section a page belongs to: the tab whose first page has the longest common path
  let best = "", len = 0;
  for (const [tab, , , urls] of copy.tabs) for (const u of Object.values(urls)) {
    const path = u.split("?")[0];
    if (k.startsWith(path) && path.length > len) { best = tab; len = path.length; }
  }
  return best;
}
function start() {
  $("[data-who]").textContent = copy.name;
  const made = new Date(copy.made);
  $("[data-made]").textContent = "Updated " + made.toLocaleDateString("en-GB") + " " + made.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const tabs = $("[data-tabs]");
  tabs.replaceChildren(...copy.tabs.filter(([, , , urls]) => Object.keys(urls).length).map(([tab, title, icon, urls]) => {
    const a = document.createElement("a");
    a.href = "#"; a.dataset.tab = tab; a.dataset.urls = JSON.stringify(urls);
    a.innerHTML = `<svg class="icon" aria-hidden="true"><use href="sprite.svg#i-${icon}"></use></svg>`;
    a.append(Object.assign(document.createElement("span"), { textContent: title }));
    return a;
  }));
  screen("app");
  const want = decodeURIComponent(location.hash.slice(1));
  show(want in copy.pages ? want : copy.start);
}

// ── Wiring ──────────────────────────────────────────────────────────────────────────────────────────────────────
addEventListener("hashchange", () => { const k = decodeURIComponent(location.hash.slice(1)); if (copy && k in copy.pages) show(k); });
document.addEventListener("click", (e) => {
  const tab = e.target.closest("[data-tabs] a");
  if (tab) { e.preventDefault(); return go(tab.dataset.go); }
  const a = e.target.closest("#page a[href]");
  if (!a) return;
  const href = a.getAttribute("href");
  if (href.startsWith("#")) return;
  e.preventDefault();
  go(pageKey(href));
});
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
document.querySelector("[data-refresh]").addEventListener("click", refresh);
document.querySelector("[data-signout]").addEventListener("click", async () => {
  await wipe(); copy = null; location.hash = "";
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
  if (buf) await openBlob(buf, false).catch(() => screen("welcome")); else screen("welcome");
})();
