// Test tự động T01–T24 (đề bài) + một số ca bổ sung, chạy với MongoDB trong bộ nhớ.
// Chạy: npm test
process.env.JWT_SECRET = "test-secret-" + Math.random();
process.env.CORS_ORIGINS = "http://127.0.0.1:5500";
process.env.ACCESS_TOKEN_TTL = "3600";
// Cố định dữ liệu seed để test không phụ thuộc vào .env thật của bạn
process.env.SEED_TEACHER_PASSWORD = "Teacher@2026";
process.env.SEED_ADMIN_PASSWORD = "Admin@2026";
process.env.SEED_STUDENT_ID = "20220000";
process.env.SEED_FULL_NAME = "Sinh Viên Test";

const mongoose = require("mongoose");
const { MongoMemoryServer } = require("mongodb-memory-server");
const { createApp } = require("../server");
const { runSeed, buildUsers, SAMPLE_PEOPLE } = require("../seed");
const User = require("../models/User");
const Role = require("../models/Role");

const PW = "Teacher@2026";
let base, passed = 0, failed = 0;

async function call(method, path, { token, body, raw, headers } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body !== undefined || raw ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch {}
  return { status: res.status, json, headers: res.headers };
}
const login = async (email) => (await call("POST", "/auth/tokens", { body: { grantType: "password", email, password: PW } })).json?.accessToken;

function check(name, cond, info = "") {
  if (cond) { passed++; console.log(`  ✔ ${name}`); }
  else { failed++; console.log(`  ✘ ${name} ${info}`); }
}
const code = (r) => r.json?.error?.code;
const expect = (name, r, status, errCode) =>
  check(name, r.status === status && (!errCode || code(r) === errCode), `(got ${r.status} ${code(r) || ""})`);

