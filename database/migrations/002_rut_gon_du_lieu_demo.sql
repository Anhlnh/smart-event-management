-- Rút gọn sự kiện Đoàn - Hội và thêm sự kiện mẫu sắp tới trên database ĐÃ CÓ dữ liệu (web đang deploy).
-- db:init chạy file này mỗi lần build. Chỉ có tác dụng khi còn sự kiện cũ trong danh sách bên dưới; từ lần sau không đổi gì,
-- nên sự kiện do nhóm tự tạo, sửa hoặc xoá về sau được giữ nguyên.
-- XOÁ VĨNH VIỄN 62 sự kiện cũ của Đoàn - Hội cùng vé, check-in, phản hồi, album ảnh của chúng. Bản đủ còn ở
-- scripts/evaluation/datasets/seed_eval.sql. Tệp ảnh trên Cloudinary không bị xoá.
SET NAMES utf8mb4;

-- Aiven bật sql_require_primary_key: bảng tạm cũng phải có khoá chính.
DROP TEMPORARY TABLE IF EXISTS su_kien_bo;
CREATE TEMPORARY TABLE su_kien_bo (id BIGINT UNSIGNED NOT NULL PRIMARY KEY, slug VARCHAR(220) NOT NULL)
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Xoá và thêm trong một transaction: có câu nào lỗi thì dữ liệu còn nguyên và lần deploy sau chạy lại từ đầu.
START TRANSACTION;
INSERT INTO su_kien_bo (id, slug)
SELECT e.id, e.slug FROM events e JOIN organizer_profiles o ON o.id = e.organizer_id
 WHERE o.slug = 'doan-hoi-khmt-uit' AND e.slug IN (
  'le-tot-nghiep-va-trao-bang-tien-si-thac-si-cu-nhan-khoa-khoa-hoc-may-tinh-2022',
  'dai-hoi-dai-bieu-doan-tncs-ho-chi-minh-khoa-khoa-hoc-may-tinh-lan-thu-iv-nhiem-ky-2022-2024',
  'mua-he-xanh-2022-doi-hinh-thuong-truc-phuong-truong-thanh',
  'gap-mat-ban-chu-nhiem-khoa-va-tan-sinh-vien-khoa-khoa-hoc-may-tinh-2022',
  'gian-hang-kahomati-ngay-hoi-chao-don-tan-sinh-vien-sawadee-uit-2022',
  'hoi-trai-khoa-khoa-hoc-may-tinh-cs2-2022-connecting-our-hearts',
  'trainee-program-2022-season-2',
  'le-ky-niem-ngay-nha-giao-viet-nam-va-tuyen-duong-thanh-nien-tien-tien-sinh-vien-5-tot-khoa-khmt-2022',
  'chien-dich-414-khoanh-khac-xanh',
  'cs-alumni-day-2022-ngay-gap-mat-va-giao-luu-cung-cuu-sinh-vien',
  'uit-ai-challenge-2022',
  'xuan-tinh-nguyen-2023-doi-hinh-vi-dan-em',
  'acoustic-show-xuan-tinh-nguyen-2023',
  'cs-league-2023-giai-bong-da-khoa-khoa-hoc-may-tinh',
  'seminar-thuc-hien-de-tai-nghien-cuu-khoa-hoc-sinh-vien',
  'tap-huan-can-bo-doan-hoi-khoa-khoa-hoc-may-tinh-2023',
  'wecode-challenge-2023',
  'seminar-ap-dung-ai-vao-cac-san-pham-doanh-nghiep-tu-ly-thuyet-toi-thuc-tien',
  'dai-hoi-dai-bieu-hoi-sinh-vien-viet-nam-khoa-khoa-hoc-may-tinh-lan-thu-vi-nhiem-ky-2023-2025',
  'hoat-dong-ve-nguon-2023-chao-mung-48-nam-ngay-giai-phong-mien-nam',
  'hoi-nghi-sinh-vien-khoa-khoa-hoc-may-tinh-2023',
  'seminar-trai-nghiem-hoc-sau-dai-hoc-tai-chau-au-co-hoi-va-thach-thuc',
  'mua-he-xanh-2023-doi-hinh-thuong-truc-phuong-hiep-phu',
  'seminar-cs-career-path-dinh-huong-nghe-nghiep-nganh-khoa-hoc-may-tinh',
  'hoi-trai-khoa-khoa-hoc-may-tinh-cs2-2023-connecting-our-hearts',
  'trainee-program-2023',
  'seminar-sinh-vien-voi-luat-lao-dong-hieu-dung-lam-dung',
  'cs-alumni-day-2023-ngay-gap-mat-va-giao-luu-cung-cuu-sinh-vien',
  'chien-dich-428-ky-uc-quan-su',
  'acoustic-show-dong-2023',
  'xuan-tinh-nguyen-2024-doi-hinh-vi-dan-em',
  'cs-league-2024-giai-bong-da-khoa-khoa-hoc-may-tinh',
  'wecode-challenge-2024',
  'dai-hoi-dai-bieu-doan-tncs-ho-chi-minh-khoa-khoa-hoc-may-tinh-lan-thu-v-nhiem-ky-2024-2027',
  'mua-he-xanh-2024-doi-hinh-thuong-truc-phuong-an-phu',
  'gian-hang-khoa-khoa-hoc-may-tinh-ngay-hoi-tan-sinh-vien-oseyo-uit-2024',
  'hoi-trai-truyen-thong-khoa-khoa-hoc-may-tinh-cs2-2024-vuon-buom',
  'seminar-role-of-ai',
  'tuan-le-suc-khoe-tinh-than-chao-don-ngay-suc-khoe-tinh-than-10-10-2024',
  'trainee-program-2024-su-thuc-tinh-cua-ca-voi',
  'le-tuyen-duong-thanh-nien-tien-tien-lam-theo-loi-bac-va-sinh-vien-5-tot-nam-hoc-2023-2024',
  'xuan-tinh-nguyen-2025-xuan-cong-nghe-x-vi-dan-em',
  'thien-nguyen-ky-phuc-2025',
  'cs-league-2025-giai-bong-da-khoa-khoa-hoc-may-tinh',
  'hoi-nghi-sinh-vien-khoa-khoa-hoc-may-tinh-2025',
  'talkshow-tri-tue-nhan-tao-va-cong-nghe-ham-mu-trong-tuong-lai',
  'dai-hoi-dai-bieu-hoi-sinh-vien-viet-nam-khoa-khoa-hoc-may-tinh-lan-thu-vii-nhiem-ky-2025-2028',
  'wecode-challenge-2025',
  'mua-he-xanh-2025-doi-hinh-thuong-truc-tan-nhut',
  'gian-hang-khoa-khoa-hoc-may-tinh-ngay-hoi-xin-chao-uit-2025',
  'hoi-trai-truyen-thong-khoa-khoa-hoc-may-tinh-cs2-2025-vang',
  'hoi-nghi-dai-bieu-doan-tncs-ho-chi-minh-khoa-khoa-hoc-may-tinh-lan-thu-v-nhiem-ky-2025-2027',
  'trainee-program-2025',
  'thi-thu-toeic-2025-cs-x-weset',
  'hoat-dong-tinh-nguyen-ve-nguon-2025-tri-an-cac-anh-hung-liet-si',
  'xuan-tinh-nguyen-2026-doi-hinh-vi-dan-em',
  'le-tuyen-duong-sinh-vien-5-tot-thanh-nien-tien-tien-lam-theo-loi-bac-nam-hoc-2024-2025',
  'hoi-nghi-sinh-vien-khoa-khoa-hoc-may-tinh-2026',
  'gap-mat-tan-sinh-vien-khoa-khoa-hoc-may-tinh-2026-nganh-khmt-va-nganh-tri-tue-nhan-tao',
  'gian-hang-lien-chi-hoi-khmt-lien-hoan-lien-chi-hoi-clb-doi-nhom-2026',
  'thi-thu-toeic-2026-cs-x-sv5t-uit-x-pmp-english',
  'hoat-dong-tinh-nguyen-ve-nguon-2026-tri-an-cac-anh-hung-liet-si');
