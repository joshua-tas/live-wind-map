/* Water flow (BETA) from the site's own tide and wind calculations. One layer can draw several files (a bay and a finer part of it).
   Data format as data/tidal-derwent.json, plus: lev (0 = drawn first when zoomed out), tides (named places for the tide graph),
   wdir (current added by a steady wind from each direction), useMean, box (area whose stations give the wind).
   A file can also be given as {url, box, tides:[{name, lat, lon, from}]}, where from names the field holding that place's tide. */
(function (g) {
  "use strict";
  const KN = 1.943844, D2R = Math.PI / 180;
  // the site's wind colours squeezed so that red is 4 kn, as on the Derwent current map
  const STOPS = [[0,[150,30,200]],[5,[50,60,255]],[10,[70,190,40]],[15,[225,225,30]],[20,[255,150,20]],[25,[255,25,10]],[30,[185,0,0]],[45,[65,0,0]],[50,[125,125,125]]].map(([k, c]) => [k * 4 / 25, c]);
  function colour(kn) {
    for (let i = 1; i < STOPS.length; i++) if (kn <= STOPS[i][0]) { const a = STOPS[i-1], b = STOPS[i], t = (kn - a[0]) / (b[0] - a[0]); return a[1].map((v, k) => Math.round(v + (b[1][k] - v) * t)); }
    return STOPS[STOPS.length - 1][1];
  }
  const KEY_CSS = "linear-gradient(90deg," + [0, 0.8, 1.6, 2.4, 3.2, 4, 5].map((kn) => `rgb(${colour(kn)}) ${kn * 20}%`).join(",") + ")";
  function basis(d, ms) { const h = (ms - d.epochMs) / 3.6e6, b = [1]; for (const w of d.w) b.push(Math.cos(w * h), Math.sin(w * h)); return b; }
  // coefficient 0 is the steady flow the tide makes: used only where the file says so (useMean), as the Derwent leaves it out
  // wind = [knots, direction it blows from]
  function velocity(d, j, b, wind) {
    let u = 0, v = 0; const o = j * d.ncoef;
    for (let i = d.useMean ? 0 : 1; i < d.ncoef; i++) { u += d.u[o + i] * b[i]; v += d.v[o + i] * b[i]; }
    u /= d.scale; v /= d.scale;
    if (wind && !d.wdir && d.wr) { // linear response to the wind, m/s, as on the Derwent
      const to = wind[1] * D2R, s = wind[0] / KN, e = -s * Math.sin(to) - d.wmean[0], n = -s * Math.cos(to) - d.wmean[1], q = j * 4;
      u += (d.wr[q] * e + d.wr[q + 1] * n) / 1e5; v += (d.wr[q + 2] * e + d.wr[q + 3] * n) / 1e5;
    }
    if (wind && d.wdir) { // table of steady winds from several directions, blended between the two nearest
      const w = d.wdir, n = w.dirsFrom.length, x = (((wind[1] % 360) + 360) % 360) / (360 / n), a = Math.floor(x) % n, f = x - Math.floor(x), A = w.uv[a], B = w.uv[(a + 1) % n], k = Math.pow(wind[0] / w.speedKn, w.power) / 1000;
      u += ((1 - f) * A[2 * j] + f * B[2 * j]) * k; v += ((1 - f) * A[2 * j + 1] + f * B[2 * j + 1]) * k;
    }
    return [u, v]; // m/s east, north
  }
  const height = (eta, b) => eta.reduce((s, x, i) => s + x * b[i], 0);
  g.WaterCfd = { basis, velocity, height, colour };

  g.WaterCfdOverlay = function (C) {
    // C: map, TZ, dock, addLayer, layers, FLOWOBS, key, windMode, files, title, note, source, about, speedOf (what the speeds are, for the popup)
    const { map, TZ, key } = C, sets = [];
    C.addLayer(key, `${C.title} (beta)`, C.note);
    const layer = C.layers[key], group = layer.group;
    let ahead = 0, cv = null, ctx = null, loading = null, failed = false, small = false;
    const bar = document.createElement("div"); bar.className = "drift-bar"; bar.dataset.k = key;
    bar.innerHTML = `<div class="r1"><b>${C.title}</b><span class="fl-beta">BETA</span><button type="button" class="shrink"></button></div>
      <div class="sub">${C.source}</div>
      <div class="fb-ahead">${[-3, -2, -1, 0, 1, 2, 3].map((h) => `<button type="button" data-h="${h}"${h ? "" : ' class="on"'}>${h ? (h > 0 ? "+" : "") + h + " h" : "Now"}</button>`).join("")}</div>
      <div class="obs-info"></div>
      <div class="tide-graph"><svg></svg><div class="tide-leg"><span class="tide-place"></span><span style="margin-left:auto">metres from mean level, tide only</span></div></div>
      <div class="cur-key"><i style="background:${KEY_CSS}"></i><div>${[0, 1, 2, 3, 4].map((k) => `<span style="left:${k * 20}%">${k}</span>`).join("")}<span style="left:100%">kn</span></div><p>Water speed · arrows show the direction it flows</p></div>
      <div class="note">${C.about}</div>`;
    C.dock.appendChild(bar);
    const $ = (s) => bar.querySelector(s), on = () => layer.on, hhmm = (t) => new Date(t).toLocaleTimeString("en-AU", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
    const setSmall = (v) => { small = v; bar.classList.toggle("small", v); $(".shrink").textContent = v ? "More ▴" : "Shrink ▾"; $(".shrink").setAttribute("aria-expanded", String(!v)); };
    try { const v = localStorage.getItem("drift-small"); small = v ? v === "1" : innerWidth <= 600; } catch (e) { small = innerWidth <= 600; }
    setSmall(small);
    $(".shrink").onclick = (e) => { e.stopPropagation(); setSmall(!small); try { localStorage.setItem("drift-small", small ? "1" : "0"); } catch (x) { /* ignore */ } draw(); };
    const btns = bar.querySelectorAll(".fb-ahead button");
    btns.forEach((b) => b.onclick = () => { ahead = +b.dataset.h; btns.forEach((x) => x.classList.toggle("on", x === b)); draw(); });

    let windText = "";
    function wind(set) { // mean of the live stations inside the area; the same wind is used for every hour shown
      const x = set && set.box;
      if (!C.windMode || !x) return null; let e = 0, n = 0, m = 0;
      for (const o of C.FLOWOBS()) if (o[3] != null && o[4] != null && !o[5] && o[1] > x[0] && o[1] < x[1] && o[2] > x[2] && o[2] < x[3]) { const s = o[3] / KN, a = o[4] * D2R; e -= s * Math.sin(a); n -= s * Math.cos(a); m++; }
      if (!m) { windText = "No live wind in this area just now: tide only"; return null; }
      e /= m; n /= m; windText = `Wind added: ${(Math.hypot(e, n) * KN).toFixed(0)} kn from ${Math.round((Math.atan2(-e, -n) / D2R + 360) % 360)}°, mean of ${m} stations, taken as steady for some hours`;
      return [Math.hypot(e, n) * KN, Math.atan2(-e, -n) / D2R];
    }
    function draw() {
      if (!on() || !cv) return;
      const s = map.getSize(), tl = map.containerPointToLayerPoint([0, 0]), r = devicePixelRatio || 1;
      cv.style.left = tl.x + "px"; cv.style.top = tl.y + "px"; cv.style.width = s.x + "px"; cv.style.height = s.y + "px"; cv.width = s.x * r; cv.height = s.y * r; ctx.setTransform(r, 0, 0, r, 0, 0);
      if (!sets.length) { $(".obs-info").textContent = failed ? "The current data could not be loaded" : "Loading…"; return; }
      const ms = Date.now() + ahead * 3.6e6, wv = wind(sets[0]), bd = map.getBounds().pad(0.03), gap = 25, used = new Set();
      $(".obs-info").textContent = C.windMode ? windText : "";
      for (const d of sets) {
        const b = basis(d, ms);
        for (let j = 0; j < d.ncell; j++) { // stored coarse points first, so a zoomed-out map keeps an even spread
          const la = d.lat[j], lo = d.lon[j]; if (!bd.contains([la, lo])) continue;
          const p = map.latLngToContainerPoint([la, lo]), k = Math.floor(p.x / gap) + "," + Math.floor(p.y / gap); if (used.has(k)) continue; used.add(k);
          const [u, v] = velocity(d, j, b, wv), kn = Math.hypot(u, v) * KN; if (kn < 0.01) continue;
          const c = `rgb(${colour(kn)})`, len = 14 * Math.min(1.7, 0.55 + kn * 0.6), hs = Math.max(3.5, len * 0.3);
          ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(Math.atan2(u, v)); ctx.strokeStyle = ctx.fillStyle = c; ctx.lineWidth = Math.min(2.8, 1.3 + kn * 0.4);
          ctx.beginPath(); ctx.moveTo(0, len / 2); ctx.lineTo(0, -len / 2 + hs * 0.6); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(0, -len / 2); ctx.lineTo(-hs * 0.5, -len / 2 + hs); ctx.lineTo(hs * 0.5, -len / 2 + hs); ctx.closePath(); ctx.fill(); ctx.restore();
        }
      }
      graph(ms);
    }
    function graph(now) {
      const svg = $(".tide-graph svg"), c = map.getCenter(); let best = null, bd = 1e9, set = null;
      for (const d of sets) for (const t of d.tides || []) { const q = (t.lat - c.lat) ** 2 + ((t.lon - c.lng) * 0.79) ** 2; if (q < bd) { bd = q; best = t; set = d; } }
      if (!best) { svg.innerHTML = ""; return; }
      $(".tide-place").textContent = "Predicted tide at " + best.name;
      const W = Math.max(280, svg.clientWidth || 0), H = 100, l = 28, r = 8, t = 24, b = 30, t0 = now - 12 * 3.6e6, t1 = now + 12 * 3.6e6, P = [];
      for (let x = t0; x <= t1; x += 3e5) P.push([x, height(best.eta, basis(set, x))]);
      const hs = P.map((p) => p[1]), lo = Math.floor(Math.min(...hs) * 2) / 2, hi = Math.max(lo + 0.5, Math.ceil(Math.max(...hs) * 2) / 2);
      const X = (d) => l + (d - t0) / (t1 - t0) * (W - l - r), Y = (v) => t + (H - t - b) * (1 - (v - lo) / (hi - lo)); let o = "";
      for (let v = lo, step = hi - lo > 2 ? 1 : 0.5; v <= hi + 1e-9; v += step) o += `<line x1="${l}" x2="${W - r}" y1="${Y(v)}" y2="${Y(v)}" stroke="#c8cdd6"/><text x="${l - 4}" y="${Y(v) + 4}" font-size="11" font-weight="600" fill="#556" text-anchor="end">${v.toFixed(1)}</text>`;
      for (let x = Math.ceil(t0 / 3.6e6) * 3.6e6; x <= t1; x += 3.6e6) { const h = hhmm(x), m = /^(00|06|12|18):00/.test(h); o += `<line x1="${X(x)}" x2="${X(x)}" y1="${t}" y2="${H - b}" stroke="${m ? "#c5cad3" : "#ebeef3"}"/>` + (m ? `<text x="${X(x)}" y="${H - 1}" font-size="10" fill="#667" text-anchor="middle">${h}</text>` : ""); }
      o += `<line x1="${X(now)}" x2="${X(now)}" y1="${t}" y2="${H - b}" stroke="#e55" stroke-width="1.2" stroke-dasharray="4 2"/><path d="${P.map((p, i) => (i ? "L" : "M") + X(p[0]).toFixed(1) + " " + Y(p[1]).toFixed(1)).join("")}" fill="none" stroke="#777" stroke-width="1.4" stroke-dasharray="4 3"/>`;
      for (let i = 1; i < P.length - 1; i++) { const [x, v] = P[i], up = v > P[i-1][1] && v >= P[i+1][1], dn = v < P[i-1][1] && v <= P[i+1][1]; if (!up && !dn) continue; const f = up ? "#1a7f45" : "#c44";
        o += `<circle cx="${X(x)}" cy="${Y(v)}" r="3" fill="${f}"/><text x="${X(x)}" y="${Y(v) + (up ? -6 : 13)}" font-size="11" font-weight="600" fill="${f}" text-anchor="middle">${up ? "H" : "L"} ${v.toFixed(1)}</text><text x="${X(x)}" y="${Y(v) + (up ? -17 : 24)}" font-size="10" fill="#556" text-anchor="middle">${hhmm(x)}</text>`; }
      svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.innerHTML = o;
    }
    function load() { // only when the layer is first switched on
      if (loading) return loading;
      return loading = Promise.all(C.files.map((f) => {
        const spec = typeof f === "string" ? { url: f } : f;
        return fetch(spec.url).then((r) => { if (!r.ok) throw new Error(spec.url + " " + r.status); return r.json(); }).then((d) => {
          if (spec.box) d.box = spec.box;
          if (spec.tides) d.tides = spec.tides.map((t) => ({ name: t.name, lat: t.lat, lon: t.lon, eta: t.from.split(".").reduce((o, k) => o && o[k], d) })).filter((t) => t.eta);
          return d;
        });
      }))
        .then((a) => { sets.push(...a); draw(); }).catch((e) => { console.warn("Water flow:", e); failed = true; loading = null; draw(); });
    }
    group.on("add", () => { layer.on = true; bar.classList.add("show"); if (!cv) { cv = document.createElement("canvas"); cv.className = "drift-cv"; map.getPane("overlayPane").appendChild(cv); ctx = cv.getContext("2d"); } cv.style.display = ""; failed = false; load(); draw(); });
    group.on("remove", () => { bar.classList.remove("show"); if (cv) cv.style.display = "none"; });
    map.on("moveend zoomend resize", draw);
    setInterval(draw, 60000);
    map.on("click", (e) => {
      if (!on() || !sets.length) return; let best = null, bd = 1e9, set = null;
      for (const d of sets) for (let j = 0; j < d.ncell; j++) { const q = (d.lat[j] - e.latlng.lat) ** 2 + ((d.lon[j] - e.latlng.lng) * 0.79) ** 2; if (q < bd) { bd = q; best = j; set = d; } }
      if (Math.sqrt(bd) * 111000 > 1200) return;
      const ms = Date.now() + ahead * 3.6e6, [u, v] = velocity(set, best, basis(set, ms), wind(sets[0]));
      L.popup({ className: "drift-popup" }).setLatLng(e.latlng).setContent(`<b>${(Math.hypot(u, v) * KN).toFixed(2)} kn</b> toward ${Math.round((Math.atan2(u, v) / D2R + 360) % 360)}°<br><span style="font-size:11px;color:#666">${ahead ? (ahead > 0 ? "+" : "") + ahead + " h" : "Now"} · ${hhmm(ms)} · calculated, ${C.speedOf || "average over the depth"} · not for navigation</span>`).openOn(map);
    });
    return { draw, bar, sets };
  };
})(typeof window !== "undefined" ? window : globalThis);
