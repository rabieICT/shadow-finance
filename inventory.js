"use strict";
// School Inventory on the phone (plan docs/superpowers/plans/2026-12-28-inventory-phone.md). Its own door, beside
// Finance's Google one: the email + password of the inventory account (a Supabase sign-in made by Shadow,
// inventory/phone.py); then the phone asks Supabase directly, live. What a person may see is decided by Supabase
// itself (inventory/supabase-phone.sql: their school only), never by this page. Plain JavaScript, no library.
// Search, rooms by floor, item card with its photo; add one item or many, with a photo from the camera (not for the
// founder: Supabase refuses it anyway).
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
      if (writes()) tiles.append(tile("add", "plus", t("add_asset")));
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
      field("lbl_price", a.price !== null && a.price !== undefined && `${Number(a.price).toLocaleString("fr-FR")} DZD`);
      field("lbl_brand", a.brand); field("lbl_model_name", a.model_name); field("lbl_serial", a.serial);
      field("lbl_description", a.description); field("lbl_supplier", a.supplier);
      field("lbl_purchase_date", day(a.purchase_date)); field("lbl_warranty_until", day(a.warranty_until));
      field("lbl_notes", a.notes);
      field("complete", `${a.completeness} %`);
      box.append(dl);
      if (writes()) box.append(photoButtons("data-inv-photo", a.code));
      const first = (a.photos || []).sort((x, y) => x.order - y.order)[0];
      if (first) preview(first).then((url) => {
        if (!url) return;
        pic.replaceChildren(Object.assign(el("img"), { src: url, alt: a.name }));
      });
      return box;
    },
  };

  // ── Adding: one item, or the same item 2 to 200 times (inv_add_assets gives the Asset IDs and writes the History)
  PAGES.add = async () => {
    const [cats, campuses] = await Promise.all([
      rest("inventory_category?select=id,name,icon,order,types:inventory_itemtype(id,name,icon,order)&order=order,name"),
      rest("inventory_campus?select=name,inventory_building(inventory_floor(name,order,inventory_room(id,name)))" +
        `&school=eq.${enc(school)}&order=name`)]);
    const form = el("form", "inv-form");
    form.dataset.invAdd = "";
    const row = (label, input) => { const l = el("label", "", t(label)); l.append(input); form.append(l); return input; };
    const input = (name, type = "text") => Object.assign(el("input"), { name, type, autocomplete: "off" });
    const select = (name, groups) => {
      const sel = Object.assign(el("select"), { name });
      sel.append(Object.assign(el("option", "", "—"), { value: "" }));
      for (const [label, items] of groups) {
        const parent = label ? Object.assign(el("optgroup"), { label }) : sel;
        for (const [value, text] of items) parent.append(Object.assign(el("option", "", text), { value }));
        if (label && items.length) sel.append(parent);
      }
      return sel;
    };
    const named = (x) => `${x.icon || ""} ${x.name}`.trim(), byOrder = (a, b) => a.order - b.order || a.name.localeCompare(b.name);
    row("lbl_item_type", select("item_type_id", cats.map((c) => [named(c), c.types.sort(byOrder).map((x) => [x.id, named(x)])])));
    row("lbl_name", input("name")).placeholder = t("ph_name_hint");
    row("lbl_category", select("category_id", [["", cats.map((c) => [c.id, named(c)])]]));
    const floors = campuses.flatMap((c) => c.inventory_building.flatMap((b) => b.inventory_floor.map((f) => ({ ...f, campus: c.name }))))
      .sort(byOrder);
    row("lbl_room", select("room_id", floors.map((f) => [campuses.length > 1 ? `${f.campus} · ${f.name}` : f.name,
      f.inventory_room.sort((a, b) => a.name.localeCompare(b.name)).map((r) => [r.id, r.name])])));
    row("lbl_condition", select("condition", [["", CONDITIONS.map((c) => [c, t("cond_" + c)])]]));
    row("lbl_status", select("status", [["", STATUSES.map((c) => [c, t("st_" + c)])]]));
    Object.assign(row("lbl_price", input("price", "number")), { min: 0, step: "0.01", inputMode: "decimal", placeholder: "DZD" });
    for (const f of ["brand", "model_name", "serial"]) row("lbl_" + f, input(f));
    row("lbl_notes", Object.assign(el("textarea"), { name: "notes", rows: 2 }));
    Object.assign(row("lbl_count", input("count", "number")), { value: 1, min: 1, max: 200, inputMode: "numeric" });
    form.append(photoButtons("data-inv-pick"), Object.assign(el("div", "inv-thumb"), { hidden: true }));
    form.append(Object.assign(el("button", "btn btn-primary ph-wide", t("save")), { type: "submit" }));
    const box = el("div");
    box.append(el("h2", "inv-h", t("add_asset")), form);
    picked = null;
    return box;
  };
  const CONDITIONS = ["new", "good", "fair", "poor", "broken"];
  const STATUSES = ["in_use", "storage", "maintenance", "damaged", "missing", "retired", "written_off"];
  const writes = () => me && me.role !== "founder";
  let picked = null;                             // the photo chosen on the add page, sent once the item has its ID
  function photoButtons(data, code) {            // camera, or a picture already on the phone
    const box = el("div", "inv-photos");
    for (const [label, camera] of [["take_photo", true], ["from_gallery", false]]) {
      const l = el("label", "btn", t(label)), f = Object.assign(el("input"), { type: "file", accept: "image/*", hidden: true });
      if (camera) f.setAttribute("capture", "environment");
      f.setAttribute(data, code || "");
      l.append(f); box.append(l);
    }
    return box;
  }

  // Photos, as the computer page shrinks them (static/shadow/js/inventory.js): full = longest side 1 600 px, WebP 0.82
  // (JPEG where the phone cannot write WebP); preview = 640 px, made smaller until it is at most 50 KB. Both go into the
  // private bucket under a random name, then inv_add_photo records them (it checks the sizes in Storage itself).
  const PHOTO = { full: 1600, small: 640, q: 0.82, smallQ: 0.75, smallMax: 50 * 1024 };
  const blobOf = (canvas, type, q) => new Promise((ok, bad) => canvas.toBlob((b) => (b ? ok(b) : bad(new Error("toBlob"))), type, q));
  function drawn(img, side) {
    const k = Math.min(1, side / Math.max(img.width, img.height)), c = el("canvas");
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return c;
  }
  async function shrink(file) {
    const img = await createImageBitmap(file, { imageOrientation: "from-image" });
    const big = drawn(img, PHOTO.full);
    let full = await blobOf(big, "image/webp", PHOTO.q);
    const type = full.type === "image/webp" ? "image/webp" : "image/jpeg";   // Safari writes PNG when asked for WebP
    if (type !== "image/webp") full = await blobOf(big, type, PHOTO.q);
    let side = PHOTO.small, q = PHOTO.smallQ, small;
    for (;;) {
      small = await blobOf(drawn(img, side), type, q);
      if (small.size <= PHOTO.smallMax || side < 240) break;
      if (q > 0.35) q -= 0.1; else side = Math.round(side * 0.8);
    }
    img.close();
    return { full, small, type, ext: type === "image/webp" ? "webp" : "jpg", width: big.width, height: big.height };
  }
  const hex = (buf) => [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, "0")).join("");
  async function sendPhoto(code, file) {
    const p = await shrink(file), key = hex(crypto.getRandomValues(new Uint8Array(16)));
    for (const [folder, blob] of [["photos", p.full], ["previews", p.small]]) {
      await call(`/storage/v1/object/${BUCKET}/${folder}/${key}.${p.ext}`, { method: "POST", body: blob, headers: { "Content-Type": p.type } });
    }
    await rpc("inv_add_photo", { p_code: code, p_room: null, p_key: key, p_ext: p.ext, p_width: p.width, p_height: p.height,
                                 p_sha256: hex(await crypto.subtle.digest("SHA-256", await p.full.arrayBuffer())) });
  }
  async function addItems(f) {
    const v = Object.fromEntries(new FormData(f));
    const n = Math.max(1, Math.min(200, Number(v.count) || 1));
    if (!v.name.trim() && !v.item_type_id) throw new Error(t("name_required"));
    delete v.count;
    const codes = await rpc("inv_add_assets", { p: { ...v, school }, how_many: n });
    toast(n > 1 ? t("bulk_saved").replace("{n}", n).replace("{first}", codes[0]).replace("{last}", codes[codes.length - 1])
      : `${t("saved")} ${codes[0]}`);
    const photo = n === 1 ? picked : null;
    picked = null;
    if (photo) {
      try { await sendPhoto(codes[0], photo); } catch (e) { toast(`${t("ph_photo_failed")} ${e.message}`); }
    }
    const view = n === 1 ? ["item", codes[0]] : v.room_id ? ["room", v.room_id] : ["home"];
    history.replaceState({ inv: view }, "");   // Back never reopens the form that was sent
    return draw(view);
  }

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
  document.addEventListener("change", async (e) => {
    const f = e.target;
    if (f.matches("#inv [data-inv-pick]") && f.files[0]) {     // the add page: shown now, sent after saving
      picked = f.files[0];
      const th = $("#inv .inv-thumb"), url = URL.createObjectURL(picked);
      photoUrls.push(url);
      th.replaceChildren(Object.assign(el("img"), { src: url, alt: "" }));
      th.hidden = false;
    } else if (f.matches("#inv [data-inv-photo]") && f.files[0]) {   // an item's card: sent at once
      busy(true);
      try { await sendPhoto(f.getAttribute("data-inv-photo"), f.files[0]); toast(t("saved")); draw(history.state.inv); }
      catch (err) { toast(`${t("ph_photo_failed")} ${err.message}`); } finally { busy(false); }
    }
  });
  document.addEventListener("input", (e) => {   // many at once: no photo (one photo cannot show 200 items)
    if (!e.target.matches("#inv [data-inv-add] input[name=count]")) return;
    const many = Number(e.target.value) > 1;
    $("#inv .inv-photos").hidden = many;
    if (many) { picked = null; $("#inv .inv-thumb").hidden = true; }
  });
  document.addEventListener("submit", async (e) => {
    const f = e.target;
    if (f.matches("[data-inv-add]")) {
      e.preventDefault(); e.stopImmediatePropagation();
      const button = f.querySelector("button[type=submit]");
      if (button.disabled) return;
      button.disabled = true;                    // a second tap never adds the item twice
      busy(true);
      try { await addItems(f); } catch (err) { toast(err.message); button.disabled = false; } finally { busy(false); }
      return;
    }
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
