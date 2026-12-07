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

## 2. Mỗi việc trên sheet

```bash
# 1) Lấy main mới nhất
git checkout main
git pull

# 2) Tạo nhánh theo mã việc
git checkout -b feat/P4.07-huy-ve

# 3) Code (dán prompts/TASK_PROMPT.md vào AI), commit nhỏ và thường xuyên
git add .
git commit -m "feat(tickets): huỷ vé trước 24 giờ [P4.07]"

# 4) Trước khi mở PR: cập nhật main và chạy kiểm tra
git pull origin main --rebase
npm run lint && npm run check

# 5) Đẩy nhánh lên
git push -u origin feat/P4.07-huy-ve
```

6. Vào GitHub → nút **Compare & pull request** → tiêu đề `[P4.07] Vé của tôi và huỷ vé` → điền template → chọn nhóm trưởng ở **Reviewers** → Create.
7. Trên sheet: dán link PR vào cột "Link PR / sản phẩm", đổi trạng thái sang **Chờ review**.
8. Khi CI đỏ (dấu ✗): bấm **Details** xem lỗi, sửa trên máy, commit và `git push` lại — PR tự cập nhật.
9. Khi được merge: xoá nhánh trên GitHub (nút **Delete branch**), về máy `git checkout main && git pull`.

## 3. Xử lý sự cố thường gặp

| Tình huống | Cách làm |
| --- | --- |
| `git pull --rebase` báo conflict | Mở file bị đánh dấu, giữ đúng phần code, xoá các dòng `<<<<<<<`, `=======`, `>>>>>>>` → `git add <file>` → `git rebase --continue`. Rối quá: `git rebase --abort` rồi nhờ nhóm trưởng. |
| `push` bị từ chối (rejected) sau khi rebase | `git push --force-with-lease` (chỉ trên nhánh của mình, **không bao giờ** trên `main`). |
| Lỡ commit vào `main` trên máy | `git branch feat/<mã>-ten` → `git reset --hard origin/main` → `git checkout feat/<mã>-ten`. |
| Lỡ commit file `.env` hoặc key | Báo nhóm trưởng ngay để đổi key; xoá file khỏi Git bằng `git rm --cached .env`. |
| Cài thêm package | Không tự cài. Mở Issue nhãn `contract-change`. |

## 4. Dành cho nhóm trưởng (cài một lần)

- **Settings → Collaborators → Add people**: mời 5 thành viên, quyền Write.
- **Settings → Branches → Add branch ruleset** (hoặc *Add classic branch protection rule*) cho `main`:
  bật *Require a pull request before merging* (1 approval), *Require status checks to pass* → chọn `lint-and-check`,
  *Block force pushes*. Repo private cần GitHub Pro (miễn phí qua GitHub Student Developer Pack) mới có luật này.
- **Settings → General → Pull Requests**: chỉ bật *Allow squash merging*, bật *Automatically delete head branches*.
- **Issues → Labels**: tạo nhãn `contract-change`, `bug`, `P1`…`P7`.
