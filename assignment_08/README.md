# IT4409 – Ex3. Fullstack RBAC

Hệ thống quản lý người dùng phân quyền theo vai trò (RBAC): Backend Node.js/Express + MongoDB,
Frontend React (CDN) + Axios. Backend kiểm tra quyền ở mọi endpoint; Frontend chỉ ẩn/hiện chức năng
theo `permissions` của người đang đăng nhập.

## Cấu trúc

```
backend/
  server.js            createApp(), kiểm tra cấu hình, khởi động (async/await)
  seed.js              tạo quyền, vai trò, người dùng mẫu
  seed-users.example.json  mẫu khai báo thành viên nhóm / bạn ngồi cạnh
  middleware/          authenticate, requirePermission, loadUser, loadRole
  models/              User, Role, Permission
  routes/              auth, users, roles, permissions
  utils/http.js        fail(), phân trang, sort, biểu diễn tài nguyên
  utils/rbac.js        chống leo thang đặc quyền, bảo vệ super-admin cuối cùng
  utils/loginLimiter.js  giới hạn đăng nhập sai (429)
  test/run.js          test tự động T01–T24 + ca bổ sung
frontend/index.html    SPA React (CDN)
postman/               Postman collection
```

## Chạy nhanh trên máy (không cần cài MongoDB)

```bash
cd backend
npm install
npm run dev:mem     # MongoDB trong bộ nhớ + seed, API ở http://localhost:3001/api/v1
```

Mở `frontend/index.html` bằng Live Server (cổng 5500). Tài khoản dev: `gv.admin@it4409.test`,
`gv.manager@it4409.test`, `gv.auditor@it4409.test`, `gv.member@it4409.test`, mật khẩu `Teacher@2026`
(chỉ dùng cho dev, dữ liệu mất khi tắt server).

## Chạy với MongoDB thật

1. `cp backend/.env.example backend/.env` rồi điền:
   - `MONGODB_URI`
   - `JWT_SECRET`: chuỗi ngẫu nhiên ≥ 32 ký tự
     (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`). Server từ chối khởi động nếu thiếu hoặc quá ngắn.
   - `SEED_STUDENT_ID`, `SEED_FULL_NAME`, `SEED_ADMIN_PASSWORD`, `SEED_TEACHER_PASSWORD` (bắt buộc, không có giá trị mặc định).
2. `cp backend/seed-users.example.json backend/seed-users.json` và điền **tên, email thật** của thành viên nhóm
   (ít nhất 1 `user-manager`, 1 `auditor`) và các bạn ngồi cạnh (`member`), theo mục "Dữ liệu tối thiểu" của đề.
   File này nằm trong `.gitignore` để không đưa thông tin cá nhân lên GitHub.
3. `npm run seed` (xóa sạch dữ liệu cũ rồi tạo lại; bị chặn khi `NODE_ENV=production` trừ khi đặt `SEED_ALLOW_RESET=yes`).
4. `npm start`.

## Kiểm thử

```bash
cd backend
npm test
```

Test dùng MongoDB trong bộ nhớ (`mongodb-memory-server` tự tải MongoDB lần đầu; nếu mạng chặn, đặt
`MONGOMS_SYSTEM_BINARY=/đường/dẫn/mongod`). Kết quả hiện tại: 56/56 đạt.

## Các điểm bảo mật / nghiệp vụ

| Quy tắc | Cách làm |
|---|---|
| Phân quyền theo permission, không theo tên role | `requirePermission("users:read")`; quyền hiệu lực tính lại mỗi request (thu hồi có hiệu lực ngay) |
| BR-02 chống leo thang đặc quyền | Không gán/gỡ vai trò, không cấp quyền mà mình không có (`403 PRIVILEGE_ESCALATION`) |
| Không tác động lên người "cao hơn" | Sửa/khóa/xóa người có quyền mà mình không có → `403 PRIVILEGE_ESCALATION` (vd. user-manager không khóa được super-admin) |
| BR-03 | Không tự khóa / tự xóa / tự gỡ vai trò (`403 SELF_ACTION_FORBIDDEN`) |
| BR-04 super-admin cuối cùng | Kiểm tra trước khi ghi **và** đếm lại sau khi ghi; nếu hai request đồng thời làm mất super-admin cuối thì hoàn tác (`409 LAST_SUPER_ADMIN`) |
| Đăng nhập sai nhiều lần (mở rộng) | 5 lần sai / 15 phút cho mỗi cặp IP + email → `429 TOO_MANY_ATTEMPTS` kèm `Retry-After` |
| Không lộ email tồn tại | Sai email và sai mật khẩu cùng thông điệp; vẫn chạy `bcrypt.compare` với hash giả khi email không tồn tại để thời gian phản hồi như nhau |
| Mass assignment | Allow-list trường cho từng endpoint (`FIELD_NOT_ALLOWED`) |
| Bí mật | `JWT_SECRET`, mật khẩu seed lấy từ biến môi trường; `.env`, `seed-users.json` không commit |
| CDN | Khóa phiên bản React/Babel/Axios và gắn SRI `integrity` |
| async/await | Không dùng chuỗi `.then()` ở Backend và Frontend |

Giới hạn đã biết: bộ đếm đăng nhập sai lưu trong bộ nhớ tiến trình, đủ cho 1 instance; chạy nhiều instance cần chuyển sang Redis hoặc collection có TTL.

## Deploy (Render)

`render.yaml` cấu hình sẵn service backend. Khi tạo Blueprint, điền `MONGODB_URI` và `CORS_ORIGINS`
(domain của frontend); `JWT_SECRET` do Render tự sinh; `TRUST_PROXY=1` để lấy đúng IP người dùng.
