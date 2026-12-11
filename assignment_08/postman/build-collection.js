// Sinh postman/RBAC.postman_collection.json:  node build-collection.js
const fs = require("fs");

const H = [{ key: "Content-Type", value: "application/json" }];
const bearer = (v) => ({ type: "bearer", bearer: [{ key: "token", value: `{{${v}}}`, type: "string" }] });
const url = (path) => ({
  raw: `{{baseUrl}}${path}`,
  host: ["{{baseUrl}}"],
  path: path.replace(/^\//, "").split("?")[0].split("/"),
  query: path.includes("?")
    ? path.split("?")[1].split("&").map((p) => { const [key, value] = p.split("="); return { key, value }; })
    : undefined,
});

function req(name, method, path, { token, body, raw, headers = [], pre, tests = [] } = {}) {
  const item = {
    name,
    request: {
      method,
      header: [...(body !== undefined || raw !== undefined ? H : []), ...headers],
      url: url(path),
      auth: token ? bearer(token) : { type: "noauth" },
    },
    event: [{ listen: "test", script: { type: "text/javascript", exec: tests } }],
  };
  if (body !== undefined) item.request.body = { mode: "raw", raw: JSON.stringify(body, null, 2) };
  if (raw !== undefined) item.request.body = { mode: "raw", raw };
  if (pre) item.event.unshift({ listen: "prerequest", script: { type: "text/javascript", exec: pre } });
  return item;
}
const status = (n) => `pm.test("status ${n}", () => pm.response.to.have.status(${n}));`;
const errCode = (c) => `pm.test("error.code ${c}", () => pm.expect(pm.response.json().error.code).to.eql("${c}"));`;
const saveVar = (name, expr) => `pm.collectionVariables.set("${name}", ${expr});`;
const login = (name, email, tokenVar) =>
  req(name, "POST", "/auth/tokens", {
    body: { grantType: "password", email, password: "{{teacherPassword}}" },
    tests: [status(200), saveVar(tokenVar, "pm.response.json().accessToken")],
  });

const setup = {
  name: "00 Chuẩn bị (4 token, id vai trò)",
  item: [
    login("Đăng nhập super-admin", "{{adminEmail}}", "tokenAdmin"),
    login("Đăng nhập user-manager", "{{managerEmail}}", "tokenManager"),
    login("Đăng nhập auditor", "{{auditorEmail}}", "tokenAuditor"),
    login("Đăng nhập member", "{{memberEmail}}", "tokenMember"),
    req("Lấy id vai trò", "GET", "/roles?limit=100", {
      token: "tokenAdmin",
      tests: [
        status(200),
        `const d = pm.response.json().data; const id = (c) => d.find((r) => r.code === c).id;
pm.collectionVariables.set("roleSuperAdmin", id("super-admin"));
pm.collectionVariables.set("roleUserManager", id("user-manager"));
pm.collectionVariables.set("roleAuditor", id("auditor"));
pm.collectionVariables.set("roleMember", id("member"));
pm.collectionVariables.set("roleCustomInUse", d.find((r) => !r.isSystem && r.userCount > 0).id);`,
      ],
    }),
    req("Lấy id của user-manager (/me)", "GET", "/me", {
      token: "tokenManager",
      tests: [status(200), saveVar("managerId", "pm.response.json().id")],
    }),
  ],
};

const T = [
  req("T01 GET /users không token", "GET", "/users", { tests: [status(401), errCode("UNAUTHENTICATED")] }),
  req("T02 GET /users member", "GET", "/users", { token: "tokenMember", tests: [status(403), errCode("FORBIDDEN")] }),
  req("T03 phân trang + sort", "GET", "/users?page=2&limit=3&sort=fullName", {
    token: "tokenAuditor",
    tests: [
      status(200),
      `const j = pm.response.json(); pm.test("meta đúng", () => { pm.expect(j.meta.page).to.eql(2); pm.expect(j.meta.limit).to.eql(3); pm.expect(j.data.length).to.be.at.most(3); pm.expect(j.meta.totalPages).to.eql(Math.ceil(j.meta.totalItems / 3)); });`,
    ],
  }),
  req("T04 q + status", "GET", "/users?q=gv&status=active", {
    token: "tokenAuditor",
    tests: [
      status(200),
      `const j = pm.response.json(); pm.test("chỉ bản ghi khớp", () => { pm.expect(j.data.length).to.be.above(0); j.data.forEach((u) => { pm.expect((u.email + u.fullName).toLowerCase()).to.include("gv"); pm.expect(u.status).to.eql("active"); }); });`,
    ],
  }),
  req("T05 limit=500", "GET", "/users?limit=500", { token: "tokenAuditor", tests: [status(400), errCode("INVALID_QUERY_PARAMETER")] }),
  req("T06 POST /users hợp lệ", "POST", "/users", {
    token: "tokenManager",
    pre: [`pm.collectionVariables.set("newEmail", "le.cuong." + Date.now() + "@sis.hust.edu.vn");`],
    body: { email: "{{newEmail}}", fullName: "Lê Văn Cường", phone: "+84901112233", password: "Init@2026", roleIds: ["{{roleMember}}"] },
    tests: [
      status(201),
      `pm.test("có Location", () => pm.expect(pm.response.headers.get("Location")).to.include("/users/" + pm.response.json().id));`,
      `pm.test("không có passwordHash", () => pm.expect(pm.response.json()).to.not.have.property("passwordHash"));`,
      saveVar("newUserId", "pm.response.json().id"),
    ],
  }),
  req("T07 trùng email", "POST", "/users", {
    token: "tokenManager",
    body: { email: "{{newEmail}}", fullName: "Trùng", password: "Init@2026" },
    tests: [status(409), errCode("EMAIL_ALREADY_EXISTS")],
  }),
  req("T08 mật khẩu yếu", "POST", "/users", {
    token: "tokenManager",
    body: { email: "weak@x.vn", fullName: "Weak", password: "123" },
    tests: [status(400), `pm.test("WEAK_PASSWORD", () => pm.expect(pm.response.json().error.details.some((d) => d.issue === "WEAK_PASSWORD")).to.be.true);`],
  }),
  req("T09 leo thang khi tạo user", "POST", "/users", {
    token: "tokenManager",
    body: { email: "esc@x.vn", fullName: "Esc", password: "Init@2026", roleIds: ["{{roleSuperAdmin}}"] },
    tests: [status(403), errCode("PRIVILEGE_ESCALATION")],
  }),
  req("T10 PATCH một phần", "PATCH", "/users/{{newUserId}}", {
    token: "tokenManager",
    body: { phone: "+84911222333" },
    tests: [
      status(200),
      `const j = pm.response.json(); pm.test("trường khác giữ nguyên", () => { pm.expect(j.phone).to.eql("+84911222333"); pm.expect(j.fullName).to.eql("Lê Văn Cường"); pm.expect(j.email).to.eql(pm.collectionVariables.get("newEmail")); });`,
    ],
  }),
  req("T11 PATCH roles", "PATCH", "/users/{{newUserId}}", {
    token: "tokenManager",
    body: { roles: [] },
    tests: [status(400), `pm.test("FIELD_NOT_ALLOWED", () => pm.expect(pm.response.json().error.details[0].issue).to.eql("FIELD_NOT_ALLOWED"));`],
  }),
  req("T12 tự khóa mình", "PATCH", "/users/{{managerId}}", {
    token: "tokenManager",
    body: { status: "locked" },
    tests: [status(403), errCode("SELF_ACTION_FORBIDDEN")],
  }),
  {
    name: "T13 gán auditor 2 lần",
    item: [
      req("lần 1", "PUT", "/users/{{newUserId}}/roles/{{roleAuditor}}", { token: "tokenManager", tests: [status(204)] }),
      req("lần 2", "PUT", "/users/{{newUserId}}/roles/{{roleAuditor}}", { token: "tokenManager", tests: [status(204)] }),
      req("kiểm tra không trùng", "GET", "/users/{{newUserId}}", {
        token: "tokenManager",
        tests: [status(200), `pm.test("auditor đúng 1 lần", () => pm.expect(pm.response.json().roles.filter((r) => r.code === "auditor").length).to.eql(1));`],
      }),
    ],
  },
  req("T14 gán super-admin", "PUT", "/users/{{newUserId}}/roles/{{roleSuperAdmin}}", {
    token: "tokenManager",
    tests: [status(403), errCode("PRIVILEGE_ESCALATION")],
  }),
  {
    name: "T15 gỡ vai trò có hiệu lực ngay",
    item: [
      req("tạo người dùng A (user-manager)", "POST", "/users", {
        token: "tokenAdmin",
        pre: [`pm.collectionVariables.set("aEmail", "a." + Date.now() + "@sis.hust.edu.vn");`],
        body: { email: "{{aEmail}}", fullName: "Người A", password: "Init@2026", roleIds: ["{{roleUserManager}}"] },
        tests: [status(201), saveVar("aId", "pm.response.json().id")],
      }),
      req("A đăng nhập", "POST", "/auth/tokens", {
        body: { grantType: "password", email: "{{aEmail}}", password: "Init@2026" },
        tests: [status(200), saveVar("tokenA", "pm.response.json().accessToken")],
      }),
      req("A gọi GET /users (trước khi gỡ)", "GET", "/users", { token: "tokenA", tests: [status(200)] }),
      req("super-admin gỡ user-manager của A", "DELETE", "/users/{{aId}}/roles/{{roleUserManager}}", { token: "tokenAdmin", tests: [status(204)] }),
      req("A gọi lại bằng token cũ", "GET", "/users", { token: "tokenA", tests: [status(403)] }),
    ],
  },
  req("T16 user-manager xóa user", "DELETE", "/users/{{newUserId}}", { token: "tokenManager", tests: [status(403), errCode("FORBIDDEN")] }),
  {
    name: "T17 xóa mềm",
    item: [
      req("super-admin xóa", "DELETE", "/users/{{newUserId}}", { token: "tokenAdmin", tests: [status(204)] }),
      req("GET sau khi xóa", "GET", "/users/{{newUserId}}", { token: "tokenAdmin", tests: [status(404)] }),
      req("đăng nhập bằng tài khoản đã xóa", "POST", "/auth/tokens", {
        body: { grantType: "password", email: "{{newEmail}}", password: "Init@2026" },
        tests: [status(401)],
      }),
    ],
  },
  req("T18 GET /users/abc", "GET", "/users/abc", { token: "tokenAdmin", tests: [status(404), errCode("USER_NOT_FOUND")] }),
  req("T19 trùng mã vai trò", "POST", "/roles", {
    token: "tokenAdmin",
    body: { code: "super-admin", name: "Dup", permissions: [] },
    tests: [status(409), errCode("ROLE_CODE_EXISTS")],
  }),
  req("T20 đổi quyền vai trò hệ thống", "PUT", "/roles/{{roleMember}}/permissions", {
    token: "tokenAdmin",
    body: { permissions: ["users:read"] },
    tests: [status(409), errCode("SYSTEM_ROLE_PROTECTED")],
  }),
  req("T21 xóa vai trò đang dùng", "DELETE", "/roles/{{roleCustomInUse}}", { token: "tokenAdmin", tests: [status(409), errCode("ROLE_IN_USE")] }),
  req("T22 quyền không tồn tại", "PUT", "/roles/{{roleCustomInUse}}/permissions", {
    token: "tokenAdmin",
    body: { permissions: ["users:fly"] },
    tests: [status(400), errCode("PERMISSION_NOT_FOUND")],
  }),
  req("T23 header X-User-Role", "GET", "/users", {
    token: "tokenMember",
    headers: [{ key: "X-User-Role", value: "admin" }],
    tests: [status(403)],
  }),
  req("T24 JSON hỏng", "POST", "/users", { token: "tokenManager", raw: "{bad json", tests: [status(400), errCode("MALFORMED_JSON")] }),
];

const col = {
  info: { name: "RBAC – T01–T24", schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json" },
  variable: [
    { key: "baseUrl", value: "http://localhost:3001/api/v1" },
    { key: "teacherPassword", value: "Teacher@2026" },
    { key: "adminEmail", value: "gv.admin@it4409.test" },
    { key: "managerEmail", value: "gv.manager@it4409.test" },
    { key: "auditorEmail", value: "gv.auditor@it4409.test" },
    { key: "memberEmail", value: "gv.member@it4409.test" },
  ],
  item: [setup, ...T],
};
fs.writeFileSync(__dirname + "/RBAC.postman_collection.json", JSON.stringify(col, null, 2));
console.log("OK:", T.length, "mục T + setup");