SET @con_du_lieu_cu = (SELECT COUNT(*) FROM su_kien_bo);

DELETE c FROM checkins c JOIN su_kien_bo b ON b.id = c.event_id;
DELETE t FROM tickets t JOIN su_kien_bo b ON b.id = t.event_id;
DELETE p FROM payments p JOIN orders o ON o.id = p.order_id JOIN su_kien_bo b ON b.id = o.event_id;
DELETE o FROM orders o JOIN su_kien_bo b ON b.id = o.event_id;
DELETE n FROM notifications n JOIN su_kien_bo b ON n.link = CONCAT('/events/', b.slug);
DELETE e FROM events e JOIN su_kien_bo b ON b.id = e.id;
DROP TEMPORARY TABLE su_kien_bo;

-- Tên gọn hơn: bỏ hậu tố "(giả lập)" ở địa điểm và ban tổ chức, ghi chú đó chuyển vào phần giới thiệu.
UPDATE venues SET name = REPLACE(name, ' (giả lập)', '') WHERE @con_du_lieu_cu > 0;
UPDATE organizer_profiles
   SET description = CONCAT(description, ' Đơn vị giả định, dùng để minh hoạ.'), name = REPLACE(name, ' (giả lập)', '')
 WHERE @con_du_lieu_cu > 0 AND name LIKE '% (giả lập)';
UPDATE events
   SET description = REPLACE(description, 'Ngày giờ lấy theo các bài đăng trên fanpage, có thể lệch so với thực tế vài giờ hoặc vài ngày.', 'Ngày giờ ước lượng theo bài đăng.')
 WHERE @con_du_lieu_cu > 0;
