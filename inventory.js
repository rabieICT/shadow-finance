"use strict";
// School Inventory on the phone (plan docs/superpowers/plans/2026-12-28-inventory-phone.md; screens approved 29 Dec,
// mock-ups ShadowData/exports/mockups/2026-12-29-inventory-phone.html). Its own door, beside Finance's Google one: the
// email + password of the inventory account (a Supabase sign-in made by Shadow, inventory/phone.py); then the phone asks
// Supabase directly, live. What a person may see and change is decided by Supabase itself (inventory/supabase-phone.sql:
// their school, their ticks on the Users page), never by this page: it only hides the buttons they cannot use. The
// person is read again at every page, so a tick changed or an access stopped in Shadow works at the next tap.
// Flow: choose a school → its floors (+ Floor) → a floor's rooms (+ Room, ✎ icon) → a room's items (+ Asset) → an item
// (Edit, Move, Status, Missing, Delete, History). Search and Settings (categories, item types, room types, departments)
// at the bottom. French and day mode at each opening, FR / ENG and dark / light at the top until the app is closed. Plain JavaScript, no library.
(() => {
  const CFG = window.SHADOW_PHONE || {};
  const BASE = (CFG.supabaseUrl || "").replace(/\/$/, ""), KEY = CFG.supabaseKey || "", BUCKET = CFG.bucket || "inventory";
  const STRINGS = window.INV_STRINGS || {}, ICONS = window.INV_ICONS || [];
  const KEEP = "bis-inventory", LOOK = "bis-inventory-look";   // the sign-in; the language and dark / light
  const $ = (s, r = document) => r.querySelector(s);
  let sess = null, me = null, school = "", schools = [], campus = "", photoUrls = [];
  let look = { lang: "fr", mode: "light" };
  try { sess = JSON.parse(localStorage.getItem(KEEP) || "null"); } catch { sess = null; }
  // Every opening starts in French and day mode (director, 30 Dec); photos / icons stays as chosen.
  try { look = { ...JSON.parse(localStorage.getItem(LOOK) || "{}"), lang: "fr", mode: "light" }; } catch { /* the defaults */ }
  school = (sess && sess.school) || "";

  const t = (k) => (STRINGS[k] && (STRINGS[k][look.lang] || STRINGS[k].en)) || k;
  const fill = (k, vars) => Object.entries(vars).reduce((s, [a, b]) => s.replaceAll(`{${a}}`, b), t(k));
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
  const money = (n) => `${Number(n).toLocaleString("fr-FR")} DZD`;
  const can = (p) => !!(me && (me.perms || []).includes(p));
  const enc = encodeURIComponent;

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
    keep();
  }
  const keep = () => localStorage.setItem(KEEP, JSON.stringify({ ...sess, school }));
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
  async function restAll(q) {                    // Supabase answers 1 000 rows at most: ask page after page
    const out = [];
    for (let from = 0; ; from += 1000) {
      const rows = await rest(`${q}&limit=1000&offset=${from}`);
      out.push(...rows);
      if (rows.length < 1000) return out;
    }
  }
  async function count(q) {                     // Supabase says how many rows match ("0-0/812"), sending one only
    const r = await call(`/rest/v1/${q}&limit=1`, { headers: { Prefer: "count=exact" } });
    return Number(((r.headers.get("content-range") || "").split("/")[1]) || 0);
  }
  const rpc = (fn, args = {}) => call(`/rest/v1/rpc/${fn}`, { method: "POST", body: JSON.stringify(args) })
    .then((r) => r.text()).then((x) => (x ? JSON.parse(x) : null));
  function forget() {
    sess = me = null;
    localStorage.removeItem(KEEP);
  }

  // ── Screens, language and dark / light ────────────────────────────────────────────────────────────────────────
  function screen(id) {
    for (const s of document.querySelectorAll("body > .ph-screen, #app, #inv")) s.hidden = s.id !== id;
  }
  function paintLook() {
    for (const box of [$("#inv"), $("#inv-login")]) {
      if (!box) continue;
      box.lang = look.lang;
      box.classList.toggle("inv-light", look.mode === "light");
      for (const b of box.querySelectorAll("[data-inv-lang]")) b.classList.toggle("on", b.dataset.invLang === look.lang);
      for (const x of box.querySelectorAll("[data-inv-t]")) x.textContent = t(x.dataset.invT);
      for (const x of box.querySelectorAll("[data-inv-ph]")) x.placeholder = t(x.dataset.invPh);
      const pics = box.querySelector("[data-inv-pics]");
      if (pics) { pics.classList.toggle("on", look.pics !== false); pics.setAttribute("aria-pressed", look.pics !== false); pics.title = t("ph_pics"); }
    }
    document.body.classList.toggle("inv-light-body", look.mode === "light" && !$("#inv").hidden);
  }
  const saveLook = () => { localStorage.setItem(LOOK, JSON.stringify(look)); paintLook(); };
  function login() {
    screen("inv-login");
    paintLook();
    $("#inv-login input[name=email]").focus();
  }
  async function open() {
    try { look = { ...look, ...JSON.parse(localStorage.getItem(LOOK) || "{}") }; } catch { /* kept */ }   // changed on the home (app.js)
    busy(true);
    try {
      me = await rpc("inv_who");
      if (!me) { forget(); throw new SignedOut(t("ph_no_access")); }
      schools = await rest("inventory_school?select=key,name,code&order=name");
      screen("inv");
      history.replaceState({ inv: ["schools"], school }, "");   // no school chosen for the person (director, 29 Dec)
      await draw(["schools"]);
    } catch (e) {
      e instanceof SignedOut ? login() : screen(window.ShadowFinanceOpen ? "app" : "welcome");
      toast(e.message);
    } finally { busy(false); }
  }
  function go(view) {                            // a new page: the phone's back button returns to the one before
    history.pushState({ inv: view, school }, "");
    return draw(view);
  }
  const swap = (view) => { history.replaceState({ inv: view, school }, ""); return draw(view); };   // Back skips a sent form
  function pick(key) {                           // another school: its own campus, floor and type filters
    school = key; campus = ""; dashFloor = ""; dashRoom = ""; dashType = "";
    keep();
  }
  addEventListener("popstate", (e) => {
    if (!e.state || !e.state.inv || $("#inv").hidden) return;
    if (e.state.school !== undefined && e.state.school !== school) pick(e.state.school);
    draw(e.state.inv);
  });

  async function draw(view) {
    const [kind, arg] = view, main = $("#inv-main");
    if (seen) seen.disconnect();                 // the last page's photos still to read: no longer needed
    for (const u of photoUrls) URL.revokeObjectURL(u);
    photoUrls = [];
    busy(true);
    try {
      me = await rpc("inv_who");                 // read again each time: a changed tick or a stopped access is live
      if (!me) { forget(); throw new SignedOut(t("ph_no_access")); }
      if (kind !== "schools" && !school) return swap(["schools"]);
      const page = await PAGES[kind](arg);
      main.replaceChildren(page);
      foot(kind);
      $("#inv [data-inv-pics]").hidden = !((kind === "dash" && arg === "items") || kind === "room");   // the item lists
      fit(main);
      paintLook();
      window.scrollTo(0, 0);
    } catch (e) {
      if (e instanceof SignedOut) login();
      toast(e.message);
    } finally { busy(false); }
  }
  function foot(kind) {                          // the bar at the bottom: Places, Search, Settings (with the tick)
    const bar = $("#inv [data-inv-foot]");
    bar.hidden = kind === "schools";
    const tabs = [...(can("dashboard") ? [["dash", "📊", "ph_dashboard", ["dash"]]] : []),
      ["floors", "🏢", "ph_places", ["floors", "rooms", "room", "item", "add", "edit", "count"]],
      ["search", "🔎", "search", ["search"]], ...(can("settings") ? [["settings", "⚙️", "ph_settings", ["settings"]]] : [])];
    bar.replaceChildren(...tabs.map(([to, icon, label, on]) => {
      const b = el("button", on.includes(kind) ? "on" : "");
      b.type = "button"; b.dataset.invGo = JSON.stringify([to]);
      b.append(el("span", "", icon), el("span", "", t(label)));
      return b;
    }));
  }

  // ── Small builders ────────────────────────────────────────────────────────────────────────────────────────────
  function link(view, cls) {
    const a = el("a", cls || "inv-card");
    a.href = "#"; a.dataset.invGo = JSON.stringify(view);
    return a;
  }
  function button(text, cls, data) {
    const b = el("button", cls, text);
    b.type = "button";
    Object.assign(b.dataset, data || {});
    return b;
  }
  const addBtn = (label, data) => { const b = button("", "inv-addbtn", data); b.append(el("i", "", "+"), el("span", "", label)); return b; };
  function crumbs(parts) {                       // ‹ path › here   [School ⇄]
    const box = el("div", "inv-crumbs");
    const back = button("‹", "inv-back", { invBack: "" });
    back.setAttribute("aria-label", t("back"));
    box.append(back);
    parts.forEach((p, i) => {
      if (i) box.append(el("span", "inv-sep", "›"));
      box.append(el(i === parts.length - 1 ? "b" : "span", "", p));
    });
    const s = schools.find((x) => x.key === school);
    if (s && schools.length > 1) box.append(button(`${s.name} ⇄`, "inv-schoolpill", { invGo: '["schools"]' }));
    return box;
  }
  function head(title, sub, ...extra) {
    const h = el("div", "inv-head"), h2 = el("h2", "", title);
    if (sub) h2.append(el("small", "", sub));
    h.append(h2, el("span", "grow"), ...extra.filter(Boolean));
    return h;
  }
  const iconOf = (x) => (x && x.icon) || "";
  const roomIcon = (r) => r.icon || (r.room_type && r.room_type.icon) || "🚪";
  const itemIcon = (a) => iconOf(a.item_type) || iconOf(a.category) || "📦";
  const PICS = "photos:inventory_photo(key,ext,order)";   // the item's photos, for its main one in the lists
  // An item's columns as a phone may read them: every one but the value (supabase-phone.sql; values via inv_prices).
  const COLS = "id,code,name,school,status,condition,brand,model_name,serial,description,supplier,notes,purchase_date," +
    "warranty_until,completeness,staff_key,room_id,item_type_id,category_id,department_id";
  const GROUP = { in_use: "ok", storage: "ok", maintenance: "fix", damaged: "fix", missing: "lost" };
  const pill = (st) => el("span", `inv-pill ${GROUP[st] || ""}`, t("st_" + st));
  const byOrder = (a, b) => (a.order || 0) - (b.order || 0) || a.name.localeCompare(b.name);
  const COLORS = ["#facc15", "#67e8f9", "#c4b5fd", "#fda4af", "#86efac", "#fdba74"];
  const level = (f) => String(f.order ?? 0);      // the floor number: -1 basement, 0 ground floor, 1 first floor...
  function bars(items) {                         // in use / to repair / missing, as a thin bar
    const box = el("div", "inv-bars"), n = items.length || 1;
    for (const [g, color] of [["ok", "#22c55e"], ["fix", "#facc15"], ["lost", "#ef4444"]]) {
      const k = items.filter((a) => GROUP[a.status] === g).length;
      if (k) { const s = el("span"); s.style.width = `${Math.max(4, (70 * k) / n)}%`; s.style.background = color; box.append(s); }
    }
    return box;
  }

  // The school's places in one question, and its items (room, status, value) for the counts.
  async function places() {
    const [camps, items] = await Promise.all([
      rest("inventory_campus?select=id,name,inventory_building(id,inventory_floor(id,name,order,inventory_room(id,name,icon," +
        `room_type_id,department_id,staff_key,room_type:inventory_roomtype(name,icon))))&school=eq.${enc(school)}&order=name`),
      restAll(`inventory_asset?select=code,name,room_id,status,item_type_id,category_id,${PICS}&school=eq.${enc(school)}&order=code`)]);
    const floors = [], rooms = new Map();
    for (const c of camps) {
      for (const f of c.inventory_building.flatMap((b) => b.inventory_floor)) {
        f.campus = c; f.rooms = f.inventory_room.sort((a, b) => a.name.localeCompare(b.name));
        for (const r of f.rooms) { r.floor = f; r.items = []; rooms.set(r.id, r); }
        floors.push(f);
      }
    }
    for (const a of items) if (rooms.has(a.room_id)) rooms.get(a.room_id).items.push(a);
    floors.sort(byOrder);
    return { camps, floors, rooms, items };
  }

  // ── The pages ─────────────────────────────────────────────────────────────────────────────────────────────────
  const PAGES = {
    async schools() {
      schools = await rest("inventory_school?select=key,name,code&order=name");
      const camps = await rest("inventory_campus?select=school,inventory_building(inventory_floor(id,inventory_room(id)))");
      const counts = await Promise.all(schools.map((s) => count(`inventory_asset?select=id&school=eq.${enc(s.key)}`)));
      const box = el("div", "inv-schools");
      const hello = el("div", "inv-hello");
      hello.append(Object.assign(el("img", "inv-bigcrest"), { src: "crest.png", alt: "" }), el("h2", "", t("ph_select_school")),
        el("p", "", fill("ph_hello", { name: (me.name || "").split(" ")[0] })));
      box.append(hello);
      schools.forEach((s, i) => {
        const floors = camps.filter((c) => c.school === s.key).flatMap((c) => c.inventory_building.flatMap((b) => b.inventory_floor));
        const card = button("", "inv-school" + (s.key === school ? " on" : ""), { invSchool: s.key });
        card.style.setProperty("--tint", ["#0ea5e9", "#a855f7", "#f97316", "#22c55e", "#ec4899"][i % 5]);
        const text = el("span", "grow");
        text.append(el("b", "", s.name), el("small", "", fill("ph_school_counts", {
          floors: floors.length, rooms: floors.reduce((n, f) => n + f.inventory_room.length, 0), items: counts[i] })));
        card.append(el("span", "inv-badge", s.code), text, el("span", "inv-go", "›"));
        box.append(card);
      });
      box.append(el("p", "inv-soon", t("ph_school_appears")));
      const who = el("div", "inv-who");
      const words = (me.name || "?").split(" ").filter(Boolean);
      who.append(el("span", "inv-ava", words.slice(0, 2).map((w) => w[0]).join("").toUpperCase()));
      const txt = el("span", "grow");
      txt.append(el("b", "", me.name), el("br"), el("small", "", me.role_name || t("role_" + me.role)));
      who.append(txt, button(t("ph_signout"), "inv-link", { invSignout: "" }));
      box.append(who);
      return box;
    },

    async floors() {
      const { camps, floors } = await places();
      if (!camps.some((c) => String(c.id) === campus)) campus = camps.length ? String(camps[0].id) : "";
      const here = floors.filter((f) => String(f.campus.id) === campus);
      const box = el("div");
      box.append(crumbs([t("ph_schools")]));
      box.append(head(t("ph_floors"), fill("ph_floors_n", { n: here.length }),
        can("add_floor") && camps.length && addBtn(t("floor"), { invNewFloor: "" })));
      box.append(searchForm());
      if (camps.length > 1) {
        const chips = el("div", "inv-chips");
        for (const c of camps) chips.append(button(c.name, "inv-chip" + (String(c.id) === campus ? " on" : ""), { invCampus: c.id }));
        box.append(chips);
      }
      const list = el("div", "inv-list");
      for (const [i, f] of here.entries()) {
        const items = f.rooms.flatMap((r) => r.items);
        const card = link(["rooms", f.id]);
        const badge = el("span", "inv-lvl", level(f));
        badge.style.background = COLORS[i % COLORS.length];
        const text = el("span", "grow");
        text.append(el("b", "", f.name), el("small", "", f.rooms.length ? fill("ph_rooms_items", { rooms: f.rooms.length, items: items.length })
          : t("ph_no_rooms_yet")));
        if (items.length) text.append(bars(items));
        card.append(badge, text);
        if (can("places")) card.append(button("✎", "inv-pen", { invEditFloor: f.id, name: f.name, order: f.order }));
        card.append(el("span", "inv-go", "›"));
        list.append(card);
      }
      if (!here.length) list.append(el("p", "inv-empty", t("ph_no_floors")));
      box.append(list);
      return box;
    },

    async rooms(id) {
      const { floors } = await places();
      const f = floors.find((x) => x.id === Number(id));
      if (!f) throw new Error(t("nothing_found"));
      const box = el("div");
      box.append(crumbs([t("ph_floors"), f.name]));
      box.append(head(t("ph_rooms"), `${f.name} · ${fill("ph_rooms_n", { n: f.rooms.length })}`,
        can("add_room") && addBtn(t("room"), { invNewRoom: f.id })));
      const grid = el("div", "inv-grid");
      for (const r of f.rooms) {
        const tile = link(["room", r.id], "inv-tile");
        const lost = r.items.filter((a) => a.status === "missing").length;
        tile.append(el("span", "inv-ic", roomIcon(r)), el("b", "", r.name),
          el("small", "", fill("ph_items_n", { n: r.items.length }) + (lost ? ` · ${fill("ph_missing_n", { n: lost })}` : "")));
        if (can("places")) tile.append(button("✎", "inv-pen", { invEditRoom: r.id }));
        grid.append(tile);
      }
      box.append(grid);
      if (!f.rooms.length) box.append(el("p", "inv-empty", t("ph_no_rooms_yet")));
      return box;
    },

    async room(id) {
      const [r] = await rest(`inventory_room?select=id,name,icon,room_type:inventory_roomtype(icon),floor:inventory_floor(id,name)&id=eq.${Number(id)}`);
      if (!r) throw new Error(t("nothing_found"));
      const rows = await restAll(`inventory_asset?select=code,name,status,item_type:inventory_itemtype(icon),` +
        `category:inventory_category(icon),${PICS}&room_id=eq.${Number(id)}&order=code`);
      const value = can("see_value")   // the values only through inv_prices, with "See values"
        ? (await rpc("inv_prices", { p_school: school, p_room: Number(id) })).reduce((n, x) => n + Number(x.price || 0), 0) : 0;
      const box = el("div");
      box.append(crumbs([r.floor.name, r.name]));
      const h = head(r.name, fill("ph_items_n", { n: rows.length }) + (value ? ` · ${money(value)}` : ""),
        can("add") && addBtn(t("ph_asset"), { invGo: JSON.stringify(["add", r.id]) }));
      h.prepend(el("span", "inv-ic", roomIcon(r)));
      box.append(h);
      const chips = el("div", "inv-chips");
      for (const [g, label] of [["", "ph_all"], ["ok", "st_in_use"], ["fix", "ph_repair"], ["lost", "st_missing"]]) {
        const n = g ? rows.filter((a) => GROUP[a.status] === g).length : rows.length;
        if (g && !n) continue;
        chips.append(button(`${t(label)} ${n}`, "inv-chip" + (g ? "" : " on"), { invFilter: g }));
      }
      box.append(chips, list(rows, t("no_assets_here"), look.pics !== false));
      if (can("move") && rows.length) box.append(button(`📋 ${t("ph_count")}`, "btn ph-wide inv-countbtn", { invGo: JSON.stringify(["count", r.id]) }));
      return box;
    },

    // A room counted by scanning every label (Step 7): ✓ found, ○ not yet, ! of another room, ? unknown. The scans are
    // kept on the phone until "Finish": approved at once or kept as a draft for the computer (inv_count).
    async count(id) {
      const [r] = await rest(`inventory_room?select=id,name,floor:inventory_floor(name)&id=eq.${Number(id)}`);
      if (!r) throw new Error(t("nothing_found"));
      const rows = (await restAll(`inventory_asset?select=code,name,status&room_id=eq.${Number(id)}&order=code`))
        .filter((a) => !["retired", "written_off"].includes(a.status));
      const c = counting(r.id), here = new Set(rows.map((a) => a.code));
      const n = rows.filter((a) => c.found.includes(a.code)).length;
      const box = el("div", "inv-count");
      box.append(crumbs([r.floor.name, r.name, t("ph_count")]));
      box.append(head(`${n} / ${rows.length}`, t("ph_count_found")));
      const bar = el("div", "inv-bars"), s = el("span");
      s.style.width = `${rows.length ? Math.round((100 * n) / rows.length) : 0}%`; s.style.background = "#22c55e";
      bar.append(s);
      box.append(bar, button(`📷 ${t("ph_count_scan")}`, "inv-addbtn ph-wide inv-countscan", { invCountScan: r.id }));
      const line = (mark, cls, a, sub) => { const d = el("div", `inv-cline ${cls}`); d.append(el("b", "", mark), el("span", "grow", `${a.code} · ${a.name || ""}`)); if (sub) d.append(el("small", "", sub)); return d; };
      const other = c.found.filter((x) => !here.has(x));
      if (other.length) {
        const known = await rest(`inventory_asset?select=code,name,room:inventory_room(name)&school=eq.${enc(school)}&code=in.(${other.map(enc).join(",")})`);
        const by = Object.fromEntries(known.map((a) => [a.code, a]));
        for (const x of other) box.append(by[x] ? line("!", "warn", by[x], fill("ph_count_from", { room: by[x].room ? by[x].room.name : "—" })) : line("?", "bad", { code: x }, t("ph_count_unknown")));
      }
      for (const a of rows) box.append(line(c.found.includes(a.code) ? "✓" : "○", c.found.includes(a.code) ? "ok" : "", a, a.status === "missing" ? t("st_missing") : ""));
      const acts = el("div", "inv-sheetbar");
      acts.append(button(t("ph_count_clear"), "btn", { invCountClear: r.id }), el("span", "grow"),
        button(`✓ ${t("ph_count_finish")}`, "inv-addbtn", { invCountFinish: r.id }));
      box.append(acts);
      return box;
    },

    async item(code) {
      const [a] = await rest(`inventory_asset?select=${COLS},category:inventory_category(name,icon),item_type:inventory_itemtype(name,icon),` +
        "room:inventory_room(id,name,floor:inventory_floor(name)),department:inventory_department(name)," +
        `photos:inventory_photo(key,ext,order)&code=eq.${enc(code)}`);
      if (!a) throw new Error(t("nothing_found"));
      const staff = a.staff_key ? (await rest(`inventory_staffname?select=name&school=eq.${enc(a.school)}&key=eq.${enc(a.staff_key)}`))[0] : null;
      const box = el("div", "inv-item");
      box.append(crumbs([a.room ? a.room.name : t("lbl_room"), a.name]));
      const photos = (a.photos || []).sort((x, y) => x.order - y.order);
      const pic = el("div", "inv-photo");
      pic.append(el("span", "inv-ph-empty", itemIcon(a)), el("span", "inv-cnt", `${t("ph_photos")} ${photos.length} / ${MAX_PHOTOS}`));
      if (can("see_value")) a.price = ((await rpc("inv_prices", { p_school: school, p_code: a.code }))[0] || {}).price ?? null;
      if (can("edit") || can("move") || can("edit_value")) pic.append(button(`✎ ${t(can("edit") ? "edit" : can("move") ? "move_status" : "perm_edit_value")}`, "inv-addbtn inv-edit", { invGo: JSON.stringify(["edit", a.code]) }));
      box.append(pic);
      const strip = el("div", "inv-strip");
      photos.forEach((p, i) => preview(p).then((url) => {   // all the previews at once; the main one shown big
        if (!url) return;
        const b = button("", "inv-tn" + (i === 0 ? " on" : ""), { invBig: url, key: p.key });
        b.style.order = i;
        b.append(Object.assign(el("img"), { src: url, alt: "" }));
        if (i === 0) b.append(el("span", "inv-main-badge", t("ph_main")));
        strip.append(b);
        if (i === 0) big(url, true, p.key);
      }));
      box.append(strip);
      if (can("photos")) {
        const acts = el("div", "inv-photoacts");
        acts.hidden = true;
        acts.append(button(t("ph_make_main"), "btn", { invPhotoDo: "main" }), button(t("ph_remove_photo"), "btn", { invPhotoDo: "remove" }));
        const add = Object.assign(el("div", "inv-tray"), { id: "inv-tray" });
        Object.assign(add.dataset, { code: a.code, have: photos.length });
        picked = [];
        tray(add);
        box.append(acts, add);
      }
      const h = head(a.name, null, a.status && pill(a.status));
      h.querySelector("h2").append(el("small", "inv-code", a.code));
      box.append(h);
      const facts = el("div", "inv-facts");
      const fact = (k, v) => { if (v === null || v === undefined || v === "") return; const d = el("div"); d.append(el("small", "", t(k)), el("b", "", v)); facts.append(d); };
      fact("lbl_price", a.price !== null && a.price !== undefined ? money(a.price) : null);
      fact("lbl_condition", a.condition && t("cond_" + a.condition));
      fact("lbl_category", a.category && `${iconOf(a.category)} ${a.category.name}`.trim());
      fact("lbl_item_type", a.item_type && `${iconOf(a.item_type)} ${a.item_type.name}`.trim());
      fact("lbl_room", a.room && `${a.room.name} · ${a.room.floor.name}`);
      fact("ph_department", a.department && a.department.name);
      fact("ph_responsible", staff ? staff.name : a.staff_key);
      fact("lbl_brand", a.brand); fact("lbl_model_name", a.model_name); fact("lbl_serial", a.serial);
      fact("lbl_supplier", a.supplier); fact("lbl_purchase_date", day(a.purchase_date));
      fact("lbl_warranty_until", day(a.warranty_until)); fact("complete", `${a.completeness} %`);
      box.append(facts);
      for (const k of ["description", "notes"]) if (a[k]) { const p = el("p", "inv-note"); p.append(el("small", "", t("lbl_" + k)), el("span", "", a[k])); box.append(p); }
      const acts = el("div", "inv-actions");
      const act = (icon, label, data, cls) => { const b = button("", cls || "", data); b.append(el("span", "", icon), el("span", "", t(label))); acts.append(b); };
      if (can("move")) {
        act("🚚", "ph_move", { invMove: a.code, room: a.room ? a.room.id : "" });
        act("🔧", "lbl_status", { invStatus: a.code, status: a.status || "", condition: a.condition || "" });
        if (a.status !== "missing") act("❓", "st_missing", { invMissing: a.code });
      }
      if (can("delete")) act("🗑️", "delete", { invDelete: a.code, room: a.room ? a.room.id : "" }, "del");
      if (acts.children.length) box.append(acts);
      if (can("history")) box.append(button(`🕘 ${t("history")}`, "btn ph-wide inv-histbtn", { invHistory: a.code }));
      return box;
    },

    async search(q) {
      const box = el("div");
      box.append(crumbs([t("search")]), searchForm(q));
      if (!q) return box;
      const clean = q.replace(/[",()*%\\]/g, " ").trim();
      const like = ["code", "name", "serial", "brand", "model_name"].map((c) => `${c}.ilike."*${clean}*"`).join(",");
      const rows = await rest(`inventory_asset?select=code,name,status,room:inventory_room(name),item_type:inventory_itemtype(icon),` +
        `category:inventory_category(icon),${PICS}&school=eq.${enc(school)}&or=(${enc(like)})&order=code&limit=60`);
      if (rows.length === 1 && rows[0].code.toUpperCase() === clean.toUpperCase()) return PAGES.item(rows[0].code);
      box.append(list(rows));
      return box;
    },

    async settings() {
      const [cats, rtypes, depts, staff] = await Promise.all([
        rest("inventory_category?select=id,name,code,icon,order,types:inventory_itemtype(id,name,icon,order)&order=order,name"),
        rest("inventory_roomtype?select=id,name,icon,order&order=order,name"),
        rest(`inventory_department?select=id,name,icon,head_key&school=eq.${enc(school)}&order=name`), staffOf()]);
      const box = el("div", "inv-settings");
      box.append(crumbs([t("ph_settings")]));
      const section = (title, data) => { const h = head(title, null, can("settings") && addBtn(t("add"), data)); h.classList.add("inv-sechead"); box.append(h); };
      const row = (icon, name, sub, data, cls) => {
        const b = button("", "inv-setrow" + (cls ? ` ${cls}` : ""), data);
        b.append(el("span", "inv-ic small", icon || "·"), el("b", "grow", name), sub ? el("small", "", sub) : "", el("span", "inv-pen", "✎"));
        box.append(b);
      };
      section(t("ph_categories"), { invSet: "category" });
      for (const c of cats) {
        row(c.icon, c.name, c.code, { invSet: "category", id: c.id });
        for (const x of c.types.sort(byOrder)) row(x.icon, x.name, "", { invSet: "itemtype", id: x.id, cat: c.id }, "sub");
        box.append(button(`+ ${t("ph_new_type")}`, "inv-link sub", { invSet: "itemtype", cat: c.id }));
      }
      section(t("ph_room_types"), { invSet: "roomtype" });
      for (const x of rtypes) row(x.icon, x.name, "", { invSet: "roomtype", id: x.id });
      section(t("ph_departments"), { invSet: "department" });
      const names = Object.fromEntries(staff.map((p) => [p.key, p.name]));
      for (const d of depts) row(d.icon, d.name, names[d.head_key] || "", { invSet: "department", id: d.id });
      SETTINGS = { cats, rtypes, depts, staff };
      return box;
    },
  };
  let SETTINGS = null;

  // ── Dashboard (option A, director 29 Dec): the PC dashboard as tabs, each one page that scrolls ───────────────
  // Overview (hello line, value, condition, common items, most valuable rooms, value by category), Rooms and Items (the
  // floors in a row at the top, as on the PC), Activity. Money only with "Dashboard money" (values via inv_prices).
  let dashFloor = "", dashRoom = "", dashType = "", pickOpen = false;   // pickOpen: Articles' list stays open on a floor
  const sum = (xs) => xs.reduce((n, x) => n + x, 0);
  function hbar(icon, label, part, text, color, data) {
    const row = data ? button("", "inv-hbar", data) : el("div", "inv-hbar");
    const track = el("span", "inv-track"), bar_ = el("i");
    bar_.style.width = `${Math.max(3, Math.round(100 * part))}%`;
    bar_.style.background = color;
    track.append(bar_);
    row.append(el("span", "", icon), el("span", "inv-hl", label), track, el("b", "", text));
    return row;
  }
  // The floor filter (option A, director 29 Dec): a yellow 🏢 button saying the floor chosen ("All floors" at first) and
  // what it holds; its list opens under it, ✓ on the floor chosen.
  function floorPick(floors) {
    const holds = (fs) => fill("ph_rooms_items", { rooms: sum(fs.map((f) => f.rooms.length)),
                                                   items: sum(fs.map((f) => sum(f.rooms.map((r) => r.items.length)))) });
    const f = floors.find((x) => String(x.id) === dashFloor);
    const dd = el("details", "inv-floordd"), top = el("summary", "inv-ybtn"), txt = el("span", "t");
    txt.append(el("b", "", f ? `${level(f)} · ${f.name}` : t("ph_all_floors")), el("small", "", holds(f ? [f] : floors)));
    top.append(el("span", "ico", "🏢"), txt, el("span", "car", "▾"));
    const menu = el("div", "inv-floormenu");
    const opts = [["", "★", t("ph_all_floors"), floors, "#e8eef8"], ...floors.map((x, i) => [String(x.id), level(x), x.name, [x], COLORS[i % COLORS.length]])];
    for (const [id, badge, name, fs, color] of opts) {
      const b = button("", id === dashFloor ? "on" : "", { invDfloor: id }), n = el("span", "inv-lvl small", badge), tx = el("span", "grow");
      n.style.background = color;
      tx.append(el("b", "", name), el("small", "", holds(fs)));
      b.append(n, tx);
      if (id === dashFloor) b.append(el("span", "inv-chk", "✓"));
      menu.append(b);
    }
    dd.append(top, menu);
    return dd;
  }
  // Articles (option C, director 29 Dec): one yellow button "floor › room"; its list in two columns, the floors at the
  // left, the rooms of the floor chosen at the right (a floor keeps the list open, a room closes it).
  function placePick(floors) {
    const f = floors.find((x) => String(x.id) === dashFloor), rooms_ = (f ? [f] : floors).flatMap((x) => x.rooms);
    const r = rooms_.find((x) => String(x.id) === dashRoom);
    const dd = el("details", "inv-floordd"), top = el("summary", "inv-ybtn"), txt = el("span", "t");
    dd.open = pickOpen;
    pickOpen = false;
    txt.append(el("b", "", `${f ? f.name : t("ph_all_floors")} › ${r ? r.name : t("ph_all_rooms")}`),
      el("small", "", fill("ph_items_n", { n: (r ? [r] : rooms_).reduce((n, x) => n + x.items.length, 0) })));
    top.append(el("span", "ico", "🏢"), txt, el("span", "car", "▾"));
    const two = el("div", "inv-two"), left = el("div", "fl"), right = el("div", "rm");
    [["", "★", t("ph_all"), "#e8eef8"], ...floors.map((x, i) => [String(x.id), level(x), x.name, COLORS[i % COLORS.length]])].forEach(([id, badge, name, color]) => {
      const b = button("", id === dashFloor ? "on" : "", { invPfloor: id }), n = el("span", "inv-lvl small", badge);
      n.style.background = color;
      b.append(n, el("span", "", name));
      left.append(b);
    });
    for (const [id, icon, name, items] of [["", "🚪", t("ph_all_rooms"), rooms_.flatMap((x) => x.items)], ...rooms_.map((x) => [String(x.id), roomIcon(x), x.name, x.items])]) {
      const b = button("", id === dashRoom ? "on" : "", { invProom: id });
      b.append(el("span", "", icon), el("span", "grow", name), el("small", "", String(items.length)));
      right.append(b);
    }
    two.append(left, right);
    dd.append(top, two);
    return dd;
  }
  PAGES.dash = async (tab = "overview") => {
    const money = can("dashboard_value");
    const [{ floors, rooms, items }, types, cats, prices] = await Promise.all([
      places(), rest("inventory_itemtype?select=id,name,icon&order=name"),
      money ? rest("inventory_category?select=id,name,icon") : [], money ? rpc("inv_prices", { p_school: school }) : []]);
    const price = new Map(prices.map((x) => [x.code, Number(x.price)]));
    const value = (list) => sum(list.map((a) => price.get(a.code) || 0));
    const box = el("div", "inv-dash");
    box.append(crumbs([t("ph_dashboard")]));
    const tabs = el("div", "inv-tabs");
    for (const [k, label] of [["overview", "ph_overview"], ["rooms", "ph_rooms"], ["items", "ph_items"], ["activity", "ph_activity"]]) {
      tabs.append(button(t(label), k === tab ? "on" : "", { invTab: k }));
    }
    box.append(tabs);
    const card = (title) => { const c = el("section", "inv-dcard"); if (title) c.append(el("p", "inv-dlbl", t(title))); box.append(c); return c; };
    const n = (g) => items.filter((a) => GROUP[a.status] === g).length;
    if (tab === "overview") {
      const lost = n("lost"), today = new Date();
      const wd = today.toLocaleDateString(look.lang === "fr" ? "fr-FR" : "en-GB", { weekday: "long" });
      const hello = el("div", "inv-hello2");
      hello.append(el("h2", "", fill("ph_hello_name", { name: me.name || "" })),
        el("small", "", `${wd[0].toUpperCase()}${wd.slice(1)} ${day(today.toISOString()).slice(0, 5)} · ${lost ? fill("ph_all_fine_but", { n: lost }) : t("ph_all_fine")}`));
      box.insertBefore(hello, tabs);
      const head1 = card(money ? "ph_estimated_value" : "ph_items");
      if (money) head1.classList.add("gold");
      head1.append(el("div", "inv-dbig", money ? money_(value(items)) : String(items.length)));
      const chips = el("div", "inv-dchips");
      chips.append(el("span", "", `📦 ${fill("ph_items_n", { n: items.length })}`), el("span", "", `🚪 ${fill("ph_rooms_n", { n: rooms.size })}`));
      head1.append(chips);
      const cond = card("ph_condition"), total = items.length || 1, ok = items.filter((a) => a.status === "in_use").length;
      const fix = n("fix"), store = items.filter((a) => a.status === "storage").length;
      const ringBox = el("div", "inv-rings");
      const arc = (r, k, color) => `<circle cx="50" cy="50" r="${r}" class="trk"/><circle cx="50" cy="50" r="${r}" class="arc"
        stroke="${color}" stroke-dasharray="${(2 * Math.PI * r * k) / total} 999"/>`;   // in use · to repair · missing
      ringBox.innerHTML = `<svg viewBox="0 0 100 100" aria-hidden="true">${arc(42, ok, "#22c55e")}${arc(31, fix, "#facc15")}${arc(20, lost, "#ef4444")}
        <text x="50" y="55" text-anchor="middle">${Math.round((100 * ok) / total)}%</text></svg>`;
      const legend = el("div", "inv-legend");
      for (const [color, label, k] of [["#22c55e", "st_in_use", ok], ["#facc15", "ph_repair", fix], ["#ef4444", "st_missing", lost], ["#64748b", "st_storage", store]]) {
        const l = el("span"), dot = el("i");
        dot.style.background = color;
        l.append(dot, `${t(label)} `, el("b", "", String(k)));
        legend.append(l);
      }
      ringBox.append(legend);
      cond.append(ringBox);
      const common = card("ph_common_items");   // top 5, the others found with the search box (as on the PC)
      const find = Object.assign(el("input", "inv-typefind"), { type: "search", placeholder: t("ph_find_type"), autocomplete: "off" });
      find.dataset.invTypefind = "";
      common.append(find);
      const byType = new Map();
      for (const a of items) { const k = a.item_type_id || `n:${a.name}`; byType.set(k, [...(byType.get(k) || []), a]); }
      const named_ = Object.fromEntries(types.map((x) => [x.id, x]));
      const lines = [...byType.entries()].sort((x, y) => y[1].length - x[1].length);
      const most = lines.length ? lines[0][1].length : 1;
      lines.forEach(([k, list], i) => {
        const tp = named_[k], label = tp ? tp.name : list[0].name;
        const row = hbar(tp ? tp.icon || "📦" : "📦", label, list.length / most, String(list.length), "#22d3ee", tp ? { invDtype: tp.id } : null);
        row.dataset.name = label.toLowerCase();
        row.hidden = i >= 5;
        if (i >= 5) row.dataset.more = "";
        common.append(row);
      });
      if (!lines.length) common.append(el("p", "inv-empty", t("no_assets_here")));
      if (money) {
        const top = card("ph_top_rooms");
        const ranked = [...rooms.values()].map((r) => [r, value(r.items)]).filter((x) => x[1]).sort((x, y) => y[1] - x[1]).slice(0, 5);
        for (const [r, v] of ranked) top.append(hbar(roomIcon(r), `${r.name} · ${r.floor.name}`, v / ranked[0][1], money_(v), "#facc15", { invGo: JSON.stringify(["room", r.id]) }));
        if (!ranked.length) top.append(el("p", "inv-empty", t("ph_no_value_yet")));
        const byCat = card("ph_value_by_cat");
        const cv = cats.map((c) => [c, value(items.filter((a) => a.category_id === c.id))]).filter((x) => x[1]).sort((x, y) => y[1] - x[1]);
        for (const [c, v] of cv) byCat.append(hbar(c.icon || "🏷️", c.name, v / cv[0][1], money_(v), "#a78bfa"));
        if (!cv.length) byCat.append(el("p", "inv-empty", t("ph_no_value_yet")));
      }
    } else if (tab === "rooms" || tab === "items") {
      if (!floors.some((f) => String(f.id) === dashFloor)) dashFloor = "";
      const here = floors.filter((f) => !dashFloor || String(f.id) === dashFloor);
      if (!here.some((f) => f.rooms.some((r) => String(r.id) === dashRoom))) dashRoom = "";
      box.append(tab === "rooms" ? floorPick(floors) : placePick(floors));
      if (tab === "rooms") {
        const list_ = el("div", "inv-list");
        for (const r of here.flatMap((f) => f.rooms)) {
          const a = link(["room", r.id]), text = el("span", "grow");
          text.append(el("b", "", r.name), el("small", "", fill("ph_items_n", { n: r.items.length })));
          a.append(el("span", "inv-ic", roomIcon(r)), text);
          const fx = r.items.filter((x) => GROUP[x.status] === "fix").length, ls = r.items.filter((x) => x.status === "missing").length;
          if (fx) a.append(el("span", "inv-pill fix", `🔧 ${fx}`));
          if (ls) a.append(el("span", "inv-pill lost", `⚠ ${ls}`));
          if (!fx && !ls && r.items.length) a.append(el("span", "inv-pill ok", "✓"));
          if (money) a.append(el("small", "inv-val", money_(value(r.items))));
          list_.append(a);
        }
        if (!list_.children.length) list_.append(el("p", "inv-empty", t("ph_no_rooms_yet")));
        box.append(list_);
      } else {
        let rows = here.flatMap((f) => f.rooms.filter((r) => !dashRoom || String(r.id) === dashRoom)
          .flatMap((r) => r.items.map((a) => ({ ...a, room: { name: r.name } }))));
        const tp = types.find((x) => String(x.id) === String(dashType));
        if (tp) {
          rows = rows.filter((a) => String(a.item_type_id) === String(dashType));
          box.append(button(`${tp.icon || ""} ${tp.name} ✕`, "inv-chip on inv-typechip", { invDtype: "" }));
        }
        const icons = Object.fromEntries(types.map((x) => [x.id, x.icon]));
        box.append(list(rows.slice(0, 300).map((a) => ({ ...a, item_type: { icon: icons[a.item_type_id] } })), t("no_assets_here"),
                        look.pics !== false));
      }
    } else {
      const lines = await rpc("inv_activity", { p_school: school });
      const tl = el("div", "inv-tl"), where = new Map(items.map((a) => [a.code, rooms.get(a.room_id)]));
      for (const h of (lines || []).slice(0, 11)) {
        const at = new Date(h.at), r = where.get(h.code);
        const [kind, what] = h.action === "create" ? ["add", t("ph_act_added")] : h.action === "delete" ? ["del", t("ph_act_deleted")]
          : h.field === "room" ? ["move", t("ph_act_moved")] : h.new === "maintenance" ? ["fix", t("ph_act_maint")]
            : h.new === "missing" ? ["lost", t("ph_act_missing")] : ["add", `${t("lbl_status")} : ${t("st_" + h.new)}`];
        const line = link(["item", h.code], `inv-tlrow ${kind}`), top = el("span", "inv-tltop");
        top.append(el("b", "", h.name), el("span", "inv-tag", what));
        line.append(top, el("small", "", [`${at.toLocaleDateString("fr-FR")}; ${at.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`,
                                          h.who, r && `${level(r.floor)} / ${r.name}`].filter(Boolean).join(" · ")));
        tl.append(line);
      }
      if (!tl.children.length) tl.append(el("p", "inv-empty", t("ph_no_activity")));
      box.append(tl);
    }
    return box;
  };
  const money_ = (v) => `${Math.round(v).toLocaleString("fr-FR")} DZD`;
  const staffOf = () => rest(`inventory_staffname?select=key,name,role,left&school=eq.${enc(school)}&order=name`);

  function searchForm(q) {
    const form = el("form", "inv-find");
    form.dataset.invSearch = "";
    const box = Object.assign(el("input"), { type: "search", name: "q", placeholder: t("ph_search_hint"), autocomplete: "off",
                                             required: true, minLength: 2, value: q || "" });
    form.append(el("span", "", "🔎"), box);
    return form;
  }
  // A list's photos are read only when their row comes into view (≈ 50 KB each), not the whole list at once.
  const seen = "IntersectionObserver" in window && new IntersectionObserver((xs) => {
    for (const x of xs) if (x.isIntersecting) { seen.unobserve(x.target); thumb(x.target); }
  }, { rootMargin: "300px" });
  const thumb = (ic) => preview(ic.photo).then((url) => {
    if (url) { ic.classList.add("pic"); ic.replaceChildren(Object.assign(el("img"), { src: url, alt: "" })); }
  });
  function fit(root) {                           // too long for its line: a little smaller (down to 75 %), never a 3rd line
    for (const x of root.querySelectorAll(".inv-fit")) {
      const base = parseFloat(getComputedStyle(x).fontSize);
      for (let s = base; x.scrollWidth > x.clientWidth && s > base * 0.75; s -= 0.5) x.style.fontSize = `${s - 0.5}px`;
    }
  }
  function list(rows, empty, pics = true) {      // pics: the main photo instead of the icon (when there is one)
    if (!rows.length) return el("p", "inv-empty", empty || t("nothing_found"));
    const box = el("div", "inv-list");
    for (const r of rows) {
      const a = link(["item", r.code]);
      a.dataset.group = GROUP[r.status] || "";
      const text = el("span", "grow");
      const sub = el("small");
      sub.append(el("span", "inv-code", r.code));
      if (r.room && r.room.name) sub.append(` · ${r.room.name}`);
      sub.classList.add("inv-fit");
      text.append(el("b", "inv-fit", r.name), sub);
      const ic = el("span", "inv-ic", itemIcon(r));
      ic.photo = pics && (r.photos || []).sort((x, y) => x.order - y.order)[0];
      if (ic.photo) seen ? seen.observe(ic) : thumb(ic);
      a.append(ic, text);
      if (r.status) a.append(pill(r.status));
      box.append(a);
    }
    return box;
  }

  // ── Adding or changing an item: every field of the laptop's form ─────────────────────────────────────────────
  const CONDITIONS = ["new", "good", "fair", "poor", "broken"];
  const STATUSES = ["in_use", "storage", "maintenance", "damaged", "missing", "retired", "written_off"];
  const input = (name, value, type = "text") => Object.assign(el("input"), { name, type, autocomplete: "off", value: value ?? "" });
  function select(name, groups, value) {
    const sel = Object.assign(el("select"), { name });
    sel.append(Object.assign(el("option", "", "—"), { value: "" }));
    for (const [label, items] of groups) {
      const parent = label ? Object.assign(el("optgroup"), { label }) : sel;
      for (const [v, text] of items) parent.append(Object.assign(el("option", "", text), { value: v, selected: String(v) === String(value ?? "") }));
      if (label && items.length) sel.append(parent);
    }
    return sel;
  }
  const named = (x) => `${x.icon || ""} ${x.name}`.trim();
  function roomGroups(floors) {
    return floors.map((f) => [f.name, f.rooms.map((r) => [r.id, r.name])]);
  }
  const statusSel = (v) => select("status", [["", STATUSES.map((c) => [c, t("st_" + c)])]], v);
  const condSel = (v) => select("condition", [["", CONDITIONS.map((c) => [c, t("cond_" + c)])]], v);

  async function itemForm(kind, arg) {           // kind "add" (arg = a room id or nothing) or "edit" (arg = the code)
    const [a] = kind === "edit" ? await rest(`inventory_asset?select=${COLS}&code=eq.${enc(arg)}`) : [{ room_id: arg ? Number(arg) : null }];
    if (!a) throw new Error(t("nothing_found"));
    // The boxes (views_assets.fields_for): a new item = every field, the value with "Type a value"; an item already
    // there = every field but the value with "Edit", room / status / condition with "Move", the value with "Change values".
    const full = kind === "add" || can("edit"), places_ = full || can("move");
    const value = kind === "add" ? can("type_value") : can("edit_value");
    if (kind === "edit" && value) a.price = ((await rpc("inv_prices", { p_school: school, p_code: a.code }))[0] || {}).price ?? null;
    const [cats, { floors }, depts, staff] = await Promise.all([
      rest("inventory_category?select=id,name,icon,order,types:inventory_itemtype(id,name,icon,order)&order=order,name"),
      places(), full ? rest(`inventory_department?select=id,name,icon&school=eq.${enc(school)}&order=name`) : [],
      full ? staffOf() : []]);
    const form = el("form", "inv-form");
    form.dataset.invItem = kind === "edit" ? a.code : "";
    const row = (label, inp) => { const l = el("label", "", t(label)); l.append(inp); form.append(l); return inp; };
    if (full) {
      row("lbl_item_type", select("item_type_id", cats.map((c) => [named(c), c.types.sort(byOrder).map((x) => [x.id, named(x)])]), a.item_type_id));
      row("lbl_name", input("name", a.name)).placeholder = t("ph_name_hint");
      row("lbl_category", select("category_id", [["", cats.map((c) => [c.id, named(c)])]], a.category_id));
    }
    if (places_) {
      row("lbl_room", select("room_id", roomGroups(floors), a.room_id));
      row("lbl_condition", condSel(a.condition));
      row("lbl_status", statusSel(a.status));
    }
    if (value) Object.assign(row("lbl_price", input("price", a.price, "number")), { min: 0, step: "0.01", inputMode: "decimal", placeholder: "DZD" });
    if (full) {
      for (const f of ["brand", "model_name", "serial", "supplier"]) row("lbl_" + f, input(f, a[f]));
      row("ph_department", select("department_id", [["", depts.map((d) => [d.id, named(d)])]], a.department_id));
      row("ph_responsible", select("staff_key", [["", staff.filter((p) => !p.left || p.key === a.staff_key)
        .map((p) => [p.key, p.role ? `${p.name} · ${p.role}` : p.name])]], a.staff_key));
      row("lbl_purchase_date", input("purchase_date", a.purchase_date, "date"));
      row("lbl_warranty_until", input("warranty_until", a.warranty_until, "date"));
      row("lbl_description", Object.assign(el("textarea"), { name: "description", rows: 2, value: a.description || "" }));
      row("lbl_notes", Object.assign(el("textarea"), { name: "notes", rows: 2, value: a.notes || "" }));
    }
    if (kind === "add") {
      Object.assign(row("lbl_count", input("count", 1, "number")), { min: 1, max: 200, inputMode: "numeric" });
      if (can("photos")) form.append(Object.assign(el("div", "inv-tray"), { id: "inv-tray" }));
    }
    form.append(Object.assign(el("button", "inv-addbtn ph-wide inv-save", t("save")), { type: "submit" }));
    const box = el("div");
    box.append(crumbs([kind === "edit" ? a.name : t("add_asset")]),
               head(kind === "edit" ? t(full ? "edit" : places_ ? "move_status" : "perm_edit_value") : t("add_asset"), a.code), form);
    picked = [];
    if (kind === "add" && can("photos")) tray(form.querySelector("#inv-tray"));
    return box;
  }
  PAGES.add = (room) => itemForm("add", room);
  PAGES.edit = (code) => itemForm("edit", code);

  const MAX_PHOTOS = 5;                          // per item (director, 2026-12-29); the first one is the main photo
  let picked = [];                               // photos chosen on the add page, sent once the item has its ID
  function photoButtons(data, code) {            // camera (one at a time), or several pictures already on the phone
    const box = el("div", "inv-photos");
    for (const [label, camera] of [["take_photo", true], ["from_gallery", false]]) {
      const l = el("label", "btn", t(label)), f = Object.assign(el("input"), { type: "file", accept: "image/*", hidden: true });
      if (camera) f.setAttribute("capture", "environment"); else f.multiple = true;
      f.setAttribute(data, code || "");
      l.append(f); box.append(l);
    }
    return box;
  }
  // The photos chosen, not saved yet: thumbnails with ✂ (crop) and ×. On the add page they are sent once the item has
  // its ID; on an item's card (data-code) with the yellow Save the photos button.
  function tray(box) {
    for (const u of box.querySelectorAll("img")) URL.revokeObjectURL(u.src);
    const have = Number(box.dataset.have || 0), card = box.dataset.code;
    box.replaceChildren(card ? "" : el("p", "xs dim inv-count", `${t("ph_photos")} ${picked.length} / ${MAX_PHOTOS}`));
    const strip = el("div", "inv-strip");
    picked.forEach((file, i) => {
      const tn = el("div", "inv-tn");
      tn.append(Object.assign(el("img"), { src: URL.createObjectURL(file), alt: "" }));
      if (i === 0 && !have) tn.append(el("span", "inv-main-badge", t("ph_main")));
      const x = button("×", "inv-x", { invUnpick: i }), cut = button("✂", "inv-cropbtn", { invCrop: i });
      x.title = t("ph_remove"); cut.title = t("ph_crop");
      tn.append(x, cut);
      strip.append(tn);
    });
    if (picked.length) box.append(strip);
    if (card && picked.length) box.append(button(t("ph_save_photos"), "inv-addbtn ph-wide", { invSendPhotos: "" }));
    if (have + picked.length < MAX_PHOTOS) box.append(photoButtons("data-inv-pick"));
  }

  // Crop a photo before it is saved (director, 29 Dec): drag the frame or its corners, Square keeps it square, All takes
  // the whole picture again. The cut is made on the full picture (then shrunk as usual when it is sent).
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  async function cropper(file) {
    const img = await createImageBitmap(file, { imageOrientation: "from-image" });
    const k = Math.min(Math.min(innerWidth - 32, 640) / img.width, (innerHeight * 0.6) / img.height);
    const w = Math.round(img.width * k), h = Math.round(img.height * k), MIN = 40;
    const stage = el("div", "inv-cropstage"), cv = el("canvas"), frame = el("div", "inv-cropframe");
    cv.width = w; cv.height = h;
    cv.getContext("2d").drawImage(img, 0, 0, w, h);
    Object.assign(stage.style, { width: `${w}px`, height: `${h}px` });
    for (const c of ["nw", "ne", "sw", "se"]) { const i = el("i", c); i.dataset.c = c; frame.append(i); }
    stage.append(cv, frame);
    let r = { x: 0, y: 0, w, h }, square = false, drag = null;
    const paint = () => Object.assign(frame.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
    stage.addEventListener("pointerdown", (e) => {
      const c = e.target.dataset.c || (e.target === frame && "move");
      if (!c) return;
      drag = { c, x: e.clientX, y: e.clientY, o: { ...r } };
      stage.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    stage.addEventListener("pointermove", (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y, o = drag.o, c = drag.c;
      if (c === "move") { r = { ...o, x: clamp(o.x + dx, 0, w - o.w), y: clamp(o.y + dy, 0, h - o.h) }; return paint(); }
      let x1 = o.x, y1 = o.y, x2 = o.x + o.w, y2 = o.y + o.h;
      if (c[1] === "w") x1 = clamp(x1 + dx, 0, x2 - MIN); else x2 = clamp(x2 + dx, x1 + MIN, w);
      if (c[0] === "n") y1 = clamp(y1 + dy, 0, y2 - MIN); else y2 = clamp(y2 + dy, y1 + MIN, h);
      if (square) {
        const s = Math.min(x2 - x1, y2 - y1);
        if (c[1] === "w") x1 = x2 - s; else x2 = x1 + s;
        if (c[0] === "n") y1 = y2 - s; else y2 = y1 + s;
      }
      r = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
      paint();
    });
    stage.addEventListener("pointerup", () => { drag = null; });
    paint();
    const v = await sheet(t("ph_crop"), (box) => {
      box.classList.add("inv-cropsheet");
      const tools = el("div", "inv-croptools"), sq = button(`⬜ ${t("ph_square")}`, "inv-chip", {}), all = button(`⛶ ${t("ph_all")}`, "inv-chip", {});
      sq.addEventListener("click", () => {
        square = !square;
        sq.classList.toggle("on", square);
        if (square) { const s = Math.min(r.w, r.h); r = { x: r.x + (r.w - s) / 2, y: r.y + (r.h - s) / 2, w: s, h: s }; paint(); }
      });
      all.addEventListener("click", () => { square = false; sq.classList.remove("on"); r = { x: 0, y: 0, w, h }; paint(); });
      tools.append(sq, all);
      box.append(stage, tools);
    });
    if (!v) { img.close(); return null; }
    const out = el("canvas"), s = img.width / w;
    out.width = Math.round(r.w * s); out.height = Math.round(r.h * s);
    out.getContext("2d").drawImage(img, r.x * s, r.y * s, out.width, out.height, 0, 0, out.width, out.height);
    img.close();
    const blob = await blobOf(out, "image/jpeg", 0.92);
    return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
  }
  function take(files, room) {                   // at most `room` of the chosen files; say so when some are left out
    const chosen = [...files].slice(0, Math.max(0, room));
    if (files.length > chosen.length) toast(t("ph_max_photos"));
    return chosen;
  }
  async function sendAll(code, files) {          // one after the other, in the order chosen: the first stays main
    let done = 0;
    try {
      for (const f of files) {
        if (files.length > 1) toast(t("ph_sending").replace("{i}", done + 1).replace("{n}", files.length));
        await sendPhoto(code, f);
        done += 1;
      }
    } catch (e) { toast(`${t("ph_photo_failed")} ${e.message} (${done} / ${files.length})`); return false; }
    return true;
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
    const bigC = drawn(img, PHOTO.full);
    let fullB = await blobOf(bigC, "image/webp", PHOTO.q);
    const type = fullB.type === "image/webp" ? "image/webp" : "image/jpeg";   // Safari writes PNG when asked for WebP
    if (type !== "image/webp") fullB = await blobOf(bigC, type, PHOTO.q);
    let side = PHOTO.small, q = PHOTO.smallQ, small;
    for (;;) {
      small = await blobOf(drawn(img, side), type, q);
      if (small.size <= PHOTO.smallMax || side < 240) break;
      if (q > 0.35) q -= 0.1; else side = Math.round(side * 0.8);
    }
    img.close();
    return { full: fullB, small, type, ext: type === "image/webp" ? "webp" : "jpg", width: bigC.width, height: bigC.height };
  }
  const hex = (buf) => [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, "0")).join("");
  async function sendPhoto(code, file) {
    const p = await shrink(file), key = hex(crypto.getRandomValues(new Uint8Array(16)));
    for (const [folder, blob] of [["photos", p.full], ["previews", p.small]]) {
      await call(`/storage/v1/object/${BUCKET}/${folder}/${key}.${p.ext}`, { method: "POST", body: blob, headers: { "Content-Type": p.type } });
    }
    await rpc("inv_add_photo", { p_code: code, p_room: null, p_key: key, p_ext: p.ext, p_width: p.width, p_height: p.height,
                                 p_sha256: hex(await crypto.subtle.digest("SHA-256", await p.full.arrayBuffer())), p_last: true });
  }
  function fields(f) {                           // the form's values (only the fields shown); blank = cleared
    const v = Object.fromEntries(new FormData(f));
    delete v.count;
    return v;
  }
  async function saveItem(f) {
    const v = fields(f);
    if (f.dataset.invItem) {
      await rpc("inv_edit_asset", { p_code: f.dataset.invItem, p: v });
      toast(t("saved"));
      return history.back();                     // back to the item, drawn again: Back then leads to its room
    }
    const n = Math.max(1, Math.min(200, Number(f.count.value) || 1));
    if (!(v.name || "").trim() && !v.item_type_id) throw new Error(t("name_required"));
    const codes = await rpc("inv_add_assets", { p: { ...v, school }, how_many: n });
    toast(n > 1 ? t("bulk_saved").replace("{n}", n).replace("{first}", codes[0]).replace("{last}", codes[codes.length - 1])
      : `${t("saved")} ${codes[0]}`);
    const files = n === 1 ? picked : [];
    picked = [];
    if (files.length && await sendAll(codes[0], files)) toast(`${t("saved")} ${codes[0]}`);
    return swap(n === 1 ? ["item", codes[0]] : v.room_id ? ["room", v.room_id] : ["floors"]);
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
  function big(url, main, key) {
    const pic = $("#inv .inv-photo");
    if (!pic) return;                            // the page has changed meanwhile
    for (const x of pic.querySelectorAll("img, .inv-ph-empty")) x.remove();
    pic.prepend(Object.assign(el("img", "bg"), { src: url, alt: "" }), Object.assign(el("img"), { src: url, alt: "" }));
    const acts = $("#inv .inv-photoacts");
    if (acts) { acts.hidden = main; acts.dataset.key = key || ""; }
  }

  // ── Bottom sheets: a small form over the page (floors, rooms, icons, settings, move, status) ─────────────────
  function sheet(title, build, del) {
    return new Promise((done) => {
      const dim = el("div", "inv-dim"), box = el("form", "inv-sheet");
      box.dataset.invSheet = "";
      box.append(el("div", "inv-grab"), el("h3", "", title));
      build(box);
      const bar = el("div", "inv-sheetbar");
      if (del) bar.append(button(t("delete"), "btn inv-del", { sheetDel: "" }));
      bar.append(el("span", "grow"), button(t("ph_cancel"), "btn", { sheetNo: "" }),
        Object.assign(el("button", "inv-addbtn", t("save")), { type: "submit" }));
      box.append(bar);
      const finish = (v) => { dim.remove(); box.remove(); done(v); };
      box.finish = finish;
      dim.addEventListener("click", () => finish(null));
      bar.addEventListener("click", (e) => {
        if (e.target.closest("[data-sheet-no]")) finish(null);
        if (e.target.closest("[data-sheet-del]") && confirm(`${t("delete")} ?`)) finish("delete");
      });
      $("#inv").append(dim, box);
      const first = box.querySelector("input:not([type=hidden]), select");
      if (first) first.focus();
    });
  }
  const label = (box, text, inp) => { const l = el("label", "", text); l.append(inp); box.append(l); return inp; };
  function iconPicker(box, value, blankLabel) {
    const keep = Object.assign(el("input"), { type: "hidden", name: "icon", value: value || "" });
    const grid = el("div", "inv-emo");
    const pick = (v) => { keep.value = v; for (const b of grid.children) b.classList.toggle("on", b.dataset.icon === v); };
    grid.append(button(blankLabel || "—", "inv-emo-none", { icon: "" }));
    for (const [e, name] of ICONS) { const b = button(e, "", { icon: e }); b.title = name; grid.append(b); }
    grid.addEventListener("click", (e) => { const b = e.target.closest("[data-icon]"); if (b) pick(b.dataset.icon); });
    box.append(keep, grid);
    pick(value || "");
  }
  async function act(fn, args, then) {           // one Supabase change, then the page drawn again
    busy(true);
    try { await rpc(fn, args); toast(t("saved")); await then(); } catch (e) { toast(e.message); } finally { busy(false); }
  }
  const redraw = () => draw(history.state.inv);
  const values = (fd) => Object.fromEntries([...fd.entries()]);

  async function floorSheet(id, name, order) {
    const { camps } = id ? { camps: [] } : await places();
    const v = await sheet(t(id ? "ph_edit_floor" : "ph_new_floor"), (box) => {
      label(box, t("lbl_name"), input("name", name || "")).required = true;
      Object.assign(label(box, t("lbl_order"), input("order", order ?? "", "number")), { required: true, min: -9, max: 99, placeholder: "0" });
      box.append(el("small", "inv-hint", t("floor_no_help")));
      if (id) return;
      if (camps.length > 1) label(box, t("ph_campus"), select("campus_id", [["", camps.map((c) => [c.id, c.name])]], campus));
      else box.append(input("campus_id", campus, "hidden"));
    }, !!id);
    if (v === "delete") return act("inv_delete_place", { p_kind: "floor", p_id: Number(id) }, redraw);
    if (v) return act("inv_save_place", { p_kind: "floor", p_id: id ? Number(id) : null, p: values(v) }, redraw);
  }
  async function roomSheet(floorId, roomId) {
    const [types, depts, staff, room] = await Promise.all([
      rest("inventory_roomtype?select=id,name,icon,order&order=order,name"),
      rest(`inventory_department?select=id,name,icon&school=eq.${enc(school)}&order=name`), staffOf(),
      roomId ? rest(`inventory_room?select=*&id=eq.${Number(roomId)}`).then((r) => r[0]) : null]);
    const r = room || {};
    const v = await sheet(roomId ? fill("ph_edit_room", { name: r.name }) : t("ph_new_room"), (box) => {
      iconPicker(box, r.icon, t("ph_type_icon"));
      label(box, t("lbl_name"), input("name", r.name || "")).required = true;
      label(box, t("ph_room_type"), select("room_type_id", [["", types.map((x) => [x.id, named(x)])]], r.room_type_id));
      if (roomId) {
        label(box, t("ph_department"), select("department_id", [["", depts.map((d) => [d.id, named(d)])]], r.department_id));
        label(box, t("ph_responsible"), select("staff_key", [["", staff.filter((p) => !p.left || p.key === r.staff_key)
          .map((p) => [p.key, p.name])]], r.staff_key));
      }
    }, !!roomId);
    if (v === "delete") return act("inv_delete_place", { p_kind: "room", p_id: Number(roomId) }, redraw);
    if (v) return act("inv_save_place", { p_kind: "room", p_id: roomId ? Number(roomId) : null,
                                          p: { ...values(v), ...(roomId ? {} : { floor_id: Number(floorId) }) } }, redraw);
  }
  async function settingSheet(what, id, cat) {
    const S = SETTINGS || {};
    const all = { category: S.cats || [], itemtype: (S.cats || []).flatMap((c) => c.types), roomtype: S.rtypes || [], department: S.depts || [] };
    const x = id ? all[what].find((o) => String(o.id) === String(id)) || {} : {};
    const title = t({ category: "ph_category", itemtype: "lbl_item_type", roomtype: "ph_room_type", department: "ph_department" }[what]);
    const v = await sheet(title, (box) => {
      label(box, t("lbl_name"), input("name", x.name || "")).required = true;
      if (what === "category") {
        const c = label(box, t("ph_code"), input("code", x.code || ""));
        Object.assign(c, { maxLength: 5, required: true, placeholder: "IT" });
        box.append(el("small", "inv-hint", t("ph_code_help")));
      }
      if (what === "department") label(box, t("ph_head"), select("head_key", [["", (S.staff || []).filter((p) => !p.left || p.key === x.head_key)
        .map((p) => [p.key, p.name])]], x.head_key));
      iconPicker(box, x.icon);
    }, !!id);
    const p = v && v !== "delete" ? { ...values(v), ...(what === "itemtype" && !id ? { category_id: Number(cat) } : {}),
                                      ...(what === "department" && !id ? { school } : {}) } : null;
    if (v === "delete") return act("inv_delete_setting", { p_what: what, p_id: Number(id) }, redraw);
    if (p) return act("inv_save_setting", { p_what: what, p_id: id ? Number(id) : null, p }, redraw);
  }
  async function moveSheet(code, room) {
    const { floors } = await places();
    const v = await sheet(t("ph_move"), (box) => label(box, t("lbl_room"), select("room_id", roomGroups(floors), room)));
    if (v) return act("inv_move", { p_code: code, p_room: Number(v.get("room_id")) || null }, redraw);
  }
  async function statusSheet(code, status, condition) {
    const v = await sheet(t("lbl_status"), (box) => { label(box, t("lbl_status"), statusSel(status)); label(box, t("lbl_condition"), condSel(condition)); });
    if (v) return act("inv_set_status", { p_code: code, p_status: v.get("status") || null, p_condition: v.get("condition") || null }, redraw);
  }
  async function showHistory(code, btn) {
    busy(true);
    try {
      const rows = await rpc("inv_history", { p_code: code });
      const box = el("div", "inv-hist");
      for (const h of rows || []) {
        const line = el("div");
        const when = new Date(h.at).toLocaleString(look.lang === "fr" ? "fr-FR" : "en-GB", { dateStyle: "short", timeStyle: "short" });
        line.append(el("small", "", `${when} · ${h.who}`),
          el("span", "", h.action === "change" ? `${h.field}: ${h.old ?? "—"} → ${h.new ?? "—"}`
            : h.field ? `${t("ph_act_" + h.action)} · ${h.field}: ${h.new ?? "—"}` : t("ph_act_" + h.action)));
        box.append(line);
      }
      if (!box.children.length) box.append(el("p", "inv-empty", t("ph_no_history")));
      btn.replaceWith(box);
    } catch (e) { toast(e.message); } finally { busy(false); }
  }

  // ── Counting a room (Step 7) ─────────────────────────────────────────────────────────────────────────────────
  const COUNT = "bis-inventory-count-";            // the labels scanned so far, per room, kept until Finish
  function counting(room) {
    let c = null;
    try { c = JSON.parse(localStorage.getItem(COUNT + room) || "null"); } catch { c = null; }
    c = c && Array.isArray(c.found) ? c : { found: [] };
    c.add = (id) => { if (c.found.includes(id)) return false; c.found.push(id); c.save(); return true; };
    c.save = () => localStorage.setItem(COUNT + room, JSON.stringify({ found: c.found }));
    c.clear = () => localStorage.removeItem(COUNT + room);
    return c;
  }
  async function finishCount(room) {
    const c = counting(room);
    const v = await sheet(t("ph_count_finish"), (box) => {
      box.append(el("p", "", fill("ph_count_n", { n: c.found.length })));
      const pickOne = (value, label, on) => { const l = el("label", "inv-radio"); const i = Object.assign(el("input"), { type: "radio", name: "apply", value, checked: on }); l.append(i, el("span", "", t(label))); box.append(l); };
      pickOne("1", "ph_count_apply", true);
      pickOne("", "ph_count_draft", false);
      box.append(el("small", "inv-hint", t("ph_count_apply_help")));
    });
    if (!v) return;
    busy(true);
    try {
      const res = await rpc("inv_count", { p_room: Number(room), p_found: c.found, p_apply: v.get("apply") === "1" });
      c.clear();
      toast(v.get("apply") === "1" ? fill("ph_count_done", { m: (res.missing || []).length, v: (res.moved || []).length, a: (res.again || []).length }) : t("ph_count_saved"));
      await swap(["room", room]);
    } catch (e) { toast(e.message); } finally { busy(false); }
  }

  // ── Label scan (Step 5c) ──────────────────────────────────────────────────────────────────────────────────────
  // The camera reads a label: its QR code holds the item's address (…/inventory/a/<ID>/), its Code 128 the Asset ID.
  // The browser's own BarcodeDetector reads both (Chrome on Android); where it is missing (iPhones) jsQR reads the QR
  // code (Apache-2.0, loaded only then). A typed Asset ID always works. The item opens in its own school; another
  // school's label (or a deleted item) is simply not found, the database shows nothing else.
  function idOf(text) {
    const m = /\/inventory\/a\/([^/?#]+)/i.exec(text || "");
    const id = (m ? decodeURIComponent(m[1]) : text || "").trim().toUpperCase();
    return /^[A-Z]{2,4}-[A-Z0-9]{1,6}-\d{1,7}$/.test(id) ? id : "";
  }
  let jsqr;
  const loadJsQR = () => jsqr || (jsqr = new Promise((ok, bad) => {
    const s = document.createElement("script");
    s.src = "jsQR.js"; s.onload = () => ok(window.jsQR); s.onerror = bad;
    document.head.append(s);
  }));
  async function reader() {                      // a function reading one frame of the video: the text found, or nothing
    if ("BarcodeDetector" in window) {
      const have = await BarcodeDetector.getSupportedFormats().catch(() => []);
      const formats = ["qr_code", "code_128"].filter((f) => have.includes(f));
      if (formats.length) {
        const d = new BarcodeDetector({ formats });
        return async (video) => ((await d.detect(video))[0] || {}).rawValue;
      }
    }
    const read = await loadJsQR(), c = document.createElement("canvas"), ctx = c.getContext("2d", { willReadFrequently: true });
    return async (video) => {
      const k = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight));
      if (!video.videoWidth) return "";
      c.width = Math.round(video.videoWidth * k); c.height = Math.round(video.videoHeight * k);
      ctx.drawImage(video, 0, 0, c.width, c.height);
      const got = read(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height, { inversionAttempts: "dontInvert" });
      return got && got.data;
    };
  }
  async function scanner(each) {                 // each(id): counting, the camera stays open for the next label
    const box = el("div", "inv-scanner"), video = el("video"), top = el("div", "inv-scanbar"), sheet = el("div", "inv-scansheet");
    video.muted = true; video.playsInline = true; video.setAttribute("playsinline", "");
    const close = button("✕", "inv-scanx");
    close.setAttribute("aria-label", t("back"));
    top.append(close, el("b", "", t(each ? "ph_count_scan" : "ph_scan_title")));
    const form = el("form", "inv-scanform"), input = el("input"), send = el("button", "", t("ph_scan_open"));
    input.placeholder = `${(schools.find((x) => x.key === school) || { code: "ORN" }).code}-IT-00012`;
    input.autocapitalize = "characters"; input.autocomplete = "off"; input.spellcheck = false;
    form.append(input, send);
    sheet.append(el("b", "", t("ph_scan_aim")), el("small", "", t("ph_scan_auto")), form);
    box.append(video, el("div", "inv-scanframe"), el("i", "inv-scanline"), top, sheet);
    $("#inv").append(box);                     // inside #inv: its colours (dark / light)
    let stream, running = true;
    const stop = () => { running = false; if (stream) stream.getTracks().forEach((x) => x.stop()); box.remove(); };
    let last = "";
    const found = (id) => {
      if (!each) { stop(); return openScanned(id); }
      if (id !== last) { last = id; each(id); }
      return setTimeout(loop, 400);
    };
    close.onclick = () => { stop(); if (each) redraw(); };
    let loop;
    form.dataset.invScanform = "";               // sent through the inventory's own submit handler (below)
    form.finish = () => {
      const id = idOf(input.value);
      if (!id) return toast(t("ph_scan_bad"));
      if (each) { input.value = ""; return each(id); }
      return found(id);
    };
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" } } });
      if (!running) return stop();
      video.srcObject = stream;
      await video.play();
      const read = await reader();
      loop = async () => {
        if (!running) return;
        let id = "";
        try { id = idOf(await read(video)); } catch { /* the first frames may not be ready */ }
        return id ? found(id) : setTimeout(loop, 150);
      };
      loop();
    } catch {
      sheet.prepend(el("p", "inv-scanerr", t("ph_no_camera")));
    }
  }
  async function openScanned(id) {
    busy(true);
    try {
      const [a] = await rest(`inventory_asset?select=school,code&code=eq.${enc(id)}`);
      if (!a) return toast(t("ph_scan_not_here"));
      if (a.school !== school) pick(a.school);
      return go(["item", a.code]);
    } catch (e) { toast(e.message); } finally { busy(false); }
  }

  // ── Wiring ────────────────────────────────────────────────────────────────────────────────────────────────────
  document.addEventListener("click", (e) => {
    const on = (s) => e.target.closest(`#inv ${s}, #inv-login ${s}`);
    let b;
    if (on("[data-inv-scan]")) return scanner();
    if ((b = on("[data-inv-count-scan]"))) {
      const c = counting(b.dataset.invCountScan);
      return scanner((id) => { const fresh = c.add(id); if (navigator.vibrate) navigator.vibrate(fresh ? 60 : [30, 40, 30]); toast(fresh ? `✓ ${id} · ${c.found.length}` : fill("ph_count_twice", { id })); });
    }
    if ((b = on("[data-inv-count-finish]"))) return finishCount(b.dataset.invCountFinish);
    if ((b = on("[data-inv-count-clear]"))) { if (confirm(`${t("ph_count_clear")} ?`)) { counting(b.dataset.invCountClear).clear(); redraw(); } return; }
    if ((b = on("[data-inv-lang]"))) { look.lang = b.dataset.invLang; saveLook(); if (!$("#inv").hidden) redraw(); return; }
    if (on("[data-inv-mode]")) { look.mode = look.mode === "light" ? "dark" : "light"; return saveLook(); }
    if (on("[data-inv-pics]")) { look.pics = look.pics === false; saveLook(); return redraw(); }
    if ((b = on("[data-inv-unpick]"))) { picked.splice(Number(b.dataset.invUnpick), 1); return tray($("#inv-tray")); }
    if ((b = on("[data-inv-crop]"))) {
      const i = Number(b.dataset.invCrop);
      return cropper(picked[i]).then((f) => { if (f) { picked[i] = f; tray($("#inv-tray")); } }).catch((err) => toast(err.message));
    }
    if (on("[data-inv-send-photos]")) {          // an item's card: the chosen photos sent, one after the other
      const box = $("#inv-tray"), files = picked;
      picked = [];
      busy(true);
      return sendAll(box.dataset.code, files).then((ok) => ok && toast(t("saved"))).finally(() => { busy(false); redraw(); });
    }
    if ((b = on("[data-inv-big]"))) {            // the card's strip: show this photo big
      for (const x of b.parentNode.children) x.classList.toggle("on", x === b);
      return big(b.dataset.invBig, b.style.order === "0", b.dataset.key);
    }
    if ((b = on("[data-inv-photo-do]"))) {       // the photo shown big: make it the main one, or remove it
      const key = $("#inv .inv-photoacts").dataset.key;
      if (b.dataset.invPhotoDo === "remove" && !confirm(`${t("ph_remove_photo")} ?`)) return;
      return act("inv_photo", { p_key: key, p_do: b.dataset.invPhotoDo }, redraw);
    }
    if ((b = on("[data-inv-edit-floor]"))) { e.preventDefault(); e.stopPropagation(); return floorSheet(b.dataset.invEditFloor, b.dataset.name, b.dataset.order); }
    if ((b = on("[data-inv-edit-room]"))) { e.preventDefault(); e.stopPropagation(); return roomSheet(null, b.dataset.invEditRoom); }
    if (on("[data-inv-new-floor]")) return floorSheet();
    if ((b = on("[data-inv-new-room]"))) return roomSheet(b.dataset.invNewRoom);
    if ((b = on("[data-inv-set]"))) return settingSheet(b.dataset.invSet, b.dataset.id, b.dataset.cat);
    if ((b = on("[data-inv-move]"))) return moveSheet(b.dataset.invMove, b.dataset.room);
    if ((b = on("[data-inv-status]"))) return statusSheet(b.dataset.invStatus, b.dataset.status, b.dataset.condition);
    if ((b = on("[data-inv-missing]"))) {
      if (confirm(t("ph_missing_q"))) act("inv_set_status", { p_code: b.dataset.invMissing, p_status: "missing" }, redraw);
      return;
    }
    if ((b = on("[data-inv-delete]"))) {         // asked twice: it goes to the bin, only the director restores it
      if (confirm(fill("ph_delete_q", { code: b.dataset.invDelete })) && confirm(t("ph_delete_q2"))) {
        const room = b.dataset.room;
        act("inv_delete_asset", { p_code: b.dataset.invDelete }, () => swap(room ? ["room", room] : ["floors"]));
      }
      return;
    }
    if ((b = on("[data-inv-history]"))) return showHistory(b.dataset.invHistory, b);
    if ((b = on("[data-inv-filter]"))) {         // a room's status chips: only these items
      for (const c of b.parentNode.children) c.classList.toggle("on", c === b);
      for (const r of $("#inv .inv-list").children) r.hidden = b.dataset.invFilter && r.dataset.group !== b.dataset.invFilter;
      return;
    }
    if ((b = on("[data-inv-campus]"))) { campus = b.dataset.invCampus; return redraw(); }
    if ((b = on("[data-inv-tab]"))) return swap(["dash", b.dataset.invTab]);   // the tabs (Back skips them); same floor
    if ((b = on("[data-inv-dfloor]"))) { dashFloor = b.dataset.invDfloor; dashRoom = ""; return redraw(); }
    if ((b = on("[data-inv-pfloor]"))) { dashFloor = b.dataset.invPfloor; dashRoom = ""; pickOpen = true; return redraw(); }
    if ((b = on("[data-inv-proom]"))) { dashRoom = b.dataset.invProom; return redraw(); }
    if ((b = on("[data-inv-dtype]"))) { dashType = b.dataset.invDtype; return swap(["dash", "items"]); }
    if ((b = on("[data-inv-school]"))) {
      pick(b.dataset.invSchool);
      return go(can("dashboard") ? ["dash"] : ["floors"]);   // the dashboard first, for those who have it
    }
    if ((b = on("[data-inv-go]"))) { e.preventDefault(); return go(JSON.parse(b.dataset.invGo)); }
    if (e.target.closest("[data-inv-open]")) { e.preventDefault(); return sess ? open() : login(); }
    if (on("[data-inv-back]")) return history.back();
    if (e.target.closest("[data-inv-leave]")) { document.body.classList.remove("inv-light-body"); return screen(window.ShadowFinanceOpen ? "app" : "welcome"); }
    if (on("[data-inv-signout]")) {
      forget();
      toast(t("ph_signed_out"));
      document.body.classList.remove("inv-light-body");
      return screen(window.ShadowFinanceOpen ? "app" : "welcome");
    }
  });
  document.addEventListener("change", async (e) => {
    const f = e.target;
    if (f.matches("#inv [data-inv-pick]") && f.files.length) {     // shown now (✂ to crop), sent on saving
      const box = $("#inv-tray");
      picked.push(...take(f.files, MAX_PHOTOS - Number(box.dataset.have || 0) - picked.length));
      tray(box);
    }
  });
  document.addEventListener("input", (e) => {   // the dashboard's common items: the search box finds any of them
    if (!e.target.matches("#inv [data-inv-typefind]")) return;
    const q = e.target.value.trim().toLowerCase();
    for (const r of e.target.parentNode.querySelectorAll(".inv-hbar")) r.hidden = q ? !r.dataset.name.includes(q) : "more" in r.dataset;
  });
  document.addEventListener("input", (e) => {   // many at once: no photos (they would not show 200 items)
    if (!e.target.matches("#inv [data-inv-item] input[name=count]")) return;
    const many = Number(e.target.value) > 1;
    const box = $("#inv-tray");
    if (!box) return;                            // no "Photos and papers" box: no photos here
    if (many && picked.length) { picked = []; tray(box); }
    box.hidden = many;
  });
  document.addEventListener("submit", async (e) => {
    const f = e.target;
    if (!f.matches("#inv form, #inv-login form")) return;
    e.preventDefault(); e.stopImmediatePropagation();   // Finance's own form handler never sees these
    if (f.matches("[data-inv-sheet]")) return f.finish(new FormData(f));
    if (f.matches("[data-inv-scanform]")) return f.finish();
    if (f.matches("[data-inv-item]")) {
      const btn = f.querySelector("button[type=submit]");
      if (btn.disabled) return;
      btn.disabled = true;                       // a second tap never adds the item twice
      busy(true);
      try { await saveItem(f); } catch (err) { toast(err.message); btn.disabled = false; } finally { busy(false); }
      return;
    }
    if (f.matches("[data-inv-search]")) return go(["search", f.q.value.trim()]);
    if (!f.matches("[data-inv-login]")) return;
    if (!BASE || !KEY) return toast("The inventory is not set up in this app yet.");
    busy(true);
    try {
      await token("password", { email: f.email.value.trim().toLowerCase(), password: f.password.value });
      f.reset();
      await open();
    } catch (err) { toast(err.message); } finally { busy(false); }
  }, true);

  paintLook();
  window.ShadowInventory = { signedIn: () => !!sess, open: () => (sess ? open() : login()) };
})();
