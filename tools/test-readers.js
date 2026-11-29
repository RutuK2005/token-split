// Read-only check of Token Split's log readers on this computer.
// Usage: node tools/test-readers.js token-split.html
// 1) syntax-checks the page script, 2) runs the Windows PowerShell reader exactly as the app does on the
// last 24 h of ~/.claude/projects, 3) runs the plain JS reader on the same files and compares totals,
// 4) runs an incremental pass with the saved offsets (should re-read only files that grew).
const fs = require("fs"), path = require("path"), cp = require("child_process"), os = require("os");
const html = fs.readFileSync(process.argv[2] || path.join(__dirname, "..", "token-split.html"), "utf8");
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const main = scripts[scripts.length - 1];
// 1) syntax check
try { new Function(main); console.log("syntax: ok"); } catch (e) { console.log("syntax ERROR:", e.message); process.exit(1); }
// 2) pull pure helpers out of the IIFE
function grab(name) {
  const i = main.indexOf("function " + name + "(");
  if (i < 0) throw new Error("missing " + name);
  let j = main.indexOf("{", i), d = 0, q = null;
  for (let k = j; k < main.length; k++) { const c = main[k];
    if (q) { if (c === "\\") { k++; continue; } if (c === q) q = null; continue; }
    if (c === "\"" || c === "'" || c === "`") { q = c; continue; }
    if (c === "/" && main[k+1] === "/") { k = main.indexOf(String.fromCharCode(10), k); continue; }
    if (c === "{") d++; else if (c === "}") { d--; if (d === 0) return main.slice(i, k + 1); } }
}
function grabConst(name) { const i = main.indexOf("const " + name + " ="); const e = main.indexOf(";\n", i); return main.slice(i, e + 1); }
const src = [grabConst("PRICES"), grabConst("PS_SCRIPT"), "const num = (x) => { const n = Number(x); return Number.isFinite(n) ? n : 0; };",
  "const pad = (n) => String(n).padStart(2, '0');",
  ...["hash53","priceOf","familyOf","strAt","fromFullLine","extractLine","fromPsLine","psEncoded","dayKey"].map(grab),
  "return {PRICES, PS_SCRIPT, hash53, priceOf, familyOf, extractLine, fromPsLine, psEncoded, dayKey};"].join("\n");
const H = new Function("btoa", src)((s) => Buffer.from(s, "binary").toString("base64"));
// 3) run the PowerShell reader exactly as the app does
const root = path.join(os.homedir(), ".claude", "projects");
const since = Date.now() - 24 * 3600e3;
const t0 = Date.now();
const r = cp.spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", H.psEncoded()],
  { input: JSON.stringify({ root, since, known: {} }), encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });
const psMs = Date.now() - t0;
const lines = (r.stdout || "").split(/\r?\n/);
const recs = [], files = []; let done = false, errs = 0;
for (const l of lines) { const t = l.charAt(0); if (t === "U" || t === "L") recs.push(H.fromPsLine(l)); else if (t === "F") files.push(l.split("\t")); else if (t === "E") errs++; else if (t === "D") done = true; }
console.log(`powershell: exit ${r.status}, done=${done}, ${files.length} files, ${recs.length} usage lines, ${errs} file errors, ${psMs} ms`);
const realErr = (r.stderr || "").split(/\r?\n/).filter((l) => l.trim() && !/CLIXML|<Objs|<\/Objs>/.test(l)).join("\n");
if (realErr) console.log("stderr:", realErr.slice(0, 600));
// 4) same files through the JS reader
const jsRecs = [];
for (const f of files) { const text = fs.readFileSync(f[1], "utf8"); for (const line of text.split("\n")) { const x = H.extractLine(line); if (x) jsRecs.push(x); } }
function tally(list) {
  const seen = new Set(); let n = 0, cost = 0, bad = 0; const fam = {}, models = {};
  for (const x of list) {
    if (!x) { bad++; continue; }
    const ts = Date.parse(x.ts); if (!Number.isFinite(ts) || ts < since) continue;
    const u = x.usage, i = +u.input_tokens||0, o = +u.output_tokens||0, cr = +u.cache_read_input_tokens||0;
    const cc = u.cache_creation || {}; const w1 = +cc.ephemeral_1h_input_tokens||0; let w5 = +cc.ephemeral_5m_input_tokens||0;
    const wt = +u.cache_creation_input_tokens||0; if (w1 + w5 < wt) w5 += wt - w1 - w5;
    if (i + o + cr + w1 + w5 === 0) continue;
    const k = H.hash53(x.id || x.rq ? `${x.id}|${x.rq}` : `${x.ts}|${x.model}`); if (seen.has(k)) continue; seen.add(k);
    const c = H.priceOf(x.model, i, o, w5, w1, cr, u.speed === "fast"); cost += c; n++;
    const f = H.familyOf(x.model); fam[f] = (fam[f] || 0) + c; models[x.model] = (models[x.model] || 0) + 1;
  }
  return { n, cost: cost.toFixed(2), bad, fam: Object.fromEntries(Object.entries(fam).map(([k, v]) => [k, v.toFixed(2)])), models };
}
console.log("PS path :", JSON.stringify(tally(recs)));
console.log("JS path :", JSON.stringify(tally(jsRecs)));
console.log("dupes removed (PS):", recs.length - tally(recs).n);
// 5) incremental pass with the offsets from the first pass
const known = {}; for (const f of files) known[f[1]] = Number(f[3]);
const t1 = Date.now();
const r2 = cp.spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", H.psEncoded()],
  { input: JSON.stringify({ root, since, known }), encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const l2 = (r2.stdout || "").split(/\r?\n/);
console.log(`incremental: exit ${r2.status}, ${l2.filter(l => l[0] === "F").length} files re-read, ${l2.filter(l => l[0] === "U" || l[0] === "L").length} new usage lines, done=${l2.includes("D")}, ${Date.now() - t1} ms`);