UPDATE events SET title = 'Ngày hội việc làm IT 2027' WHERE @con_du_lieu_cu > 0 AND title = 'Ngày hội việc làm IT 2026';
UPDATE events SET title = 'Cuộc thi ý tưởng xanh 2027' WHERE @con_du_lieu_cu > 0 AND title = 'Cuộc thi ý tưởng xanh 2026';
DELETE v FROM venues v LEFT JOIN events e ON e.venue_id = v.id
 WHERE @con_du_lieu_cu > 0 AND e.id IS NULL
   AND v.name IN ('Địa bàn phường Trường Thạnh', 'Địa bàn phường Hiệp Phú', 'Địa bàn phường An Phú', 'Phòng B7.08, Toà nhà B – UIT');

-- 10 sự kiện mẫu 01 – 05/2027 (cùng nội dung với cuối database/seed.sql, không kèm vé đã đăng ký).
INSERT INTO events (organizer_id, category_id, venue_id, title, slug, summary, description, mode, online_url, start_at, end_at, status, is_featured, published_at)
SELECT o.id, c.id, (SELECT MIN(id) FROM venues WHERE name = 'Phòng hội thảo B2.14'), 'Workshop: Fine-tune mô hình ngôn ngữ nhỏ trên Google Colab', 'workshop-fine-tune-mo-hinh-ngon-ngu-nho-tren-google-colab', 'Tinh chỉnh một mô hình ngôn ngữ nhỏ bằng LoRA trong ba tiếng, chỉ cần tài khoản Colab.', 'Người tham gia chuẩn bị tập dữ liệu hỏi đáp tiếng Việt, tinh chỉnh mô hình bằng LoRA rồi so sánh câu trả lời trước và sau khi huấn luyện. Phù hợp với bạn đã biết Python và từng dùng thư viện Transformers. Nhớ mang laptop. Lịch, địa điểm và khách mời là dữ liệu mẫu để demo.', 'hybrid', 'https://meet.example.com/sems-201', '2027-01-23 08:30:00', '2027-01-23 11:30:00', 'published', 1, NOW()
  FROM organizer_profiles o JOIN categories c ON c.slug = 'cong-nghe'
 WHERE @con_du_lieu_cu > 0 AND o.slug = 'clb-tri-tue-nhan-tao' AND NOT EXISTS (SELECT 1 FROM events x WHERE x.slug = 'workshop-fine-tune-mo-hinh-ngon-ngu-nho-tren-google-colab');
SET @ev = IF(ROW_COUNT() > 0, LAST_INSERT_ID(), NULL);
INSERT INTO event_sessions (event_id, title, start_at, end_at, room, sort_order) SELECT @ev, 'LoRA hoạt động thế nào', '2027-01-23 08:30:00', '2027-01-23 09:30:00', 'B2.14', 1 FROM DUAL WHERE @ev IS NOT NULL;
SET @ss = LAST_INSERT_ID();
INSERT INTO session_speakers (session_id, speaker_id) SELECT @ss, s.id FROM speakers s JOIN organizer_profiles o ON o.id = s.organizer_id WHERE @ev IS NOT NULL AND o.slug = 'clb-tri-tue-nhan-tao' AND s.full_name IN ('ThS. Lê Phương Thảo');
INSERT INTO event_sessions (event_id, title, start_at, end_at, room, sort_order) SELECT @ev, 'Thực hành trên Colab', '2027-01-23 09:30:00', '2027-01-23 11:00:00', 'B2.14', 2 FROM DUAL WHERE @ev IS NOT NULL;
SET @ss = LAST_INSERT_ID();
INSERT INTO session_speakers (session_id, speaker_id) SELECT @ss, s.id FROM speakers s JOIN organizer_profiles o ON o.id = s.organizer_id WHERE @ev IS NOT NULL AND o.slug = 'clb-tri-tue-nhan-tao' AND s.full_name IN ('ThS. Lê Phương Thảo', 'Võ Minh Khoa');
INSERT INTO event_sessions (event_id, title, start_at, end_at, room, sort_order) SELECT @ev, 'Hỏi đáp', '2027-01-23 11:00:00', '2027-01-23 11:30:00', 'B2.14', 3 FROM DUAL WHERE @ev IS NOT NULL;
SET @ss = LAST_INSERT_ID();
INSERT INTO session_speakers (session_id, speaker_id) SELECT @ss, s.id FROM speakers s JOIN organizer_profiles o ON o.id = s.organizer_id WHERE @ev IS NOT NULL AND o.slug = 'clb-tri-tue-nhan-tao' AND s.full_name IN ('ThS. Lê Phương Thảo');
INSERT INTO ticket_types (event_id, name, price, quantity, sold, max_per_user) SELECT @ev, 'Vé tại phòng', 0, 60, 0, 1 FROM DUAL WHERE @ev IS NOT NULL;
INSERT INTO ticket_types (event_id, name, price, quantity, sold, max_per_user) SELECT @ev, 'Vé trực tuyến', 0, 150, 0, 1 FROM DUAL WHERE @ev IS NOT NULL;
INSERT INTO events (organizer_id, category_id, venue_id, title, slug, summary, description, mode, online_url, start_at, end_at, status, is_featured, published_at)
SELECT o.id, c.id, NULL, 'Seminar: Đọc và viết bài báo khoa học từ con số 0', 'seminar-doc-va-viet-bai-bao-khoa-hoc-tu-con-so-0', 'Cách chọn bài, đọc nhanh, ghi chú và viết bản nháp đầu tiên.', 'Buổi trực tuyến dành cho sinh viên bắt đầu làm nghiên cứu: đọc một bài báo theo ba lượt, lập bảng so sánh các công trình liên quan, dựng dàn ý và tránh lỗi trích dẫn thường gặp. Lịch, địa điểm và khách mời là dữ liệu mẫu để demo.', 'online', 'https://meet.example.com/sems-202', '2027-02-27 19:00:00', '2027-02-27 21:00:00', 'published', 0, NOW()
  FROM organizer_profiles o JOIN categories c ON c.slug = 'hoc-thuat'
 WHERE @con_du_lieu_cu > 0 AND o.slug = 'clb-lap-trinh-sang-tao' AND NOT EXISTS (SELECT 1 FROM events x WHERE x.slug = 'seminar-doc-va-viet-bai-bao-khoa-hoc-tu-con-so-0');
