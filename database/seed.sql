-- Seed TỐI THIỂU để chạy thử khung dự án. P1.01 mở rộng thành seed demo đầy đủ
-- (30 sự kiện, 15 diễn giả, vé, video…). Mật khẩu mọi tài khoản demo: Demo@123
SET NAMES utf8mb4;
SET time_zone = '+07:00';

INSERT INTO categories (id, name, slug, sort_order) VALUES
  (1, 'Công nghệ', 'cong-nghe', 1),
  (2, 'Khởi nghiệp', 'khoi-nghiep', 2),
  (3, 'Kỹ năng', 'ky-nang', 3),
  (4, 'Văn hoá – Thể thao', 'van-hoa-the-thao', 4);

INSERT INTO users (id, full_name, email, password_hash, role) VALUES
  (1, 'Quản trị viên', 'admin@sems.local', '$2b$10$990f13LnD/E8eYZcLtluYuvK/SeZxlcXdh1nLYOCeCLSMOJ8yKBFm', 'admin'),
  (2, 'CLB Trí tuệ nhân tạo', 'organizer@sems.local', '$2b$10$990f13LnD/E8eYZcLtluYuvK/SeZxlcXdh1nLYOCeCLSMOJ8yKBFm', 'organizer'),
  (3, 'Nguyễn Văn Sinh Viên', 'attendee@sems.local', '$2b$10$990f13LnD/E8eYZcLtluYuvK/SeZxlcXdh1nLYOCeCLSMOJ8yKBFm', 'attendee');

INSERT INTO organizer_profiles (id, user_id, name, slug, description, contact_name, contact_email, status, reviewed_by, reviewed_at) VALUES
  (1, 2, 'CLB Trí tuệ nhân tạo (giả lập)', 'clb-tri-tue-nhan-tao', 'Ban tổ chức giả lập dùng cho demo.', 'Trần Thị Điều Phối', 'organizer@sems.local', 'approved', 1, NOW());

INSERT INTO venues (id, name, address, capacity) VALUES
  (1, 'Hội trường A (giả lập)', 'Khu phố 6, phường Linh Trung, TP. Thủ Đức', 300);

INSERT INTO events (id, organizer_id, category_id, venue_id, title, slug, summary, description, mode, start_at, end_at, status, is_featured, published_at) VALUES
  (1, 1, 1, 1, 'Workshop: Xây chatbot với LLM', 'workshop-xay-chatbot-voi-llm',
   'Thực hành dựng chatbot hỏi đáp trong 3 giờ.', 'Sự kiện giả lập phục vụ demo.', 'offline',
   DATE_ADD(CURDATE(), INTERVAL 7 DAY) + INTERVAL 18 HOUR, DATE_ADD(CURDATE(), INTERVAL 7 DAY) + INTERVAL 21 HOUR, 'published', 1, NOW()),
  (2, 1, 2, NULL, 'Talkshow: Khởi nghiệp từ đồ án', 'talkshow-khoi-nghiep-tu-do-an',
   'Chia sẻ của cựu sinh viên đã đưa đồ án ra thị trường.', 'Sự kiện giả lập phục vụ demo.', 'online',
   DATE_ADD(CURDATE(), INTERVAL 10 DAY) + INTERVAL 19 HOUR, DATE_ADD(CURDATE(), INTERVAL 10 DAY) + INTERVAL 21 HOUR, 'published', 0, NOW());

INSERT INTO ticket_types (event_id, name, price, quantity, max_per_user) VALUES
  (1, 'Vé thường', 0, 100, 2),
  (2, 'Vé tham dự', 50000, 200, 5);

INSERT INTO kb_documents (title, content, updated_by) VALUES
  ('Cách đăng ký vé', 'Vào trang chi tiết sự kiện, chọn loại vé và số lượng, bấm Đăng ký. Vé miễn phí được phát hành ngay và gửi qua email.', 1),
  ('Chính sách huỷ vé', 'Có thể huỷ vé trước giờ bắt đầu sự kiện 24 giờ tại mục Vé của tôi. Vé có phí sẽ được đánh dấu chờ hoàn tiền.', 1);
