const Role = require("../models/Role");
const User = require("../models/User");

// Những quyền trong danh sách mà người gọi KHÔNG có (chống leo thang đặc quyền, BR-02)
const missingPermissions = (codes, myPermissions) =>
  [...new Set(codes)].filter((c) => !myPermissions.has(c));

// Quyền hiệu lực của một user đã populate("roles")
const permissionsOf = (user) => (user.roles || []).flatMap((r) => (r && r.permissions) || []);

// Vai trò super-admin (BR-04). Đây là tra cứu DỮ LIỆU theo mã, không phải phân quyền theo tên role.
const SUPER_ADMIN_CODE = "super-admin";
const superAdminRole = () => Role.findOne({ code: SUPER_ADMIN_CODE });

const countActiveSuperAdmins = (saId) => User.countDocuments({ status: "active", roles: saId });

// user có phải super-admin active cuối cùng không (BR-04) — kiểm tra nhanh TRƯỚC khi ghi
async function isLastSuperAdmin(user) {
  const sa = await superAdminRole();
  if (!sa || !user.roles.some((r) => String(r._id || r) === String(sa._id))) return false;
  if (user.status !== "active") return false;
  const others = await User.countDocuments({ _id: { $ne: user._id }, status: "active", roles: sa._id });
  return others === 0;
}

// Gỡ vai trò roleId khỏi user có làm mất super-admin active cuối cùng không
async function isRemovingLastSuperAdmin(user, roleId) {
  const sa = await superAdminRole();
  if (!sa || String(sa._id) !== String(roleId)) return false;
  return isLastSuperAdmin(user);
}

/**
 * Chống race condition cho BR-04: hai request đồng thời cùng qua được bước kiểm tra trước
 * (mỗi bên thấy "vẫn còn 1 super-admin khác") rồi cùng khóa/xóa → hệ thống không còn ai.
 * Cách xử lý không cần transaction (MongoDB standalone không hỗ trợ): ghi thay đổi,
 * ĐẾM LẠI sau khi ghi, nếu không còn super-admin active nào thì hoàn tác và báo 409.
 * Trả về true nếu thay đổi được giữ, false nếu đã hoàn tác.
 */
async function applyKeepingSuperAdmin(apply, revert) {
  const sa = await superAdminRole();
  const before = sa ? await countActiveSuperAdmins(sa._id) : 0;
  await apply();
  if (!sa || before === 0 || (await countActiveSuperAdmins(sa._id)) > 0) return true;
  await revert();
  return false;
}

module.exports = {
  missingPermissions,
  permissionsOf,
  isLastSuperAdmin,
  isRemovingLastSuperAdmin,
  applyKeepingSuperAdmin,
};