SET @ev = IF(ROW_COUNT() > 0, LAST_INSERT_ID(), NULL);
INSERT INTO event_sessions (event_id, title, start_at, end_at, room, sort_order) SELECT @ev, 'Đọc một bài báo theo ba lượt', '2027-02-27 19:00:00', '2027-02-27 20:00:00', NULL, 1 FROM DUAL WHERE @ev IS NOT NULL;
SET @ss = LAST_INSERT_ID();
INSERT INTO session_speakers (session_id, speaker_id) SELECT @ss, s.id FROM speakers s JOIN organizer_profiles o ON o.id = s.organizer_id WHERE @ev IS NOT NULL AND o.slug = 'clb-lap-trinh-sang-tao' AND s.full_name IN ('Ngô Thu Uyên');
INSERT INTO event_sessions (event_id, title, start_at, end_at, room, sort_order) SELECT @ev, 'Từ ghi chú tới bản nháp', '2027-02-27 20:00:00', '2027-02-27 21:00:00', NULL, 2 FROM DUAL WHERE @ev IS NOT NULL;
SET @ss = LAST_INSERT_ID();
INSERT INTO session_speakers (session_id, speaker_id) SELECT @ss, s.id FROM speakers s JOIN organizer_profiles o ON o.id = s.organizer_id WHERE @ev IS NOT NULL AND o.slug = 'clb-lap-trinh-sang-tao' AND s.full_name IN ('Đặng Ngọc Linh');
INSERT INTO ticket_types (event_id, name, price, quantity, sold, max_per_user) SELECT @ev, 'Vé trực tuyến', 0, 300, 0, 1 FROM DUAL WHERE @ev IS NOT NULL;
INSERT INTO events (organizer_id, category_id, venue_id, title, slug, summary, description, mode, online_url, start_at, end_at, status, is_featured, published_at)
SELECT o.id, c.id, (SELECT MIN(id) FROM venues WHERE name = 'Hội trường A'), 'Đêm nhạc Acoustic: Giai điệu tháng Ba', 'dem-nhac-acoustic-giai-dieu-thang-ba', 'Mười tiết mục mộc do sinh viên biểu diễn, có góc hát theo yêu cầu.', 'Đêm nhạc gây quỹ học bổng của sinh viên các khoa. Khán giả gửi bài hát yêu cầu tại quầy đón tiếp. Vé ủng hộ kèm một ly nước và vòng tay lưu niệm. Lịch, địa điểm và khách mời là dữ liệu mẫu để demo.', 'offline', NULL, '2027-03-06 18:30:00', '2027-03-06 21:00:00', 'published', 1, NOW()
  FROM organizer_profiles o JOIN categories c ON c.slug = 'van-hoa-the-thao'
 WHERE @con_du_lieu_cu > 0 AND o.slug = 'clb-lap-trinh-sang-tao' AND NOT EXISTS (SELECT 1 FROM events x WHERE x.slug = 'dem-nhac-acoustic-giai-dieu-thang-ba');
