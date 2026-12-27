-- =====================================================================
-- SEMS — trigger canh luật LIÊN BẢNG mà khoá ngoại và CHECK không diễn tả được.
-- Chạy sau schema.sql và procedures.sql: npm run db:procedures (nạp cả hai file).
--
-- Trigger ở đây CHỈ TỪ CHỐI dữ liệu sai, không tự sửa hay tính thêm dữ liệu, nên ứng dụng không phụ thuộc vào chúng để
-- chạy đúng: mọi luật đều đã kiểm tra ở tầng service, trigger là lớp chặn cuối khi có người ghi thẳng vào database.
-- Lỗi theo quy ước 'CODE:Thông điệp' như procedures.sql; src/middlewares/error.js đổi thành phản hồi 4xx.
-- Thao tác dây chuyền của khoá ngoại (ON DELETE CASCADE / SET NULL) không kích hoạt trigger trong MySQL.
-- =====================================================================

DROP TRIGGER IF EXISTS trg_sessions_bi;
DROP TRIGGER IF EXISTS trg_sessions_bu;
DROP TRIGGER IF EXISTS trg_session_speakers_bi;
DROP TRIGGER IF EXISTS trg_order_items_bi;
DROP TRIGGER IF EXISTS trg_tickets_bu;
DROP TRIGGER IF EXISTS trg_checkins_bi;
DROP TRIGGER IF EXISTS trg_videos_bi;
DROP TRIGGER IF EXISTS trg_videos_bu;
DROP TRIGGER IF EXISTS trg_video_chapters_bi;
DROP TRIGGER IF EXISTS trg_qa_sessions_bi;
DROP TRIGGER IF EXISTS trg_feedbacks_bi;
DROP TRIGGER IF EXISTS trg_audit_logs_bu;

-- Phiên phải nằm trọn trong thời gian của sự kiện.
CREATE TRIGGER trg_sessions_bi BEFORE INSERT ON event_sessions FOR EACH ROW
BEGIN
  IF EXISTS (SELECT 1 FROM events WHERE id = NEW.event_id AND (NEW.start_at < start_at OR NEW.end_at > end_at)) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'VALIDATION_ERROR:Phiên phải nằm trong thời gian sự kiện';
  END IF;
END;

