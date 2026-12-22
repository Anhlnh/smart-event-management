-- Migration cho database đã có dữ liệu (deploy): db:init chạy mọi file trong thư mục này mỗi lần build.
-- Mỗi file phải chạy lại nhiều lần không lỗi (CREATE TABLE IF NOT EXISTS…). Bảng giống hệt database/schema.sql.
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS event_photos (
  id               BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_id         BIGINT UNSIGNED NOT NULL,
  url              VARCHAR(500) NOT NULL,
  public_id        VARCHAR(255) NULL,
  caption          VARCHAR(200) NULL,
  content_hash     CHAR(64) NULL,
  sort_order       INT UNSIGNED NOT NULL DEFAULT 0,
  uploaded_by      BIGINT UNSIGNED NULL,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_photos_event (event_id, sort_order),
  UNIQUE KEY uq_photos_hash (event_id, content_hash),
  CONSTRAINT fk_photos_event FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
  CONSTRAINT fk_photos_user FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
