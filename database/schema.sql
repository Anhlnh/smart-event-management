-- =====================================================================
-- SEMS — schema MySQL 8 (utf8mb4). Nguồn sự thật cho tên bảng/cột.
-- Không tự ALTER: cần đổi thì mở Issue "contract-change" (xem AGENTS.md).
-- Quy ước: snake_case; khoá chính id BIGINT UNSIGNED AUTO_INCREMENT;
-- thời gian DATETIME theo giờ Việt Nam (+07:00); tiền INT UNSIGNED (VNĐ).
-- Procedure (sp_register_ticket, sp_cancel_ticket, sp_checkin_ticket,
-- sp_confirm_action), hàm current_org() và view v_org_* thuộc việc P1.02/P1.03,
-- viết ở database/procedures.sql.
-- =====================================================================

SET NAMES utf8mb4;
SET time_zone = '+07:00';
SET FOREIGN_KEY_CHECKS = 0;

DROP TABLE IF EXISTS audit_logs, feedbacks, kb_documents, ai_logs, pending_actions, chat_messages, chat_sessions,
  qa_votes, qa_questions, qa_clusters, qa_sessions, document_chunks, event_documents,
  comment_reports, video_comments, video_views, video_chapters, videos,
  checkins, tickets, payments, order_items, orders, ticket_types,
  session_speakers, speakers, event_sessions, events, venues, categories,
  favorites, notifications, password_resets, organizer_profiles, users;

SET FOREIGN_KEY_CHECKS = 1;

