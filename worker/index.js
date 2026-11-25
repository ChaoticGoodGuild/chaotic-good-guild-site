/* The Guild's little server, on Cloudflare Workers. Cloudflare serves every page and picture in site/ directly;
   this code only answers the /api/ addresses (see wrangler.jsonc):

   POST /api/signup              Join the Guild: kept in the Guild's own database (D1), and passed to Kit to send letters
   POST /api/stats               anonymous alignment-test answers (adults only, attentive answers only), kept in D1
   GET  /api/admin/signups.csv   download the signups      (?key=ADMIN_KEY)
   GET  /api/admin/stats.csv     download the test answers (?key=ADMIN_KEY)

   Settings (Cloudflare dashboard, the Worker's Settings, Variables and secrets):
   KIT_API_KEY (secret), KIT_FORM_ID, ADMIN_KEY (secret). With no Kit settings, signups are still kept in D1.
   Nothing here stores IP addresses. */

const ADULT = ["18-24", "25-34", "35-44", "45-54", "55-plus"];
const SLUGS = ["lawful-good", "neutral-good", "chaotic-good", "lawful-neutral", "true-neutral", "chaotic-neutral",
               "lawful-evil", "neutral-evil", "chaotic-evil"];
const JOINABLE = ["", "lawful-good", "neutral-good", "chaotic-good", "lawful-neutral", "true-neutral", "chaotic-neutral"];
const EMAIL = /^[^\s@<>()",;]{1,64}@[^\s@<>()",;]{1,255}\.[A-Za-z]{2,}$/;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS signups (id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT, alignment TEXT,
     source TEXT, consent TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, kit TEXT)`,
  `CREATE TABLE IF NOT EXISTS answers (id INTEGER PRIMARY KEY, month TEXT, version TEXT, age TEXT, result TEXT,
     x REAL, y REAL, answers TEXT)`,
];
let ready = null;
const ensure = db => ready || (ready = db.batch(SCHEMA.map(s => db.prepare(s))).catch(e => { ready = null; throw e; }));

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

// ---------- anonymous test answers (the same checks the Netlify relay made)
export function cleanStats(b) {
  if (!b || typeof b !== "object") return null;
  if (!Array.isArray(b.answers) || b.answers.length < 8 || b.answers.length > 80) return null;
  const answers = b.answers.map(a => (a === "" || a === null ? "" : Number(a)));
  if (answers.some(a => a !== "" && !(Number.isInteger(a) && a >= -2 && a <= 2))) return null;
  if (!SLUGS.includes(b.result)) return null;
  if (!ADULT.includes(b.age)) return null;                                  // never anything from under-18s
  if (new Set(answers.filter(a => a !== "")).size < 2) return null;         // same answer to everything
  const x = Number(b.x), y = Number(b.y);
  if (!(Math.abs(x) <= 1 && Math.abs(y) <= 1)) return null;
  return { version: String(b.version || "").slice(0, 20), age: b.age, month: new Date().toISOString().slice(0, 7),
           result: b.result, x: +x.toFixed(3), y: +y.toFixed(3), answers: answers.join(",") };
}

// ---------- Join the Guild
export function cleanSignup(f) {
  if (!f || f["bot-field"]) return { bot: true };                           // the hidden field only bots fill in
  const email = String(f.email || "").trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 254) return { error: "email" };
  if (f.consent !== "18-plus-and-agrees") return { error: "consent" };
  const alignment = String(f.alignment || "");
  return { email, consent: f.consent,
           name: String(f.name || "").trim().replace(/\s+/g, " ").slice(0, 60),
           alignment: JOINABLE.includes(alignment) ? alignment : "",
           source: String(f.source || "").replace(/[^a-z0-9-]/gi, "").slice(0, 40) };
}

async function readBody(request) {
  const type = request.headers.get("Content-Type") || "";
  if (type.includes("application/json")) return request.json();
  const form = await request.formData();
  return Object.fromEntries([...form.entries()].map(([k, v]) => [k, String(v)]));
}

async function toKit(env, s) {
  if (!env.KIT_API_KEY || !env.KIT_FORM_ID) return "not set up";
  const h = { "Content-Type": "application/json", "X-Kit-Api-Key": env.KIT_API_KEY };
  const fields = {};
  if (s.alignment) fields.alignment = s.alignment;
  if (s.source) fields.source = s.source;
  // create (or update) the person, then add them to the Guild's form: a double opt-in form sends them the confirm-your-email letter
  const made = await fetch("https://api.kit.com/v4/subscribers", { method: "POST", headers: h,
    body: JSON.stringify({ email_address: s.email, first_name: s.name || undefined, state: "inactive", fields }) });
  if (!made.ok && made.status !== 422) return "kit subscriber " + made.status;
  const added = await fetch(`https://api.kit.com/v4/forms/${encodeURIComponent(env.KIT_FORM_ID)}/subscribers`, { method: "POST", headers: h,
    body: JSON.stringify({ email_address: s.email }) });
  return added.ok ? "sent" : "kit form " + added.status;
}

