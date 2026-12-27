-- Bổ sung ràng buộc cho database ĐÃ CÓ dữ liệu, để giống database/schema.sql (chỉ thêm luật, không sửa hay xoá dòng nào).
-- db:init chạy file này mỗi lần build: luật đã có thì bỏ qua. Dữ liệu cũ vi phạm luật nào thì luật đó CHƯA được thêm và
-- được in ra ở log deploy (cột canh_bao); web vẫn chạy bình thường. Sửa dữ liệu rồi deploy lại là luật được thêm.
SET NAMES utf8mb4;

DROP TEMPORARY TABLE IF EXISTS canh_bao_rang_buoc;
CREATE TEMPORARY TABLE canh_bao_rang_buoc (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  canh_bao VARCHAR(700) NOT NULL
) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

DROP PROCEDURE IF EXISTS sp_add_rule;
-- sp_add_rule(bảng, tên luật mới, tên luật cũ bị thay hoặc '', loại luật cũ CHECK|FK|KEY hoặc '', định nghĩa).
-- Bỏ luật cũ và thêm luật mới trong cùng một lệnh ALTER, nên thêm lỗi thì luật cũ vẫn còn nguyên.
CREATE PROCEDURE sp_add_rule(
  IN p_table VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  IN p_name VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  IN p_old VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  IN p_old_kind VARCHAR(10) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  IN p_rule VARCHAR(1000) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
)
BEGIN
  DECLARE v_error VARCHAR(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL;
  DECLARE v_done INT DEFAULT 0;
  DECLARE v_old INT DEFAULT 0;
  DECLARE v_old_index INT DEFAULT 0;
  DECLARE CONTINUE HANDLER FOR SQLEXCEPTION GET DIAGNOSTICS CONDITION 1 v_error = MESSAGE_TEXT;

  SELECT COUNT(*) INTO v_done FROM information_schema.table_constraints
   WHERE table_schema = DATABASE() AND table_name = p_table AND constraint_name = p_name;

  IF v_done = 0 THEN
    SELECT COUNT(*) INTO v_old_index FROM information_schema.statistics
     WHERE table_schema = DATABASE() AND table_name = p_table AND index_name = p_old AND seq_in_index = 1;
    SELECT IF(p_old_kind = 'KEY', v_old_index, COUNT(*)) INTO v_old FROM information_schema.table_constraints
     WHERE table_schema = DATABASE() AND table_name = p_table AND constraint_name = p_old;
    SET @sems_sql = CONCAT('ALTER TABLE ', p_table,
      IF(v_old = 0, '', CONCAT(ELT(FIELD(p_old_kind, 'CHECK', 'FK', 'KEY'), ' DROP CHECK ', ' DROP FOREIGN KEY ', ' DROP KEY '), p_old, ',')),
      ' ADD ', p_rule);
    PREPARE stmt FROM @sems_sql;
    IF v_error IS NULL THEN
      EXECUTE stmt;
      DEALLOCATE PREPARE stmt;
    END IF;
    IF v_error IS NOT NULL THEN
      INSERT INTO canh_bao_rang_buoc (canh_bao) VALUES (CONCAT('Chưa thêm được ', p_table, '.', p_name, ': ', v_error));
    ELSEIF p_old_kind = 'FK' AND v_old_index > 0 THEN
      -- Chỉ mục MySQL tự tạo cho khoá ngoại cũ không còn ai dùng.
      SET @sems_sql = CONCAT('ALTER TABLE ', p_table, ' DROP KEY ', p_old);
      PREPARE stmt FROM @sems_sql;
      EXECUTE stmt;
      DEALLOCATE PREPARE stmt;
    END IF;
  END IF;
END;

-- 1. Khoá duy nhất (thêm trước vì khoá ngoại kép trỏ tới chúng)
CALL sp_add_rule('categories', 'uq_cat_name', '', '', 'UNIQUE KEY uq_cat_name (name)');
CALL sp_add_rule('venues', 'uq_venues_name_address', '', '', 'UNIQUE KEY uq_venues_name_address (name, address)');
CALL sp_add_rule('ticket_types', 'uq_tt_event_name', '', '', 'UNIQUE KEY uq_tt_event_name (event_id, name)');
CALL sp_add_rule('ticket_types', 'uq_tt_id_event', '', '', 'UNIQUE KEY uq_tt_id_event (id, event_id)');
CALL sp_add_rule('orders', 'uq_orders_owner', '', '', 'UNIQUE KEY uq_orders_owner (id, user_id, event_id)');
CALL sp_add_rule('order_items', 'uq_oi_order_type', '', '', 'UNIQUE KEY uq_oi_order_type (order_id, ticket_type_id)');
CALL sp_add_rule('tickets', 'uq_tickets_id_event', '', '', 'UNIQUE KEY uq_tickets_id_event (id, event_id)');
CALL sp_add_rule('video_chapters', 'uq_chapters_start', 'idx_chapters_video', 'KEY', 'UNIQUE KEY uq_chapters_start (video_id, start_seconds)');
CALL sp_add_rule('event_documents', 'uq_docs_id_event', '', '', 'UNIQUE KEY uq_docs_id_event (id, event_id)');
CALL sp_add_rule('document_chunks', 'uq_chunks_index', '', '', 'UNIQUE KEY uq_chunks_index (document_id, chunk_index)');

-- 2. Khoá ngoại
CALL sp_add_rule('events', 'fk_events_venue_id', 'fk_events_venue', 'FK', 'CONSTRAINT fk_events_venue_id FOREIGN KEY (venue_id) REFERENCES venues(id)');
CALL sp_add_rule('tickets', 'fk_tk_order_owner', 'fk_tk_order', 'FK', 'CONSTRAINT fk_tk_order_owner FOREIGN KEY (order_id, user_id, event_id) REFERENCES orders(id, user_id, event_id)');
CALL sp_add_rule('tickets', 'fk_tk_type_event', 'fk_tk_tt', 'FK', 'CONSTRAINT fk_tk_type_event FOREIGN KEY (ticket_type_id, event_id) REFERENCES ticket_types(id, event_id)');
CALL sp_add_rule('checkins', 'fk_ci_ticket_event', 'fk_ci_ticket', 'FK', 'CONSTRAINT fk_ci_ticket_event FOREIGN KEY (ticket_id, event_id) REFERENCES tickets(id, event_id)');
CALL sp_add_rule('document_chunks', 'fk_chunks_doc_event', 'fk_chunks_doc', 'FK', 'CONSTRAINT fk_chunks_doc_event FOREIGN KEY (document_id, event_id) REFERENCES event_documents(id, event_id) ON DELETE CASCADE');

-- 3. Luật trong một dòng (CHECK)
CALL sp_add_rule('users', 'chk_users_name', '', '', 'CONSTRAINT chk_users_name CHECK (full_name REGEXP ''[^[:space:]]'')');
CALL sp_add_rule('users', 'chk_users_email_format', 'chk_users_email', 'CHECK', 'CONSTRAINT chk_users_email_format CHECK (email REGEXP ''^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'')');
CALL sp_add_rule('users', 'chk_users_phone', '', '', 'CONSTRAINT chk_users_phone CHECK (phone IS NULL OR REGEXP_REPLACE(phone, ''[ .-]'', '''') REGEXP ''^[+]?[0-9]{8,15}$'')');
CALL sp_add_rule('users', 'chk_users_locked', '', '', 'CONSTRAINT chk_users_locked CHECK (is_locked IN (0, 1))');
CALL sp_add_rule('organizer_profiles', 'chk_org_name', '', '', 'CONSTRAINT chk_org_name CHECK (name REGEXP ''[^[:space:]]'')');
CALL sp_add_rule('organizer_profiles', 'chk_org_slug', '', '', 'CONSTRAINT chk_org_slug CHECK (REGEXP_LIKE(slug, ''^[a-z0-9]+(-[a-z0-9]+)*$'', ''c''))');
CALL sp_add_rule('organizer_profiles', 'chk_org_contact_name', '', '', 'CONSTRAINT chk_org_contact_name CHECK (contact_name REGEXP ''[^[:space:]]'')');
CALL sp_add_rule('organizer_profiles', 'chk_org_contact_email', '', '', 'CONSTRAINT chk_org_contact_email CHECK (contact_email REGEXP ''^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'')');
CALL sp_add_rule('organizer_profiles', 'chk_org_contact_phone', '', '', 'CONSTRAINT chk_org_contact_phone CHECK (contact_phone IS NULL OR REGEXP_REPLACE(contact_phone, ''[ .-]'', '''') REGEXP ''^[+]?[0-9]{8,15}$'')');
CALL sp_add_rule('organizer_profiles', 'chk_org_reviewed', '', '', 'CONSTRAINT chk_org_reviewed CHECK (status = ''pending'' OR reviewed_at IS NOT NULL)');
CALL sp_add_rule('organizer_profiles', 'chk_org_reject_reason', '', '', 'CONSTRAINT chk_org_reject_reason CHECK (status <> ''rejected'' OR (reject_reason IS NOT NULL AND reject_reason REGEXP ''[^[:space:]]''))');
CALL sp_add_rule('password_resets', 'chk_reset_token', '', '', 'CONSTRAINT chk_reset_token CHECK (REGEXP_LIKE(token_hash, ''^[0-9a-f]{64}$'', ''c''))');
CALL sp_add_rule('password_resets', 'chk_reset_expiry', '', '', 'CONSTRAINT chk_reset_expiry CHECK (expires_at > created_at)');
CALL sp_add_rule('notifications', 'chk_notif_title', '', '', 'CONSTRAINT chk_notif_title CHECK (title REGEXP ''[^[:space:]]'')');
CALL sp_add_rule('notifications', 'chk_notif_link', '', '', 'CONSTRAINT chk_notif_link CHECK (link IS NULL OR (link LIKE ''/%'' AND link NOT LIKE ''//%''))');
CALL sp_add_rule('notifications', 'chk_notif_read', '', '', 'CONSTRAINT chk_notif_read CHECK (is_read IN (0, 1))');
CALL sp_add_rule('categories', 'chk_cat_name', '', '', 'CONSTRAINT chk_cat_name CHECK (name REGEXP ''[^[:space:]]'')');
CALL sp_add_rule('categories', 'chk_cat_slug', '', '', 'CONSTRAINT chk_cat_slug CHECK (REGEXP_LIKE(slug, ''^[a-z0-9]+(-[a-z0-9]+)*$'', ''c''))');
CALL sp_add_rule('categories', 'chk_cat_active', '', '', 'CONSTRAINT chk_cat_active CHECK (is_active IN (0, 1))');
CALL sp_add_rule('categories', 'chk_cat_order', '', '', 'CONSTRAINT chk_cat_order CHECK (sort_order >= 0)');
CALL sp_add_rule('venues', 'chk_venues_name', '', '', 'CONSTRAINT chk_venues_name CHECK (name REGEXP ''[^[:space:]]'')');
CALL sp_add_rule('venues', 'chk_venues_address', '', '', 'CONSTRAINT chk_venues_address CHECK (address REGEXP ''[^[:space:]]'')');
CALL sp_add_rule('venues', 'chk_venues_capacity', '', '', 'CONSTRAINT chk_venues_capacity CHECK (capacity IS NULL OR capacity > 0)');
CALL sp_add_rule('events', 'chk_events_title', '', '', 'CONSTRAINT chk_events_title CHECK (title REGEXP ''[^[:space:]]'')');
CALL sp_add_rule('events', 'chk_events_slug', '', '', 'CONSTRAINT chk_events_slug CHECK (REGEXP_LIKE(slug, ''^[a-z0-9]+(-[a-z0-9]+)*$'', ''c''))');
CALL sp_add_rule('events', 'chk_events_range', '', '', 'CONSTRAINT chk_events_range CHECK (start_at >= ''2000-01-01'' AND end_at <= start_at + INTERVAL 1 YEAR)');
CALL sp_add_rule('events', 'chk_events_venue', '', '', 'CONSTRAINT chk_events_venue CHECK (status NOT IN (''pending'', ''published'') OR mode = ''online'' OR venue_id IS NOT NULL)');
CALL sp_add_rule('events', 'chk_events_online_url', '', '', 'CONSTRAINT chk_events_online_url CHECK (status NOT IN (''pending'', ''published'') OR mode = ''offline'' OR online_url IS NOT NULL)');
CALL sp_add_rule('events', 'chk_events_url_format', '', '', 'CONSTRAINT chk_events_url_format CHECK (online_url IS NULL OR online_url REGEXP ''^https?://'')');
CALL sp_add_rule('events', 'chk_events_published', '', '', 'CONSTRAINT chk_events_published CHECK (status NOT IN (''published'', ''ended'') OR published_at IS NOT NULL)');
CALL sp_add_rule('events', 'chk_events_reject_reason', '', '', 'CONSTRAINT chk_events_reject_reason CHECK (status <> ''rejected'' OR (reject_reason IS NOT NULL AND reject_reason REGEXP ''[^[:space:]]''))');
CALL sp_add_rule('events', 'chk_events_featured', '', '', 'CONSTRAINT chk_events_featured CHECK (is_featured IN (0, 1))');
CALL sp_add_rule('event_sessions', 'chk_sessions_title', '', '', 'CONSTRAINT chk_sessions_title CHECK (title REGEXP ''[^[:space:]]'')');
CALL sp_add_rule('speakers', 'chk_speakers_name', '', '', 'CONSTRAINT chk_speakers_name CHECK (full_name REGEXP ''[^[:space:]]'')');
CALL sp_add_rule('ticket_types', 'chk_tt_name', '', '', 'CONSTRAINT chk_tt_name CHECK (name REGEXP ''[^[:space:]]'')');
CALL sp_add_rule('ticket_types', 'chk_tt_quantity', '', '', 'CONSTRAINT chk_tt_quantity CHECK (quantity > 0)');
CALL sp_add_rule('ticket_types', 'chk_tt_price', '', '', 'CONSTRAINT chk_tt_price CHECK (price = 0 OR price BETWEEN 1000 AND 100000000)');
CALL sp_add_rule('ticket_types', 'chk_tt_sale_window', '', '', 'CONSTRAINT chk_tt_sale_window CHECK (sale_start_at IS NULL OR sale_end_at IS NULL OR sale_end_at > sale_start_at)');
CALL sp_add_rule('orders', 'chk_orders_pending', '', '', 'CONSTRAINT chk_orders_pending CHECK (status <> ''pending'' OR expires_at IS NOT NULL)');
CALL sp_add_rule('orders', 'chk_orders_paid', '', '', 'CONSTRAINT chk_orders_paid CHECK (status NOT IN (''paid'', ''refund_pending'') OR paid_at IS NOT NULL)');
CALL sp_add_rule('payments', 'chk_pay_success', '', '', 'CONSTRAINT chk_pay_success CHECK (status <> ''success'' OR provider_txn_no IS NOT NULL)');
CALL sp_add_rule('tickets', 'chk_tickets_qr', '', '', 'CONSTRAINT chk_tickets_qr CHECK (REGEXP_LIKE(qr_token, ''^[0-9a-f]{64}$'', ''c''))');
CALL sp_add_rule('tickets', 'chk_tickets_cancelled', '', '', 'CONSTRAINT chk_tickets_cancelled CHECK ((status = ''valid'') = (cancelled_at IS NULL))');
CALL sp_add_rule('videos', 'chk_videos_title', '', '', 'CONSTRAINT chk_videos_title CHECK (title REGEXP ''[^[:space:]]'')');
CALL sp_add_rule('videos', 'chk_videos_paid_price', 'chk_videos_price', 'CHECK', 'CONSTRAINT chk_videos_paid_price CHECK ((visibility = ''paid'' AND price BETWEEN 1000 AND 10000000) OR (visibility <> ''paid'' AND price = 0))');
CALL sp_add_rule('videos', 'chk_videos_hidden', '', '', 'CONSTRAINT chk_videos_hidden CHECK (is_hidden IN (0, 1))');
CALL sp_add_rule('video_chapters', 'chk_chapters_title', '', '', 'CONSTRAINT chk_chapters_title CHECK (title REGEXP ''[^[:space:]]'')');
CALL sp_add_rule('video_comments', 'chk_vc_content', '', '', 'CONSTRAINT chk_vc_content CHECK (content REGEXP ''[^[:space:]]'')');
CALL sp_add_rule('video_comments', 'chk_vc_hidden', '', '', 'CONSTRAINT chk_vc_hidden CHECK (is_hidden IN (0, 1))');
CALL sp_add_rule('event_documents', 'chk_docs_title', '', '', 'CONSTRAINT chk_docs_title CHECK (title REGEXP ''[^[:space:]]'')');
CALL sp_add_rule('event_photos', 'chk_photos_hash', '', '', 'CONSTRAINT chk_photos_hash CHECK (content_hash IS NULL OR REGEXP_LIKE(content_hash, ''^[0-9a-f]{64}$'', ''c''))');
CALL sp_add_rule('qa_sessions', 'chk_qas_title', '', '', 'CONSTRAINT chk_qas_title CHECK (title REGEXP ''[^[:space:]]'')');
CALL sp_add_rule('qa_sessions', 'chk_qas_code', '', '', 'CONSTRAINT chk_qas_code CHECK (code REGEXP ''[^[:space:]]'')');
CALL sp_add_rule('qa_sessions', 'chk_qas_closed', '', '', 'CONSTRAINT chk_qas_closed CHECK ((status = ''closed'') = (closed_at IS NOT NULL))');
CALL sp_add_rule('qa_questions', 'chk_qaq_name', '', '', 'CONSTRAINT chk_qaq_name CHECK (display_name REGEXP ''[^[:space:]]'')');
CALL sp_add_rule('qa_questions', 'chk_qaq_content', '', '', 'CONSTRAINT chk_qaq_content CHECK (content REGEXP ''[^[:space:]]'')');
CALL sp_add_rule('chat_sessions', 'chk_cs_owner', '', '', 'CONSTRAINT chk_cs_owner CHECK (user_id IS NOT NULL OR guest_key IS NOT NULL)');
CALL sp_add_rule('ai_logs', 'chk_ai_logs_feature', '', '', 'CONSTRAINT chk_ai_logs_feature CHECK (feature REGEXP ''^AI0[1-5]$'')');
CALL sp_add_rule('kb_documents', 'chk_kb_title', '', '', 'CONSTRAINT chk_kb_title CHECK (title REGEXP ''[^[:space:]]'')');
CALL sp_add_rule('kb_documents', 'chk_kb_content', '', '', 'CONSTRAINT chk_kb_content CHECK (content REGEXP ''[^[:space:]]'')');
CALL sp_add_rule('kb_documents', 'chk_kb_active', '', '', 'CONSTRAINT chk_kb_active CHECK (is_active IN (0, 1))');
CALL sp_add_rule('feedbacks', 'chk_fb_score', '', '', 'CONSTRAINT chk_fb_score CHECK (sentiment_score IS NULL OR sentiment_score BETWEEN 0 AND 1)');

DROP PROCEDURE sp_add_rule;
SELECT canh_bao FROM canh_bao_rang_buoc;
DROP TEMPORARY TABLE canh_bao_rang_buoc;
