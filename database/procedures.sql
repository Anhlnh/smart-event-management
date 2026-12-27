-- =====================================================================
-- SEMS — stored procedure cho vé (việc P1.02). Chạy SAU schema.sql:
--   npm run db:procedures
-- File không dùng DELIMITER: npm script gửi cả file một lần (multiple statements),
-- MySQL tự hiểu thân BEGIN … END. MySQL Workbench: mở file và chạy cả file (Ctrl+Shift+Enter).
--
-- Quy ước lỗi (docs/API_CONTRACT.md mục 1): SIGNAL SQLSTATE '45000' với MESSAGE_TEXT
-- 'CODE:Thông điệp'. db.callProc đổi thành AppError(CODE, Thông điệp).
-- Mỗi procedure tự mở transaction, nên gọi bằng db.callProc(name, args) trên pool,
-- KHÔNG gọi bên trong db.tx() (START TRANSACTION trong transaction khác sẽ commit ngầm cái ngoài).
-- =====================================================================

-- Chuỗi trong procedure ghi rõ COLLATE giống các bảng: database tạo theo mặc định của MySQL 8 dùng utf8mb4_0900_ai_ci,
-- không ghi rõ thì so sánh mã vé khi check-in báo "Illegal mix of collations".
DROP PROCEDURE IF EXISTS sp_register_ticket;
DROP PROCEDURE IF EXISTS sp_cancel_ticket;
DROP PROCEDURE IF EXISTS sp_checkin_ticket;