CREATE TRIGGER trg_sessions_bu BEFORE UPDATE ON event_sessions FOR EACH ROW
BEGIN
  IF NEW.event_id <> OLD.event_id THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'CONFLICT:Không chuyển phiên sang sự kiện khác được';
  END IF;
  IF (NEW.start_at <> OLD.start_at OR NEW.end_at <> OLD.end_at) AND EXISTS (
    SELECT 1 FROM events WHERE id = NEW.event_id AND (NEW.start_at < start_at OR NEW.end_at > end_at)
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'VALIDATION_ERROR:Phiên phải nằm trong thời gian sự kiện';
  END IF;
END;

-- Diễn giả gắn vào phiên phải thuộc cùng ban tổ chức với sự kiện.
CREATE TRIGGER trg_session_speakers_bi BEFORE INSERT ON session_speakers FOR EACH ROW
BEGIN
  IF EXISTS (
    SELECT 1 FROM event_sessions es
      JOIN events e ON e.id = es.event_id
      JOIN speakers sp ON sp.id = NEW.speaker_id
     WHERE es.id = NEW.session_id AND sp.organizer_id <> e.organizer_id
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'VALIDATION_ERROR:Diễn giả không thuộc ban tổ chức của sự kiện';
  END IF;
END;

-- Dòng đơn chỉ chứa loại vé của chính sự kiện trong đơn.
CREATE TRIGGER trg_order_items_bi BEFORE INSERT ON order_items FOR EACH ROW
BEGIN
  IF EXISTS (
    SELECT 1 FROM orders o JOIN ticket_types tt ON tt.id = NEW.ticket_type_id
     WHERE o.id = NEW.order_id AND tt.event_id <> o.event_id
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'VALIDATION_ERROR:Loại vé không thuộc sự kiện của đơn';
  END IF;
END;

-- Vé đã huỷ không dùng lại được; vé đã check-in không huỷ được; mã QR và chủ vé cố định từ lúc phát hành.
CREATE TRIGGER trg_tickets_bu BEFORE UPDATE ON tickets FOR EACH ROW
BEGIN
  IF NEW.qr_token <> OLD.qr_token OR NEW.user_id <> OLD.user_id THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'CONFLICT:Không đổi được mã QR hoặc chủ của vé đã phát hành';
  END IF;
  IF OLD.status <> 'valid' AND NEW.status = 'valid' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'CONFLICT:Vé đã huỷ không dùng lại được';
  END IF;
  IF OLD.status = 'valid' AND NEW.status <> 'valid' AND EXISTS (SELECT 1 FROM checkins WHERE ticket_id = OLD.id) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'CONFLICT:Vé đã check-in, không thể huỷ';
  END IF;
END;

-- Chỉ check-in vé còn hiệu lực.
CREATE TRIGGER trg_checkins_bi BEFORE INSERT ON checkins FOR EACH ROW
BEGIN
  IF EXISTS (SELECT 1 FROM tickets WHERE id = NEW.ticket_id AND status <> 'valid') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'CONFLICT:Vé đã bị huỷ';
  END IF;
END;

-- Phiên gắn với video phải thuộc cùng sự kiện (session_id có ON DELETE SET NULL nên không dùng khoá ngoại kép được).
CREATE TRIGGER trg_videos_bi BEFORE INSERT ON videos FOR EACH ROW
BEGIN
  IF EXISTS (SELECT 1 FROM event_sessions WHERE id = NEW.session_id AND event_id <> NEW.event_id) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'VALIDATION_ERROR:Phiên không thuộc sự kiện của video';
  END IF;
END;

CREATE TRIGGER trg_videos_bu BEFORE UPDATE ON videos FOR EACH ROW
BEGIN
  IF EXISTS (SELECT 1 FROM event_sessions WHERE id = NEW.session_id AND event_id <> NEW.event_id) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'VALIDATION_ERROR:Phiên không thuộc sự kiện của video';
  END IF;
END;

-- Mốc chương phải nằm trong độ dài video (0 = chưa biết độ dài).
CREATE TRIGGER trg_video_chapters_bi BEFORE INSERT ON video_chapters FOR EACH ROW
BEGIN
  IF EXISTS (
    SELECT 1 FROM videos WHERE id = NEW.video_id AND duration_seconds > 0 AND NEW.start_seconds >= duration_seconds
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'VALIDATION_ERROR:Mốc chương vượt quá độ dài video';
  END IF;
END;

CREATE TRIGGER trg_qa_sessions_bi BEFORE INSERT ON qa_sessions FOR EACH ROW
BEGIN
  IF EXISTS (SELECT 1 FROM event_sessions WHERE id = NEW.session_id AND event_id <> NEW.event_id) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'VALIDATION_ERROR:Phiên trình bày không thuộc sự kiện này';
  END IF;
END;

-- F19: chỉ người đã check-in mới gửi được phản hồi (hạn 7 ngày kiểm tra ở users.service.js).
CREATE TRIGGER trg_feedbacks_bi BEFORE INSERT ON feedbacks FOR EACH ROW
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM checkins c JOIN tickets t ON t.id = c.ticket_id
     WHERE c.event_id = NEW.event_id AND t.user_id = NEW.user_id
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'FORBIDDEN:Chỉ người đã check-in tại sự kiện mới gửi được phản hồi';
  END IF;
END;

-- Nhật ký quản trị chỉ được thêm, không sửa lại.
CREATE TRIGGER trg_audit_logs_bu BEFORE UPDATE ON audit_logs FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'FORBIDDEN:Không sửa được nhật ký quản trị';
END;