(async () => {
  const mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri("it4409_rbac_test"));
  await runSeed(buildUsers(process.env, SAMPLE_PEOPLE)); // dữ liệu cố định, không đọc seed-users.json
  const server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}/api/v1`;

  const admin = await login("gv.admin@it4409.test");
  const manager = await login("gv.manager@it4409.test");
  const auditor = await login("gv.auditor@it4409.test");
  const member = await login("gv.member@it4409.test");
  const roleOf = async (c) => String((await Role.findOne({ code: c }))._id);
  const userOf = async (e) => String((await User.findOne({ email: e }))._id);
  const sa = await roleOf("super-admin"), aud = await roleOf("auditor"), mem = await roleOf("member");

  console.log("\nBước 1 – Xác thực");
  expect("login đúng → 200", await call("POST", "/auth/tokens", { body: { grantType: "password", email: "gv.admin@it4409.test", password: PW } }), 200);
  const wrongPw = await call("POST", "/auth/tokens", { body: { grantType: "password", email: "gv.admin@it4409.test", password: "x" } });
  const wrongEm = await call("POST", "/auth/tokens", { body: { grantType: "password", email: "nobody@x.vn", password: "x" } });
  check("sai mật khẩu/sai email → 401 cùng thông điệp", wrongPw.status === 401 && wrongEm.status === 401 && wrongPw.json.error.message === wrongEm.json.error.message);
  const noPw = await call("POST", "/auth/tokens", { body: { grantType: "password", email: "a@b.vn" } });
  check("thiếu password → 400 có details", noPw.status === 400 && noPw.json.error.details?.length);
  const me = await call("GET", "/me", { token: admin });
  check("/me có permissions, không có passwordHash", me.status === 200 && me.json.permissions.length === 10 && !("passwordHash" in me.json) && !("_id" in me.json));
  expect("/me token sửa 1 ký tự → 401 INVALID_TOKEN", await call("GET", "/me", { token: admin.slice(0, -1) + (admin.endsWith("A") ? "B" : "A") }), 401, "INVALID_TOKEN");

  console.log("\nT01–T24");
  expect("T01", await call("GET", "/users"), 401, "UNAUTHENTICATED");
  expect("T02", await call("GET", "/users", { token: member }), 403, "FORBIDDEN");
  const t3 = await call("GET", "/users?page=2&limit=3&sort=fullName", { token: auditor });
  check("T03 meta đúng", t3.status === 200 && t3.json.meta.page === 2 && t3.json.meta.limit === 3 && t3.json.meta.totalItems === 9 && t3.json.meta.totalPages === 3 && t3.json.data.length === 3);
  const t4 = await call("GET", "/users?q=gv&status=active", { token: auditor });
  check("T04 lọc q + status", t4.status === 200 && t4.json.data.length === 4 && t4.json.data.every((u) => /gv/i.test(u.email + u.fullName)));
  expect("T05", await call("GET", "/users?limit=500", { token: auditor }), 400, "INVALID_QUERY_PARAMETER");
  const t6 = await call("POST", "/users", { token: manager, body: { email: "le.cuong@sis.hust.edu.vn", fullName: "Lê Văn Cường", phone: "+84901112233", password: "Init@2026", roleIds: [mem] } });
  check("T06 201 + Location + không passwordHash", t6.status === 201 && t6.headers.get("location") === `/api/v1/users/${t6.json.id}` && !("passwordHash" in t6.json));
  expect("T07", await call("POST", "/users", { token: manager, body: { email: "LE.cuong@sis.hust.edu.vn", fullName: "Trùng", password: "Init@2026" } }), 409, "EMAIL_ALREADY_EXISTS");
  const t8 = await call("POST", "/users", { token: manager, body: { email: "weak@x.vn", fullName: "Weak", password: "123" } });
  check("T08 WEAK_PASSWORD", t8.status === 400 && t8.json.error.details.some((d) => d.issue === "WEAK_PASSWORD"));
  expect("T09", await call("POST", "/users", { token: manager, body: { email: "esc@x.vn", fullName: "Esc", password: "Init@2026", roleIds: [sa] } }), 403, "PRIVILEGE_ESCALATION");
  const uid = t6.json.id;
  const t10 = await call("PATCH", `/users/${uid}`, { token: manager, body: { phone: "+84911222333" } });
  check("T10 giữ nguyên trường khác", t10.status === 200 && t10.json.phone === "+84911222333" && t10.json.fullName === "Lê Văn Cường" && t10.json.email === "le.cuong@sis.hust.edu.vn");
  const t11 = await call("PATCH", `/users/${uid}`, { token: manager, body: { roles: [] } });
  check("T11 FIELD_NOT_ALLOWED", t11.status === 400 && t11.json.error.details[0].issue === "FIELD_NOT_ALLOWED");
  expect("T12", await call("PATCH", `/users/${await userOf("gv.manager@it4409.test")}`, { token: manager, body: { status: "locked" } }), 403, "SELF_ACTION_FORBIDDEN");
  const a1 = await call("PUT", `/users/${uid}/roles/${aud}`, { token: manager });
  const a2 = await call("PUT", `/users/${uid}/roles/${aud}`, { token: manager });
  const after = await call("GET", `/users/${uid}`, { token: manager });
  check("T13 idempotent 204,204, không trùng", a1.status === 204 && a2.status === 204 && after.json.roles.filter((r) => r.code === "auditor").length === 1);
  expect("T14", await call("PUT", `/users/${uid}/roles/${sa}`, { token: manager }), 403, "PRIVILEGE_ESCALATION");

  // T15: thu hồi quyền có hiệu lực ngay
  const aRes = await call("POST", "/users", { token: admin, body: { email: "a.tmp@x.vn", fullName: "Người A", password: "Init@2026", roleIds: [await roleOf("user-manager")] } });
  const tokA = (await call("POST", "/auth/tokens", { body: { grantType: "password", email: "a.tmp@x.vn", password: "Init@2026" } })).json.accessToken;
  check("T15 trước khi gỡ A gọi được", (await call("GET", "/users", { token: tokA })).status === 200);
  await call("DELETE", `/users/${aRes.json.id}/roles/${await roleOf("user-manager")}`, { token: admin });
  expect("T15 sau khi gỡ → 403 ngay", await call("GET", "/users", { token: tokA }), 403);

  expect("T16", await call("DELETE", `/users/${uid}`, { token: manager }), 403, "FORBIDDEN");
  const del = await call("DELETE", `/users/${uid}`, { token: admin });
  const g = await call("GET", `/users/${uid}`, { token: admin });
  const l = await call("POST", "/auth/tokens", { body: { grantType: "password", email: "le.cuong@sis.hust.edu.vn", password: "Init@2026" } });
  check("T17 204; GET→404; login→401", del.status === 204 && g.status === 404 && l.status === 401);
  expect("T18 id sai định dạng", await call("GET", "/users/abc", { token: admin }), 404, "USER_NOT_FOUND");
  expect("T19", await call("POST", "/roles", { token: admin, body: { code: "super-admin", name: "Dup", permissions: [] } }), 409, "ROLE_CODE_EXISTS");
  expect("T20", await call("PUT", `/roles/${mem}/permissions`, { token: admin, body: { permissions: ["users:read"] } }), 409, "SYSTEM_ROLE_PROTECTED");
  const tg = await roleOf("tro-giang");
  expect("T21", await call("DELETE", `/roles/${tg}`, { token: admin }), 409, "ROLE_IN_USE");
  expect("T22", await call("PUT", `/roles/${tg}/permissions`, { token: admin, body: { permissions: ["users:fly"] } }), 400, "PERMISSION_NOT_FOUND");
  expect("T23 header X-User-Role vô tác dụng", await call("GET", "/users", { token: member, headers: { "X-User-Role": "admin" } }), 403);
  expect("T24", await call("POST", "/users", { token: manager, raw: "{bad json" }), 400, "MALFORMED_JSON");

  console.log("\nBổ sung (quy tắc nghiệp vụ, độ bền)");
  expect("locked không đăng nhập được → 403 ACCOUNT_LOCKED", await (async () => {
    const lk = await call("POST", "/users", { token: admin, body: { email: "lock@x.vn", fullName: "Lock", password: "Init@2026" } });
    await call("PATCH", `/users/${lk.json.id}`, { token: admin, body: { status: "locked" } });
    return call("POST", "/auth/tokens", { body: { grantType: "password", email: "lock@x.vn", password: "Init@2026" } });
  })(), 403, "ACCOUNT_LOCKED");
  expect("tự xóa → 403", await call("DELETE", `/users/${await userOf("gv.admin@it4409.test")}`, { token: admin }), 403, "SELF_ACTION_FORBIDDEN");
  // BR-04: còn 2 super-admin → xóa 1 ok, người cuối không xóa được (do người khác gọi)
  const second = await call("POST", "/users", { token: admin, body: { email: "sa2@x.vn", fullName: "SA Hai", password: "Init@2026", roleIds: [sa] } });
  await User.updateMany({ roles: sa, email: { $nin: ["gv.admin@it4409.test", "sa2@x.vn"] } }, { $pull: { roles: sa } }); // chỉ còn 2
  const sa2Tok = await (async () => (await call("POST", "/auth/tokens", { body: { grantType: "password", email: "sa2@x.vn", password: "Init@2026" } })).json.accessToken)();
  expect("xóa super-admin còn lại (khi chỉ còn 2) ok", await call("DELETE", `/users/${await userOf("gv.admin@it4409.test")}`, { token: sa2Tok }), 204);
  const lastTok = sa2Tok;
  expect("BR-04: khóa super-admin cuối cùng (tự) → 403 SELF; bởi người khác sẽ 409", await call("PATCH", `/users/${second.json.id}`, { token: lastTok, body: { status: "locked" } }), 403, "SELF_ACTION_FORBIDDEN");
  // dùng user thứ 3 là super-admin để thử 409
  const third = await call("POST", "/users", { token: lastTok, body: { email: "sa3@x.vn", fullName: "SA Ba", password: "Init@2026", roleIds: [sa] } });
  await call("DELETE", `/users/${second.json.id}`, { token: (await call("POST", "/auth/tokens", { body: { grantType: "password", email: "sa3@x.vn", password: "Init@2026" } })).json.accessToken });
  const t3Tok = (await call("POST", "/auth/tokens", { body: { grantType: "password", email: "sa3@x.vn", password: "Init@2026" } })).json.accessToken;
  // Tạo manager có roles:assign + users:update nhưng KHÔNG phải super-admin → thử khóa/xóa super-admin cuối
  const mgrTok = await login("gv.manager@it4409.test");
  expect("BR-04: khóa super-admin active cuối cùng → 409", await call("PATCH", `/users/${third.json.id}`, { token: mgrTok, body: { status: "locked" } }), 409, "LAST_SUPER_ADMIN");
  expect("BR-04: gỡ super-admin của người cuối → 403 (vượt quyền)", await call("DELETE", `/users/${third.json.id}/roles/${sa}`, { token: mgrTok }), 403, "PRIVILEGE_ESCALATION");
  expect("xóa vai trò hệ thống → 409", await call("DELETE", `/roles/${sa}`, { token: t3Tok }), 409, "SYSTEM_ROLE_PROTECTED");
  expect("tìm kiếm q=((( không gây 500", await call("GET", "/users?q=(((", { token: t3Tok }), 200);
  expect("endpoint không tồn tại → 404 JSON", await call("GET", "/nope", { token: t3Tok }), 404, "ENDPOINT_NOT_FOUND");
  const nr = await call("POST", "/roles", { token: t3Tok, body: { code: "kiem-thu", name: "Kiểm thử", permissions: ["users:read"] } });
  check("tạo vai trò → 201 + Location", nr.status === 201 && nr.headers.get("location") === `/api/v1/roles/${nr.json.id}` && nr.json.userCount === 0);
  expect("code sai định dạng → 400", await call("POST", "/roles", { token: t3Tok, body: { code: "BAD CODE", name: "X", permissions: [] } }), 400, "VALIDATION_ERROR");
  expect("PUT permissions chuẩn → 200", await call("PUT", `/roles/${nr.json.id}/permissions`, { token: t3Tok, body: { permissions: ["users:read", "roles:read"] } }), 200);
  expect("xóa vai trò tự tạo chưa dùng → 204", await call("DELETE", `/roles/${nr.json.id}`, { token: t3Tok }), 204);
  const gp = await call("GET", "/permissions?resource=users", { token: t3Tok });
  check("GET /permissions lọc resource", gp.status === 200 && gp.json.data.length === 4 && gp.json.data.every((p) => p.resource === "users"));
  expect("member gọi /permissions → 403", await call("GET", "/permissions", { token: member }), 403);

  console.log("\nCải tiến bảo mật");
  // user-manager không được khóa/sửa người có quyền cao hơn (super-admin còn hơn 1 người)
  const saX = await call("POST", "/users", { token: t3Tok, body: { email: "sa.x@x.vn", fullName: "SA X", password: "Init@2026", roleIds: [sa] } });
  expect("manager khóa super-admin (không phải cuối) → 403 PRIVILEGE_ESCALATION",
    await call("PATCH", `/users/${saX.json.id}`, { token: mgrTok, body: { status: "locked" } }), 403, "PRIVILEGE_ESCALATION");
  expect("manager đổi email super-admin → 403 PRIVILEGE_ESCALATION",
    await call("PATCH", `/users/${saX.json.id}`, { token: mgrTok, body: { email: "hijack@x.vn" } }), 403, "PRIVILEGE_ESCALATION");
  const memU = await call("POST", "/users", { token: mgrTok, body: { email: "m.x@x.vn", fullName: "Member X", password: "Init@2026" } });
  expect("manager vẫn khóa được member → 200", await call("PATCH", `/users/${memU.json.id}`, { token: mgrTok, body: { status: "locked" } }), 200);
  expect("gỡ vai trò không có → 204", await call("DELETE", `/users/${memU.json.id}/roles/${aud}`, { token: mgrTok }), 204);

  // Race BR-04: còn đúng 2 super-admin, khóa đồng thời cả hai → không được để hệ thống mất hết super-admin
  await User.updateMany({ roles: sa, email: { $nin: ["sa3@x.vn", "sa.x@x.vn"] } }, { $pull: { roles: sa } });
  const fullRole = await call("POST", "/roles", { token: t3Tok, body: { code: "toan-quyen", name: "Toàn quyền", permissions: (await call("GET", "/permissions", { token: t3Tok })).json.data.map((p) => p.code) } });
  const op = await call("POST", "/users", { token: t3Tok, body: { email: "op@x.vn", fullName: "Operator", password: "Init@2026", roleIds: [fullRole.json.id] } });
  const opTok = (await call("POST", "/auth/tokens", { body: { grantType: "password", email: "op@x.vn", password: "Init@2026" } })).json.accessToken;
  check("tạo operator toàn quyền (không phải super-admin)", op.status === 201 && !!opTok);
  const [r1, r2] = await Promise.all([
    call("PATCH", `/users/${third.json.id}`, { token: opTok, body: { status: "locked" } }),
    call("PATCH", `/users/${saX.json.id}`, { token: opTok, body: { status: "locked" } }),
  ]);
  const activeSa = await User.countDocuments({ status: "active", roles: sa });
  check("race: khóa đồng thời 2 super-admin cuối → vẫn còn ≥ 1", activeSa >= 1 && [r1.status, r2.status].includes(409), `(got ${r1.status},${r2.status}, active=${activeSa})`);

  // Giới hạn đăng nhập sai → 429
  let last;
  for (let i = 0; i < 6; i++) last = await call("POST", "/auth/tokens", { body: { grantType: "password", email: "op@x.vn", password: "Sai@0000" } });
  check("sai mật khẩu lần 6 → 429 TOO_MANY_ATTEMPTS + Retry-After", last.status === 429 && code(last) === "TOO_MANY_ATTEMPTS" && Number(last.headers.get("retry-after")) > 0, `(got ${last.status})`);
  expect("bị chặn thì mật khẩu đúng cũng 429", await call("POST", "/auth/tokens", { body: { grantType: "password", email: "op@x.vn", password: "Init@2026" } }), 429, "TOO_MANY_ATTEMPTS");

  // Cấu hình
  const { checkConfig } = require("../server");
  check("JWT_SECRET ngắn/mẫu bị từ chối", checkConfig({ MONGODB_URI: "x", JWT_SECRET: "abc" }).length === 1 && checkConfig({ MONGODB_URI: "x", JWT_SECRET: "<random-long-string>" }).length === 1);
  check("JWT_SECRET đủ dài được chấp nhận", checkConfig({ MONGODB_URI: "x", JWT_SECRET: "a".repeat(32) }).length === 0);
  const { checkSeedEnv } = require("../seed");
  check("seed thiếu mật khẩu → báo lỗi", checkSeedEnv({ SEED_STUDENT_ID: "1", SEED_FULL_NAME: "A" }).length === 2);

  console.log(`\nKết quả: ${passed} đạt, ${failed} không đạt`);
  server.close();
  await mongoose.disconnect();
  await mongod.stop();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