SET @ev = IF(ROW_COUNT() > 0, LAST_INSERT_ID(), NULL);
INSERT INTO event_sessions (event_id, title, start_at, end_at, room, sort_order) SELECT @ev, 'Đón khách và giao lưu', '2027-03-06 18:30:00', '2027-03-06 19:00:00', 'Sảnh A', 1 FROM DUAL WHERE @ev IS NOT NULL;
INSERT INTO event_sessions (event_id, title, start_at, end_at, room, sort_order) SELECT @ev, 'Biểu diễn', '2027-03-06 19:00:00', '2027-03-06 21:00:00', 'Hội trường A', 2 FROM DUAL WHERE @ev IS NOT NULL;
INSERT INTO ticket_types (event_id, name, price, quantity, sold, max_per_user) SELECT @ev, 'Vé phổ thông', 0, 200, 0, 2 FROM DUAL WHERE @ev IS NOT NULL;
INSERT INTO ticket_types (event_id, name, price, quantity, sold, max_per_user) SELECT @ev, 'Vé ủng hộ', 50000, 80, 0, 4 FROM DUAL WHERE @ev IS NOT NULL;
INSERT INTO events (organizer_id, category_id, venue_id, title, slug, summary, description, mode, online_url, start_at, end_at, status, is_featured, published_at)
SELECT o.id, c.id, (SELECT MIN(id) FROM venues WHERE name = 'Trường Đại học Công nghệ Thông tin – ĐHQG-HCM'), 'CS League 2027 – Giải bóng đá khoa Khoa học Máy tính', 'cs-league-2027-giai-bong-da-khoa-khoa-hoc-may-tinh', 'Giải bóng đá thường niên giữa các lớp, các khoá trong khoa.', 'Các đội đá vòng bảng vào cuối tuần, hai đội đầu mỗi bảng vào vòng loại trực tiếp. Cổ động viên đăng ký vé để nhận lịch thi đấu và thông báo đổi giờ. Lịch, địa điểm và khách mời là dữ liệu mẫu để demo.', 'offline', NULL, '2027-03-13 07:00:00', '2027-04-03 18:00:00', 'published', 1, NOW()
  FROM organizer_profiles o JOIN categories c ON c.slug = 'van-hoa-the-thao'
 WHERE @con_du_lieu_cu > 0 AND o.slug = 'doan-hoi-khmt-uit' AND NOT EXISTS (SELECT 1 FROM events x WHERE x.slug = 'cs-league-2027-giai-bong-da-khoa-khoa-hoc-may-tinh');
SET @ev = IF(ROW_COUNT() > 0, LAST_INSERT_ID(), NULL);
INSERT INTO event_sessions (event_id, title, start_at, end_at, room, sort_order) SELECT @ev, 'Khai mạc và lượt trận mở màn', '2027-03-13 07:00:00', '2027-03-13 11:30:00', 'Sân bóng', 1 FROM DUAL WHERE @ev IS NOT NULL;
INSERT INTO event_sessions (event_id, title, start_at, end_at, room, sort_order) SELECT @ev, 'Chung kết và trao giải', '2027-04-03 15:00:00', '2027-04-03 18:00:00', 'Sân bóng', 2 FROM DUAL WHERE @ev IS NOT NULL;
INSERT INTO ticket_types (event_id, name, price, quantity, sold, max_per_user) SELECT @ev, 'Vé cổ động viên', 0, 400, 0, 2 FROM DUAL WHERE @ev IS NOT NULL;
INSERT INTO events (organizer_id, category_id, venue_id, title, slug, summary, description, mode, online_url, start_at, end_at, status, is_featured, published_at)
SELECT o.id, c.id, (SELECT MIN(id) FROM venues WHERE name = 'Không gian sáng tạo Tầng 3'), 'Demo Day tháng Ba 2027: Sinh viên gọi vốn', 'demo-day-thang-ba-2027-sinh-vien-goi-von', 'Tám nhóm sinh viên trình bày sản phẩm trước nhà đầu tư và cố vấn.', 'Mỗi nhóm có năm phút trình bày và ba phút hỏi đáp. Khán giả bình chọn sản phẩm yêu thích ngay trên điện thoại. Cuối buổi có giờ gặp gỡ giữa các nhóm, cố vấn và nhà đầu tư. Lịch, địa điểm và khách mời là dữ liệu mẫu để demo.', 'offline', NULL, '2027-03-20 13:30:00', '2027-03-20 17:00:00', 'published', 0, NOW()
  FROM organizer_profiles o JOIN categories c ON c.slug = 'khoi-nghiep'
 WHERE @con_du_lieu_cu > 0 AND o.slug = 'nhom-khoi-nghiep-sinh-vien' AND NOT EXISTS (SELECT 1 FROM events x WHERE x.slug = 'demo-day-thang-ba-2027-sinh-vien-goi-von');
