"use strict";
// B.I.S Intelligence on the phone: the Command Center's intro (static/shadow/js/core.js) each time the app opens
// (director, 2026-12-27): the school crest with a light sweep, the round badge with spinning text, then a burst of
// particles that forms the neural sphere with the name, in 2.5 s. A tap skips it once half a second has passed. The
// app opens underneath meanwhile; nothing plays when the phone asks for reduced motion. Plain canvas, no library.
(() => {
  const box = document.getElementById("splash"), cv = box && box.querySelector("canvas");
  if (!cv || matchMedia("(prefers-reduced-motion: reduce)").matches) { if (box) box.remove(); return; }
  const ctx = cv.getContext("2d"), crest = new Image(), t0 = performance.now(), LONG = 2500, SKIP = 500;
  crest.src = "crest.png";
  const TAU = Math.PI * 2, clamp = (v, a, b) => Math.max(a, Math.min(b, v)), lerp = (a, b, t) => a + (b - a) * t;
  const ease = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
  const easeBack = (t) => { t = clamp(t, 0, 1); return 1 + 2.7 * Math.pow(t - 1, 3) + 1.7 * Math.pow(t - 1, 2); };
  const rnd = (a, b) => a + Math.random() * (b - a), CUR = [34, 211, 238];
  const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
  let W = 0, H = 0, S = 1, CX = 0, CY = 0, dpr = 1, done = false;
  const size = () => {
    dpr = Math.min(devicePixelRatio || 1, 2); W = innerWidth; H = innerHeight;
    cv.width = W * dpr; cv.height = H * dpr; S = Math.min(W / 420, H / 470); CX = W / 2; CY = H / 2 - 20 * S;
  };
  size(); addEventListener("resize", size);

  const NP = 180, PTS = [], EDGES = [], R0 = 92, burst = [], ripples = [];
  for (let i = 0; i < NP; i++) { const y = 1 - (i / (NP - 1)) * 2, r = Math.sqrt(1 - y * y), th = i * 2.39996; PTS.push([Math.cos(th) * r, y, Math.sin(th) * r]); }
  for (let i = 0; i < NP; i++) for (let j = i + 1; j < NP; j++) {
    const [a, b, c] = PTS[i], [e, f, g] = PTS[j];
    if ((a - e) ** 2 + (b - f) ** 2 + (c - g) ** 2 < 0.095) EDGES.push([i, j]);
  }
  function sphere(t, grow) {                     // the neural sphere, as on the Command Center (standby colour)
    const yaw = t * 0.5, inc = 0.35, c = Math.cos(yaw), s = Math.sin(yaw), ci = Math.cos(inc), si = Math.sin(inc), R = R0 * grow;
    const pj = PTS.map(([x, y, z]) => {
      let X = x * c + z * s, Z = -x * s + z * c, Y = y * ci - Z * si; Z = y * si + Z * ci;
      const f = 900 / (900 - Z * R); return [CX + X * R * S * f, CY + Y * R * S * f, Z];
    });
    const g = ctx.createRadialGradient(CX, CY, 0, CX, CY, R * S * 1.25);
    g.addColorStop(0, rgba(CUR, 0.35)); g.addColorStop(0.55, rgba(CUR, 0.1)); g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(CX, CY, R * S * 1.25, 0, TAU); ctx.fill();
    ctx.lineWidth = 0.8;
    for (const [i, j] of EDGES) {
      const k = ((pj[i][2] + pj[j][2]) / 2 + 1) / 2;
      ctx.strokeStyle = rgba(CUR, 0.04 + 0.38 * k * k);
      ctx.beginPath(); ctx.moveTo(pj[i][0], pj[i][1]); ctx.lineTo(pj[j][0], pj[j][1]); ctx.stroke();
    }
    for (const p of pj) {
      const k = (p[2] + 1) / 2;
      ctx.fillStyle = rgba([220, 250, 255], 0.2 + 0.7 * k);
      ctx.beginPath(); ctx.arc(p[0], p[1], (0.6 + 1.4 * k) * S, 0, TAU); ctx.fill();
    }
    ctx.lineWidth = 1.2 * S;
    for (const [rr, sp, seg] of [[R * 1.32, 0.8, 5], [R * 1.42, -0.5, 3]]) for (let k = 0; k < seg; k++) {
      const a0 = t * sp + (k * TAU) / seg;
      ctx.strokeStyle = rgba(CUR, 0.55); ctx.beginPath(); ctx.arc(CX, CY, rr * S, a0, a0 + (TAU / seg) * 0.55); ctx.stroke();
    }
  }
  function title(alpha) {
    if (alpha <= 0) return;
    ctx.save(); ctx.globalCompositeOperation = "source-over"; ctx.globalAlpha = alpha; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.shadowColor = rgba(CUR, 0.95); ctx.shadowBlur = 20 * S; ctx.fillStyle = "#fff";
    ctx.font = `700 ${34 * S}px Orbitron, sans-serif`; ctx.letterSpacing = `${7 * S}px`; ctx.fillText("B.I.S", CX + 3.5 * S, CY - 7 * S);
    ctx.font = `700 ${9.6 * S}px Orbitron, sans-serif`; ctx.letterSpacing = `${4.4 * S}px`; ctx.shadowBlur = 12 * S; ctx.fillStyle = "#cffafe";
    ctx.fillText("INTELLIGENCE", CX + 2.2 * S, CY + 20 * S);
    ctx.restore();
  }
  const oc = document.createElement("canvas"), ox = oc.getContext("2d");
  function emblem(sc, sweep) {                   // the crest, a light sweep across it only
    if (!crest.complete || !crest.naturalWidth) return;
    const h = 200 * S * sc, w = (h * crest.naturalWidth) / crest.naturalHeight;
    oc.width = Math.ceil(w * dpr); oc.height = Math.ceil(h * dpr);
    ox.setTransform(dpr, 0, 0, dpr, 0, 0); ox.globalCompositeOperation = "source-over"; ox.drawImage(crest, 0, 0, w, h);
    ox.globalCompositeOperation = "source-atop";
    const sx = lerp(-w, w * 2, sweep), g = ox.createLinearGradient(sx - w * 0.3, 0, sx + w * 0.3, h);
    g.addColorStop(0, "rgba(255,255,255,0)"); g.addColorStop(0.5, "rgba(255,255,255,.55)"); g.addColorStop(1, "rgba(255,255,255,0)");
    ox.fillStyle = g; ox.fillRect(0, 0, w, h);
    ctx.save(); ctx.shadowColor = "rgba(255,255,255,.45)"; ctx.shadowBlur = 24 * S; ctx.drawImage(oc, CX - w / 2, CY - h / 2, w, h); ctx.restore();
  }
  function badge(bs, spin, alpha) {              // the round badge with the spinning text and the crest inside
    if (alpha <= 0) return;
    const r = 96 * S * bs;
    ctx.save(); ctx.globalAlpha = alpha; ctx.shadowColor = rgba(CUR, 0.8); ctx.shadowBlur = 30 * S;
    const g = ctx.createRadialGradient(CX, CY - r * 0.3, r * 0.1, CX, CY, r);
    g.addColorStop(0, "#1a3a6e"); g.addColorStop(1, "#081631");
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(CX, CY, r, 0, TAU); ctx.fill(); ctx.shadowBlur = 0;
    ctx.lineWidth = 3 * S; ctx.strokeStyle = rgba(CUR, 0.9); ctx.stroke();
    ctx.lineWidth = 1.2 * S; ctx.strokeStyle = "rgba(240,90,110,.8)"; ctx.setLineDash([2 * S, 6 * S]); ctx.lineDashOffset = -spin * 40;
    ctx.beginPath(); ctx.arc(CX, CY, r - 7 * S, 0, TAU); ctx.stroke(); ctx.setLineDash([]);
    const txt = "B.I.S • INTELLIGENCE • SCHOOL COMMAND CENTER • ", n = txt.length;
    ctx.font = `700 ${8.2 * S * bs}px Orbitron, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillStyle = "#cffafe";
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + spin;
      ctx.save(); ctx.translate(CX + Math.cos(a) * (r - 17 * S * bs), CY + Math.sin(a) * (r - 17 * S * bs)); ctx.rotate(a + Math.PI / 2); ctx.fillText(txt[i], 0, 0); ctx.restore();
    }
    ctx.beginPath(); ctx.arc(CX, CY, r - 26 * S * bs, 0, TAU); ctx.clip();
    if (crest.naturalWidth) { const h = (r - 30 * S * bs) * 1.75, w = (h * crest.naturalWidth) / crest.naturalHeight; ctx.drawImage(crest, CX - w / 2, CY - h / 2, w, h); }
    ctx.restore();
  }

  function close() {
    if (done) return;
    done = true; box.classList.add("out");
    setTimeout(() => box.remove(), 260);
  }
  box.addEventListener("click", () => { if (performance.now() - t0 >= SKIP) close(); });
  let last = t0, burstDone = false;
  function frame(now) {
    if (done) return;
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000), p = (now - t0) / LONG, t = (now - t0) / 1000;
    last = now;
    if (p >= 1) return close();
    if (p >= SKIP / LONG) box.classList.add("can-skip");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H); ctx.globalAlpha = 1;
    const grow = p < 0.6 ? 0.001 : easeBack((p - 0.6) / 0.3), coreA = ease((p - 0.6) / 0.25);
    if (coreA > 0) { ctx.globalAlpha = coreA; ctx.globalCompositeOperation = "lighter"; sphere(t, grow); ctx.globalCompositeOperation = "source-over"; ctx.globalAlpha = 1; }
    title(ease((p - 0.7) / 0.2));
    const A = ease((p - 0.02) / 0.16) * (1 - ease((p - 0.36) / 0.1));
    if (A > 0) { ctx.save(); ctx.globalAlpha = A; emblem(lerp(0.72, 1, ease((p - 0.02) / 0.2)) * lerp(1, 0.8, ease((p - 0.3) / 0.1)), clamp((p - 0.08) / 0.26, 0, 1)); ctx.restore(); }
    badge(lerp(0.75, 1, ease((p - 0.32) / 0.12)) * lerp(1, 0.55, ease((p - 0.54) / 0.08)), t * 0.9, ease((p - 0.32) / 0.1) * (1 - ease((p - 0.6) / 0.05)));
    if (p > 0.6 && !burstDone) {                 // the burst and one shockwave
      burstDone = true; ripples.push({ r: R0 * S, a: 0.9 });
      for (let i = 0; i < 320; i++) {
        const a = rnd(0, TAU), r = Math.sqrt(Math.random()) * 55 * S, sp = rnd(120, 420) * S;
        burst.push({ x: CX + Math.cos(a) * r, y: CY + Math.sin(a) * r, vx: Math.cos(a + 0.9) * sp, vy: Math.sin(a + 0.9) * sp * 0.7, life: rnd(0.5, 1), s: rnd(0.8, 2.4) });
      }
    }
    if (p > 0.58 && p < 0.7) {                   // the flash
      const f = 1 - Math.abs(p - 0.63) / 0.07, g = ctx.createRadialGradient(CX, CY, 0, CX, CY, 220 * S);
      g.addColorStop(0, rgba([220, 250, 255], f * 0.9)); g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    }
    ctx.globalCompositeOperation = "lighter";
    for (let i = ripples.length - 1; i >= 0; i--) {
      const r = ripples[i]; r.r += dt * 330 * S; r.a -= dt * 0.55;
      if (r.a <= 0) { ripples.splice(i, 1); continue; }
      ctx.strokeStyle = rgba(CUR, r.a); ctx.lineWidth = 5 * S; ctx.beginPath(); ctx.arc(CX, CY, r.r, 0, TAU); ctx.stroke();
    }
    for (let i = burst.length - 1; i >= 0; i--) {
      const b = burst[i]; b.life -= dt;
      if (b.life <= 0) { burst.splice(i, 1); continue; }
      const dx = b.x - CX, dy = b.y - CY;
      b.vx += -dy * 0.9 * dt - b.vx * 0.9 * dt; b.vy += dx * 0.9 * dt - b.vy * 0.9 * dt; b.x += b.vx * dt; b.y += b.vy * dt;
      ctx.fillStyle = rgba(i % 3 ? CUR : [255, 255, 255], Math.min(1, b.life)); ctx.fillRect(b.x, b.y, b.s * S, b.s * S);
    }
    ctx.globalCompositeOperation = "source-over";
  }
  requestAnimationFrame(frame);
})();
