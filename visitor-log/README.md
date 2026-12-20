# Private visitor log (Cloudflare Worker)

Counts visits by rough place (country / region / city) so you can see where people use the map and where to add areas next.
It stores **counts only**: never IP addresses, user agents or exact coordinates. The site skips it entirely if the visitor
has Do Not Track / Global Privacy Control on. The totals are private: they are only readable with your `ADMIN_TOKEN`.

## One-time setup (free Cloudflare account, about 5 minutes, all in the dashboard)
1. Create a free account at <https://dash.cloudflare.com>.
2. **Storage & Databases → KV → Create** a namespace called `VISITS`.
3. **Workers & Pages → Create → Worker** (name it e.g. `wind-visits`) → **Deploy**, then **Edit code**, paste in all of `worker.js`, **Deploy**.
4. Worker → **Settings → Bindings → Add → KV namespace**: variable name `VISITS`, pick the namespace.
5. Worker → **Settings → Variables and Secrets**: add `ADMIN_TOKEN` (type *Secret*, a long random string you keep) and
   `ALLOW_ORIGIN` (type *Text*) = `https://joshua-tas.github.io`.
6. Copy the Worker's URL (`https://wind-visits.<your-subdomain>.workers.dev`) and put it in `config/site.json` as `"visitLog"`
   (or give it to Claude to add and push). Counting starts at the next page load.

## Reading the log
Open `https://wind-visits.<your-subdomain>.workers.dev/report?token=<ADMIN_TOKEN>` (add `&format=json` for raw data).
Don't share that link: the token is in it.
