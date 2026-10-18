/* BÀI B — VIẾT CODE: Lọc tin và đăng tin nhanh (news.html)
   Viết code theo đặc tả.
   Không sửa news.html, không sửa css; chỉ viết JavaScript trong file này. */

// ---------- ĐÃ CHO SẴN (không sửa) ----------
// Chặn việc gửi form tìm kiếm khi nhấn Enter, để trang không bị tải lại.
document.querySelector("#searchbar form").addEventListener("submit", (e) => e.preventDefault());

// ---------- PHẦN BẠN VIẾT ----------

// F1. Bộ đếm "Đang hiển thị x/y tin" trong #bo-dem.
const oTimKiem = document.querySelector("#o-tim-kiem");
const danhSach = document.querySelector("#list");
const boDem = document.querySelector("#bo-dem");
const khongThay = document.querySelector("#khong-thay");
const oTieuDe = document.querySelector("#tin-tieu-de");
const oNoiDung = document.querySelector("#tin-noi-dung");
const nutDang = document.querySelector("#nut-dang");
const baoLoi = document.querySelector("#bao-loi");

function capNhatBoDem() {
	const tin = danhSach.querySelectorAll("li");
	const soHien = Array.from(tin).filter(muc => !muc.classList.contains("an")).length;
	boDem.textContent = `Đang hiển thị ${soHien}/${tin.length} tin`;
}

// F2 + F3. Lọc tin khi gõ vào #o-tim-kiem (sự kiện keyup) và thông báo #khong-thay.
function locTin() {
	const tuKhoa = oTimKiem.value;
	const tuKhoaThuong = tuKhoa.toLowerCase();
	const tin = danhSach.querySelectorAll("li");
	let soHien = 0;

	for (const muc of tin) {
		const vanBan = `${muc.querySelector("h3").textContent} ${muc.querySelector("p").textContent}`;
		const khop = vanBan.toLowerCase().includes(tuKhoaThuong);
		muc.classList.toggle("an", !khop);
		if (khop) {
			soHien++;
		}
	}

	if (soHien === 0) {
		khongThay.textContent = `Không tìm thấy tin nào cho "${tuKhoa}"`;
		khongThay.classList.remove("an");
	} else {
		khongThay.classList.add("an");
	}
	capNhatBoDem();
}

oTimKiem.addEventListener("keyup", locTin);

// F4. Nút "Read more >>" / "Thu gọn <<" — MỘT trình lắng nghe đặt trên #list.
danhSach.addEventListener("click", (e) => {
	if (!e.target.classList.contains("more") || e.target.tagName !== "BUTTON") {
		return;
	}

	const doan = e.target.parentElement.querySelector("p");
	const dangMo = doan.classList.toggle("day-du");
	e.target.textContent = dangMo ? "Thu gọn <<" : "Read more >>";
});

// F5. Nút #nut-dang: kiểm tra dữ liệu, tạo <li> mới, chèn vào đầu #list.
nutDang.addEventListener("click", () => {
	const tieuDe = oTieuDe.value;
	const noiDung = oNoiDung.value;

	if (tieuDe === "" || noiDung === "") {
		baoLoi.textContent = "Vui lòng nhập đủ tiêu đề và nội dung.";
		return;
	}

	const mucMoi = document.createElement("li");
	const thoiGian = document.createElement("span");
	const tieuDeMoi = document.createElement("h3");
	const noiDungMoi = document.createElement("p");
	const nutMore = document.createElement("button");

	thoiGian.className = "time";
	thoiGian.textContent = homNay();
	tieuDeMoi.textContent = tieuDe;
	noiDungMoi.textContent = noiDung;
	nutMore.type = "button";
	nutMore.className = "more";
	nutMore.textContent = "Read more >>";

	mucMoi.append(thoiGian, tieuDeMoi, noiDungMoi, nutMore);
	danhSach.prepend(mucMoi);
	oTieuDe.value = "";
	oNoiDung.value = "";
	baoLoi.textContent = "";
	locTin();
});

locTin();
