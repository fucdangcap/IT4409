const express = require("express");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const Role = require("../models/Role");
const { authenticate, requirePermission } = require("../middleware/auth");
const { loadUser, loadRole } = require("../middleware/loaders");
const {
  missingPermissions, permissionsOf, isLastSuperAdmin, isRemovingLastSuperAdmin, applyKeepingSuperAdmin,
} = require("../utils/rbac");
const {
  fail, detail, notAllowedFields, isObjectId, parsePaging, parseSort,
  escapeRegex, pageMeta, userView, roleSummary,
} = require("../utils/http");

const router = express.Router();
router.use(authenticate); // mọi endpoint dưới đây đều cần đăng nhập

const PASSWORD_RE = /^(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;
const sameId = (a, b) => String(a) === String(b);

// Không cho sửa/khóa/xóa người có quyền mà mình không có (vd. user-manager khóa super-admin).
// Cùng nguyên tắc BR-02: chỉ tác động lên người "không cao hơn" mình.
function outranksCaller(req, target) {
  if (sameId(target._id, req.user._id)) return null;
  const missing = missingPermissions(permissionsOf(target), req.permissions);
  return missing.length ? missing : null;
}
const LAST_SA_MSG = {
  lock: "Không thể khóa super-admin active cuối cùng.",
  delete: "Không thể xóa super-admin active cuối cùng.",
  unassign: "Không thể gỡ vai trò khỏi super-admin active cuối cùng.",
};

// ---------- U1: GET /users ----------
router.get("/", requirePermission("users:read"), async (req, res) => {
  const q = req.query;
  const details = [];
  const { page, limit } = parsePaging(q, details);
  const sort = parseSort(q.sort || "-createdAt", ["fullName", "email", "createdAt", "lastLoginAt"], details);

  if (q.status !== undefined && !["active", "locked"].includes(q.status))
    details.push(detail("status", "INVALID_VALUE", "status phải là active hoặc locked."));
  if (q.roleId !== undefined && !isObjectId(q.roleId))
    details.push(detail("roleId", "INVALID_VALUE", "roleId phải là ObjectId hợp lệ."));
  if (q.q !== undefined && (typeof q.q !== "string" || q.q.trim().length < 2))
    details.push(detail("q", "TOO_SHORT", "q phải có ít nhất 2 ký tự."));
  if (details.length) return fail(res, 400, "INVALID_QUERY_PARAMETER", "Tham số truy vấn không hợp lệ.", details);

  const filter = { status: q.status || { $ne: "deleted" } };
  if (q.roleId) filter.roles = q.roleId;
  if (q.q) {
    const re = { $regex: escapeRegex(q.q.trim()), $options: "i" };
    filter.$or = [{ fullName: re }, { email: re }];
  }

  const [items, totalItems] = await Promise.all([
    User.find(filter).sort({ ...sort, _id: 1 }).skip((page - 1) * limit).limit(limit).populate("roles"),
    User.countDocuments(filter),
  ]);
  res.json({ data: items.map(userView), meta: pageMeta(page, limit, totalItems) });
});

// ---------- U2: POST /users ----------
router.post("/", requirePermission("users:create"), async (req, res) => {
  const body = req.body || {};

  // 1. Allow-list + kiểm tra đầu vào
  const details = notAllowedFields(body, ["email", "fullName", "phone", "password", "roleIds"]);
  if (!body.password) details.push(detail("password", "REQUIRED", "Mật khẩu không được để trống."));
  else if (typeof body.password !== "string" || !PASSWORD_RE.test(body.password))
    details.push(detail("password", "WEAK_PASSWORD", "Mật khẩu tối thiểu 8 ký tự, có chữ hoa, chữ số và ký tự đặc biệt."));
  if (body.roleIds !== undefined && (!Array.isArray(body.roleIds) || !body.roleIds.every(isObjectId)))
    details.push(detail("roleIds", "INVALID_VALUE", "roleIds phải là mảng ObjectId hợp lệ."));
  for (const k of ["email", "fullName", "phone"])
    if (body[k] !== undefined && body[k] !== null && typeof body[k] !== "string")
      details.push(detail(k, "INVALID_TYPE", `${k} phải là chuỗi.`));
  if (!details.length) {
    // validate() ném ValidationError -> error handler chuyển thành 400 VALIDATION_ERROR
    await new User({ email: body.email, fullName: body.fullName, phone: body.phone ?? null, passwordHash: "x" }).validate();
  }
  if (details.length) return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);

  // 2. Vai trò: có roleIds -> cần roles:assign, mọi role phải tồn tại, không vượt quyền người gọi
  let roles = [];
  const roleIds = [...new Set(body.roleIds || [])];
  if (roleIds.length) {
    if (!req.permissions.has("roles:assign"))
      return fail(res, 403, "FORBIDDEN", "Gán vai trò khi tạo người dùng cần quyền roles:assign.");
    roles = await Role.find({ _id: { $in: roleIds } });
    if (roles.length !== roleIds.length) return fail(res, 400, "ROLE_NOT_FOUND", "Có vai trò không tồn tại trong roleIds.");
    const missing = missingPermissions(roles.flatMap((r) => r.permissions), req.permissions);
    if (missing.length)
      return fail(res, 403, "PRIVILEGE_ESCALATION", `Không thể gán vai trò vượt quyền của bạn (thiếu: ${missing.join(", ")}).`);
  } else {
    roles = await Role.find({ code: "member" }); // mặc định
  }

  // 3. Email trùng (kể cả tài khoản đã xóa mềm) -> 409
  if (await User.exists({ email: String(body.email).trim().toLowerCase() }))
    return fail(res, 409, "EMAIL_ALREADY_EXISTS", "Email đã được sử dụng.");

  // 4. Tạo
  const user = await User.create({
    email: body.email,
    fullName: body.fullName,
    phone: body.phone ?? null,
    passwordHash: await bcrypt.hash(body.password, 10),
    roles: roles.map((r) => r._id),
  });
  await user.populate("roles");
  res.status(201).location(`${req.baseUrl}/${user._id}`).json(userView(user));
});

