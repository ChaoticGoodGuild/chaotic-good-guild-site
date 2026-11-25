// Tests for the Guild's Cloudflare server (worker/index.js), run against a real SQLite database standing in for D1.
import assert from "assert";
import { DatabaseSync } from "node:sqlite";
import worker, { cleanStats, cleanSignup } from "../worker/index.js";

function fakeD1() {
  const db = new DatabaseSync(":memory:");
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    run: async () => { db.prepare(sql).run(...args); return { success: true }; },
    all: async () => ({ results: db.prepare(sql).all(...args) }),
  });
  return { prepare: sql => stmt(sql), batch: async list => Promise.all(list.map(s => s.run())), raw: db };
}
const kitCalls = [];
globalThis.fetch = async (url, opts) => { kitCalls.push({ url, opts }); return new Response("{}", { status: 201 }); };
const env = { DB: fakeD1(), ASSETS: { fetch: async () => new Response("a page") }, KIT_API_KEY: "kit-secret", KIT_FORM_ID: "1234", ADMIN_KEY: "letmein" };
const pending = [];
const ctx = { waitUntil: p => pending.push(p) };
const call = (path, init) => worker.fetch(new Request("https://www.chaoticgoodguild.com" + path, init), env, ctx);
const post = (path, body, json = true) => call(path, { method: "POST",
  headers: json ? { "Content-Type": "application/json", Accept: "application/json" } : { "Content-Type": "application/x-www-form-urlencoded" },
  body: json ? JSON.stringify(body) : new URLSearchParams(body).toString() });

// anonymous test answers
const good = { version: "1.0", age: "25-34", result: "chaotic-good", x: 0.5, y: 0.6, answers: Array(16).fill([1, -1]).flat() };
assert.strictEqual((await post("/api/stats", good)).status, 200);
assert.strictEqual((await post("/api/stats", { ...good, age: "under-18" })).status, 400);
assert.strictEqual((await post("/api/stats", { ...good, answers: Array(32).fill(2) })).status, 400);
assert.strictEqual((await post("/api/stats", { ...good, result: "overlord" })).status, 400);
const rows = env.DB.raw.prepare("SELECT * FROM answers").all();
assert.strictEqual(rows.length, 1); assert.ok(!("ip" in rows[0])); assert.ok(/^\d{4}-\d{2}$/.test(rows[0].month));

// Join the Guild
let r = await post("/api/signup", { email: "Reader@Example.com ", name: "  Robin  Hood ", alignment: "chaotic-good", source: "tarot", consent: "18-plus-and-agrees" });
assert.strictEqual(r.status, 200); await Promise.all(pending);
let s = env.DB.raw.prepare("SELECT * FROM signups").all();
assert.strictEqual(s.length, 1); assert.strictEqual(s[0].email, "reader@example.com"); assert.strictEqual(s[0].name, "Robin Hood"); assert.strictEqual(s[0].kit, "sent");
assert.strictEqual(kitCalls[0].url, "https://api.kit.com/v4/subscribers");
assert.strictEqual(kitCalls[0].opts.headers["X-Kit-Api-Key"], "kit-secret");
assert.deepStrictEqual(JSON.parse(kitCalls[0].opts.body).fields, { alignment: "chaotic-good", source: "tarot" });
assert.strictEqual(kitCalls[1].url, "https://api.kit.com/v4/forms/1234/subscribers");
// same person again: one row, details updated
await post("/api/signup", { email: "reader@example.com", name: "", alignment: "true-neutral", consent: "18-plus-and-agrees" }); await Promise.all(pending);
s = env.DB.raw.prepare("SELECT * FROM signups").all();
assert.strictEqual(s.length, 1); assert.strictEqual(s[0].name, "Robin Hood"); assert.strictEqual(s[0].alignment, "true-neutral");
// refusals
assert.strictEqual((await post("/api/signup", { email: "not-an-email", consent: "18-plus-and-agrees" })).status, 422);
assert.strictEqual((await post("/api/signup", { email: "kid@example.com" })).status, 422);              // no 18+ consent
assert.strictEqual(cleanSignup({ email: "a@b.co", consent: "18-plus-and-agrees", alignment: "chaotic-evil" }).alignment, "");
// a bot that fills the hidden field is told it worked, and nothing is kept
assert.strictEqual((await post("/api/signup", { email: "bot@spam.com", consent: "18-plus-and-agrees", "bot-field": "x" })).status, 200);
assert.strictEqual(env.DB.raw.prepare("SELECT COUNT(*) n FROM signups").get().n, 1);
// without JavaScript: a plain form post lands on the thank-you page
r = await post("/api/signup", { email: "plain@example.com", consent: "18-plus-and-agrees" }, false); await Promise.all(pending);
assert.strictEqual(r.status, 303); assert.strictEqual(r.headers.get("Location"), "https://www.chaoticgoodguild.com/join/thanks/");
// with no Kit settings, the signup is still kept
const noKit = { ...env, KIT_API_KEY: "" };
await worker.fetch(new Request("https://x.dev/api/signup", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
  body: JSON.stringify({ email: "later@example.com", consent: "18-plus-and-agrees" }) }), noKit, ctx); await Promise.all(pending);
assert.strictEqual(env.DB.raw.prepare("SELECT kit FROM signups WHERE email = 'later@example.com'").get().kit, "not set up");

// downloads: only with the key
assert.strictEqual((await call("/api/admin/signups.csv")).status, 404);
assert.strictEqual((await call("/api/admin/signups.csv?key=wrong")).status, 404);
await post("/api/signup", { email: "evil@example.com", name: "=HYPERLINK(\"x\")", consent: "18-plus-and-agrees" }); await Promise.all(pending);
r = await call("/api/admin/signups.csv?key=letmein"); const csv = await r.text();
assert.strictEqual(r.status, 200); assert.ok(csv.startsWith("email,name,alignment")); assert.ok(csv.includes("reader@example.com"));
assert.ok(csv.includes('"=HYPERLINK(""x"")"'), "formulas are quoted so spreadsheets don't run them");
r = await call("/api/admin/stats.csv?key=letmein"); assert.ok((await r.text()).includes("chaotic-good"));
// everything else: pages are Cloudflare's job
assert.strictEqual((await call("/api/nope")).status, 404);
assert.strictEqual(await (await call("/tarot/")).text(), "a page");
console.log("all worker tests passed");
