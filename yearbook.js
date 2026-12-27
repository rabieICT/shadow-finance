/* The yearbook (ADR 0012; redesign 2026-12-27): a navy leather book with gold foil and the school crest.
   Pages are cut from one fixed order (people n·k … n·k+n−1 on page k), so turning pages can never repeat or skip
   anyone. Two sources: the ID Photos page fetches 48 people at a time from its API; the read-only Yearbook (finance,
   also in the phone app) gives the whole list at once (`list`). On a narrow screen (a phone held upright) the book
   shows one page at a time. The page turn is one CSS 3D leaf animated with the Web Animations API (no library): it
   lifts, bends, catches a moving light and throws its shadow on the page below; a swipe turns too. "Off" — or the
   device's reduced-motion setting — swaps pages with a short fade instead. Esc or ✕ always closes.
   window.ShadowYearbook.init(dlg, cfg) — cfg: { api | list, params(), user, currentYear, openers, preview(key) }. */
(() => {
  const DEFAULTS = { perPage: 8, captions: "full", density: "full", motion: "full", order: "", coverCampus: true, coverYear: true };
  const CHOICES = [2, 4, 6, 8, 10, 12];
  const BLOCK = 48, MIN_PHOTO = 72, NARROW = 640;    // smallest photo (px) that keeps names readable; one page below 640 px
  const SCHOOLS = { "bis-oran": "BIS-Oran", "bis-algiers": "BIS-Algiers" };
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  const initialsOf = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  let current = null;                                // the book on screen (one at a time): the keys and resizing follow it

  function init(dlg, cfg) {
    const PREF_KEY = "shadow-yearbook:" + (cfg.user || "default");
    const q = (s) => dlg.querySelector(s);
    const book = q("[data-yb-book]"), leftEl = q("[data-yb-left]"), rightEl = q("[data-yb-right]");
    const cover = q("[data-yb-cover]"), settings = q("[data-yb-settings]"), indicator = q("[data-yb-indicator]");
    const settingsBtn = q("[data-yb-settings-btn]"), stage = q("[data-yb-stage]");

    let prefs = loadPrefs();
    let params = null, blocks = new Map(), entries = new Map(), total = 0, single = false;
    let spread = 0, opened = false, busy = false, pending = 0, layout = null, perPage = 8, opener = null, scrollY = 0;

    function loadPrefs() {
      try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(PREF_KEY) || "{}") }; } catch { return { ...DEFAULTS }; }
    }
    function savePrefs() { try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch { /* private mode */ } }
    const motion = () => (reduce.matches ? "off" : prefs.motion);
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
    const spreadCount = () => (single ? pageCount() : Math.ceil(pageCount() / 2));
    const pagesOf = (s) => (single ? [s - 1, s] : [2 * s, 2 * s + 1]);   // [left page, right page]; −1 = the endpaper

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
    function measure() {
      const probe = pageShell(0, []);
      probe.classList.add("is-probe");
      rightEl.append(probe);
      const box = probe.querySelector(".yb-grid").getBoundingClientRect();
      probe.remove();
      return { W: box.width, H: box.height };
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
      if (index < 0) { page.classList.add("is-endpaper"); return page; }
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
      const frame = el("button", "yb-frame");
      frame.type = "button";
      frame.dataset.key = e.key;
      frame.setAttribute("aria-label", `${e.name} — details`);
      if (e.photo) {
        const img = el("img");
        img.alt = "";
        img.decoding = "async";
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
    async function page(index) {
      const items = index >= 0 && index < pageCount() ? await slice(index * perPage, (index + 1) * perPage) : [];
      return pageShell(index, items);
    }
    function settle(nodes) {                                  // decode pictures before they move (smooth turns)
      const imgs = nodes.flatMap((n) => [...n.querySelectorAll("img")]);
      return Promise.race([Promise.allSettled(imgs.map((i) => i.decode())), new Promise((r) => setTimeout(r, 700))]);
    }
    function warm(s) {                                       // fetch the next spread's people and pictures early
      if (s >= spreadCount() || s < 0) return;
      const [a, b] = pagesOf(s);
      slice(Math.max(a, 0) * perPage, (b + 1) * perPage).then((items) => items.forEach((e) => {
        if (e.photo) { const i = new Image(); i.decoding = "async"; i.src = e.photo.thumb; }
      })).catch(() => {});
    }

    async function show(s) {
      const [l, r] = await Promise.all(pagesOf(s).map(page));
      await settle([l, r]);
      leftEl.replaceChildren(l);
      rightEl.replaceChildren(r);
      spread = s;
      update();
      warm(s + 1);
    }

    function update() {
      const hadFocus = dlg.contains(document.activeElement);
      const pages = pageCount();
      const [a, b] = pagesOf(spread).map((n) => n + 1);
      indicator.textContent = !opened ? "Cover" : single || b > pages || a < 1 ? `Page ${Math.min(b, pages)} of ${pages}` : `Pages ${a}–${b} of ${pages}`;
      const first = spread === 0, last = spread >= spreadCount() - 1;
      q("[data-yb-prev]").disabled = !opened || first;
      q("[data-yb-prev-btn]").disabled = !opened || first;
      q("[data-yb-next]").disabled = !opened || last;
      q("[data-yb-next-btn]").disabled = !opened || last;
      // A button that just became disabled loses the focus: keep it inside the book so the keys keep working.
      const active = document.activeElement;
      if (hadFocus && opened && (!dlg.contains(active) || active.disabled)) {
        const target = [q("[data-yb-next]"), q("[data-yb-prev]"), q("[data-yb-close]")].find((b) => !b.disabled);
        if (target) target.focus({ preventScroll: true });
      }
    }

    // ---------- Turning pages: the leaf lifts, bends, catches the light and throws its shadow ----------
    async function turn(dir) {
      if (!opened) { if (dir > 0) openCover(); return; }
      if (busy) { pending = dir; return; }
      const target = spread + dir;
      if (target < 0 || target >= spreadCount()) return;
      busy = true;
      try {
        const [nl, nr] = await Promise.all(pagesOf(target).map(page));
        await settle([nl, nr]);
        const m = motion();
        if (m === "off") {
          leftEl.replaceChildren(nl);
          rightEl.replaceChildren(nr);
          [nl, nr].forEach((n) => n.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: "ease-out" }));
        } else {
          const forward = dir > 0;
          const leaf = el("div", `yb-leaf ${forward ? "is-forward" : "is-back"}`);
          const front = el("div", "yb-leaf-face yb-leaf-front"), back = el("div", "yb-leaf-face yb-leaf-back");
          const frontShade = el("span", "yb-shade"), backShade = el("span", "yb-shade");
          const frontGloss = el("span", "yb-gloss"), backGloss = el("span", "yb-gloss");
          front.append((forward ? rightEl : leftEl).firstElementChild || el("div"), frontShade, frontGloss);
          back.append(forward ? nl : nr, backShade, backGloss);
          (forward ? rightEl : leftEl).replaceChildren(forward ? nr : nl);
          leaf.append(front, back);
          book.append(leaf);
          const under = el("span", `yb-under-shade ${forward ? "on-right" : "on-left"}`);
          const cast = el("span", `yb-cast ${forward ? "on-left" : "on-right"}`);
          book.append(under, cast);
          const s = forward ? -1 : 1, duration = m === "gentle" ? 620 : 1150;
          const easing = "cubic-bezier(.45,.05,.22,1)", opts = { duration, easing };
          const anims = [
            leaf.animate([
              { transform: "rotateY(0deg) translateZ(0) skewY(0deg)" },
              { transform: `rotateY(${s * 28}deg) translateZ(18px) skewY(${s * 2.6}deg)`, offset: 0.22 },
              { transform: `rotateY(${s * 90}deg) translateZ(34px) skewY(${s * 3.2}deg)`, offset: 0.52 },
              { transform: `rotateY(${s * 155}deg) translateZ(14px) skewY(${s * 1.2}deg)`, offset: 0.82 },
              { transform: `rotateY(${s * 180}deg) translateZ(0) skewY(0deg)` }], opts),
            frontShade.animate([{ opacity: 0 }, { opacity: 0.25, offset: 0.25 }, { opacity: 0.7, offset: 0.5 }, { opacity: 0.7 }], opts),
            backShade.animate([{ opacity: 0.7 }, { opacity: 0.7, offset: 0.5 }, { opacity: 0.2, offset: 0.8 }, { opacity: 0 }], opts),
            frontGloss.animate([{ opacity: 0, transform: "translateX(-60%)" }, { opacity: 0.85, transform: "translateX(10%)", offset: 0.4 }, { opacity: 0, transform: "translateX(60%)", offset: 0.5 }, { opacity: 0 }], opts),
            backGloss.animate([{ opacity: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 0.7, transform: "translateX(-10%)", offset: 0.62 }, { opacity: 0, transform: "translateX(-60%)" }], opts),
            under.animate([{ opacity: 0.55, transform: "scaleX(1)" }, { opacity: 0.35, offset: 0.5 }, { opacity: 0, transform: "scaleX(.2)" }], opts),
            cast.animate([{ opacity: 0, transform: "scaleX(.2)" }, { opacity: 0, offset: 0.5 }, { opacity: 0.5, transform: "scaleX(.9)", offset: 0.75 }, { opacity: 0, transform: "scaleX(.05)" }], opts),
          ];
          await Promise.all(anims.map((a) => a.finished.catch(() => {})));
          (forward ? leftEl : rightEl).replaceChildren(back.firstElementChild);
          leaf.remove();
          under.remove();
          cast.remove();
        }
        spread = target;
        update();
        warm(target + 1);
        if (target - 1 >= 0) warm(target - 1);
      } catch (err) {
        indicator.textContent = err.message || "The pages could not be loaded.";
      } finally {
        busy = false;
        if (pending) { const d = pending; pending = 0; turn(d); }
      }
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

    async function open() {
      if (dlg.open) return;
      current = api;
      const base = cfg.params();
      if (prefs.order && !cfg.list) base.set("sort", prefs.order);
      params = base;
      blocks = new Map(); entries = new Map(); total = 0;
      opened = false; spread = 0; busy = false; pending = 0;
      opener = document.activeElement;
      scrollY = window.scrollY;
      fillCover();
      syncSettings();
      book.classList.add("is-closed");
      book.classList.remove("is-opening");
      cover.hidden = false;
      settings.hidden = true;
      settingsBtn.setAttribute("aria-expanded", "false");
      leftEl.replaceChildren(); rightEl.replaceChildren();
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
        relayout();
        await show(0);
        opened = false;
        update();
      } catch (err) {
        indicator.textContent = err.message;
      }
    }

    function openCover() {
      if (opened || !dlg.open) return;
      opened = true;
      const done = () => { cover.hidden = true; book.classList.remove("is-opening"); update(); q("[data-yb-next]").focus({ preventScroll: true }); };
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
      document.documentElement.classList.remove("yb-lock");
      leftEl.replaceChildren(); rightEl.replaceChildren();
      book.querySelectorAll(".yb-leaf, .yb-under-shade, .yb-cast").forEach((n) => n.remove());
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
    q("[data-yb-prev]").addEventListener("click", () => turn(-1));
    q("[data-yb-next]").addEventListener("click", () => turn(1));
    q("[data-yb-prev-btn]").addEventListener("click", () => turn(-1));
    q("[data-yb-next-btn]").addEventListener("click", () => turn(1));
    q("[data-yb-full]").addEventListener("click", () => {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      else if (dlg.requestFullscreen) dlg.requestFullscreen().catch(() => {});
    });
    let swipe = null, swiped = false;                         // a swipe turns the page (phones and touch screens)
    stage.addEventListener("pointerdown", (e) => { swipe = { x: e.clientX, y: e.clientY }; swiped = false; });
    stage.addEventListener("pointerup", (e) => {
      if (!swipe) return;
      const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
      swipe = null;
      if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.3) { swiped = true; turn(dx < 0 ? 1 : -1); }
    });
    book.addEventListener("click", (e) => {
      if (swiped) { swiped = false; e.stopPropagation(); return; }
      const f = e.target.closest(".yb-frame");
      if (f && cfg.preview && !busy) cfg.preview(f.dataset.key);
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
      ["captions", "density", "motion"].forEach((k) => settings.querySelectorAll(`input[name="${k}"]`).forEach((r) => { r.checked = r.value === prefs[k]; }));
      settings.elements.order.value = prefs.order;
      settings.elements.coverCampus.checked = !!prefs.coverCampus;
      settings.elements.coverYear.checked = !!prefs.coverYear;
      settings.querySelectorAll('input[name="perPage"]').forEach((r) => { r.checked = Number(r.value) === prefs.perPage; });
    }

    async function repaginate() {
      const [firstPage] = pagesOf(spread);
      const firstShown = Math.max(firstPage, 0) * perPage;   // keep the first person on screen in view
      relayout();
      if (!opened) { await show(0); opened = false; update(); return; }
      const p = Math.floor(firstShown / perPage);
      await show(Math.min(spreadCount() - 1, single ? p : Math.floor(p / 2)));
    }

    settings.addEventListener("change", async (e) => {
      const t = e.target;
      if (t.name === "perPage") prefs.perPage = Number(t.value);
      else if (["captions", "density", "motion"].includes(t.name)) prefs[t.name] = t.value;
      else if (t.name === "coverCampus" || t.name === "coverYear") prefs[t.name] = t.checked;
      else if (t.name === "order") prefs.order = t.value;
      savePrefs();
      if (t.name === "order") {                              // a new order: same people, read again from page 1
        params.set("sort", prefs.order || (window.ShadowPhotos ? window.ShadowPhotos.state.sort : "name"));
        blocks = new Map();
        await show(0);
        return;
      }
      if (t.name === "coverCampus" || t.name === "coverYear") { fillCover(); return; }
      if (t.name !== "motion" && !busy) await repaginate();
    });

    // A photo saved or removed from the preview: reload the pages being shown.
    const reload = () => { blocks = new Map(); if (!busy) show(spread).catch(() => {}); };
    const api = {
      dlg, open, turn, reload,
      key(e) {
        const keys = { ArrowRight: 1, PageDown: 1, ArrowLeft: -1, PageUp: -1 };
        if (e.key in keys) { e.preventDefault(); turn(keys[e.key]); }
        else if (e.key === "Home" && opened && spread > 0) { e.preventDefault(); show(0); }
        else if (e.key === "End" && opened) { e.preventDefault(); show(spreadCount() - 1); }
      },
      resized() { if (layout && !busy) repaginate(); },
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
