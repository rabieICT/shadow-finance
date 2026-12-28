"use strict";
// School Inventory on the phone (plan docs/superpowers/plans/2026-12-28-inventory-phone.md). Its own door, beside
// Finance's Google one: the email + password of the inventory account (a Supabase sign-in made by Shadow,
// inventory/phone.py); then the phone asks Supabase directly, live. What a person may see is decided by Supabase
// itself (inventory/supabase-phone.sql: their school only), never by this page. Plain JavaScript, no library.
// Step 3: search, rooms by floor, item card with its photo (read only).
(() => {
  const CFG = window.SHADOW_PHONE || {};
  const BASE = (CFG.supabaseUrl || "").replace(/\/$/, ""), KEY = CFG.supabaseKey || "", BUCKET = CFG.bucket || "inventory";
  const STRINGS = window.INV_STRINGS || {};
  const KEEP = "bis-inventory";                  // the sign-in kept on this phone (Supabase's own pass + refresh)
  const $ = (s, r = document) => r.querySelector(s);
  let sess = null, me = null, lang = "en", school = "", schools = [], photoUrls = [];
  try { sess = JSON.parse(localStorage.getItem(KEEP) || "null"); } catch { sess = null; }

  const t = (k) => (STRINGS[k] && (STRINGS[k][lang] || STRINGS[k].en)) || k;
  function el(tag, cls, text) {                  // every value goes in as text: nothing from the database is HTML
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }
  const toast = (text) => {
    const box = $("[data-toast]");
    box.textContent = text; box.hidden = false;
    clearTimeout(toast.timer); toast.timer = setTimeout(() => { box.hidden = true; }, 3500);
  };
  const busy = (on) => document.body.classList.toggle("ph-busy", on);
  const day = (iso) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "");   // DD/MM/YYYY

  // ── Supabase: sign-in, its pass renewed before it runs out, and the questions ─────────────────────────────────
  class SignedOut extends Error {}
  async function token(grant, body) {
    const r = await fetch(`${BASE}/auth/v1/token?grant_type=${grant}`, {
      method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" }, body: JSON.stringify(body),
    }).catch(() => null);
    if (!r) throw new Error(t("ph_offline"));
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      if (grant === "refresh_token") { forget(); throw new SignedOut(t("ph_again")); }
      throw new Error(r.status === 400 ? t("ph_wrong") : `Supabase ${r.status}`);
    }
    sess = { access: j.access_token, refresh: j.refresh_token, until: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
    localStorage.setItem(KEEP, JSON.stringify({ ...sess, school }));
  }
  async function pass() {
    if (!sess || !sess.refresh) throw new SignedOut(t("ph_again"));
    if (!sess.access || sess.until < Date.now() + 60000) await token("refresh_token", { refresh_token: sess.refresh });
    return sess.access;
  }
  async function call(path, opts = {}) {
    for (const wait of [1500, 4000, 0]) {        // a temporary network error: try again
      const r = await fetch(BASE + path, { ...opts, headers: { apikey: KEY, Authorization: `Bearer ${await pass()}`,
        "Content-Type": "application/json", ...(opts.headers || {}) } }).catch(() => null);
      if (r && r.ok) return r;
      if (r && r.status === 401 && wait) { sess.until = 0; continue; }   // the pass ran out: renew it once
      if ((r && r.status < 500) || !wait) {
        const j = r ? await r.json().catch(() => ({})) : {};
        throw new Error(r ? j.message || j.error || `Supabase ${r.status}` : t("ph_offline"));
      }
      await new Promise((ok) => setTimeout(ok, wait));
    }
  }
  const rest = (q) => call(`/rest/v1/${q}`).then((r) => r.json());
  const rpc = (fn, args = {}) => call(`/rest/v1/rpc/${fn}`, { method: "POST", body: JSON.stringify(args) }).then((r) => r.json());
  function forget() {
    sess = me = null;
    localStorage.removeItem(KEEP);
  }

  // ── Screens: the sign-in and the inventory itself (Finance's screens are hidden meanwhile) ─────────────────────
  function screen(id) {
    for (const s of document.querySelectorAll("body > .ph-screen, #app, #inv")) s.hidden = s.id !== id;
  }
  function login() {
    screen("inv-login");
    $("#inv-login input[name=email]").focus();
  }
  async function open() {
    busy(true);
    try {
      if (!me) {
        me = await rpc("inv_who");
        if (!me) { forget(); throw new SignedOut(t("ph_no_access")); }
        lang = ["en", "fr", "ar"].includes(me.lang) ? me.lang : "en";
        schools = await rest("inventory_school?select=key,name&order=name");
        const kept = JSON.parse(localStorage.getItem(KEEP) || "{}").school;
        school = [me.school, kept].find((s) => s && schools.some((x) => x.key === s)) || (schools[0] || {}).key || "";
      }
      screen("inv");
      $("#inv").dir = lang === "ar" ? "rtl" : "ltr";
      $("#inv").lang = lang;
      history.replaceState({ inv: ["home"] }, "");
      draw(["home"]);
    } catch (e) {
      e instanceof SignedOut ? login() : screen(window.ShadowFinanceOpen ? "app" : "welcome");
      toast(e.message);
    } finally { busy(false); }
  }
  function go(view) {                            // a new page: the phone's back button returns to the one before
    history.pushState({ inv: view }, "");
    draw(view);
  }
  addEventListener("popstate", (e) => { if (e.state && e.state.inv && !$("#inv").hidden) draw(e.state.inv); });

  async function draw(view) {
    const [kind, arg] = view, main = $("#inv-main");
    for (const u of photoUrls) URL.revokeObjectURL(u);
    photoUrls = [];
    $("#inv [data-inv-back]").hidden = kind === "home";
    $("#inv [data-inv-title]").textContent = kind === "home" ? t("inventory") : "";
    busy(true);
    try {
      const page = await PAGES[kind](arg);
      main.replaceChildren(page);
      window.scrollTo(0, 0);
    } catch (e) {
      if (e instanceof SignedOut) { login(); }
      toast(e.message);
    } finally { busy(false); }
  }

  // ── The pages ─────────────────────────────────────────────────────────────────────────────────────────────────
  const ROW = "code,name,status,item_type:inventory_itemtype(icon),room:inventory_room(name)";
  const PAGES = {
    async home() {
      const box = el("div", "inv-home");
      const who = el("p", "inv-who");
      who.append(el("b", "", me.name), " · ", t("role_" + me.role));
      box.append(who);
      if (schools.length > 1) {
        const sw = el("div", "ph-schools");
        for (const s of schools) {
          const b = el("button", "", s.name);
          b.type = "button"; b.dataset.invSchool = s.key;
          b.setAttribute("aria-pressed", s.key === school ? "true" : "false");
          sw.append(b);
        }
        box.append(sw);
      }
      const form = el("form", "inv-find");
      form.dataset.invSearch = "";
      const q = el("input");
      Object.assign(q, { type: "search", name: "q", placeholder: t("ph_search_hint"), autocomplete: "off", required: true, minLength: 2 });
      form.append(q, Object.assign(el("button", "btn btn-primary", t("search")), { type: "submit" }));
      box.append(form);
      const tiles = el("div", "ph-tiles");
      tiles.append(tile("rooms", "box", t("ph_rooms_by_floor")));
      box.append(tiles);
      if (me.role === "founder") box.append(el("p", "xs dim", t("read_only")));
      return box;
    },

    async search(q) {
      const clean = q.replace(/[",()*%\\]/g, " ").trim();
      const like = ["code", "name", "serial", "brand"].map((c) => `${c}.ilike."*${clean}*"`).join(",");
      const rows = await rest(`inventory_asset?select=${ROW}&school=eq.${enc(school)}&or=(${enc(like)})&order=code&limit=60`);
      if (rows.length === 1 && rows[0].code.toUpperCase() === clean.toUpperCase()) return PAGES.item(rows[0].code);
      const box = el("div");
      box.append(el("h2", "inv-h", `${t("search")}: ${q}`), list(rows));
      return box;
    },

    async rooms() {
      const campuses = await rest("inventory_campus?select=id,name,inventory_building(id,inventory_floor(id,name,order," +
        `inventory_room(id,name,icon,room_type:inventory_roomtype(icon))))&school=eq.${enc(school)}&order=name`);
      const box = el("div");
      box.append(el("h2", "inv-h", t("ph_rooms_by_floor")));
      let any = false;
      for (const c of campuses) {
        if (campuses.length > 1) box.append(el("h3", "inv-campus", c.name));
        const floors = c.inventory_building.flatMap((b) => b.inventory_floor)
          .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
        for (const f of floors) {
          const rooms = f.inventory_room.sort((a, b) => a.name.localeCompare(b.name));
          if (!rooms.length) continue;
          any = true;
          box.append(el("h4", "inv-floor", f.name));
          const ul = el("ul", "inv-list");
          for (const r of rooms) {
            const a = link(["room", r.id]);
            a.append(el("span", "inv-ico", r.icon || (r.room_type && r.room_type.icon) || "🚪"), el("span", "grow", r.name));
            ul.append(li(a));
          }
          box.append(ul);
        }
      }
      if (!any) box.append(el("p", "dim", t("no_rooms")));
      return box;
    },

    async room(id) {
      const [room] = await rest(`inventory_room?select=name,floor:inventory_floor(name)&id=eq.${Number(id)}`);
      if (!room) throw new Error(t("nothing_found"));
      const rows = await rest(`inventory_asset?select=${ROW}&room_id=eq.${Number(id)}&order=code`);
      const box = el("div");
      box.append(el("h2", "inv-h", room.name), el("p", "xs dim", `${room.floor.name} · ${rows.length} ${t("n_items")}`));
      box.append(list(rows, t("no_assets_here")));
      return box;
    },

    async item(code) {
      const [a] = await rest("inventory_asset?select=*,category:inventory_category(name,icon),item_type:inventory_itemtype(name,icon)," +
        `room:inventory_room(name,floor:inventory_floor(name)),photos:inventory_photo(key,ext,order)&code=eq.${enc(code)}`);
      if (!a) throw new Error(t("nothing_found"));
      const box = el("div", "inv-card");
      const pic = el("div", "inv-pic", t("no_photo"));
      box.append(pic);
      const head = el("div", "inv-cardhead");
      head.append(el("h2", "", a.name), el("code", "inv-code", a.code));
      if (a.status) head.append(el("span", `inv-st ${a.status}`, t("st_" + a.status)));
      box.append(head);
      const dl = el("dl", "inv-dl");
      const field = (key, value) => { if (value) dl.append(el("dt", "", t(key)), el("dd", "", value)); };
      field("lbl_category", a.category && `${a.category.icon || ""} ${a.category.name}`.trim());
      field("lbl_item_type", a.item_type && `${a.item_type.icon || ""} ${a.item_type.name}`.trim());
      field("lbl_room", a.room && `${a.room.name} · ${a.room.floor.name}`);
      field("lbl_condition", a.condition && t("cond_" + a.condition));
      field("lbl_brand", a.brand); field("lbl_model_name", a.model_name); field("lbl_serial", a.serial);
      field("lbl_description", a.description); field("lbl_supplier", a.supplier);
      field("lbl_purchase_date", day(a.purchase_date)); field("lbl_warranty_until", day(a.warranty_until));
      field("lbl_notes", a.notes);
      field("complete", `${a.completeness} %`);
      box.append(dl);
      const first = (a.photos || []).sort((x, y) => x.order - y.order)[0];
      if (first) preview(first).then((url) => {
        if (!url) return;
        pic.replaceChildren(Object.assign(el("img"), { src: url, alt: a.name }));
      });
      return box;
    },
  };

  // The ≈ 50 KB preview kept online (the full photo lives on the director's laptop), read with this sign-in's pass.
  async function preview(p) {
    try {
      const r = await call(`/storage/v1/object/authenticated/${BUCKET}/previews/${p.key}.${p.ext}`);
      const url = URL.createObjectURL(await r.blob());
      photoUrls.push(url);
      return url;
    } catch { return null; }
  }

  const enc = encodeURIComponent;
  function link(view) {
    const a = el("a", "inv-row");
    a.href = "#"; a.dataset.invGo = JSON.stringify(view);
    return a;
  }
  const li = (child) => { const x = el("li"); x.append(child); return x; };
  function tile(view, icon, label) {
    const a = link([view]);
    a.className = "ph-tile";
    a.innerHTML = `<svg class="icon" aria-hidden="true"><use href="sprite.svg#i-${icon}"></use></svg>`;
    a.append(el("span", "", label));
    return a;
  }
  function list(rows, empty) {
    if (!rows.length) return el("p", "dim", empty || t("nothing_found"));
    const ul = el("ul", "inv-list");
    for (const r of rows) {
      const a = link(["item", r.code]);
      const text = el("span", "grow");
      text.append(el("b", "", r.name), el("br"), el("small", "dim", [r.code, r.room && r.room.name].filter(Boolean).join(" · ")));
      a.append(el("span", "inv-ico", (r.item_type && r.item_type.icon) || "📦"), text);
      if (r.status) a.append(el("span", `inv-st ${r.status}`, t("st_" + r.status)));
      ul.append(li(a));
    }
    return ul;
  }

  // ── Wiring ────────────────────────────────────────────────────────────────────────────────────────────────────
  document.addEventListener("click", (e) => {
    const g = e.target.closest("#inv [data-inv-go]");
    if (g) { e.preventDefault(); return go(JSON.parse(g.dataset.invGo)); }
    const s = e.target.closest("#inv [data-inv-school]");
    if (s) {
      school = s.dataset.invSchool;
      localStorage.setItem(KEEP, JSON.stringify({ ...sess, school }));
      return draw(["home"]);
    }
    if (e.target.closest("[data-inv-open]")) { e.preventDefault(); return sess ? open() : login(); }
    if (e.target.closest("[data-inv-back]")) return history.back();
    if (e.target.closest("[data-inv-leave]")) return screen(window.ShadowFinanceOpen ? "app" : "welcome");
    if (e.target.closest("[data-inv-signout]")) {
      forget();
      toast(t("ph_signed_out"));
      return screen(window.ShadowFinanceOpen ? "app" : "welcome");
    }
  });
  document.addEventListener("submit", async (e) => {
    const f = e.target;
    if (f.matches("[data-inv-search]")) {
      e.preventDefault(); e.stopImmediatePropagation();
      return go(["search", f.q.value.trim()]);
    }
    if (!f.matches("[data-inv-login]")) return;
    e.preventDefault(); e.stopImmediatePropagation();   // Finance's own form handler never sees it
    if (!BASE || !KEY) return toast("The inventory is not set up in this app yet.");
    busy(true);
    try {
      await token("password", { email: f.email.value.trim().toLowerCase(), password: f.password.value });
      f.reset();
      me = null;
      await open();
    } catch (err) { toast(err.message); } finally { busy(false); }
  }, true);

  window.ShadowInventory = { signedIn: () => !!sess, open: () => (sess ? open() : login()) };
})();
