// Private visitor counter for the live wind map: a Cloudflare Worker with one KV namespace.
// The site sends one tiny anonymous ping per visit ({t:"visit"|"area", a:"<area id>"}).
// This Worker keeps only COUNTS per month / country / region / city / area, taken from Cloudflare's own
// request metadata (request.cf). It never stores IP addresses, user agents, cookies or exact coordinates.
// Reading the totals needs the ADMIN_TOKEN secret, so the data is private to you.
//
// Bindings (Workers dashboard -> Settings -> Bindings / Variables):
//   VISITS       KV namespace
//   ADMIN_TOKEN  secret text (a long random string only you know)
//   ALLOW_ORIGIN plain text, e.g. https://joshua-tas.github.io

const AREAS = new Set(["all", "sydney", "port-phillip", "corio", "derwent", "port-dalrymple"]);

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const cors = {
      "Access-Control-Allow-Origin": env.ALLOW_ORIGIN || "*",
      "Access-Control-Allow-Headers": "content-type, authorization",
      "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    };
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    if (req.method === "POST") {
      const origin = req.headers.get("Origin") || "";
      if (env.ALLOW_ORIGIN && origin && origin !== env.ALLOW_ORIGIN) return new Response(null, { status: 204, headers: cors });
      let body = {};
      try { body = JSON.parse(await req.text()); } catch (e) { /* ignore */ }
      const type = body.t === "area" ? "area" : "visit";
      const area = AREAS.has(body.a) ? body.a : "all";
      const cf = req.cf || {};
      const clean = s => String(s || "?").replace(/[|\n\r]/g, " ").slice(0, 60);
      const month = new Date().toISOString().slice(0, 7);
      const key = ["v1", month, type, clean(cf.country), clean(cf.region), clean(cf.city), area].join("|");
      const n = parseInt((await env.VISITS.get(key)) || "0", 10) + 1; // approximate under races, fine for planning
      await env.VISITS.put(key, String(n));
      return new Response(null, { status: 204, headers: cors });
    }

    if (req.method === "GET" && url.pathname === "/report") {
      const auth = req.headers.get("Authorization") || "";
      const tok = auth.replace(/^Bearer\s+/i, "") || url.searchParams.get("token") || "";
      if (!env.ADMIN_TOKEN || tok !== env.ADMIN_TOKEN) return new Response("Not found", { status: 404 });
      const rows = [];
      let cursor;
      do {
        const page = await env.VISITS.list({ prefix: "v1|", cursor });
        for (const k of page.keys) {
          const [, month, type, country, region, city, area] = k.name.split("|");
          rows.push({ month, type, country, region, city, area, count: parseInt((await env.VISITS.get(k.name)) || "0", 10) });
        }
        cursor = page.list_complete ? undefined : page.cursor;
      } while (cursor);
      if (url.searchParams.get("format") === "json") return Response.json(rows, { headers: cors });
      const by = (f, type = "visit") => { const m = {}; for (const r of rows) if (r.type === type) m[f(r)] = (m[f(r)] || 0) + r.count; return Object.entries(m).sort((a, b) => b[1] - a[1]); };
      const names = { all: "All areas (the default view)", sydney: "Sydney Harbour", "port-phillip": "Port Phillip Bay", corio: "Corio Bay (Geelong)", derwent: "Derwent / Hobart", "port-dalrymple": "Port Dalrymple (Tamar)" };
      const table = (title, note, head, e) => `<h2>${title}</h2><p class=n>${note}</p><table border=1 cellpadding=5 cellspacing=0><tr><th align=left>${head}</th><th>Visits</th></tr>${e.slice(0, 40).map(([k, v]) => `<tr><td>${k}</td><td align=right>${v}</td></tr>`).join("") || "<tr><td colspan=2>No data yet</td></tr>"}</table>`;
      const place = r => `${r.city}, ${r.region}, ${r.country}`;
      const nm = r => names[r.area] || r.area;
      return new Response(`<!doctype html><meta name=viewport content="width=device-width"><title>Visits</title><body style="font:15px system-ui;margin:16px;max-width:680px"><style>.n{color:#666;margin:0 0 6px}h2{margin:22px 0 4px}</style>
<h1>Live wind map: website visits (private)</h1><p>One visit = one browser session, counted once. Locations are rough (from the visitor's connection), no IP addresses are stored. Your own visits and tests are included.</p>
${table("Where visitors are from: city", "Cities with many visits and no nearby map area are candidates for the next area.", "City, state/region, country", by(place))}${table("Where visitors are from: state / region", "The same visits grouped by state or region.", "State/region, country", by(r => `${r.region}, ${r.country}`))}${table("Where visitors are from: country", "The same visits grouped by country.", "Country", by(r => r.country))}${table("Map area shown when the visit started", "This is what they looked at, not where they are. The default is All areas, or their saved favourite or last area.", "Map area", by(nm))}${table("Map areas people switched to", "Counted each time someone picks an area from the menu during a visit.", "Map area", by(nm, "area"))}${table("Visits per month", "All visits in each calendar month.", "Month", by(r => r.month))}
<p><a href="?format=json&token=${encodeURIComponent(tok)}">raw JSON</a></p>`, { headers: { "content-type": "text/html; charset=utf-8" } });
    }
    return new Response("Not found", { status: 404 });
  },
};