// ---------- U3: GET /users/:userId ----------
router.get("/:userId", requirePermission("users:read"), loadUser, (req, res) => res.json(userView(req.target)));

// ---------- U4: PATCH /users/:userId ----------
router.patch("/:userId", requirePermission("users:update"), loadUser, async (req, res) => {
  const body = req.body || {};
  const user = req.target;
  const details = notAllowedFields(body, ["fullName", "phone", "email", "status"]);
  if (body.status !== undefined && !["active", "locked"].includes(body.status))
    details.push(detail("status", "INVALID_VALUE", "status phải là active hoặc locked."));
  for (const k of ["fullName", "email"])
    if (k in body && typeof body[k] !== "string") details.push(detail(k, "INVALID_TYPE", `${k} phải là chuỗi.`));
  if ("phone" in body && body.phone !== null && typeof body.phone !== "string")
    details.push(detail("phone", "INVALID_TYPE", "phone phải là chuỗi hoặc null."));
  if (details.length) return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);

  // Quy tắc nghiệp vụ khi khóa
  if (body.status === "locked" && user.status !== "locked") {
    if (sameId(user._id, req.user._id)) return fail(res, 403, "SELF_ACTION_FORBIDDEN", "Bạn không thể tự khóa tài khoản của mình.");
    if (await isLastSuperAdmin(user)) return fail(res, 409, "LAST_SUPER_ADMIN", LAST_SA_MSG.lock);
  }

  const higher = outranksCaller(req, user);
  if (higher)
    return fail(res, 403, "PRIVILEGE_ESCALATION", `Không thể sửa người dùng có quyền bạn không có: ${higher.join(", ")}.`);

  if ("email" in body) {
    const email = body.email.trim().toLowerCase();
    if (email !== user.email && (await User.exists({ email, _id: { $ne: user._id } })))
      return fail(res, 409, "EMAIL_ALREADY_EXISTS", "Email đã được sử dụng.");
  }

  // Chỉ gán trường có trong body
  const prevStatus = user.status;
  for (const k of ["fullName", "phone", "email", "status"]) if (k in body) user[k] = body[k];
  // save() chạy lại validator của schema; khi khóa thì kiểm tra lại BR-04 sau khi ghi (chống race)
  const kept = await applyKeepingSuperAdmin(
    () => user.save(),
    () => User.updateOne({ _id: user._id }, { $set: { status: prevStatus } })
  );
  if (!kept) return fail(res, 409, "LAST_SUPER_ADMIN", LAST_SA_MSG.lock);
  res.json(userView(user));
});