-- ---------------------------------------------------------------------
-- sp_register_ticket(user_id, ticket_type_id, quantity, source)
-- Vé miễn phí: tạo đơn 'paid' và phát hành vé ngay.
-- Vé có phí: chỉ tạo đơn 'pending' giữ chỗ 15 phút, không phát vé (P4.05).
-- Trả về 1 dòng: order_id, order_code, status, total_amount, expires_at, ticket_ids ('1,2,3' hoặc NULL).
-- Chống bán quá số vé: khoá dòng ticket_types bằng SELECT … FOR UPDATE, nên 100 lệnh đồng thời
-- vào loại vé 50 chỗ được xếp hàng và chỉ 50 lệnh đầu thành công.
-- ---------------------------------------------------------------------
CREATE PROCEDURE sp_register_ticket(
  IN p_user_id BIGINT UNSIGNED,
  IN p_ticket_type_id BIGINT UNSIGNED,
  IN p_quantity INT,
  IN p_source VARCHAR(10) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
)
BEGIN
  DECLARE v_event_id BIGINT UNSIGNED;
  DECLARE v_price INT UNSIGNED;
  DECLARE v_quantity INT UNSIGNED;
  DECLARE v_sold INT UNSIGNED;
  DECLARE v_max_per_user INT;
  DECLARE v_sale_start DATETIME;
  DECLARE v_sale_end DATETIME;
  DECLARE v_event_status VARCHAR(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
  DECLARE v_event_start DATETIME;
  DECLARE v_locked TINYINT DEFAULT NULL;
  DECLARE v_owned INT DEFAULT 0;
  DECLARE v_order_id BIGINT UNSIGNED;
  DECLARE v_total INT UNSIGNED;
  DECLARE v_status VARCHAR(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
  DECLARE v_expires DATETIME DEFAULT NULL;
  DECLARE v_first_ticket BIGINT UNSIGNED DEFAULT NULL;
  DECLARE v_i INT DEFAULT 0;

  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    ROLLBACK;
    RESIGNAL;
  END;

  IF p_quantity IS NULL OR p_quantity < 1 OR p_quantity > 5 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'VALIDATION_ERROR:Số lượng vé phải từ 1 đến 5';
  END IF;
  IF p_source IS NULL OR p_source NOT IN ('web', 'agent') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'VALIDATION_ERROR:Nguồn đặt vé không hợp lệ';
  END IF;

  SELECT is_locked INTO v_locked FROM users WHERE id = p_user_id;
  IF v_locked IS NULL THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'NOT_FOUND:Tài khoản không tồn tại';
  END IF;
  IF v_locked = 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'FORBIDDEN:Tài khoản đang bị khoá';
  END IF;

  START TRANSACTION;

  -- Khoá dòng loại vé: các lệnh đặt cùng loại vé phải chờ nhau tới khi COMMIT. Sự kiện chỉ khoá chia sẻ (không ai đổi
  -- giờ hay trạng thái giữa chừng) để các loại vé khác nhau và lệnh huỷ vé không chặn nhau.
  SELECT tt.event_id, tt.price, tt.quantity, tt.sold, tt.max_per_user, tt.sale_start_at, tt.sale_end_at,
         e.status, e.start_at
    INTO v_event_id, v_price, v_quantity, v_sold, v_max_per_user, v_sale_start, v_sale_end,
         v_event_status, v_event_start
    FROM ticket_types tt
    JOIN events e ON e.id = tt.event_id
   WHERE tt.id = p_ticket_type_id
   FOR UPDATE OF tt
   FOR SHARE OF e;

  IF v_event_id IS NULL OR v_event_status <> 'published' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'NOT_FOUND:Loại vé không tồn tại';
  END IF;
  IF v_event_start <= NOW() THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'CONFLICT:Sự kiện đã bắt đầu, không thể đăng ký';
  END IF;
  IF v_sale_start IS NOT NULL AND NOW() < v_sale_start THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'CONFLICT:Chưa mở bán loại vé này';
  END IF;
  IF v_sale_end IS NOT NULL AND NOW() > v_sale_end THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'CONFLICT:Đã hết thời gian bán loại vé này';
  END IF;

  -- Số chỗ người này đang giữ gồm vé còn hiệu lực và đơn giữ chỗ chưa hết hạn.
  SELECT
    (SELECT COUNT(*) FROM tickets t
      WHERE t.user_id = p_user_id AND t.ticket_type_id = p_ticket_type_id AND t.status = 'valid')
    + (SELECT COALESCE(SUM(oi.quantity), 0) FROM order_items oi
         JOIN orders o ON o.id = oi.order_id
        WHERE o.user_id = p_user_id AND oi.ticket_type_id = p_ticket_type_id
          AND o.status = 'pending' AND o.expires_at > NOW())
    INTO v_owned;
  IF v_owned + p_quantity > v_max_per_user THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'CONFLICT:Vượt quá số vé tối đa cho mỗi người';
  END IF;

  IF v_sold + p_quantity > v_quantity THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'CONFLICT:Loại vé đã hết hoặc không đủ số lượng';
  END IF;

  UPDATE ticket_types SET sold = sold + p_quantity WHERE id = p_ticket_type_id;

  SET v_total = v_price * p_quantity;
  IF v_total = 0 THEN
    SET v_status = 'paid';
  ELSE
    SET v_status = 'pending';
    SET v_expires = NOW() + INTERVAL 15 MINUTE;
  END IF;

  -- order_code tạm (duy nhất) rồi đổi thành dạng đẹp SE<yymmdd><id 6 số> sau khi có id.
  INSERT INTO orders (order_code, user_id, event_id, total_amount, status, source, expires_at, paid_at)
  VALUES (CONCAT('TMP', UUID_SHORT()), p_user_id, v_event_id, v_total, v_status, p_source, v_expires,
          IF(v_status = 'paid', NOW(), NULL));
  SET v_order_id = LAST_INSERT_ID();
  UPDATE orders SET order_code = CONCAT('SE', DATE_FORMAT(NOW(), '%y%m%d'), LPAD(v_order_id, 6, '0'))
   WHERE id = v_order_id;

  INSERT INTO order_items (order_id, ticket_type_id, quantity, unit_price)
  VALUES (v_order_id, p_ticket_type_id, p_quantity, v_price);

  IF v_status = 'paid' THEN
    WHILE v_i < p_quantity DO
      -- qr_token: 32 byte ngẫu nhiên dạng hex (64 ký tự), không chứa id hay thông tin người dùng.
      INSERT INTO tickets (order_id, ticket_type_id, event_id, user_id, qr_token)
      VALUES (v_order_id, p_ticket_type_id, v_event_id, p_user_id, LOWER(HEX(RANDOM_BYTES(32))));
      IF v_first_ticket IS NULL THEN
        SET v_first_ticket = LAST_INSERT_ID();
      END IF;
      SET v_i = v_i + 1;
    END WHILE;
  END IF;

  COMMIT;

  SELECT o.id AS order_id, o.order_code, o.status, o.total_amount, o.expires_at,
         (SELECT GROUP_CONCAT(t.id ORDER BY t.id) FROM tickets t WHERE t.order_id = o.id) AS ticket_ids
    FROM orders o
   WHERE o.id = v_order_id;
END;

-- ---------------------------------------------------------------------
-- sp_cancel_ticket(user_id, ticket_id)
-- Chỉ chủ vé huỷ được, trước giờ bắt đầu sự kiện ít nhất 24 giờ, vé chưa check-in.
-- Vé miễn phí → 'cancelled'; vé có phí → 'refund_pending' (hoàn tiền làm tay, ngoài phạm vi).
-- Trả số chỗ lại cho loại vé. Đơn không còn vé hiệu lực thì đổi trạng thái theo.
-- Trả về 1 dòng: ticket_id, status.
-- ---------------------------------------------------------------------
CREATE PROCEDURE sp_cancel_ticket(
  IN p_user_id BIGINT UNSIGNED,
  IN p_ticket_id BIGINT UNSIGNED
)
BEGIN
  DECLARE v_owner BIGINT UNSIGNED;
  DECLARE v_status VARCHAR(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
  DECLARE v_order_id BIGINT UNSIGNED;
  DECLARE v_type_id BIGINT UNSIGNED;
  DECLARE v_start DATETIME;
  DECLARE v_unit_price INT UNSIGNED DEFAULT 0;
  DECLARE v_new_status VARCHAR(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
  DECLARE v_checked INT DEFAULT 0;
  DECLARE v_left INT DEFAULT 0;

  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    ROLLBACK;
    RESIGNAL;
  END;

  START TRANSACTION;

  SELECT t.user_id, t.status, t.order_id, t.ticket_type_id, e.start_at
    INTO v_owner, v_status, v_order_id, v_type_id, v_start
    FROM tickets t
    JOIN events e ON e.id = t.event_id
   WHERE t.id = p_ticket_id
   FOR UPDATE OF t;

  IF v_owner IS NULL THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'NOT_FOUND:Vé không tồn tại';
  END IF;
  IF v_owner <> p_user_id THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'FORBIDDEN:Đây không phải vé của bạn';
  END IF;
  IF v_status <> 'valid' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'CONFLICT:Vé đã được huỷ trước đó';
  END IF;

  SELECT COUNT(*) INTO v_checked FROM checkins WHERE ticket_id = p_ticket_id;
  IF v_checked > 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'CONFLICT:Vé đã check-in, không thể huỷ';
  END IF;
  IF v_start < NOW() + INTERVAL 24 HOUR THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'CONFLICT:Chỉ huỷ được vé trước giờ bắt đầu ít nhất 24 giờ';
  END IF;

  SELECT unit_price INTO v_unit_price FROM order_items
   WHERE order_id = v_order_id AND ticket_type_id = v_type_id
   LIMIT 1;
  SET v_new_status = IF(v_unit_price > 0, 'refund_pending', 'cancelled');

  -- UPDATE tự khoá dòng loại vé. Chỉ khoá vé rồi loại vé, không khoá sự kiện: khoá cả sự kiện thì ngược thứ tự với
  -- sp_register_ticket và gây deadlock khi nhiều người vừa đặt vừa huỷ.
  UPDATE ticket_types SET sold = sold - 1 WHERE id = v_type_id AND sold > 0;

  UPDATE tickets SET status = v_new_status, cancelled_at = NOW() WHERE id = p_ticket_id;

  SELECT COUNT(*) INTO v_left FROM tickets WHERE order_id = v_order_id AND status = 'valid';
  IF v_left = 0 THEN
    UPDATE orders SET status = v_new_status WHERE id = v_order_id;
  END IF;

  COMMIT;

  SELECT p_ticket_id AS ticket_id, v_new_status AS status;
END;

-- ---------------------------------------------------------------------
-- sp_checkin_ticket(event_id, qr_token, staff_user_id, method)
-- Người check-in phải là chủ ban tổ chức của sự kiện hoặc admin.
-- Từ chối: mã sai, vé sự kiện khác, vé đã huỷ, vé đã check-in (kèm giờ).
-- Trả về 1 dòng: ticket_id, attendee_name, ticket_type, checked_in_at, checked_in_count, total.
-- ---------------------------------------------------------------------
CREATE PROCEDURE sp_checkin_ticket(
  IN p_event_id BIGINT UNSIGNED,
  IN p_qr_token VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  IN p_staff_user_id BIGINT UNSIGNED,
  IN p_method VARCHAR(10) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
)
BEGIN
  DECLARE v_role VARCHAR(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
  DECLARE v_allowed INT DEFAULT 0;
  DECLARE v_ticket_id BIGINT UNSIGNED;
  DECLARE v_ticket_event BIGINT UNSIGNED;
  DECLARE v_status VARCHAR(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
  DECLARE v_prev DATETIME DEFAULT NULL;

  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    ROLLBACK;
    RESIGNAL;
  END;

  IF p_method IS NULL OR p_method NOT IN ('qr', 'manual') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'VALIDATION_ERROR:Cách check-in không hợp lệ';
  END IF;

  SELECT role INTO v_role FROM users WHERE id = p_staff_user_id AND is_locked = 0;
  IF v_role = 'admin' THEN
    SELECT COUNT(*) INTO v_allowed FROM events WHERE id = p_event_id;
  ELSE
    SELECT COUNT(*) INTO v_allowed
      FROM events e
      JOIN organizer_profiles op ON op.id = e.organizer_id
     WHERE e.id = p_event_id AND op.user_id = p_staff_user_id;
  END IF;
  IF v_allowed = 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'FORBIDDEN:Bạn không quản lý sự kiện này';
  END IF;

  START TRANSACTION;

  SELECT id, event_id, status INTO v_ticket_id, v_ticket_event, v_status
    FROM tickets
   WHERE qr_token = p_qr_token
   FOR UPDATE;

  IF v_ticket_id IS NULL THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'NOT_FOUND:Mã vé không hợp lệ';
  END IF;
  IF v_ticket_event <> p_event_id THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'CONFLICT:Vé thuộc sự kiện khác';
  END IF;
  IF v_status <> 'valid' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'CONFLICT:Vé đã bị huỷ';
  END IF;

  SELECT checked_in_at INTO v_prev FROM checkins WHERE ticket_id = v_ticket_id;
  IF v_prev IS NOT NULL THEN
    SET @sems_msg = CONCAT('CONFLICT:Vé đã check-in lúc ', DATE_FORMAT(v_prev, '%H:%i %d/%m'));
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = @sems_msg;
  END IF;

  INSERT INTO checkins (ticket_id, event_id, checked_in_by, method)
  VALUES (v_ticket_id, p_event_id, p_staff_user_id, p_method);

  COMMIT;

  SELECT t.id AS ticket_id, u.full_name AS attendee_name, tt.name AS ticket_type, c.checked_in_at,
         (SELECT COUNT(*) FROM checkins WHERE event_id = p_event_id) AS checked_in_count,
         (SELECT COUNT(*) FROM tickets WHERE event_id = p_event_id AND status = 'valid') AS total
    FROM tickets t
    JOIN users u ON u.id = t.user_id
    JOIN ticket_types tt ON tt.id = t.ticket_type_id
    JOIN checkins c ON c.ticket_id = t.id
   WHERE t.id = v_ticket_id;
END;