-- ---------------------------------------------------------------------
-- 1. Người dùng
-- ---------------------------------------------------------------------
CREATE TABLE users (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  full_name        VARCHAR(100) NOT NULL,
  email            VARCHAR(191) NOT NULL,
  password_hash    VARCHAR(100) NOT NULL,
  phone            VARCHAR(20) NULL,
  avatar_url       VARCHAR(500) NULL,
  role             ENUM('attendee','organizer','admin') NOT NULL DEFAULT 'attendee',
  is_locked        TINYINT(1) NOT NULL DEFAULT 0,
  failed_logins    TINYINT UNSIGNED NOT NULL DEFAULT 0,
  locked_until     DATETIME NULL,
  last_login_at    DATETIME NULL,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_users_email (email),
  CONSTRAINT chk_users_email CHECK (email LIKE '%_@_%')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE organizer_profiles (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id          BIGINT UNSIGNED NOT NULL,
  name             VARCHAR(150) NOT NULL,
  slug             VARCHAR(170) NOT NULL,
  description      TEXT NULL,
  logo_url         VARCHAR(500) NULL,
  contact_name     VARCHAR(100) NOT NULL,
  contact_email    VARCHAR(191) NOT NULL,
  contact_phone    VARCHAR(20) NULL,
  proof_url        VARCHAR(500) NULL,
  status           ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
  reject_reason    VARCHAR(500) NULL,
  reviewed_by      BIGINT UNSIGNED NULL,
  reviewed_at      DATETIME NULL,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_org_user (user_id),
  UNIQUE KEY uq_org_slug (slug),
  CONSTRAINT fk_org_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_org_reviewer FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE password_resets (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id          BIGINT UNSIGNED NOT NULL,
  token_hash       CHAR(64) NOT NULL,              -- SHA-256 hex của token gửi qua email
  expires_at       DATETIME NOT NULL,
  used_at          DATETIME NULL,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_reset_token (token_hash),
  CONSTRAINT fk_reset_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE notifications (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id          BIGINT UNSIGNED NOT NULL,
  type             VARCHAR(40) NOT NULL,           -- ticket_issued, event_changed, event_reminder, review_result, support...
  title            VARCHAR(200) NOT NULL,
  body             VARCHAR(1000) NULL,
  link             VARCHAR(300) NULL,
  is_read          TINYINT(1) NOT NULL DEFAULT 0,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_notif_user (user_id, is_read, created_at),
  CONSTRAINT fk_notif_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- 2. Sự kiện
-- ---------------------------------------------------------------------
CREATE TABLE categories (
  id               INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name             VARCHAR(80) NOT NULL,
  slug             VARCHAR(100) NOT NULL,
  is_active        TINYINT(1) NOT NULL DEFAULT 1,
  sort_order       INT NOT NULL DEFAULT 0,
  UNIQUE KEY uq_cat_slug (slug)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE venues (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name             VARCHAR(150) NOT NULL,
  address          VARCHAR(300) NOT NULL,
  map_url          VARCHAR(500) NULL,
  capacity         INT UNSIGNED NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE events (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  organizer_id     BIGINT UNSIGNED NOT NULL,
  category_id      INT UNSIGNED NOT NULL,
  venue_id         BIGINT UNSIGNED NULL,
  title            VARCHAR(200) NOT NULL,
  slug             VARCHAR(220) NOT NULL,
  summary          VARCHAR(300) NULL,
  description      TEXT NULL,
  cover_url        VARCHAR(500) NULL,
  mode             ENUM('offline','online','hybrid') NOT NULL DEFAULT 'offline',
  online_url       VARCHAR(500) NULL,
  start_at         DATETIME NOT NULL,
  end_at           DATETIME NOT NULL,
  status           ENUM('draft','pending','published','rejected','ended','cancelled') NOT NULL DEFAULT 'draft',
  reject_reason    VARCHAR(500) NULL,
  is_featured      TINYINT(1) NOT NULL DEFAULT 0,
  published_at     DATETIME NULL,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_events_slug (slug),
  KEY idx_events_list (status, start_at),
  KEY idx_events_org (organizer_id, status),
  FULLTEXT KEY ft_events (title, summary, description),
  CONSTRAINT fk_events_org FOREIGN KEY (organizer_id) REFERENCES organizer_profiles(id),
  CONSTRAINT fk_events_cat FOREIGN KEY (category_id) REFERENCES categories(id),
  CONSTRAINT fk_events_venue FOREIGN KEY (venue_id) REFERENCES venues(id) ON DELETE SET NULL,
  CONSTRAINT chk_events_time CHECK (end_at > start_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE event_sessions (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_id         BIGINT UNSIGNED NOT NULL,
  title            VARCHAR(200) NOT NULL,
  description      TEXT NULL,
  start_at         DATETIME NOT NULL,
  end_at           DATETIME NOT NULL,
  room             VARCHAR(100) NULL,
  sort_order       INT NOT NULL DEFAULT 0,
  KEY idx_sessions_event (event_id, start_at),
  CONSTRAINT fk_sessions_event FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
  CONSTRAINT chk_sessions_time CHECK (end_at > start_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE speakers (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  organizer_id     BIGINT UNSIGNED NOT NULL,
  full_name        VARCHAR(100) NOT NULL,
  title            VARCHAR(150) NULL,              -- chức danh
  bio              TEXT NULL,
  avatar_url       VARCHAR(500) NULL,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FULLTEXT KEY ft_speakers (full_name, title, bio),
  CONSTRAINT fk_speakers_org FOREIGN KEY (organizer_id) REFERENCES organizer_profiles(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE session_speakers (
  session_id       BIGINT UNSIGNED NOT NULL,
  speaker_id       BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (session_id, speaker_id),
  CONSTRAINT fk_ss_session FOREIGN KEY (session_id) REFERENCES event_sessions(id) ON DELETE CASCADE,
  CONSTRAINT fk_ss_speaker FOREIGN KEY (speaker_id) REFERENCES speakers(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE favorites (
  user_id          BIGINT UNSIGNED NOT NULL,
  event_id         BIGINT UNSIGNED NOT NULL,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, event_id),
  CONSTRAINT fk_fav_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_fav_event FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- 3. Vé và thanh toán (ghi chỉ qua procedure)
-- ---------------------------------------------------------------------
CREATE TABLE ticket_types (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_id         BIGINT UNSIGNED NOT NULL,
  name             VARCHAR(100) NOT NULL,
  price            INT UNSIGNED NOT NULL DEFAULT 0,
  quantity         INT UNSIGNED NOT NULL,
  sold             INT UNSIGNED NOT NULL DEFAULT 0, -- gồm cả vé đang giữ chỗ (đơn pending)
  max_per_user     TINYINT UNSIGNED NOT NULL DEFAULT 5,
  sale_start_at    DATETIME NULL,
  sale_end_at      DATETIME NULL,
  CONSTRAINT fk_tt_event FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
  CONSTRAINT chk_tt_sold CHECK (sold <= quantity),
  CONSTRAINT chk_tt_max CHECK (max_per_user BETWEEN 1 AND 5)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE orders (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  order_code       VARCHAR(30) NOT NULL,            -- mã gửi VNPay (vnp_TxnRef)
  user_id          BIGINT UNSIGNED NOT NULL,
  event_id         BIGINT UNSIGNED NOT NULL,
  total_amount     INT UNSIGNED NOT NULL DEFAULT 0,
  status           ENUM('pending','paid','expired','cancelled','refund_pending') NOT NULL DEFAULT 'pending',
  source           ENUM('web','agent') NOT NULL DEFAULT 'web',
  expires_at       DATETIME NULL,                   -- hạn giữ chỗ 15 phút cho đơn có phí
  paid_at          DATETIME NULL,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_orders_code (order_code),
  KEY idx_orders_user (user_id, created_at),
  KEY idx_orders_pending (status, expires_at),
  CONSTRAINT fk_orders_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_orders_event FOREIGN KEY (event_id) REFERENCES events(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE order_items (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  order_id         BIGINT UNSIGNED NOT NULL,
  ticket_type_id   BIGINT UNSIGNED NOT NULL,
  quantity         TINYINT UNSIGNED NOT NULL,
  unit_price       INT UNSIGNED NOT NULL,
  CONSTRAINT fk_oi_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  CONSTRAINT fk_oi_tt FOREIGN KEY (ticket_type_id) REFERENCES ticket_types(id),
  CONSTRAINT chk_oi_qty CHECK (quantity BETWEEN 1 AND 5)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE payments (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  order_id         BIGINT UNSIGNED NOT NULL,
  provider         ENUM('vnpay') NOT NULL DEFAULT 'vnpay',
  amount           INT UNSIGNED NOT NULL,
  provider_txn_no  VARCHAR(50) NULL,                -- vnp_TransactionNo
  response_code    VARCHAR(10) NULL,
  status           ENUM('success','failed') NOT NULL,
  raw_data         JSON NULL,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_pay_txn (provider, provider_txn_no),
  CONSTRAINT fk_pay_order FOREIGN KEY (order_id) REFERENCES orders(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE tickets (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  order_id         BIGINT UNSIGNED NOT NULL,
  ticket_type_id   BIGINT UNSIGNED NOT NULL,
  event_id         BIGINT UNSIGNED NOT NULL,
  user_id          BIGINT UNSIGNED NOT NULL,
  qr_token         CHAR(64) NOT NULL,               -- 32 byte ngẫu nhiên dạng hex, không chứa id
  status           ENUM('valid','cancelled','refund_pending') NOT NULL DEFAULT 'valid',
  issued_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  cancelled_at     DATETIME NULL,
  UNIQUE KEY uq_tickets_qr (qr_token),
  KEY idx_tickets_user (user_id, event_id),
  KEY idx_tickets_event (event_id, status),
  CONSTRAINT fk_tk_order FOREIGN KEY (order_id) REFERENCES orders(id),
  CONSTRAINT fk_tk_tt FOREIGN KEY (ticket_type_id) REFERENCES ticket_types(id),
  CONSTRAINT fk_tk_event FOREIGN KEY (event_id) REFERENCES events(id),
  CONSTRAINT fk_tk_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE checkins (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ticket_id        BIGINT UNSIGNED NOT NULL,
  event_id         BIGINT UNSIGNED NOT NULL,
  checked_in_by    BIGINT UNSIGNED NOT NULL,
  method           ENUM('qr','manual') NOT NULL DEFAULT 'qr',
  checked_in_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_checkin_ticket (ticket_id),        -- mỗi vé check-in một lần
  KEY idx_checkin_event (event_id),
  CONSTRAINT fk_ci_ticket FOREIGN KEY (ticket_id) REFERENCES tickets(id),
  CONSTRAINT fk_ci_event FOREIGN KEY (event_id) REFERENCES events(id),
  CONSTRAINT fk_ci_staff FOREIGN KEY (checked_in_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- 4. Video (VOD)
-- ---------------------------------------------------------------------
CREATE TABLE videos (
  id                    BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_id              BIGINT UNSIGNED NOT NULL,
  session_id            BIGINT UNSIGNED NULL,
  title                 VARCHAR(200) NOT NULL,
  description           TEXT NULL,
  cloudinary_public_id  VARCHAR(300) NOT NULL,
  thumbnail_url         VARCHAR(500) NULL,
  duration_seconds      INT UNSIGNED NOT NULL DEFAULT 0,
  visibility            ENUM('public','attendees','paid') NOT NULL DEFAULT 'attendees',
  price                 INT UNSIGNED NOT NULL DEFAULT 0, -- chỉ dùng khi visibility = 'paid'
  is_hidden             TINYINT(1) NOT NULL DEFAULT 0,
  created_at            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_videos_event (event_id),
  FULLTEXT KEY ft_videos (title, description),
  CONSTRAINT fk_videos_event FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
  CONSTRAINT fk_videos_session FOREIGN KEY (session_id) REFERENCES event_sessions(id) ON DELETE SET NULL,
  CONSTRAINT chk_videos_price CHECK (visibility = 'paid' OR price = 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE video_chapters (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  video_id         BIGINT UNSIGNED NOT NULL,
  start_seconds    INT UNSIGNED NOT NULL,
  title            VARCHAR(200) NOT NULL,
  KEY idx_chapters_video (video_id, start_seconds),
  CONSTRAINT fk_chapters_video FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE video_views (
  user_id          BIGINT UNSIGNED NOT NULL,
  video_id         BIGINT UNSIGNED NOT NULL,
  position_seconds INT UNSIGNED NOT NULL DEFAULT 0,
  watched_seconds  INT UNSIGNED NOT NULL DEFAULT 0,
  updated_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, video_id),
  CONSTRAINT fk_vv_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_vv_video FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE video_comments (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  video_id         BIGINT UNSIGNED NOT NULL,
  user_id          BIGINT UNSIGNED NOT NULL,
  content          VARCHAR(1000) NOT NULL,
  at_seconds       INT UNSIGNED NULL,
  is_hidden        TINYINT(1) NOT NULL DEFAULT 0,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_vc_video (video_id, created_at),
  CONSTRAINT fk_vc_video FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE,
  CONSTRAINT fk_vc_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE comment_reports (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  comment_id       BIGINT UNSIGNED NOT NULL,
  reporter_id      BIGINT UNSIGNED NOT NULL,
  reason           VARCHAR(300) NULL,
  status           ENUM('open','hidden','kept') NOT NULL DEFAULT 'open',
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_report (comment_id, reporter_id),
  CONSTRAINT fk_cr_comment FOREIGN KEY (comment_id) REFERENCES video_comments(id) ON DELETE CASCADE,
  CONSTRAINT fk_cr_user FOREIGN KEY (reporter_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- 5. Tài liệu sự kiện (AI05) và Q&A trực tiếp (AI06)
-- ---------------------------------------------------------------------
CREATE TABLE event_documents (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_id         BIGINT UNSIGNED NOT NULL,
  title            VARCHAR(200) NOT NULL,
  file_url         VARCHAR(500) NOT NULL,
  mime_type        VARCHAR(100) NOT NULL,
  page_count       INT UNSIGNED NULL,
  status           ENUM('processing','ready','failed') NOT NULL DEFAULT 'processing',
  error_message    VARCHAR(500) NULL,
  uploaded_by      BIGINT UNSIGNED NOT NULL,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_docs_event (event_id, status),
  CONSTRAINT fk_docs_event FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
  CONSTRAINT fk_docs_user FOREIGN KEY (uploaded_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE document_chunks (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  document_id      BIGINT UNSIGNED NOT NULL,
  event_id         BIGINT UNSIGNED NOT NULL,       -- lặp lại để lọc nhanh theo sự kiện
  chunk_index      INT UNSIGNED NOT NULL,
  page_number      INT UNSIGNED NULL,
  content          TEXT NOT NULL,
  embedding        JSON NOT NULL,                   -- mảng số thực từ Gemini embedding
  KEY idx_chunks_event (event_id),
  CONSTRAINT fk_chunks_doc FOREIGN KEY (document_id) REFERENCES event_documents(id) ON DELETE CASCADE,
  CONSTRAINT fk_chunks_event FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE qa_sessions (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_id         BIGINT UNSIGNED NOT NULL,
  session_id       BIGINT UNSIGNED NULL,
  title            VARCHAR(200) NOT NULL,
  code             VARCHAR(12) NOT NULL,            -- mã ngắn trong URL /qa/:code
  status           ENUM('open','closed') NOT NULL DEFAULT 'open',
  summary          TEXT NULL,                       -- AI07: tóm tắt câu hỏi chưa trả lời
  created_by       BIGINT UNSIGNED NOT NULL,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  closed_at        DATETIME NULL,
  UNIQUE KEY uq_qa_code (code),
  CONSTRAINT fk_qas_event FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
  CONSTRAINT fk_qas_session FOREIGN KEY (session_id) REFERENCES event_sessions(id) ON DELETE SET NULL,
  CONSTRAINT fk_qas_user FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE qa_clusters (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  qa_session_id    BIGINT UNSIGNED NOT NULL,
  representative   VARCHAR(300) NOT NULL,          -- câu đại diện (Gemini viết lại khi nhóm ≥ 2 câu)
  centroid         JSON NOT NULL,                   -- vector tâm nhóm
  question_count   INT UNSIGNED NOT NULL DEFAULT 0,
  vote_count       INT UNSIGNED NOT NULL DEFAULT 0,
  status           ENUM('open','pinned','answered','hidden') NOT NULL DEFAULT 'open',
  updated_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_qac_session (qa_session_id),
  CONSTRAINT fk_qac_session FOREIGN KEY (qa_session_id) REFERENCES qa_sessions(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE qa_questions (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  qa_session_id    BIGINT UNSIGNED NOT NULL,
  cluster_id       BIGINT UNSIGNED NULL,
  user_id          BIGINT UNSIGNED NULL,            -- NULL nếu khách chưa đăng nhập
  display_name     VARCHAR(60) NOT NULL,
  content          VARCHAR(300) NOT NULL,
  embedding        JSON NULL,
  is_flagged       TINYINT(1) NOT NULL DEFAULT 0,   -- AI đánh dấu xúc phạm/spam
  vote_count       INT UNSIGNED NOT NULL DEFAULT 0,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_qaq_session (qa_session_id, created_at),
  CONSTRAINT fk_qaq_session FOREIGN KEY (qa_session_id) REFERENCES qa_sessions(id) ON DELETE CASCADE,
  CONSTRAINT fk_qaq_cluster FOREIGN KEY (cluster_id) REFERENCES qa_clusters(id) ON DELETE SET NULL,
  CONSTRAINT fk_qaq_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE qa_votes (
  question_id      BIGINT UNSIGNED NOT NULL,
  voter_key        VARCHAR(64) NOT NULL,            -- 'u:<user_id>' hoặc 's:<session id>' cho khách
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (question_id, voter_key),
  CONSTRAINT fk_qav_question FOREIGN KEY (question_id) REFERENCES qa_questions(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- 6. AI, hỗ trợ, phản hồi, nhật ký
-- ---------------------------------------------------------------------
-- chat_sessions dùng cho cả agent (mode='agent') và chat hỗ trợ với nhân viên (mode='staff').
-- "support_session_id" trong API_CONTRACT chính là chat_sessions.id có mode='staff'.
CREATE TABLE chat_sessions (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id          BIGINT UNSIGNED NULL,            -- NULL: khách chưa đăng nhập
  guest_key        VARCHAR(64) NULL,                -- id session express của khách
  mode             ENUM('agent','staff') NOT NULL DEFAULT 'agent',
  status           ENUM('active','waiting','connected','closed') NOT NULL DEFAULT 'active',
  staff_id         BIGINT UNSIGNED NULL,
  parent_id        BIGINT UNSIGNED NULL,            -- phiên agent đã chuyển sang phiên staff này
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_cs_user (user_id, mode, status),
  KEY idx_cs_waiting (mode, status, created_at),
  CONSTRAINT fk_cs_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_cs_staff FOREIGN KEY (staff_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_cs_parent FOREIGN KEY (parent_id) REFERENCES chat_sessions(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE chat_messages (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  session_id       BIGINT UNSIGNED NOT NULL,
  sender           ENUM('user','agent','staff','system','tool') NOT NULL,
  content          TEXT NOT NULL,
  payload          JSON NULL,                       -- cards, action, tool call/result
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_cm_session (session_id, id),
  CONSTRAINT fk_cm_session FOREIGN KEY (session_id) REFERENCES chat_sessions(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE pending_actions (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id          BIGINT UNSIGNED NOT NULL,
  chat_session_id  BIGINT UNSIGNED NULL,
  type             ENUM('register_ticket','cancel_ticket') NOT NULL,
  params           JSON NOT NULL,                   -- đã được server kiểm tra
  summary          VARCHAR(300) NOT NULL,           -- câu hiển thị trên thẻ xác nhận
  status           ENUM('pending','done','cancelled','expired','failed') NOT NULL DEFAULT 'pending',
  result           JSON NULL,
  expires_at       DATETIME NOT NULL,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  decided_at       DATETIME NULL,
  KEY idx_pa_user (user_id, status),
  CONSTRAINT fk_pa_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_pa_chat FOREIGN KEY (chat_session_id) REFERENCES chat_sessions(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE ai_logs (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  feature          VARCHAR(10) NOT NULL,            -- AI01..AI07
  user_id          BIGINT UNSIGNED NULL,
  model            VARCHAR(80) NOT NULL,
  kind             ENUM('generate','json','embed','tool_call','sql') NOT NULL,
  input_summary    VARCHAR(1000) NULL,
  output_summary   VARCHAR(2000) NULL,
  latency_ms       INT UNSIGNED NULL,
  status           ENUM('ok','error','blocked') NOT NULL DEFAULT 'ok',
  error_message    VARCHAR(500) NULL,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_ai_logs (feature, created_at),
  CONSTRAINT fk_ai_logs_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE kb_documents (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  title            VARCHAR(200) NOT NULL,
  content          TEXT NOT NULL,
  embedding        JSON NULL,
  is_active        TINYINT(1) NOT NULL DEFAULT 1,
  updated_by       BIGINT UNSIGNED NULL,
  updated_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FULLTEXT KEY ft_kb (title, content),
  CONSTRAINT fk_kb_user FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE feedbacks (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_id         BIGINT UNSIGNED NOT NULL,
  user_id          BIGINT UNSIGNED NOT NULL,
  rating           TINYINT UNSIGNED NOT NULL,
  comment          VARCHAR(2000) NULL,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_feedback (event_id, user_id),
  CONSTRAINT fk_fb_event FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
  CONSTRAINT fk_fb_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT chk_fb_rating CHECK (rating BETWEEN 1 AND 5)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE audit_logs (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  actor_id         BIGINT UNSIGNED NULL,
  action           VARCHAR(60) NOT NULL,            -- event.approve, user.lock, comment.hide...
  target_type      VARCHAR(40) NOT NULL,
  target_id        BIGINT UNSIGNED NULL,
  detail           JSON NULL,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_audit (target_type, target_id),
  CONSTRAINT fk_audit_actor FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
