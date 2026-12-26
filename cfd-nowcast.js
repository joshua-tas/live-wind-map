/* CFD Nowcast model: pure Nornir Windfield d50457055327 at 100 m resolution.
   Takes live station readings, infers the free-stream wind, and paints the
   CFD-modelled spatial field across the Derwent.  No physics blend — CFD only.
   Conforms to the FlowOverlay interface: new Model(terrain, options), run(obs).
   The "terrain" here is the CFD grid (cfd-derwent-100m.json). */
(function (g) {
  "use strict";
  const D2R = Math.PI / 180, R2D = 180 / Math.PI;
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x;

  const DEFAULTS = { minStations: 1, maxFreeStream: 60 };

  function b64u8(s) {
    const raw = atob(s), a = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) a[i] = raw.charCodeAt(i);
    return a;
  }

  function Model(cfdData, opt) {
    if (!(this instanceof Model)) return new Model(cfdData, opt);
    const o = Object.assign({}, DEFAULTS, opt || {});
    this.o = o;

    const D = typeof cfdData === "string" ? JSON.parse(cfdData) : cfdData;
    this.D = D;
    this.mx = D.nx;
    this.my = D.ny;
    this.nx = D.nx;
    this.ny = D.ny;
    this.dlat = D.dlat;
    this.dlon = D.dlon;
    this.T = { n: D.n, s: D.s, w: D.w, e: D.e };

    // Decode water mask
    this.water = b64u8(D.water);

    // Decode all direction grids
    this.dirs = [];
    const dirKeys = Object.keys(D.directions).map(Number).sort((a, b) => a - b);
    for (const dk of dirKeys) {
      const entry = D.directions[String(dk)];
      this.dirs.push({
        bearing: dk,
        ratio: b64u8(entry.ratio),
        dir: b64u8(entry.dir),
      });
    }

    // Build water-flagged height grid (FlowOverlay expects this.h)
    this.h = new Float32Array(this.mx * this.my);
    for (let i = 0; i < this.h.length; i++) this.h[i] = this.water[i] > 0 ? -1 : 50;
  }

  Model.prototype.inside = function (lat, lon) {
    return lat >= this.T.s && lat <= this.T.n && lon >= this.T.w && lon <= this.T.e;
  };

  Model.prototype.cellOf = function (lat, lon) {
    const row = Math.floor((this.T.n - lat) / this.dlat);
    const col = Math.floor((lon - this.T.w) / this.dlon);
    if (row < 0 || row >= this.my || col < 0 || col >= this.mx) return -1;
    return row * this.mx + col;
  };

  Model.prototype.sample = function (field, lat, lon, out) {
    var r = out || {};
    if (!field) { r.u = r.v = r.spd = 0; return r; }
    const fy = (this.T.n - lat) / this.dlat, fx = (lon - this.T.w) / this.dlon;
    const iy = Math.floor(fy), ix = Math.floor(fx);
    if (iy < 0 || iy >= this.my - 1 || ix < 0 || ix >= this.mx - 1) return null;
    const dy = fy - iy, dx = fx - ix, w = this.mx;
    const i00 = iy * w + ix, i01 = i00 + 1, i10 = i00 + w, i11 = i10 + 1;
    const wu = field.u, wv = field.v, ws = field.spd;
    r.u = wu[i00] * (1 - dx) * (1 - dy) + wu[i01] * dx * (1 - dy) + wu[i10] * (1 - dx) * dy + wu[i11] * dx * dy;
    r.v = wv[i00] * (1 - dx) * (1 - dy) + wv[i01] * dx * (1 - dy) + wv[i10] * (1 - dx) * dy + wv[i11] * dx * dy;
    r.spd = ws[i00] * (1 - dx) * (1 - dy) + ws[i01] * dx * (1 - dy) + ws[i10] * (1 - dx) * dy + ws[i11] * dx * dy;
    return r;
  };

  // Find the two CFD directions bracketing 'bearing' and interpolation weight
  Model.prototype._bracket = function (bearing) {
    const ds = this.dirs, n = ds.length;
    bearing = ((bearing % 360) + 360) % 360;
    let lo = ds[n - 1], hi = ds[0];
    for (let i = 0; i < n; i++) {
      if (ds[i].bearing <= bearing) lo = ds[i];
      if (ds[i].bearing >= bearing && hi.bearing <= bearing) hi = ds[i];
    }
    if (lo === hi) return { lo, hi, t: 0 };
    // Handle wrap-around
    let span = hi.bearing - lo.bearing;
    if (span <= 0) span += 360;
    let off = bearing - lo.bearing;
    if (off < 0) off += 360;
    return { lo, hi, t: span > 0 ? off / span : 0 };
  };

  // Interpolate ratio and dir at a cell index between two direction cases
  Model.prototype._interpCell = function (lo, hi, t, idx) {
    const rLo = lo.ratio[idx], rHi = hi.ratio[idx];
    if (rLo === 255 || rHi === 255) return null;
    const ratio = (rLo * (1 - t) + rHi * t) / 100;

    // Circular interpolation for direction
    const aLo = lo.dir[idx] * 360 / 256 * D2R;
    const aHi = hi.dir[idx] * 360 / 256 * D2R;
    let sx = Math.sin(aLo) * (1 - t) + Math.sin(aHi) * t;
    let sy = Math.cos(aLo) * (1 - t) + Math.cos(aHi) * t;
    const dir = (Math.atan2(sx, sy) * R2D + 360) % 360;

    return { ratio, dir };
  };

  Model.prototype.run = function (obs) {
    const N = this.mx * this.my;
    const u = new Float32Array(N);
    const v = new Float32Array(N);
    const spd = new Float32Array(N);

    // Filter usable stations: need speed and direction
    const stations = (obs || []).filter(s => s && s.kn > 0 && s.dir != null && !s.stale);
    if (stations.length < this.o.minStations) return { u, v, spd, mx: this.mx, my: this.my };

    // Compute vector-mean wind direction from stations
    let sx = 0, sy = 0, totalSpd = 0;
    for (const s of stations) {
      const a = s.dir * D2R;
      sx += Math.sin(a) * s.kn;
      sy += Math.cos(a) * s.kn;
      totalSpd += s.kn;
    }
    const meanDir = ((Math.atan2(sx, sy) * R2D) + 360) % 360;
    const meanSpd = totalSpd / stations.length;

    // Bracket the mean direction with CFD cases
    const { lo, hi, t } = this._bracket(meanDir);

    // For each station, find its CFD ratio → compute implied free-stream
    let freeStreamSum = 0, freeStreamW = 0;
    for (const s of stations) {
      const cell = this.cellOf(s.lat, s.lon);
      if (cell < 0) continue;

      // Sample ratio in a small neighbourhood (median, like Nornir)
      const row = Math.floor(cell / this.mx), col = cell % this.mx;
      const ratios = [];
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const r2 = row + dr, c2 = col + dc;
          if (r2 < 0 || r2 >= this.my || c2 < 0 || c2 >= this.mx) continue;
          const idx = r2 * this.mx + c2;
          const interp = this._interpCell(lo, hi, t, idx);
          if (interp) ratios.push(interp.ratio);
        }
      }
      if (!ratios.length) continue;
      ratios.sort((a, b) => a - b);
      const medianRatio = ratios[ratios.length >> 1];
      if (medianRatio < 0.01) continue; // avoid division by tiny ratios

      const implied = s.kn / medianRatio;
      const clamped = Math.min(implied, this.o.maxFreeStream);
      freeStreamSum += clamped * s.kn; // weight by observed speed
      freeStreamW += s.kn;
    }

    if (freeStreamW === 0) return { u, v, spd, mx: this.mx, my: this.my };
    const freeStream = freeStreamSum / freeStreamW;

    // Paint the grid
    for (let idx = 0; idx < N; idx++) {
      const interp = this._interpCell(lo, hi, t, idx);
      if (!interp) continue;
      const cellSpd = freeStream * interp.ratio;
      const dirRad = interp.dir * D2R;
      u[idx] = -cellSpd * Math.sin(dirRad); // u = east component (wind blows FROM dir)
      v[idx] = -cellSpd * Math.cos(dirRad); // v = north component
      spd[idx] = cellSpd;
    }

    return { u, v, spd, mx: this.mx, my: this.my };
  };

  Model.prototype.describe = function () {
    return "CFD Nowcast: Nornir Windfield d50457055327 (100 m) × live readings. " +
      "16 directions, " + this.dirs.length + " loaded. Grid " + this.nx + "×" + this.ny + ".";
  };

  g.CfdNowcast = { Model, DEFAULTS };
})(typeof globalThis !== "undefined" ? globalThis : this);