SET @ev = IF(ROW_COUNT() > 0, LAST_INSERT_ID(), NULL);
INSERT INTO event_sessions (event_id, title, start_at, end_at, room, sort_order) SELECT @ev, 'Tám nhóm trình bày', '2027-03-20 13:30:00', '2027-03-20 15:45:00', 'Tầng 3', 1 FROM DUAL WHERE @ev IS NOT NULL;
SET @ss = LAST_INSERT_ID();
INSERT INTO session_speakers (session_id, speaker_id) SELECT @ss, s.id FROM speakers s JOIN organizer_profiles o ON o.id = s.organizer_id WHERE @ev IS NOT NULL AND o.slug = 'nhom-khoi-nghiep-sinh-vien' AND s.full_name IN ('Mai Khánh Linh', 'Lý Gia Bảo');
INSERT INTO event_sessions (event_id, title, start_at, end_at, room, sort_order) SELECT @ev, 'Gặp gỡ cố vấn và nhà đầu tư', '2027-03-20 15:45:00', '2027-03-20 17:00:00', 'Tầng 3', 2 FROM DUAL WHERE @ev IS NOT NULL;
SET @ss = LAST_INSERT_ID();
INSERT INTO session_speakers (session_id, speaker_id) SELECT @ss, s.id FROM speakers s JOIN organizer_profiles o ON o.id = s.organizer_id WHERE @ev IS NOT NULL AND o.slug = 'nhom-khoi-nghiep-sinh-vien' AND s.full_name IN ('Lý Gia Bảo');
INSERT INTO ticket_types (event_id, name, price, quantity, sold, max_per_user) SELECT @ev, 'Vé sinh viên', 50000, 80, 0, 2 FROM DUAL WHERE @ev IS NOT NULL;
INSERT INTO ticket_types (event_id, name, price, quantity, sold, max_per_user) SELECT @ev, 'Vé khách mời', 150000, 30, 0, 2 FROM DUAL WHERE @ev IS NOT NULL;
INSERT INTO events (organizer_id, category_id, venue_id, title, slug, summary, description, mode, online_url, start_at, end_at, status, is_featured, published_at)
SELECT o.id, c.id, (SELECT MIN(id) FROM venues WHERE name = 'Trường Đại học Công nghệ Thông tin – ĐHQG-HCM'), 'WeCode Challenge 2027', 'wecode-challenge-2027', 'Cuộc thi lập trình cá nhân cho sinh viên năm nhất, năm hai.', 'Thí sinh giải các bài từ cơ bản đến trung bình trong ba giờ trên hệ thống chấm tự động. Có buổi chữa bài ngay sau khi kết thúc. Lịch, địa điểm và khách mời là dữ liệu mẫu để demo.', 'offline', NULL, '2027-03-27 08:00:00', '2027-03-27 12:00:00', 'published', 0, NOW()
  FROM organizer_profiles o JOIN categories c ON c.slug = 'cong-nghe'
 WHERE @con_du_lieu_cu > 0 AND o.slug = 'doan-hoi-khmt-uit' AND NOT EXISTS (SELECT 1 FROM events x WHERE x.slug = 'wecode-challenge-2027');
SET @ev = IF(ROW_COUNT() > 0, LAST_INSERT_ID(), NULL);
INSERT INTO event_sessions (event_id, title, start_at, end_at, room, sort_order) SELECT @ev, 'Phổ biến quy chế', '2027-03-27 08:00:00', '2027-03-27 08:30:00', 'Phòng máy', 1 FROM DUAL WHERE @ev IS NOT NULL;
INSERT INTO event_sessions (event_id, title, start_at, end_at, room, sort_order) SELECT @ev, 'Thi', '2027-03-27 08:30:00', '2027-03-27 11:30:00', 'Phòng máy', 2 FROM DUAL WHERE @ev IS NOT NULL;
INSERT INTO event_sessions (event_id, title, start_at, end_at, room, sort_order) SELECT @ev, 'Chữa bài', '2027-03-27 11:30:00', '2027-03-27 12:00:00', 'Phòng máy', 3 FROM DUAL WHERE @ev IS NOT NULL;
INSERT INTO ticket_types (event_id, name, price, quantity, sold, max_per_user) SELECT @ev, 'Thí sinh', 0, 150, 0, 1 FROM DUAL WHERE @ev IS NOT NULL;
INSERT INTO events (organizer_id, category_id, venue_id, title, slug, summary, description, mode, online_url, start_at, end_at, status, is_featured, published_at)
SELECT o.id, c.id, (SELECT MIN(id) FROM venues WHERE name = 'Phòng C104, Toà nhà C – UIT'), 'Phỏng vấn thử cùng kỹ sư phần mềm và nhà tuyển dụng', 'phong-van-thu-cung-ky-su-phan-mem-va-nha-tuyen-dung', 'Phỏng vấn thử 1–1 trong 20 phút và nhận góp ý ngay tại chỗ.', 'Mỗi bạn chọn một trong ba bàn: thuật toán, thiết kế hệ thống hoặc phỏng vấn hành vi. Người phỏng vấn chấm theo phiếu và góp ý ngay. Mang theo CV một trang. Lịch, địa điểm và khách mời là dữ liệu mẫu để demo.', 'offline', NULL, '2027-04-03 08:30:00', '2027-04-03 11:30:00', 'published', 0, NOW()
  FROM organizer_profiles o JOIN categories c ON c.slug = 'tuyen-dung-nghe-nghiep'
 WHERE @con_du_lieu_cu > 0 AND o.slug = 'nhom-khoi-nghiep-sinh-vien' AND NOT EXISTS (SELECT 1 FROM events x WHERE x.slug = 'phong-van-thu-cung-ky-su-phan-mem-va-nha-tuyen-dung');
