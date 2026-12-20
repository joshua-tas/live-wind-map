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
      const by = (f) => { const m = {}; for (const r of rows) if (r.type === "visit") m[f(r)] = (m[f(r)] || 0) + r.count; return Object.entries(m).sort((a, b) => b[1] - a[1]); };
      const table = (title, e) => `<h2>${title}</h2><table border=1 cellpadding=4>${e.slice(0, 40).map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join("")}</table>`;
      return new Response(`<!doctype html><meta name=viewport content="width=device-width"><title>Visits</title><body style="font:15px system-ui;margin:16px">
<h1>Wind map visits (private)</h1><p>Counts of sessions by rough location. Cities with many visits and no nearby area are candidates for the next area.</p>
${table("By city", by(r => `${r.city}, ${r.region}, ${r.country}`))}${table("By region", by(r => `${r.region}, ${r.country}`))}${table("Area opened first", by(r => r.area))}${table("By month", by(r => r.month))}
<p><a href="?format=json&token=${encodeURIComponent(tok)}">raw JSON</a></p>`, { headers: { "content-type": "text/html; charset=utf-8" } });
    }
    return new Response("Not found", { status: 404 });
  },
};
