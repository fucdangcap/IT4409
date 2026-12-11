require("dotenv").config();
const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const { fail, detail } = require("./utils/http");

// Kiểm tra cấu hình bắt buộc trước khi khởi động (thiếu/yếu thì dừng ngay, không chạy "nửa vời")
function checkConfig(env = process.env) {
  const problems = [];
  if (!env.MONGODB_URI) problems.push("Thiếu MONGODB_URI.");
  if (!env.JWT_SECRET) problems.push("Thiếu JWT_SECRET.");
  else if (env.JWT_SECRET.length < 32 || /^<.*>$/.test(env.JWT_SECRET))
    problems.push("JWT_SECRET quá ngắn hoặc vẫn là giá trị mẫu (cần chuỗi ngẫu nhiên ≥ 32 ký tự).");
  return problems;
}

function createApp() {
  const app = express();
  // Sau reverse proxy (Render...) cần tin X-Forwarded-For để req.ip là IP thật (dùng cho giới hạn đăng nhập sai)
  if (process.env.TRUST_PROXY) app.set("trust proxy", Number(process.env.TRUST_PROXY) || 1);

  // CORS: chỉ cho phép origin trong danh sách trắng
  const allowed = (process.env.CORS_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  app.use(
    cors({
      origin: (origin, cb) => cb(null, !origin || allowed.includes(origin)),
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
      allowedHeaders: ["Authorization", "Content-Type"],
      exposedHeaders: ["Location"],
    })
  );
  app.use(express.json({ limit: "100kb" }));

  app.get("/health", (req, res) => res.json({ status: "ok" }));
  app.use("/api/v1", require("./routes/auth"));
  app.use("/api/v1/users", require("./routes/users"));
  app.use("/api/v1/roles", require("./routes/roles"));
  app.use("/api/v1/permissions", require("./routes/permissions"));

  app.use((req, res) => fail(res, 404, "ENDPOINT_NOT_FOUND", `Không có endpoint ${req.method} ${req.path}.`));

  // Error handler chung
  app.use((err, req, res, next) => {
    if (err.type === "entity.parse.failed") return fail(res, 400, "MALFORMED_JSON", "Body không phải JSON hợp lệ.");
    if (err.type === "entity.too.large") return fail(res, 400, "VALIDATION_ERROR", "Body quá lớn.");
    if (err.name === "ValidationError") {
      const details = Object.values(err.errors).map((e) =>
        detail(e.path, e.kind === "required" ? "REQUIRED" : "INVALID_VALUE", e.message)
      );
      return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);
    }
    if (err.code === 11000) {
      const key = Object.keys(err.keyPattern || {})[0];
      if (key === "email") return fail(res, 409, "EMAIL_ALREADY_EXISTS", "Email đã được sử dụng.");
      if (key === "code") return fail(res, 409, "ROLE_CODE_EXISTS", "Mã vai trò đã tồn tại.");
      return fail(res, 409, "CONFLICT", "Dữ liệu bị trùng.");
    }
    console.error(err); // chi tiết chỉ ghi log phía server
    fail(res, 500, "INTERNAL_ERROR", "Đã có lỗi phía server. Vui lòng thử lại sau.");
  });
  return app;
}

module.exports = { createApp, checkConfig };

// Đề bài bắt buộc async/await, không dùng chuỗi .then()
async function main() {
  const problems = checkConfig();
  if (problems.length) {
    problems.forEach((p) => console.error("Config error:", p));
    process.exit(1);
  }
  const PORT = Number(process.env.PORT || 3001);
  try {
    await mongoose.connect(process.env.MONGODB_URI);
    console.log("Connected to MongoDB");
  } catch (err) {
    console.error("MongoDB Error:", err.message);
    process.exit(1);
  }
  createApp().listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));
}

if (require.main === module) main();
