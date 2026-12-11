// Chạy backend local với MongoDB trong bộ nhớ + dữ liệu seed (không cần cài MongoDB). npm run dev:mem
// Chỉ dùng cho máy cá nhân (DB trong bộ nhớ, mất khi tắt). Không dùng các giá trị này khi deploy.
process.env.JWT_SECRET = process.env.JWT_SECRET || require("crypto").randomBytes(32).toString("hex");
for (const [k, v] of Object.entries({
  SEED_STUDENT_ID: "20220000", SEED_FULL_NAME: "Sinh Viên Dev",
  SEED_ADMIN_PASSWORD: "Admin@2026", SEED_TEACHER_PASSWORD: "Teacher@2026",
})) process.env[k] = process.env[k] || v;
process.env.CORS_ORIGINS = process.env.CORS_ORIGINS || "http://127.0.0.1:5500,http://localhost:5500";
const mongoose = require("mongoose");
const { MongoMemoryServer } = require("mongodb-memory-server");
const { createApp } = require("../server");
const { runSeed } = require("../seed");
async function main() {
  const mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri("it4409_rbac"));
  console.log("seed:", await runSeed());
  createApp().listen(3001, () => console.log("dev API http://localhost:3001/api/v1"));
}
main();