SET @ev = IF(ROW_COUNT() > 0, LAST_INSERT_ID(), NULL);
INSERT INTO event_sessions (event_id, title, start_at, end_at, room, sort_order) SELECT @ev, 'Cách chấm một buổi phỏng vấn', '2027-04-03 08:30:00', '2027-04-03 09:00:00', 'C104', 1 FROM DUAL WHERE @ev IS NOT NULL;
SET @ss = LAST_INSERT_ID();
INSERT INTO session_speakers (session_id, speaker_id) SELECT @ss, s.id FROM speakers s JOIN organizer_profiles o ON o.id = s.organizer_id WHERE @ev IS NOT NULL AND o.slug = 'nhom-khoi-nghiep-sinh-vien' AND s.full_name IN ('Vũ Thanh Tâm');
INSERT INTO event_sessions (event_id, title, start_at, end_at, room, sort_order) SELECT @ev, 'Phỏng vấn thử theo lượt', '2027-04-03 09:00:00', '2027-04-03 11:30:00', 'C104', 2 FROM DUAL WHERE @ev IS NOT NULL;
SET @ss = LAST_INSERT_ID();
INSERT INTO session_speakers (session_id, speaker_id) SELECT @ss, s.id FROM speakers s JOIN organizer_profiles o ON o.id = s.organizer_id WHERE @ev IS NOT NULL AND o.slug = 'nhom-khoi-nghiep-sinh-vien' AND s.full_name IN ('Vũ Thanh Tâm', 'Hồ Thị Ngân');
INSERT INTO ticket_types (event_id, name, price, quantity, sold, max_per_user) SELECT @ev, 'Vé phỏng vấn thử', 0, 45, 0, 1 FROM DUAL WHERE @ev IS NOT NULL;
INSERT INTO ticket_types (event_id, name, price, quantity, sold, max_per_user) SELECT @ev, 'Vé dự khán', 0, 60, 0, 1 FROM DUAL WHERE @ev IS NOT NULL;
INSERT INTO events (organizer_id, category_id, venue_id, title, slug, summary, description, mode, online_url, start_at, end_at, status, is_featured, published_at)
SELECT o.id, c.id, (SELECT MIN(id) FROM venues WHERE name = 'Trường Đại học Công nghệ Thông tin – ĐHQG-HCM'), 'Ngày Chủ nhật xanh 2027 – Trồng cây và làm sạch khuôn viên', 'ngay-chu-nhat-xanh-2027-trong-cay-va-lam-sach-khuon-vien', 'Một buổi sáng trồng cây, phân loại rác và sơn lại ghế đá.', 'Người tham gia chia đội theo khu vực, có dụng cụ và nước uống tại chỗ. Mặc áo Đoàn hoặc áo khoa, mang giày kín mũi. Check-in bằng mã QR để ghi nhận ngày tình nguyện. Lịch, địa điểm và khách mời là dữ liệu mẫu để demo.', 'offline', NULL, '2027-04-11 06:30:00', '2027-04-11 10:30:00', 'published', 0, NOW()
  FROM organizer_profiles o JOIN categories c ON c.slug = 'tinh-nguyen-cong-dong'
 WHERE @con_du_lieu_cu > 0 AND o.slug = 'doan-hoi-khmt-uit' AND NOT EXISTS (SELECT 1 FROM events x WHERE x.slug = 'ngay-chu-nhat-xanh-2027-trong-cay-va-lam-sach-khuon-vien');
SET @ev = IF(ROW_COUNT() > 0, LAST_INSERT_ID(), NULL);
INSERT INTO event_sessions (event_id, title, start_at, end_at, room, sort_order) SELECT @ev, 'Tập trung và chia đội', '2027-04-11 06:30:00', '2027-04-11 07:00:00', 'Sảnh toà A', 1 FROM DUAL WHERE @ev IS NOT NULL;
INSERT INTO event_sessions (event_id, title, start_at, end_at, room, sort_order) SELECT @ev, 'Trồng cây, dọn vệ sinh', '2027-04-11 07:00:00', '2027-04-11 10:30:00', 'Khuôn viên trường', 2 FROM DUAL WHERE @ev IS NOT NULL;
INSERT INTO ticket_types (event_id, name, price, quantity, sold, max_per_user) SELECT @ev, 'Tình nguyện viên', 0, 120, 0, 1 FROM DUAL WHERE @ev IS NOT NULL;
INSERT INTO events (organizer_id, category_id, venue_id, title, slug, summary, description, mode, online_url, start_at, end_at, status, is_featured, published_at)
SELECT o.id, c.id, (SELECT MIN(id) FROM venues WHERE name = 'Trường Đại học Công nghệ Thông tin – ĐHQG-HCM'), 'UCPC 2027 – Cuộc thi lập trình thuật toán UIT', 'ucpc-2027-cuoc-thi-lap-trinh-thuat-toan-uit', 'Kỳ thi năm 2027 của cuộc thi lập trình thuật toán lâu năm tại UIT.', 'Đội ba thành viên cùng giải bộ đề trong năm giờ, bảng xếp hạng cập nhật trực tiếp và đóng băng ở giờ cuối. Khán giả theo dõi bảng điểm tại hội trường. Lịch, địa điểm và khách mời là dữ liệu mẫu để demo.', 'offline', NULL, '2027-04-24 07:30:00', '2027-04-24 17:00:00', 'published', 1, NOW()
  FROM organizer_profiles o JOIN categories c ON c.slug = 'cong-nghe'
 WHERE @con_du_lieu_cu > 0 AND o.slug = 'doan-hoi-khmt-uit' AND NOT EXISTS (SELECT 1 FROM events x WHERE x.slug = 'ucpc-2027-cuoc-thi-lap-trinh-thuat-toan-uit');