// ---------- U5: DELETE /users/:userId (xóa mềm) ----------
router.delete("/:userId", requirePermission("users:delete"), loadUser, async (req, res) => {
  const user = req.target;
  if (sameId(user._id, req.user._id)) return fail(res, 403, "SELF_ACTION_FORBIDDEN", "Bạn không thể tự xóa tài khoản của mình.");
  if (await isLastSuperAdmin(user)) return fail(res, 409, "LAST_SUPER_ADMIN", LAST_SA_MSG.delete);
  const higher = outranksCaller(req, user);
  if (higher)
    return fail(res, 403, "PRIVILEGE_ESCALATION", `Không thể xóa người dùng có quyền bạn không có: ${higher.join(", ")}.`);
  const prevStatus = user.status;
  const kept = await applyKeepingSuperAdmin(
    () => User.updateOne({ _id: user._id }, { $set: { status: "deleted" } }),
    () => User.updateOne({ _id: user._id }, { $set: { status: prevStatus } })
  );
  if (!kept) return fail(res, 409, "LAST_SUPER_ADMIN", LAST_SA_MSG.delete);
  res.status(204).end();
});

// ---------- UR1: GET /users/:userId/roles ----------
router.get("/:userId/roles", requirePermission("users:read"), loadUser, (req, res) => {
  const data = req.target.roles.map(roleSummary);
  res.json({ data, meta: { totalItems: data.length } });
});

// ---------- UR2: PUT /users/:userId/roles/:roleId (idempotent) ----------
router.put("/:userId/roles/:roleId", requirePermission("roles:assign"), loadUser, loadRole, async (req, res) => {
  const missing = missingPermissions(req.role.permissions, req.permissions);
  if (missing.length)
    return fail(res, 403, "PRIVILEGE_ESCALATION", `Không thể gán vai trò '${req.role.code}' vì bạn không có quyền: ${missing.join(", ")}.`);
  await User.updateOne({ _id: req.target._id }, { $addToSet: { roles: req.role._id } }); // không tạo bản trùng
  res.status(204).end();
});

// ---------- UR3: DELETE /users/:userId/roles/:roleId ----------
router.delete("/:userId/roles/:roleId", requirePermission("roles:assign"), loadUser, loadRole, async (req, res) => {
  if (sameId(req.target._id, req.user._id))
    return fail(res, 403, "SELF_ACTION_FORBIDDEN", "Bạn không thể tự gỡ vai trò của mình.");
  const missing = missingPermissions(req.role.permissions, req.permissions);
  if (missing.length)
    return fail(res, 403, "PRIVILEGE_ESCALATION", `Không thể gỡ vai trò '${req.role.code}' vì bạn không có quyền: ${missing.join(", ")}.`);
  const hasRole = req.target.roles.some((r) => sameId(r._id, req.role._id));
  if (!hasRole) return res.status(204).end(); // gỡ vai trò vốn không có: vẫn 204
  if (await isRemovingLastSuperAdmin(req.target, req.role._id))
    return fail(res, 409, "LAST_SUPER_ADMIN", LAST_SA_MSG.unassign);
  const kept = await applyKeepingSuperAdmin(
    () => User.updateOne({ _id: req.target._id }, { $pull: { roles: req.role._id } }),
    () => User.updateOne({ _id: req.target._id }, { $addToSet: { roles: req.role._id } })
  );
  if (!kept) return fail(res, 409, "LAST_SUPER_ADMIN", LAST_SA_MSG.unassign);
  res.status(204).end();
});

module.exports = router;