async function signup(request, env, ctx) {
  const wantsJson = (request.headers.get("Accept") || "").includes("application/json");
  let f; try { f = await readBody(request); } catch (e) { return json({ ok: false, error: "bad request" }, 400); }
  const s = cleanSignup(f);
  const done = () => wantsJson ? json({ ok: true }) : Response.redirect(new URL("/join/thanks/", request.url).toString(), 303);
  if (s.bot) return done();                                                 // tell bots it worked; keep nothing
  if (s.error) return wantsJson ? json({ ok: false, error: s.error }, 422) : Response.redirect(new URL("/join/", request.url).toString(), 303);
  await ensure(env.DB);
  const now = new Date().toISOString();
  await env.DB.prepare(`INSERT INTO signups (email, name, alignment, source, consent, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(email) DO UPDATE SET name = COALESCE(NULLIF(excluded.name, ''), signups.name),
        alignment = COALESCE(NULLIF(excluded.alignment, ''), signups.alignment), updated_at = excluded.updated_at`)
    .bind(s.email, s.name, s.alignment, s.source, s.consent, now, now).run();
  const kit = toKit(env, s).catch(e => "kit error").then(r => env.DB.prepare("UPDATE signups SET kit = ? WHERE email = ?").bind(r, s.email).run());
  if (ctx && ctx.waitUntil) ctx.waitUntil(kit); else await kit;
  return done();
}

async function stats(request, env) {
  let b; try { b = await request.json(); } catch (e) { return json({ ok: false }, 400); }
  const row = cleanStats(b);
  if (!row) return json({ ok: false }, 400);
  await ensure(env.DB);
  await env.DB.prepare("INSERT INTO answers (month, version, age, result, x, y, answers) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(row.month, row.version, row.age, row.result, row.x, row.y, row.answers).run();
  return json({ ok: true });
}

// ---------- downloads for Ryan
function sameKey(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
const csvCell = v => { const s = v == null ? "" : String(v); return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
async function exportCsv(env, url, table) {
  if (!env.ADMIN_KEY || !sameKey(url.searchParams.get("key") || "", env.ADMIN_KEY)) return new Response("Not found", { status: 404 });
  await ensure(env.DB);
  const cols = table === "signups" ? ["email", "name", "alignment", "source", "consent", "created_at", "updated_at", "kit"]
                                   : ["month", "version", "age", "result", "x", "y", "answers"];
  const { results } = await env.DB.prepare(`SELECT ${cols.join(", ")} FROM ${table} ORDER BY id`).all();
  const lines = [cols.join(",")].concat(results.map(r => cols.map(c => csvCell(r[c])).join(",")));
  return new Response(lines.join("\r\n") + "\r\n", { headers: { "Content-Type": "text/csv; charset=utf-8", "Cache-Control": "no-store",
    "Content-Disposition": `attachment; filename="guild-${table}-${new Date().toISOString().slice(0, 10)}.csv"` } });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url), p = url.pathname, m = request.method;
    try {
      if (p === "/api/signup" && m === "POST") return await signup(request, env, ctx);
      if (p === "/api/stats" && m === "POST") return await stats(request, env);
      if (p === "/api/admin/signups.csv" && m === "GET") return await exportCsv(env, url, "signups");
      if (p === "/api/admin/stats.csv" && m === "GET") return await exportCsv(env, url, "answers");
      if (p.startsWith("/api/")) return json({ ok: false, error: "not found" }, 404);
      return env.ASSETS.fetch(request);
    } catch (e) {
      return json({ ok: false, error: "server" }, 500);
    }
  },
};
