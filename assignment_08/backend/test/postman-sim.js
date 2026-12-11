// Mô phỏng tối thiểu Postman Collection Runner để kiểm tra collection khi không có newman.
// Chạy với API dev đang mở ở :3001 (npm run dev:mem):  node test/postman-sim.js
const fs = require("fs");
const col = JSON.parse(fs.readFileSync(__dirname + "/../../postman/RBAC.postman_collection.json", "utf8"));
const vars = Object.fromEntries(col.variable.map((v) => [v.key, v.value]));
// Chạy với bản online: BASE_URL=https://.../api/v1 TEACHER_PASSWORD=... node test/postman-sim.js
if (process.env.BASE_URL) vars.baseUrl = process.env.BASE_URL;
vars.teacherPassword = process.env.TEACHER_PASSWORD || process.env.SEED_TEACHER_PASSWORD || vars.teacherPassword;
const sub = (s) => String(s).replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k] ?? "");

// expect() tối giản, đủ cho các script trong collection (cú pháp giống chai của Postman)
function makeExpect(actual, negate = false) {
  const wrap = (cond, msg) => { if (negate ? cond : !cond) throw new Error(msg); };
  const chain = {
    eql: (e) => wrap(JSON.stringify(actual) === JSON.stringify(e), `expected ${JSON.stringify(actual)} to eql ${JSON.stringify(e)}`),
    include: (e) => wrap(String(actual).includes(e), `expected ${actual} to include ${e}`),
    above: (e) => wrap(actual > e, `expected ${actual} > ${e}`),
    property: (k) => wrap(actual != null && k in actual, `expected property ${k}`),
    at: { most: (e) => wrap(actual <= e, `expected ${actual} <= ${e}`) },
  };
  Object.defineProperty(chain, "true", { get() { wrap(actual === true, `expected true, got ${actual}`); return chain; } });
  chain.be = chain; chain.have = chain;
  chain.not = negate ? chain : makeExpect(actual, true).to;
  return { to: chain };
}

let pass = 0, fail = 0;
async function run(item, path = "") {
  if (item.item) { for (const c of item.item) await run(c, path + item.name + " › "); return; }
  const r = item.request;
  const pre = item.event?.find((e) => e.listen === "prerequest");
  const cv = { set: (k, v) => (vars[k] = v), get: (k) => vars[k] };
  if (pre) new Function("pm", pre.script.exec.join("\n"))({ collectionVariables: cv });
  const headers = {};
  for (const h of r.header || []) headers[h.key] = sub(h.value);
  if (r.auth?.type === "bearer") headers.Authorization = "Bearer " + sub(r.auth.bearer[0].value);
  const res = await fetch(sub(r.url.raw), { method: r.method, headers, body: r.body ? sub(r.body.raw) : undefined });
  const text = await res.text();
  const response = {
    json: () => JSON.parse(text),
    headers: { get: (k) => res.headers.get(k) },
    to: { have: { status: (n) => { if (res.status !== n) throw new Error(`status ${res.status} ≠ ${n}`); } } },
  };
  const results = [];
  const pm = {
    collectionVariables: cv, response, expect: (a) => makeExpect(a),
    test: (name, fn) => { try { fn(); results.push([true, name]); } catch (e) { results.push([false, `${name}: ${e.message}`]); } },
  };
  try { new Function("pm", item.event.find((e) => e.listen === "test").script.exec.join("\n"))(pm); }
  catch (e) { results.push([false, "script lỗi: " + e.message]); }
  const ok = results.every(([p]) => p);
  ok ? pass++ : fail++;
  console.log(`${ok ? "✔" : "✘"} ${path}${item.name}${ok ? "" : "\n    " + results.filter(([p]) => !p).map(([, m]) => m).join("\n    ")}`);
}
(async () => {
  for (const i of col.item) await run(i);
  console.log(`\n${pass} request đạt, ${fail} không đạt`);
  process.exit(fail ? 1 : 0);
})();
