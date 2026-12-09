# Hướng dẫn Git & GitHub cho nhóm SEMS

Đọc phần 1 một lần khi mới vào nhóm. Phần 2 là việc lặp lại cho **mỗi** việc trên sheet.

## 1. Lần đầu (15 phút)

1. Cài [Git](https://git-scm.com/downloads), [Node.js 22 LTS](https://nodejs.org/), MySQL 8 (hoặc dùng chung Aiven).
2. Cấu hình tên hiển thị trên commit (dùng đúng email tài khoản GitHub):

   ```bash
   git config --global user.name "Tên Của Bạn"
   git config --global user.email "email-github@cua-ban.com"
   git config --global pull.rebase true
   ```

3. Mở email (hoặc github.com/notifications) → **Accept invitation** vào repo.
4. Clone và chạy thử theo README mục 1:

   ```bash
   git clone https://github.com/Anhlnh/smart-event-management.git
   cd smart-event-management
   npm install
   cp .env.example .env      # Windows: copy .env.example .env
   ```

   Hỏi nhóm trưởng thông tin DB Aiven và Gemini key để điền `.env`. **Không bao giờ commit file `.env`.**

5. Đăng nhập Git lần đầu khi push: Windows/macOS sẽ hiện cửa sổ đăng nhập GitHub trên trình duyệt. Nếu bị hỏi mật khẩu trên terminal, dùng [GitHub CLI](https://cli.github.com/) chạy `gh auth login` rồi push lại.

## 2. Nhánh của mỗi người

Mỗi người có **một nhánh riêng, dùng suốt đồ án**, nhóm trưởng đã tạo sẵn trên GitHub. Không ai code trên `main`.

| Phần | Người | Nhánh |
| ---- | ----- | ----- |
| P1 | Hoàng Anh (nhóm trưởng) | `p1-hoang-anh` |
| P2 | Vân Anh | `p2-van-anh` |
| P3 | Phúc | `p3-phuc` |
| P4 | Sơn | `p4-son` |
| P5 | Tài | `p5-tai` |
| P6 | Thái Bình | `p6-thai-binh` |

Lần đầu (sau khi clone):

```bash
git config --global pull.rebase false   # git pull luôn dùng merge
git fetch origin
git switch p3-phuc                       # thay bằng nhánh của bạn
```

## 3. Mỗi việc trên sheet

Mỗi việc (mã P3.04, P4.07…) là **một Pull Request** từ nhánh của bạn vào `main`.

```bash
# 1) Đứng trên nhánh của mình, lấy main mới nhất về
git switch p3-phuc
git pull origin main

# 2) Code (dán docs/prompts/TASK_PROMPT.md vào AI), commit nhỏ và thường xuyên
git add .
git commit -m "feat(events): trang chi tiết sự kiện [P3.04]"

# 3) Trước khi mở PR: lấy main lần nữa và chạy kiểm tra
git pull origin main
npm run lint && npm run check

# 4) Đẩy nhánh lên
git push
```

5. Vào GitHub → **Pull requests** → **New pull request** → base `main`, compare `p3-phuc` → tiêu đề `[P3.04] Chi tiết sự kiện` → điền template → Create. Nhóm trưởng được tự gán duyệt (CODEOWNERS).
6. Trên sheet: dán link PR vào cột "Link PR / sản phẩm", đổi trạng thái sang **Chờ review**.
7. Khi CI đỏ (dấu ✗) hoặc nhóm trưởng góp ý: sửa trên máy, commit và `git push` lại — PR tự cập nhật. Luật merge xem mục 5.
8. **Mỗi lúc chỉ một PR mở.** Trong lúc chờ duyệt chỉ sửa theo góp ý; việc mới thì chờ PR được merge (mọi commit đẩy lên nhánh đều chui vào PR đang mở).
9. Khi PR được merge: chạy `git pull origin main` trên nhánh của mình rồi mới làm việc tiếp theo. Không xoá nhánh.

## 4. Xử lý sự cố thường gặp

| Tình huống                                  | Cách làm                                                                                                                                                                               |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `git pull origin main` báo conflict | Mở file bị đánh dấu, giữ đúng phần code, xoá các dòng `<<<<<<<`, `=======`, `>>>>>>>` → `git add <file>` → `git commit`. Rối quá: `git merge --abort` rồi nhờ nhóm trưởng. |
| `push` bị từ chối (rejected) | Trên GitHub có commit mới hơn (ví dụ bấm **Update branch**): chạy `git pull origin p3-phuc` (tên nhánh của bạn) rồi `git push` lại. Không force push. |
| Lỡ commit vào `main` trên máy | `git switch p3-phuc` → `git merge main` (đưa commit sang nhánh mình) → `git switch main` → `git reset --hard origin/main` → `git switch p3-phuc`. |
| Lỡ commit file `.env` hoặc key              | Báo nhóm trưởng ngay để đổi key; xoá file khỏi Git bằng `git rm --cached .env`.                                                                                                        |
| Cài thêm package                            | Không tự cài. Mở Issue nhãn `contract-change`.                                                                                                                                         |

## 5. Luật đang bật trên GitHub (nhánh `main`)

| Luật                                                   | Nghĩa là                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Không push thẳng, không force push, không xoá `main`   | Mọi thay đổi phải đi qua Pull Request. `git push origin main` sẽ bị từ chối.                                                                                                                                                                                                                                 |
| Cần 1 lượt duyệt của Code Owner (`.github/CODEOWNERS`) | Nhóm trưởng phải bấm Approve thì mới merge được. Có commit mới sau khi duyệt thì phải duyệt lại.                                                                                                                                                                                                             |
| Phải giải quyết hết bình luận review                   | Bấm **Resolve conversation** sau khi sửa xong góp ý.                                                                                                                                                                                                                                                         |
| CI phải xanh: `lint-and-check` và `pr-format`          | `lint-and-check` chạy `npm run lint` + `npm run check`. `pr-format` kiểm tra tên nhánh (nhánh cá nhân `p3-phuc`…, hoặc `chore/...`, `docs/...` của nhóm trưởng) và tiêu đề PR (`[P3.04] Tên việc`, `[chore] ...`, `[docs] ...`). Sai tiêu đề thì sửa tiêu đề PR trên GitHub. |
| Nhánh phải cập nhật với `main` trước khi merge         | Bấm nút **Update branch** trên PR, hoặc trên máy chạy `git pull origin main` rồi `git push`.                                                                                                                                                                                     |
| Chỉ squash merge, nhánh không bị xoá sau khi merge | Mỗi PR thành đúng 1 commit trên `main`, lấy tiêu đề PR làm thông điệp. Nhánh cá nhân giữ lại; nhớ `git pull origin main` sau mỗi lần merge.                                                                                                                                                                                                                                       |

Issue: bấm **New issue** và chọn mẫu **Báo lỗi** hoặc **Đổi hợp đồng (schema, API, package)**. Không mở Issue trống;
nhận việc thì dùng Google Sheet.

## 6. Dành cho nhóm trưởng

- Mời thành viên: **Settings → Collaborators → Add people**, quyền **Write** (không cấp Admin để luật không bị bỏ qua).
- Nhãn có sẵn: `bug`, `contract-change`, `P1`…`P7`. Gắn nhãn phần vào Issue để lọc theo người phụ trách.
- Duyệt PR: đọc theo `docs/REVIEW_CHECKLIST.md`, xem tab **Checks** xanh rồi mới **Squash and merge**. Sau khi merge,
  đổi trạng thái việc trên sheet sang **Hoàn thành**. **Không bấm Delete branch** – nhánh cá nhân dùng tiếp cho việc sau
  (repo đã tắt *Automatically delete head branches*).
- Chủ repo vẫn được bỏ qua luật khi khẩn cấp (bypass) — chỉ dùng khi sửa lỗi chặn demo và ghi rõ lý do trong PR.
