const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const User = require("../models/User");
const { authenticate } = require("../middleware/auth");
const { fail, detail, userView } = require("../utils/http");
const limiter = require("../utils/loginLimiter");

const router = express.Router();
const ACCESS_TTL = Number(process.env.ACCESS_TOKEN_TTL || 3600);
// Hash giả để vẫn chạy bcrypt.compare khi email không tồn tại → thời gian phản hồi như nhau,
// kẻ tấn công không dò được email nào có thật qua thời gian phản hồi.
const DUMMY_HASH = bcrypt.hashSync("dummy-password-for-timing", 10);

router.post("/auth/tokens", async (req, res) => {
  const { grantType, email, password } = req.body || {};
  const details = [];
  if (grantType !== "password") details.push(detail("grantType", "UNSUPPORTED", "grantType phải là 'password'."));
  if (!email) details.push(detail("email", "REQUIRED", "Thiếu email."));
  if (!password) details.push(detail("password", "REQUIRED", "Thiếu mật khẩu."));
  if (details.length) return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);

  const wait = limiter.retryAfter(req.ip, email);
  if (wait > 0) {
    res.set("Retry-After", String(wait));
    return fail(res, 429, "TOO_MANY_ATTEMPTS", `Đăng nhập sai quá nhiều lần. Vui lòng thử lại sau ${wait} giây.`);
  }

  const user = await User.findOne({
    email: String(email).trim().toLowerCase(),
    status: { $ne: "deleted" },
  }).select("+passwordHash");
  const ok = await bcrypt.compare(String(password), user ? user.passwordHash : DUMMY_HASH);
  if (!user || !ok) {
    limiter.recordFailure(req.ip, email);
    return fail(res, 401, "INVALID_CREDENTIALS", "Email hoặc mật khẩu không đúng.");
  }
  limiter.recordSuccess(req.ip, email);
  if (user.status === "locked") return fail(res, 403, "ACCOUNT_LOCKED", "Tài khoản đã bị khóa.");

  user.lastLoginAt = new Date();
  await user.save();

  const accessToken = jwt.sign({ sub: String(user._id) }, process.env.JWT_SECRET, { expiresIn: ACCESS_TTL });
  res.set("Cache-Control", "no-store");
  res.json({ tokenType: "Bearer", accessToken, expiresIn: ACCESS_TTL });
});

router.get("/me", authenticate, (req, res) => {
  res.json({ ...userView(req.user), permissions: [...req.permissions].sort() });
});

module.exports = router;
