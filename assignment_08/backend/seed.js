require("dotenv").config();
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const Permission = require("./models/Permission");
const Role = require("./models/Role");
const User = require("./models/User");

const PERMISSIONS = [
  ["users:read", "Xem danh sách và chi tiết người dùng"],
  ["users:create", "Tạo người dùng"],
  ["users:update", "Sửa thông tin, khóa/mở khóa người dùng"],
  ["users:delete", "Xóa người dùng"],
  ["roles:read", "Xem vai trò và quyền của vai trò"],
  ["roles:create", "Tạo vai trò"],
  ["roles:update", "Sửa vai trò, thay bộ quyền của vai trò"],
  ["roles:delete", "Xóa vai trò"],
  ["roles:assign", "Gán / gỡ vai trò cho người dùng"],
  ["permissions:read", "Xem danh mục quyền"],
].map(([code, description]) => ({ code, resource: code.split(":")[0], action: code.split(":")[1], description }));

const ROLES = [
  { code: "super-admin", name: "Quản trị viên tối cao", isSystem: true, permissions: PERMISSIONS.map((p) => p.code) },
  {
    code: "user-manager", name: "Quản lý người dùng", isSystem: true,
    permissions: ["users:read", "users:create", "users:update", "roles:read", "roles:assign", "permissions:read"],
  },
  { code: "auditor", name: "Kiểm toán viên", isSystem: true, permissions: ["users:read", "roles:read", "permissions:read"] },
  { code: "member", name: "Thành viên", isSystem: true, permissions: [] },
  // Vai trò tự tạo (không phải hệ thống) — yêu cầu "Dữ liệu tối thiểu"
  { code: "tro-giang", name: "Trợ giảng", description: "Hỗ trợ xem danh sách người dùng", isSystem: false, permissions: ["users:read", "roles:read"] },
];

const fs = require("fs");
const path = require("path");

// Mật khẩu/MSSV KHÔNG có giá trị mặc định trong code: thiếu thì dừng, tránh lộ mật khẩu qua GitHub.
const REQUIRED_ENV = ["SEED_STUDENT_ID", "SEED_FULL_NAME", "SEED_ADMIN_PASSWORD", "SEED_TEACHER_PASSWORD"];
const STRONG_PW = /^(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;

function checkSeedEnv(env = process.env) {
  const problems = REQUIRED_ENV.filter((k) => !env[k]).map((k) => `Thiếu biến môi trường ${k}.`);
  for (const k of ["SEED_ADMIN_PASSWORD", "SEED_TEACHER_PASSWORD"])
    if (env[k] && !STRONG_PW.test(env[k])) problems.push(`${k} phải ≥ 8 ký tự, có chữ hoa, chữ số và ký tự đặc biệt.`);
  return problems;
}

// Thành viên nhóm BTL và các bạn ngồi xung quanh (đề bài yêu cầu TÊN THẬT, email thật).
// Khai báo trong seed-users.json (xem seed-users.example.json). Không có file thì dùng dữ liệu mẫu.
function loadPeople(file = path.join(__dirname, "seed-users.json")) {
  if (!fs.existsSync(file)) {
    console.warn("⚠ Chưa có seed-users.json → dùng dữ liệu MẪU. Đề bài yêu cầu tên/email thật của nhóm.");
    return SAMPLE_PEOPLE;
  }
  const list = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Array.isArray(list)) throw new Error("seed-users.json phải là một mảng.");
  return list.map((p) => ({ email: p.email, fullName: p.fullName, phone: p.phone ?? null, roles: p.roles }));
}

// Dữ liệu GIẢ LẬP (miền .test là tên miền dành riêng, không tồn tại) — chỉ dùng khi chưa có seed-users.json
const SAMPLE_PEOPLE = [
  // Nhóm BTL
  { email: "tran.minh.quan@sis.demo.test", fullName: "Trần Minh Quân", phone: "+84901000001", roles: ["user-manager"] },
  { email: "le.thu.ha@sis.demo.test", fullName: "Lê Thu Hà", phone: "+84901000002", roles: ["auditor"] },
  // Các bạn xung quanh
  { email: "pham.duc.anh@sis.demo.test", fullName: "Phạm Đức Anh", phone: "+84901000003", roles: ["member"] },
  { email: "vu.khanh.linh@sis.demo.test", fullName: "Vũ Khánh Linh", phone: "+84901000004", roles: ["tro-giang"] },
];

function buildUsers(env = process.env, people = loadPeople()) {
  const problems = checkSeedEnv(env);
  if (problems.length) throw new Error(problems.join(" "));
  const adminPw = env.SEED_ADMIN_PASSWORD;
  const teacherPw = env.SEED_TEACHER_PASSWORD;
  const mail = (id) => `${id}@sis.hust.edu.vn`;
  return [
    { email: mail(env.SEED_STUDENT_ID), fullName: env.SEED_FULL_NAME, phone: env.SEED_PHONE || null, password: adminPw, roles: ["super-admin"] },
    // Tài khoản cho giảng viên (mục 1.2 báo cáo)
    { email: "gv.admin@it4409.test", fullName: "GV Super Admin", password: teacherPw, roles: ["super-admin"] },
    { email: "gv.manager@it4409.test", fullName: "GV User Manager", password: teacherPw, roles: ["user-manager"] },
    { email: "gv.auditor@it4409.test", fullName: "GV Auditor", password: teacherPw, roles: ["auditor"] },
    { email: "gv.member@it4409.test", fullName: "GV Member", password: teacherPw, roles: ["member"] },
    ...people.map((p) => ({ ...p, password: teacherPw })),
  ];
}

// Dùng chung cho `node seed.js` và test tự động (kết nối do bên gọi lo)
async function runSeed(users = buildUsers()) {
  await Promise.all([Permission.deleteMany({}), Role.deleteMany({}), User.deleteMany({})]);
  await Promise.all([Permission.init(), Role.init(), User.init()]); // tạo unique index
  await Permission.insertMany(PERMISSIONS);
  const roles = await Role.insertMany(ROLES);
  const roleId = Object.fromEntries(roles.map((r) => [r.code, r._id]));
  for (const u of users) {
    await User.create({
      email: u.email,
      fullName: u.fullName,
      phone: u.phone ?? null,
      passwordHash: await bcrypt.hash(u.password, 10),
      roles: u.roles.map((code) => roleId[code]),
    });
  }
  return { permissions: PERMISSIONS.length, roles: roles.length, users: users.length };
}

module.exports = { runSeed, buildUsers, checkSeedEnv, SAMPLE_PEOPLE, PERMISSIONS, ROLES };

if (require.main === module) {
  (async () => {
    // Seed XÓA SẠCH dữ liệu → chặn chạy nhầm trên production
    if (process.env.NODE_ENV === "production" && process.env.SEED_ALLOW_RESET !== "yes") {
      console.error("Đang ở NODE_ENV=production: seed sẽ xóa toàn bộ dữ liệu. Đặt SEED_ALLOW_RESET=yes nếu thật sự muốn.");
      process.exit(1);
    }
    const users = buildUsers(); // ném lỗi rõ ràng nếu thiếu biến môi trường
    await mongoose.connect(process.env.MONGODB_URI);
    const r = await runSeed(users);
    console.log(`Đã tạo ${r.permissions} quyền, ${r.roles} vai trò, ${r.users} người dùng.`);
    await mongoose.disconnect();
  })().catch((e) => { console.error(e); process.exit(1); });
}