SET @ev = IF(ROW_COUNT() > 0, LAST_INSERT_ID(), NULL);
INSERT INTO event_sessions (event_id, title, start_at, end_at, room, sort_order) SELECT @ev, 'Khai mạc', '2027-04-24 07:30:00', '2027-04-24 08:30:00', 'Hội trường E', 1 FROM DUAL WHERE @ev IS NOT NULL;
INSERT INTO event_sessions (event_id, title, start_at, end_at, room, sort_order) SELECT @ev, 'Vòng thi chính', '2027-04-24 08:30:00', '2027-04-24 13:30:00', 'Phòng máy', 2 FROM DUAL WHERE @ev IS NOT NULL;
INSERT INTO event_sessions (event_id, title, start_at, end_at, room, sort_order) SELECT @ev, 'Giải đề và trao giải', '2027-04-24 15:00:00', '2027-04-24 17:00:00', 'Hội trường E', 3 FROM DUAL WHERE @ev IS NOT NULL;
INSERT INTO ticket_types (event_id, name, price, quantity, sold, max_per_user) SELECT @ev, 'Thí sinh', 0, 180, 0, 1 FROM DUAL WHERE @ev IS NOT NULL;
INSERT INTO ticket_types (event_id, name, price, quantity, sold, max_per_user) SELECT @ev, 'Khán giả', 0, 200, 0, 2 FROM DUAL WHERE @ev IS NOT NULL;
INSERT INTO events (organizer_id, category_id, venue_id, title, slug, summary, description, mode, online_url, start_at, end_at, status, is_featured, published_at)
SELECT o.id, c.id, (SELECT MIN(id) FROM venues WHERE name = 'Phòng hội thảo B2.14'), 'Seminar: Đánh giá hệ thống RAG tiếng Việt', 'seminar-danh-gia-he-thong-rag-tieng-viet', 'Đo chất lượng truy hồi và câu trả lời của trợ lý hỏi đáp theo tài liệu.', 'Diễn giả trình bày Recall@k, MRR, nDCG và cách chấm câu trả lời có trích dẫn, rồi phân tích các lỗi thường gặp với tài liệu tiếng Việt. Có bộ dữ liệu nhỏ để thực hành. Lịch, địa điểm và khách mời là dữ liệu mẫu để demo.', 'hybrid', 'https://meet.example.com/sems-210', '2027-05-15 14:00:00', '2027-05-15 16:30:00', 'published', 0, NOW()
  FROM organizer_profiles o JOIN categories c ON c.slug = 'hoc-thuat'
 WHERE @con_du_lieu_cu > 0 AND o.slug = 'clb-tri-tue-nhan-tao' AND NOT EXISTS (SELECT 1 FROM events x WHERE x.slug = 'seminar-danh-gia-he-thong-rag-tieng-viet');
SET @ev = IF(ROW_COUNT() > 0, LAST_INSERT_ID(), NULL);
INSERT INTO event_sessions (event_id, title, start_at, end_at, room, sort_order) SELECT @ev, 'Đo chất lượng truy hồi', '2027-05-15 14:00:00', '2027-05-15 15:15:00', 'B2.14', 1 FROM DUAL WHERE @ev IS NOT NULL;
SET @ss = LAST_INSERT_ID();
INSERT INTO session_speakers (session_id, speaker_id) SELECT @ss, s.id FROM speakers s JOIN organizer_profiles o ON o.id = s.organizer_id WHERE @ev IS NOT NULL AND o.slug = 'clb-tri-tue-nhan-tao' AND s.full_name IN ('TS. Nguyễn Hải Đăng');
INSERT INTO event_sessions (event_id, title, start_at, end_at, room, sort_order) SELECT @ev, 'Chấm câu trả lời có trích dẫn', '2027-05-15 15:15:00', '2027-05-15 16:30:00', 'B2.14', 2 FROM DUAL WHERE @ev IS NOT NULL;
SET @ss = LAST_INSERT_ID();
INSERT INTO session_speakers (session_id, speaker_id) SELECT @ss, s.id FROM speakers s JOIN organizer_profiles o ON o.id = s.organizer_id WHERE @ev IS NOT NULL AND o.slug = 'clb-tri-tue-nhan-tao' AND s.full_name IN ('TS. Nguyễn Hải Đăng', 'ThS. Lê Phương Thảo');
INSERT INTO ticket_types (event_id, name, price, quantity, sold, max_per_user) SELECT @ev, 'Vé tại phòng', 0, 70, 0, 1 FROM DUAL WHERE @ev IS NOT NULL;
INSERT INTO ticket_types (event_id, name, price, quantity, sold, max_per_user) SELECT @ev, 'Vé trực tuyến', 0, 200, 0, 1 FROM DUAL WHERE @ev IS NOT NULL;
COMMIT;
