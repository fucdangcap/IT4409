const express = require("express");
const Role = require("../models/Role");
const User = require("../models/User");
const Permission = require("../models/Permission");
const { authenticate, requirePermission } = require("../middleware/auth");
const { loadRole } = require("../middleware/loaders");
const { missingPermissions } = require("../utils/rbac");
const { fail, detail, notAllowedFields, parsePaging, parseSort, escapeRegex, pageMeta, roleView } = require("../utils/http");

const router = express.Router();
router.use(authenticate);

// Số người dùng (chưa bị xóa) đang mang vai trò
const countUsers = (roleId) => User.countDocuments({ roles: roleId, status: { $ne: "deleted" } });

// Kiểm tra mảng mã quyền: đúng kiểu và tồn tại trong danh mục
async function checkPermissionList(perms) {
  if (!Array.isArray(perms) || !perms.every((p) => typeof p === "string"))
    return { status: 400, code: "VALIDATION_ERROR", details: [detail("permissions", "INVALID_TYPE", "permissions phải là mảng mã quyền.")] };
  const known = new Set((await Permission.find({ code: { $in: perms } })).map((p) => p.code));
  const unknown = perms.filter((p) => !known.has(p));
  if (unknown.length)
    return {
      status: 400,
      code: "PERMISSION_NOT_FOUND",
      details: unknown.map((p) => detail("permissions", "NOT_FOUND", `Quyền '${p}' không tồn tại.`)),
    };
  return null;
}

// R1
router.get("/", requirePermission("roles:read"), async (req, res) => {
  const q = req.query;
  const details = [];
  const { page, limit } = parsePaging(q, details);
  const sort = parseSort(q.sort || "name", ["name", "code", "createdAt"], details);
  if (q.q !== undefined && typeof q.q !== "string") details.push(detail("q", "INVALID_VALUE", "q phải là chuỗi."));
  if (details.length) return fail(res, 400, "INVALID_QUERY_PARAMETER", "Tham số truy vấn không hợp lệ.", details);

  const filter = {};
  if (q.q && q.q.trim()) {
    const re = { $regex: escapeRegex(q.q.trim()), $options: "i" };
    filter.$or = [{ name: re }, { code: re }];
  }
  const [items, totalItems] = await Promise.all([
    Role.find(filter).sort({ ...sort, _id: 1 }).skip((page - 1) * limit).limit(limit),
    Role.countDocuments(filter),
  ]);
  const counts = await Promise.all(items.map((r) => countUsers(r._id)));
  res.json({ data: items.map((r, i) => roleView(r, counts[i])), meta: pageMeta(page, limit, totalItems) });
});

// R2
router.post("/", requirePermission("roles:create"), async (req, res) => {
  const body = req.body || {};
  const details = notAllowedFields(body, ["code", "name", "description", "permissions"]);
  if (details.length) return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);

  const perms = body.permissions ?? [];
  const typeErr = [];
  if (typeof body.code !== "string") typeErr.push(detail("code", body.code === undefined ? "REQUIRED" : "INVALID_TYPE", "Mã vai trò phải là chuỗi."));
  if (typeof body.name !== "string") typeErr.push(detail("name", body.name === undefined ? "REQUIRED" : "INVALID_TYPE", "Tên vai trò phải là chuỗi."));
  if (body.description != null && typeof body.description !== "string") typeErr.push(detail("description", "INVALID_TYPE", "description phải là chuỗi."));
  if (typeErr.length) return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", typeErr);

  const bad = await checkPermissionList(perms);
  const doc = new Role({ code: body.code, name: body.name, description: body.description ?? null, permissions: [] });
  await doc.validate(); // ném ValidationError -> error handler -> 400 VALIDATION_ERROR
  if (bad) return fail(res, bad.status, bad.code, "Danh sách quyền không hợp lệ.", bad.details);

  const missing = missingPermissions(perms, req.permissions);
  if (missing.length)
    return fail(res, 403, "PRIVILEGE_ESCALATION", `Không thể cấp quyền bạn không có: ${missing.join(", ")}.`);
  if (await Role.exists({ code: body.code })) return fail(res, 409, "ROLE_CODE_EXISTS", "Mã vai trò đã tồn tại.");

  doc.permissions = [...new Set(perms)];
  await doc.save();
  res.status(201).location(`${req.baseUrl}/${doc._id}`).json(roleView(doc, 0));
});

// R3
router.get("/:roleId", requirePermission("roles:read"), loadRole, async (req, res) => {
  res.json(roleView(req.role, await countUsers(req.role._id)));
});

// R4
router.patch("/:roleId", requirePermission("roles:update"), loadRole, async (req, res) => {
  const body = req.body || {};
  const details = notAllowedFields(body, ["name", "description"]);
  if ("name" in body && typeof body.name !== "string") details.push(detail("name", "INVALID_TYPE", "name phải là chuỗi."));
  if ("description" in body && body.description !== null && typeof body.description !== "string")
    details.push(detail("description", "INVALID_TYPE", "description phải là chuỗi hoặc null."));
  if (details.length) return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);
  for (const k of ["name", "description"]) if (k in body) req.role[k] = body[k];
  await req.role.save();
  res.json(roleView(req.role, await countUsers(req.role._id)));
});

// R5
router.delete("/:roleId", requirePermission("roles:delete"), loadRole, async (req, res) => {
  if (req.role.isSystem) return fail(res, 409, "SYSTEM_ROLE_PROTECTED", "Không thể xóa vai trò hệ thống.");
  if ((await countUsers(req.role._id)) > 0) return fail(res, 409, "ROLE_IN_USE", "Vai trò đang được gán cho người dùng.");
  await req.role.deleteOne();
  res.status(204).end();
});

// RP1
router.get("/:roleId/permissions", requirePermission("roles:read"), loadRole, async (req, res) => {
  const items = await Permission.find({ code: { $in: req.role.permissions } }).sort({ resource: 1, code: 1 });
  res.json({
    data: items.map((p) => ({ code: p.code, resource: p.resource, action: p.action, description: p.description })),
    meta: { totalItems: items.length },
  });
});

// RP2
router.put("/:roleId/permissions", requirePermission("roles:update"), loadRole, async (req, res) => {
  const body = req.body || {};
  const extra = notAllowedFields(body, ["permissions"]);
  if (extra.length) return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", extra);
  const bad = await checkPermissionList(body.permissions);
  if (bad) return fail(res, bad.status, bad.code, "Danh sách quyền không hợp lệ.", bad.details);
  if (req.role.isSystem) return fail(res, 409, "SYSTEM_ROLE_PROTECTED", "Không thể đổi bộ quyền của vai trò hệ thống.");

  const next = [...new Set(body.permissions)];
  const cur = req.role.permissions;
  // Chống leo thang trên phần thay đổi: quyền thêm vào và quyền bị bớt đi
  const changed = [...next.filter((p) => !cur.includes(p)), ...cur.filter((p) => !next.includes(p))];
  const missing = missingPermissions(changed, req.permissions);
  if (missing.length)
    return fail(res, 403, "PRIVILEGE_ESCALATION", `Không thể thêm/bớt quyền bạn không có: ${missing.join(", ")}.`);

  req.role.permissions = next;
  await req.role.save();
  res.json(roleView(req.role, await countUsers(req.role._id)));
});

module.exports = router;
