/* The yearbook (ADR 0012; redesign 2026-12-27): a navy leather book with gold foil and the school crest.
   Pages are cut from one fixed order (people n·k … n·k+n−1 on page k), so turning pages can never repeat or skip
   anyone. Two sources: the ID Photos page fetches 48 people at a time from its API; the read-only Yearbook (finance,
   also in the phone app) gives the whole list at once (`list`). On a narrow screen (a phone held upright) the book
   shows one page at a time. The page turn is StPageFlip (MIT, static/shadow/vendor/page-flip/, THIRD_PARTY.md): soft
   pages that curl from the corner and follow the finger or the mouse, with shadows; every page is an empty sheet
   filled with its people just before it can be seen. "Off" — or the device's reduced-motion setting — swaps pages
   with a short fade instead (a swipe still turns). Thumbnails of every page (tap one to go there), background themes
   and full screen. Esc or ✕ always closes.
   window.ShadowYearbook.init(dlg, cfg) — cfg: { api | list, params(), user, currentYear, openers, preview(key) }. */
(() => {
  const DEFAULTS = { perPage: 8, captions: "full", density: "full", motion: "full", order: "", theme: "navy", coverCampus: true, coverYear: true };
  const CHOICES = [2, 4, 6, 8, 10, 12], THEMES = ["navy", "wood", "light", "green"];
  const BLOCK = 48, MIN_PHOTO = 72, NARROW = 640;    // smallest photo (px) that keeps names readable; one page below 640 px
  const SCHOOLS = { "bis-oran": "BIS-Oran", "bis-algiers": "BIS-Algiers" };
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  const initialsOf = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  let current = null;                                // the book on screen (one at a time): the keys and resizing follow it

  function init(dlg, cfg) {
    const PREF_KEY = "shadow-yearbook:" + (cfg.user || "default");
    const q = (s) => dlg.querySelector(s);
    const book = q("[data-yb-book]"), host = q("[data-yb-pages]"), thumbs = q("[data-yb-thumbs]");
    const cover = q("[data-yb-cover]"), settings = q("[data-yb-settings]"), indicator = q("[data-yb-indicator]");
    const settingsBtn = q("[data-yb-settings-btn]"), thumbsBtn = q("[data-yb-thumbs-btn]"), fullBtn = q("[data-yb-full]");
    const stage = q("[data-yb-stage]");

    let prefs = loadPrefs();
    let params = null, blocks = new Map(), entries = new Map(), total = 0, single = false;
    let at = 0, opened = false, pending = 0, layout = null, perPage = 8, opener = null, scrollY = 0;
    let pf = null, sheets = [], filled = new Set(), seen = null;

    function loadPrefs() {
      try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(PREF_KEY) || "{}") }; } catch { return { ...DEFAULTS }; }
    }
    function savePrefs() { try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch { /* private mode */ } }
    const motion = () => (reduce.matches || !window.St ? "off" : prefs.motion);
    const busy = () => pf && pf.getState() !== "read";
    const el = (tag, cls, text) => {
      const n = document.createElement(tag);
      if (cls) n.className = cls;
      if (text != null) n.textContent = text;
      return n;
    };

    // ---------- Data: fixed order, fetched in blocks of 48 (or the whole list given) ----------
    function fetchBlock(i) {
      if (!blocks.has(i)) {
        let p;
        if (cfg.list) {
          const all = cfg.list();
          total = all.length;
          const items = all.slice(i * BLOCK, (i + 1) * BLOCK);
          items.forEach((e) => entries.set(e.key, e));
          p = Promise.resolve(items);
        } else {
          const query = new URLSearchParams(params);
          query.set("offset", i * BLOCK);
          query.set("limit", BLOCK);
          p = fetch(`${cfg.api}?${query}`, { headers: { "X-Requested-With": "fetch" } })
            .then((r) => { if (!r.ok) throw new Error("The yearbook could not be loaded."); return r.json(); })
            .then((d) => { total = d.total; d.items.forEach((e) => entries.set(e.key, e)); return d.items; });
          p.catch(() => blocks.delete(i));
        }
        blocks.set(i, p);
      }
      return blocks.get(i);
    }
    async function slice(start, end) {
      const out = [];
      for (let b = Math.floor(start / BLOCK); b * BLOCK < end; b++) {
        const items = await fetchBlock(b);
        items.forEach((e, i) => { const at = b * BLOCK + i; if (at >= start && at < end) out.push(e); });
        if (items.length < BLOCK) break;
      }
      return out;
    }
    const pageCount = () => Math.max(1, Math.ceil(total / perPage));
    const sheetCount = () => pageCount() + (!single && pageCount() % 2 ? 1 : 0);   // two pages: a closing "Finis" page
    const step = () => (single ? 1 : 2);

    // ---------- Layout: the biggest photos that fit, captions included ----------
    function captionLines() {
      if (prefs.captions === "none") return { name: 0, meta: 0 };
      if (prefs.captions === "names") return { name: 2, meta: 0 };
      return { name: 2, meta: prefs.density === "compact" ? 1 : 2 };
    }
    function fit(n, W, H) {
      const lines = captionLines();
      const gap = Math.max(6, Math.min(W, H) * 0.03);
      let best = null;
      for (let cols = 1; cols <= n; cols++) {
        const rows = Math.ceil(n / cols);
        const cellW = (W - gap * (cols - 1)) / cols, cellH = (H - gap * (rows - 1)) / rows;
        let photoW = Math.min(cellW * 0.94, cellH / 1.25);
        for (let k = 0; k < 4; k++) {                                     // captions grow with the photo
          const font = Math.min(19, Math.max(9.5, photoW * 0.078));
          const capH = lines.name ? (lines.name * font * 1.18 + lines.meta * font * 0.86 * 1.3 + font * 0.6) : 0;
          photoW = Math.max(0, Math.min(cellW * 0.94, (cellH - capH) / 1.25));
        }
        if (!best || photoW > best.photoW + 0.5) best = { cols, rows, cellW, cellH, photoW, gap };
      }
      best.font = Math.min(19, Math.max(9.5, best.photoW * 0.078));
      return best;
    }
    const pageWidth = () => (single ? book.clientWidth : Math.floor(book.clientWidth / 2));   // whole pixels, as the sheets
    function measure() {
      const probe = el("div", "yb-sheet yb-probe");
      probe.style.width = `${pageWidth()}px`;
      probe.append(pageShell(0, []));
      host.append(probe);
      const grid = probe.querySelector(".yb-grid");         // layout sizes: the opening animation scales the book
      const size = { W: grid.offsetWidth - 1, H: grid.offsetHeight - 1 };   // a pixel spare: rounding never wraps a row
      probe.remove();
      return size;
    }
    function relayout() {
      single = dlg.clientWidth < NARROW;
      book.classList.toggle("is-single", single);
      const { W, H } = measure();
      const allowed = CHOICES.filter((n) => fit(n, W, H).photoW >= MIN_PHOTO);
      perPage = allowed.includes(prefs.perPage) ? prefs.perPage : (allowed.filter((n) => n < prefs.perPage).pop() || allowed[0] || 2);
      layout = fit(perPage, W, H);
      settings.querySelectorAll('input[name="perPage"]').forEach((r) => {
        r.disabled = !allowed.includes(Number(r.value));
        r.checked = Number(r.value) === perPage;
      });
      q("[data-yb-per-help]").textContent = allowed.length < CHOICES.length
        ? "Larger numbers are hidden: the screen is too small to keep names readable." : "";
      const s = book.style;
      s.setProperty("--yb-cols", layout.cols);
      s.setProperty("--yb-cell-w", `${layout.cellW}px`);
      s.setProperty("--yb-cell-h", `${layout.cellH}px`);
      s.setProperty("--yb-photo-w", `${layout.photoW}px`);
      s.setProperty("--yb-gap", `${layout.gap}px`);
      s.setProperty("--yb-font", `${layout.font}px`);
      book.dataset.captions = prefs.captions;
      book.dataset.density = prefs.density;
    }

    // ---------- Pages ----------
    function runningHead() {
      const st = params ? Object.fromEntries(params) : {};
      const school = st.campus ? SCHOOLS[st.campus] : "BIS-Oran · BIS-Algiers";
      const who = st.klass || (st.kind === "staff" ? "Staff" : st.kind === "students" ? "Students" : "Staff & Students");
      return [school, who];
    }
    function pageShell(index, items) {
      const page = el("div", "yb-page-inner");
      const [school, who] = runningHead();
      const head = el("div", "yb-head");
      head.append(el("span", "", school), el("span", "yb-head-mark", "✦"), el("span", "", who));
      const grid = el("div", "yb-grid");
      items.forEach((e) => grid.append(slot(e)));
      const foot = el("div", "yb-foot", index < pageCount() ? String(index + 1) : "");
      page.append(head, grid, foot);
      if (index >= pageCount()) { page.classList.add("is-blank"); grid.append(el("span", "yb-finis", "✦  Finis  ✦")); }
      if (!total && index === 0) grid.append(el("p", "yb-nothing", "Nobody to show with these choices."));
      return page;
    }
    function slot(e) {
      const fig = el("figure", "yb-slot");
      // A button only where a photo opens its details (ID Photos page); elsewhere a drag can start on the photo too.
      const frame = el(cfg.preview ? "button" : "span", "yb-frame");
      if (cfg.preview) {
        frame.type = "button";
        frame.dataset.key = e.key;
        frame.setAttribute("aria-label", `${e.name} — details`);
      }
      if (e.photo) {
        const img = el("img");
        img.alt = "";
        img.decoding = "async";
        img.draggable = false;
        img.src = layout && layout.photoW > 360 && e.photo.full ? e.photo.full : e.photo.thumb;
        img.addEventListener("error", () => img.replaceWith(el("span", "yb-initials", initialsOf(e.name))), { once: true });
        frame.append(img);
      } else {
        frame.classList.add("is-empty");
        frame.append(el("span", "yb-initials", initialsOf(e.name)), el("span", "yb-nophoto", "Portrait to come"));
      }
      fig.append(frame);
      if (prefs.captions !== "none") {
        const cap = el("figcaption");
        cap.append(el("b", "yb-name", e.name));
        if (prefs.captions === "full") {
          const lines = window.ShadowPhotos && !cfg.list ? window.ShadowPhotos.metaLines(e) : (e.lines || []);
          (prefs.density === "compact" ? [lines.join(" · ")] : lines).filter(Boolean).forEach((l) => cap.append(el("span", "yb-meta", l)));
        }
        fig.append(cap);
      }
      return fig;
    }
    async function fill(i) {                                 // put the people of page i on its sheet (once)
      if (i < 0 || i >= sheets.length || filled.has(i)) return;
      filled.add(i);
      try {
        const items = i < pageCount() ? await slice(i * perPage, (i + 1) * perPage) : [];
        const node = pageShell(i, items);
        await settle([node]);
        sheets[i].replaceChildren(node);
      } catch (err) {
        filled.delete(i);
        indicator.textContent = err.message || "The pages could not be loaded.";
      }
    }
    function settle(nodes) {                                  // decode pictures before they show (smooth turns)
      const imgs = nodes.flatMap((n) => [...n.querySelectorAll("img")]);
      return Promise.race([Promise.allSettled(imgs.map((i) => i.decode())), new Promise((r) => setTimeout(r, 700))]);
    }
    const around = (p) => Promise.all([0, 1, 2, 3, -1, -2, 4, 5].map((d) => fill(p + d)));   // the pages a turn can show

    // ---------- The book: StPageFlip on sheets of paper, rebuilt when the size or the settings change ----------
    function destroy() {
      if (!pf) return;
      window.removeEventListener("resize", pf.getUI().onResize);   // the library forgets this one
      pf.destroy();                                                  // also removes its .yb-flip element
      pf = null;
    }
    async function build(start) {
      destroy();
      host.querySelectorAll(".yb-flip").forEach((n) => n.remove());
      const flip = el("div", "yb-flip");
      host.append(flip);
      filled = new Set();
      sheets = Array.from({ length: sheetCount() }, (_, i) => {
        const sheet = el("div", "yb-sheet");
        sheet.dataset.density = "soft";
        sheet.append(pageShell(i, []));
        return sheet;
      });
      flip.append(...sheets);
      at = Math.max(0, Math.min(start, sheets.length - 1));
      at -= at % step();
      await around(at);
      const W = pageWidth(), H = book.clientHeight;
      if (window.St) {
        pf = new window.St.PageFlip(flip, {
          width: W, height: H, size: "fixed", usePortrait: true, showCover: false, startPage: at, autoSize: true,
          drawShadow: true, maxShadowOpacity: 0.55, flippingTime: prefs.motion === "gentle" ? 550 : 1000,
          mobileScrollSupport: false, useMouseEvents: motion() !== "off", showPageCorners: true, swipeDistance: 30,
        });
        pf.loadFromHTML(sheets);
        pf.on("flip", (e) => { at = e.data; around(at); update(); });
        pf.on("changeState", (e) => {
          if (e.data === "user_fold" || e.data === "flipping") around(at);
          if (e.data === "read" && pending) { const d = pending; pending = 0; turn(d); }
        });
      } else {                                               // no library (should not happen): one sheet at a time
        flip.classList.add("is-plain");
        showPlain();
      }
      update();
    }
    function showPlain() { sheets.forEach((s, i) => { s.hidden = !(i === at || (!single && i === at + 1)); s.classList.toggle("--left", !single && i === at); s.classList.toggle("--right", single || i === at + 1); }); }

    async function jump(p) {                                 // a jump without the curl: thumbnails, Home/End, "Off"
      p = Math.max(0, Math.min(p, sheets.length - 1));
      p -= p % step();
      if (p === at && opened) return;
      await around(p);
      if (pf) pf.turnToPage(p); else { at = p; showPlain(); }
      at = p;
      host.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 180, easing: "ease-out" });
      update();
    }

    function turn(dir) {
      if (!opened) { if (dir > 0) openCover(); return; }
      if (busy()) { pending = dir; return; }
      const target = at + dir * step();
      if (target < 0 || target >= sheets.length) return;
      if (motion() === "off" || !pf) { jump(target); return; }
      around(target).then(() => (dir > 0 ? pf.flipNext("bottom") : pf.flipPrev("bottom")));
    }

    function update() {
      const hadFocus = dlg.contains(document.activeElement);
      const pages = pageCount(), a = at + 1, b = at + 2;
      indicator.textContent = !opened ? "Cover" : single || b > pages ? `Page ${Math.min(a, pages)} of ${pages}` : `Pages ${a}–${b} of ${pages}`;
      const first = at === 0, last = at + step() >= sheets.length;
      q("[data-yb-prev-btn]").disabled = !opened || first;
      q("[data-yb-next-btn]").disabled = !opened || last;
      thumbs.querySelectorAll("[data-page]").forEach((t) => {
        const on = Number(t.dataset.page) === at;
        if (on) t.setAttribute("aria-current", "page"); else t.removeAttribute("aria-current");
        if (on && !thumbs.hidden) t.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
      });
      // A button that just became disabled loses the focus: keep it inside the book so the keys keep working.
      const active = document.activeElement;
      if (hadFocus && opened && (!dlg.contains(active) || active.disabled)) {
        const target = [q("[data-yb-next-btn]"), q("[data-yb-prev-btn]"), q("[data-yb-close]")].find((b) => !b.disabled);
        if (target) target.focus({ preventScroll: true });
      }
    }

    // ---------- Thumbnails: every page (two side by side in the two-page book); filled as they scroll into view ----------
    function buildThumbs() {
      if (seen) seen.disconnect();
      seen = new IntersectionObserver((list) => list.forEach((x) => {
        if (!x.isIntersecting) return;
        seen.unobserve(x.target);
        x.target.querySelectorAll("[data-mini]").forEach(async (m) => {
          const i = Number(m.dataset.mini);
          const items = i < pageCount() ? await slice(i * perPage, (i + 1) * perPage).catch(() => []) : [];
          m.replaceChildren(...items.map((e) => {
            const cell = el("span", "yb-mini-cell");
            if (e.photo) { const img = el("img"); img.alt = ""; img.loading = "lazy"; img.decoding = "async"; img.src = e.photo.thumb; cell.append(img); }
            else cell.textContent = initialsOf(e.name);
            return cell;
          }));
          m.style.setProperty("--yb-mini-cols", layout ? layout.cols : 2);
        });
      }), { root: thumbs, rootMargin: "0px 200px" });
      const list = el("div", "yb-thumbs-list");
      for (let p = 0; p < sheets.length; p += step()) {
        const b = el("button", "yb-thumb");
        b.type = "button";
        b.dataset.page = p;
        const last = Math.min(p + step(), pageCount());
        b.setAttribute("aria-label", p + 1 >= last ? `Page ${p + 1}` : `Pages ${p + 1} and ${last}`);
        const pagesEl = el("span", "yb-thumb-pages");
        for (let i = p; i < p + step(); i++) { const m = el("span", "yb-mini"); m.dataset.mini = i; pagesEl.append(m); }
        b.append(pagesEl, el("span", "yb-thumb-num", p + 1 >= last ? String(p + 1) : `${p + 1}–${last}`));
        b.addEventListener("click", () => { if (!opened) openCover(); jump(p); });
        list.append(b);
        seen.observe(b);
      }
      thumbs.replaceChildren(list);
    }
    async function toggleThumbs(force) {
      const shown = force != null ? force : thumbs.hidden;
      thumbs.hidden = !shown;
      dlg.classList.toggle("has-thumbs", shown);
      thumbsBtn.setAttribute("aria-pressed", String(shown));
      await rebuild();
      if (shown) update();
    }

    // ---------- Opening and closing ----------
    function fillCover() {
      const st = Object.fromEntries(params);
      const camp = q("[data-yb-cover-campus]"), year = q("[data-yb-cover-year]");
      camp.textContent = st.campus ? SCHOOLS[st.campus] : "BIS-Oran · BIS-Algiers";
      camp.hidden = !prefs.coverCampus;
      year.textContent = st.kind === "staff" ? cfg.currentYear : (st.year || cfg.currentYear);
      year.hidden = !prefs.coverYear;
      q("[data-yb-cover-who]").textContent = st.klass ? `Class ${st.klass}` : st.kind === "staff" ? "Our Staff" : st.kind === "students" ? "Our Students" : "Staff & Students";
      const [school, who] = runningHead();
      q("[data-yb-title]").textContent = `Yearbook · ${school} · ${who}`;
      const dust = q("[data-yb-particles]");
      if (!dust.childElementCount) {
        for (let i = 0; i < 16; i++) {
          const p = el("i");
          p.style.left = `${8 + Math.random() * 84}%`;
          p.style.top = `${10 + Math.random() * 80}%`;
          p.style.animationDelay = `${(-Math.random() * 9).toFixed(2)}s`;
          p.style.animationDuration = `${(6 + Math.random() * 6).toFixed(2)}s`;
          dust.append(p);
        }
      }
    }
    const applyTheme = () => { dlg.dataset.theme = THEMES.includes(prefs.theme) ? prefs.theme : "navy"; };

    async function open() {
      if (dlg.open) return;
      current = api;
      const base = cfg.params();
      if (prefs.order && !cfg.list) base.set("sort", prefs.order);
      params = base;
      blocks = new Map(); entries = new Map(); total = 0;
      opened = false; at = 0; pending = 0;
      opener = document.activeElement;
      scrollY = window.scrollY;
      fillCover();
      syncSettings();
      applyTheme();
      book.classList.add("is-closed");
      book.classList.remove("is-opening");
      cover.hidden = false;
      settings.hidden = true;
      settingsBtn.setAttribute("aria-expanded", "false");
      thumbs.replaceChildren();
      single = window.innerWidth < NARROW;                   // set before showing: the cover appears in place
      book.classList.toggle("is-single", single);
      document.documentElement.classList.add("yb-lock");
      dlg.showModal();
      if (motion() !== "off") {                              // the book rises out of the dark, tilted, then settles
        stage.animate([
          { opacity: 0, transform: "translateY(60px) rotateX(24deg) scale(.82)", filter: "blur(4px)" },
          { opacity: 1, transform: "translateY(-6px) rotateX(-2deg) scale(1.01)", filter: "blur(0)", offset: 0.7 },
          { opacity: 1, transform: "none", filter: "none" }], { duration: motion() === "gentle" ? 500 : 900, easing: "cubic-bezier(.2,.8,.2,1)" });
      }
      cover.focus({ preventScroll: true });
      update();
      try {
        await fetchBlock(0);
        await rebuild(0);
      } catch (err) {
        indicator.textContent = err.message;
      }
    }

    function openCover() {
      if (opened || !dlg.open) return;
      opened = true;
      const done = () => { cover.hidden = true; book.classList.remove("is-opening"); update(); q("[data-yb-next-btn]").focus({ preventScroll: true }); };
      if (motion() === "off") {
        book.classList.remove("is-closed");
        done();
        return;
      }
      book.classList.add("is-opening");
      book.classList.remove("is-closed");
      const duration = motion() === "gentle" ? 800 : 1500, easing = "cubic-bezier(.5,.05,.2,1)";
      const front = cover.querySelector(".yb-cover-front");
      const a = cover.animate([
        { transform: "rotateY(0deg) translateZ(0)" },
        { transform: "rotateY(-18deg) translateZ(30px)", offset: 0.18 },
        { transform: "rotateY(-95deg) translateZ(40px) skewY(-1.5deg)", offset: 0.55 },
        { transform: "rotateY(-180deg) translateZ(0)" }], { duration, easing, fill: "forwards" });
      front.animate([{ filter: "brightness(1)" }, { filter: "brightness(1.25)", offset: 0.15 }, { filter: "brightness(.45)", offset: 0.5 }, { filter: "brightness(.3)" }], { duration, easing });
      a.finished.then(() => { a.cancel(); done(); }).catch(done);
    }

    function close() { if (dlg.open) dlg.close(); }

    dlg.addEventListener("close", () => {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      dlg.classList.remove("is-full");
      fullBtn.setAttribute("aria-pressed", "false");
      document.documentElement.classList.remove("yb-lock");
      destroy();
      host.replaceChildren();
      if (seen) seen.disconnect();
      opened = false;
      if (current === api) current = null;
      window.scrollTo({ top: scrollY, behavior: "instant" });
      if (opener && opener.focus && opener.isConnected) opener.focus({ preventScroll: true });
    });
    dlg.addEventListener("cancel", (e) => {                   // Esc: first closes the settings, then the book
      if (!settings.hidden) { e.preventDefault(); toggleSettings(false); }
    });

    // ---------- Controls ----------
    (cfg.openers || []).forEach((b) => b.addEventListener("click", open));
    cover.addEventListener("click", openCover);
    q("[data-yb-close]").addEventListener("click", close);
    q("[data-yb-prev-btn]").addEventListener("click", () => turn(-1));
    q("[data-yb-next-btn]").addEventListener("click", () => turn(1));
    thumbsBtn.addEventListener("click", () => toggleThumbs());
    // Full screen: the browser's own where it has one (computers, Android); on an iPhone, which has none for pages,
    // the book takes the room of the bottom bar instead. Either way the top bar and ✕ stay.
    fullBtn.addEventListener("click", () => {
      const fs = document.fullscreenElement || document.webkitFullscreenElement;
      const on = !dlg.classList.contains("is-full");
      dlg.classList.toggle("is-full", on);
      fullBtn.setAttribute("aria-pressed", String(on));
      const req = dlg.requestFullscreen || dlg.webkitRequestFullscreen, exit = document.exitFullscreen || document.webkitExitFullscreen;
      let r = null;
      try { r = on && !fs && req ? req.call(dlg) : !on && fs && exit ? exit.call(document) : null; } catch { /* none here */ }
      Promise.resolve(r).catch(() => {}).finally(() => rebuild());   // refused or missing: the bigger book is enough
    });
    document.addEventListener("fullscreenchange", () => {
      if (!dlg.open || document.fullscreenElement || !dlg.classList.contains("is-full")) return;
      dlg.classList.remove("is-full");                        // left with the browser's own key (Esc)
      fullBtn.setAttribute("aria-pressed", "false");
    });
    let swipe = null, swiped = false;                         // "Off": a swipe still turns the page (no curl)
    stage.addEventListener("pointerdown", (e) => { swipe = motion() === "off" ? { x: e.clientX, y: e.clientY } : null; swiped = false; });
    stage.addEventListener("pointerup", (e) => {
      if (!swipe) return;
      const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
      swipe = null;
      if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.3) { swiped = true; turn(dx < 0 ? 1 : -1); }
    });
    book.addEventListener("click", (e) => {
      if (swiped) { swiped = false; e.stopPropagation(); return; }
      const f = e.target.closest("button.yb-frame");
      if (f && cfg.preview && !busy()) cfg.preview(f.dataset.key);
    }, true);

    // ---------- Settings ----------
    function toggleSettings(force) {
      const shown = force != null ? force : settings.hidden;
      settings.hidden = !shown;
      settingsBtn.setAttribute("aria-expanded", String(shown));
      if (shown) (settings.querySelector("input:checked:not(:disabled)") || settings.querySelector("input, select")).focus();
      else settingsBtn.focus();
    }
    settingsBtn.addEventListener("click", () => toggleSettings());

    function syncSettings() {
      ["captions", "density", "motion", "theme"].forEach((k) => settings.querySelectorAll(`input[name="${k}"]`).forEach((r) => { r.checked = r.value === prefs[k]; }));
      settings.elements.order.value = prefs.order;
      settings.elements.coverCampus.checked = !!prefs.coverCampus;
      settings.elements.coverYear.checked = !!prefs.coverYear;
      settings.querySelectorAll('input[name="perPage"]').forEach((r) => { r.checked = Number(r.value) === prefs.perPage; });
    }

    // New sizes or settings: lay out again and rebuild the book on the page of the first person on screen.
    async function rebuild(page) {
      if (!dlg.open) return;
      const firstShown = (page != null ? page : at) * perPage;
      relayout();
      await build(Math.floor(firstShown / perPage));
      if (!thumbs.hidden) buildThumbs();
    }

    settings.addEventListener("change", async (e) => {
      const t = e.target;
      if (t.name === "perPage") prefs.perPage = Number(t.value);
      else if (["captions", "density", "motion", "theme"].includes(t.name)) prefs[t.name] = t.value;
      else if (t.name === "coverCampus" || t.name === "coverYear") prefs[t.name] = t.checked;
      else if (t.name === "order") prefs.order = t.value;
      savePrefs();
      if (t.name === "theme") { applyTheme(); return; }
      if (t.name === "coverCampus" || t.name === "coverYear") { fillCover(); return; }
      if (t.name === "order") {                              // a new order: same people, read again from page 1
        params.set("sort", prefs.order || (window.ShadowPhotos ? window.ShadowPhotos.state.sort : "name"));
        blocks = new Map();
        await rebuild(0);
        return;
      }
      if (!busy()) await rebuild();
    });

    // A photo saved or removed from the preview: reload the pages being shown.
    const reload = () => { blocks = new Map(); if (!busy()) rebuild().catch(() => {}); };
    const api = {
      dlg, open, turn, reload,
      key(e) {
        const keys = { ArrowRight: 1, PageDown: 1, ArrowLeft: -1, PageUp: -1 };
        if (e.key in keys) { e.preventDefault(); turn(keys[e.key]); }
        else if (e.key === "Home" && opened) { e.preventDefault(); jump(0); }
        else if (e.key === "End" && opened) { e.preventDefault(); jump(sheets.length - 1); }
      },
      resized() { if (layout && !busy()) rebuild(); },
      entry: (key) => entries.get(key),
    };
    return api;
  }

  // One set of page-wide listeners for whichever book is open.
  document.addEventListener("keydown", (e) => {
    if (!current || !current.dlg.open || !current.dlg.isConnected || document.querySelector("dialog[open]:not([data-yb])")) return;
    const t = e.target;
    if (t.closest("input, select, textarea, [contenteditable]") || t.closest("[data-yb-settings]")) return;
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    current.key(e);
  });
  let resizeTimer = 0;
  window.addEventListener("resize", () => {
    if (!current || !current.dlg.open) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => current && current.resized(), 180);
  });
  document.addEventListener("photos:changed", () => { if (current && current.dlg.open) current.reload(); });

  // The read-only Yearbook page (finance/yearbook.html; the phone app calls it each time the page is shown):
  // Staff or Students, the class, everyone or only those with a photo, then "Open the yearbook" with that choice.
  // photoOf(person) → the picture's address (the phone gives the photo carried in its copy).
  function page(root, photoOf) {
    const dlg = root.parentNode.querySelector("[data-yb]") || document.querySelector("[data-yb]");
    const data = JSON.parse((root.parentNode.querySelector("#yb-people") || {}).textContent || "[]");
    const kind = root.querySelector("[data-ybp-kind]"), klass = root.querySelector("[data-ybp-class]");
    const photos = root.querySelector("[data-ybp-photos]"), count = root.querySelector("[data-ybp-count]");
    const school = root.dataset.school;
    photoOf = photoOf || ((p) => `/finance/people/${p.kind}/photo/${school}/${p.slug}/`);
    const chosen = () => data.filter((p) => p.kind === kind.value && (kind.value !== "students" || !klass.value || p.klass === klass.value)
                                          && (photos.getAttribute("aria-pressed") !== "true" || p.photo));
    function apply() {
      klass.hidden = kind.value !== "students";
      const keep = new Set(chosen().map((p) => p.key));
      root.querySelectorAll("[data-ybp-card]").forEach((c) => { c.hidden = !keep.has(c.dataset.key); });
      count.textContent = `${keep.size} ${kind.value === "staff" ? "staff" : keep.size === 1 ? "student" : "students"}`;
    }
    kind.addEventListener("change", () => { klass.value = ""; apply(); });
    klass.addEventListener("change", apply);
    photos.addEventListener("click", () => { photos.setAttribute("aria-pressed", String(photos.getAttribute("aria-pressed") !== "true")); apply(); });
    apply();
    if (!dlg) return;
    init(dlg, {
      user: "reader", currentYear: root.dataset.year, openers: [...root.querySelectorAll("[data-yb-open]")],
      params: () => new URLSearchParams({ campus: school, kind: kind.value, ...(kind.value === "students" && klass.value ? { klass: klass.value } : {}) }),
      list: () => chosen().map((p) => ({ key: p.key, name: p.name, lines: p.lines, photo: p.photo && photoOf(p) ? { thumb: photoOf(p) } : null })),
    });
  }

  window.ShadowYearbook = { init, page, entry: (key) => (current ? current.entry(key) : undefined), open: () => current && current.open() };

  // The ID Photos page: the catalogue's current selection, fetched from its API.
  const dlg = document.querySelector("[data-yb]"), root = document.querySelector("[data-idp]");
  if (dlg && root) {
    const book = init(dlg, {
      api: root.dataset.api, user: root.dataset.user, currentYear: root.dataset.currentYear,
      openers: [...document.querySelectorAll("[data-yb-open]")],
      params: () => (window.ShadowPhotos ? window.ShadowPhotos.query() : new URLSearchParams()),
      preview: (key) => window.ShadowPhotos && window.ShadowPhotos.openPreview(key),
    });
    window.ShadowYearbook.open = book.open;
    window.ShadowYearbook.entry = book.entry;
  }
  const readers = document.querySelector("[data-ybp]");
  if (readers && !document.body.classList.contains("phone")) page(readers);
})();
