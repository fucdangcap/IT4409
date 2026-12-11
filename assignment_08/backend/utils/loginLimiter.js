// Giới hạn số lần đăng nhập sai (mở rộng của đề bài → 429 TOO_MANY_ATTEMPTS).
// Đếm theo cặp (IP, email) trong bộ nhớ tiến trình: đủ cho 1 instance (Render free).
// Chạy nhiều instance thì cần chuyển sang kho dùng chung (Redis, MongoDB TTL collection).
const MAX_FAILURES = Number(process.env.LOGIN_MAX_FAILURES || 5);
const WINDOW_MS = Number(process.env.LOGIN_WINDOW_SECONDS || 900) * 1000;

const failures = new Map(); // key -> { count, resetAt }

const keyOf = (ip, email) => `${ip}|${String(email || "").trim().toLowerCase()}`;

function entry(key, now = Date.now()) {
  const e = failures.get(key);
  if (e && e.resetAt <= now) {
    failures.delete(key);
    return null;
  }
  return e || null;
}

// Số giây phải chờ nếu đang bị chặn, ngược lại 0
function retryAfter(ip, email) {
  const e = entry(keyOf(ip, email));
  return e && e.count >= MAX_FAILURES ? Math.ceil((e.resetAt - Date.now()) / 1000) : 0;
}

function recordFailure(ip, email) {
  const key = keyOf(ip, email);
  const now = Date.now();
  const e = entry(key, now) || { count: 0, resetAt: now + WINDOW_MS };
  e.count += 1;
  failures.set(key, e);
}

const recordSuccess = (ip, email) => failures.delete(keyOf(ip, email));

// Dọn các mục đã hết hạn để Map không phình mãi
setInterval(() => {
  const now = Date.now();
  for (const [k, e] of failures) if (e.resetAt <= now) failures.delete(k);
}, 60_000).unref();

module.exports = { retryAfter, recordFailure, recordSuccess, MAX_FAILURES };
