#!/usr/bin/env node
// Ràng buộc của CSDL: npm run test:constraints trên MySQL thử đã nạp schema, procedures, triggers, seed.
// Mỗi trường hợp ghi thẳng dữ liệu vô lý (bỏ qua tầng ứng dụng) trong một transaction rồi rollback, và phải bị từ chối bởi
// ĐÚNG ràng buộc hoặc trigger ghi ở cột thứ hai. Giải thích từng luật: docs/DATABASE.md.
const assert = require('node:assert/strict');
const db = require('../../src/config/db');

const NEW_USER = 'INSERT INTO users (full_name, email, password_hash) VALUES';
const NEW_TYPE = 'INSERT INTO ticket_types (event_id, name, price, quantity) VALUES';
const NEW_EVENT = `INSERT INTO events (organizer_id, category_id, venue_id, title, slug, start_at, end_at, mode, online_url, status)
  VALUES (1, 1, 1, 'Thử', 'thu-rang-buoc', '2027-06-01 08:00', '2027-06-01 10:00', 'offline', NULL, 'draft')`;
const ONE_TICKET = 'WHERE id NOT IN (SELECT ticket_id FROM checkins) ORDER BY id LIMIT 1';

/** [mô tả, ràng buộc phải chặn, câu SQL cuối cùng phải lỗi, ...các câu chuẩn bị chạy trước] */
const CASES = [
  ['Họ tên toàn khoảng trắng', 'chk_users_name', `${NEW_USER} ('   ', 'a@b.vn', 'x')`],
  ['Email thiếu tên miền', 'chk_users_email_format', `${NEW_USER} ('A', 'a@b', 'x')`],
  ['Email có khoảng trắng', 'chk_users_email_format', `${NEW_USER} ('A', 'a b@c.vn', 'x')`],
  ['Email trùng, khác hoa thường', 'uq_users_email', `${NEW_USER} ('A', 'ADMIN@sems.local', 'x')`],
  ['Họ tên 101 ký tự', 'full_name', `${NEW_USER} (REPEAT('ề', 101), 'a@b.vn', 'x')`],
  ['Số điện thoại là chữ', 'chk_users_phone', "UPDATE users SET phone = 'khongcoso1' WHERE id = 7"],
  ['Số điện thoại 3 chữ số', 'chk_users_phone', "UPDATE users SET phone = '1-2-3' WHERE id = 7"],
  ['Cờ khoá tài khoản = 9', 'chk_users_locked', 'UPDATE users SET is_locked = 9 WHERE id = 7'],
  ['Vai trò không tồn tại', 'role', "UPDATE users SET role = 'boss' WHERE id = 7"],
  [
    'Từ chối BTC không nêu lý do',
    'chk_org_reject_reason',
    "UPDATE organizer_profiles SET status = 'rejected', reject_reason = ' ' WHERE id = 1",
  ],
  [
    'Duyệt BTC không có ngày duyệt',
    'chk_org_reviewed',
    "UPDATE organizer_profiles SET status = 'approved', reviewed_at = NULL WHERE id = 1",
  ],
  [
    'Link đặt lại mật khẩu hết hạn trước khi tạo',
    'chk_reset_expiry',
    "INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES (7, REPEAT('a', 64), '2020-01-01')",
  ],
  [
    'Thông báo dẫn ra trang ngoài',
    'chk_notif_link',
    "INSERT INTO notifications (user_id, type, title, link) VALUES (7, 'support', 'x', '//evil.example')",
  ],
  [
    'Hai danh mục trùng tên',
    'uq_cat_name',
    "INSERT INTO categories (name, slug) SELECT name, 'khac' FROM categories LIMIT 1",
  ],
  ['Slug có dấu cách', 'chk_cat_slug', "INSERT INTO categories (name, slug) VALUES ('Khác hẳn', 'a b')"],
  ['Địa điểm sức chứa 0', 'chk_venues_capacity', "INSERT INTO venues (name, address, capacity) VALUES ('a', 'b', 0)"],
  ['Xoá địa điểm đang có sự kiện', 'fk_events_venue_id', 'DELETE v FROM venues v JOIN events e ON e.venue_id = v.id'],
  ['Tên sự kiện rỗng', 'chk_events_title', "UPDATE events SET title = ' ' WHERE id = 1"],
  ['Sự kiện kết thúc trước khi bắt đầu', 'chk_events_time', 'UPDATE events SET end_at = start_at WHERE id = 1'],
  ['Sự kiện kéo dài 50 năm', 'chk_events_range', "UPDATE events SET end_at = '2077-01-01' WHERE id = 1"],
  [
    'Gửi duyệt khi chưa có địa điểm',
    'chk_events_venue',
    "UPDATE events SET venue_id = NULL, status = 'pending' WHERE slug = 'thu-rang-buoc'",
    NEW_EVENT,
  ],
  [
    'Gửi duyệt sự kiện trực tuyến chưa có link',
    'chk_events_online_url',
    "UPDATE events SET mode = 'online', status = 'pending' WHERE slug = 'thu-rang-buoc'",
    NEW_EVENT,
  ],
  [
    'Link javascript:',
    'chk_events_url_format',
    "UPDATE events SET online_url = 'javascript:alert(1)' WHERE slug = 'thu-rang-buoc'",
    NEW_EVENT,
  ],
  [
    'Công bố không có ngày công bố',
    'chk_events_published',
    "UPDATE events SET status = 'published' WHERE slug = 'thu-rang-buoc'",
    NEW_EVENT,
  ],
  [
    'Từ chối sự kiện không nêu lý do',
    'chk_events_reject_reason',
    "UPDATE events SET status = 'rejected' WHERE slug = 'thu-rang-buoc'",
    NEW_EVENT,
  ],
  [
    'Phiên nằm ngoài giờ sự kiện',
    'Phiên phải nằm trong',
    "UPDATE event_sessions SET start_at = '2030-01-01', end_at = '2030-01-02' ORDER BY id LIMIT 1",
  ],
  [
    'Diễn giả của ban tổ chức khác',
    'Diễn giả không thuộc',
    `INSERT INTO session_speakers SELECT s.id, sp.id FROM event_sessions s
     JOIN events e ON e.id = s.event_id JOIN speakers sp ON sp.organizer_id <> e.organizer_id LIMIT 1`,
  ],
  ['Loại vé 0 chỗ', 'chk_tt_quantity', `${NEW_TYPE} (1, 'Thử', 0, 0)`],
  ['Số vé âm', 'quantity', `${NEW_TYPE} (1, 'Thử', 0, -5)`],
  ['Giá vé 500 đồng', 'chk_tt_price', `${NEW_TYPE} (1, 'Thử', 500, 5)`],
  [
    'Hai loại vé trùng tên',
    'uq_tt_event_name',
    'INSERT INTO ticket_types (event_id, name, quantity) SELECT event_id, UPPER(name), 5 FROM ticket_types LIMIT 1',
  ],
  [
    'Hạn bán trước lúc mở bán',
    'chk_tt_sale_window',
    "UPDATE ticket_types SET sale_start_at = '2027-02-01', sale_end_at = '2027-01-01' ORDER BY id LIMIT 1",
  ],
  ['Bán quá số vé', 'chk_tt_sold', 'UPDATE ticket_types SET sold = quantity + 1 ORDER BY id LIMIT 1'],
  [
    'Đơn đã trả tiền không có giờ trả',
    'chk_orders_paid',
    "UPDATE orders SET paid_at = NULL WHERE status = 'paid' ORDER BY id LIMIT 1",
  ],
  [
    'Đơn giữ chỗ không có hạn',
    'chk_orders_pending',
    "INSERT INTO orders (order_code, user_id, event_id) VALUES ('THU', 7, 1)",
  ],
  [
    'Đơn chứa loại vé của sự kiện khác',
    'Loại vé không thuộc',
    `INSERT INTO order_items (order_id, ticket_type_id, quantity, unit_price)
     SELECT o.id, tt.id, 1, 0 FROM orders o JOIN ticket_types tt ON tt.event_id <> o.event_id LIMIT 1`,
  ],
  [
    'Một đơn ghi hai dòng cùng loại vé',
    'uq_oi_order_type',
    `INSERT INTO order_items (order_id, ticket_type_id, quantity, unit_price)
     SELECT order_id, ticket_type_id, 1, 0 FROM order_items LIMIT 1`,
  ],
  ['Vé khác sự kiện với đơn', 'fk_tk_', `UPDATE tickets SET event_id = IF(event_id = 1, 2, 1) ${ONE_TICKET}`],
  [
    'Vé khác người mua với đơn',
    'fk_tk_order_owner',
    `INSERT INTO tickets (order_id, ticket_type_id, event_id, user_id, qr_token)
     SELECT order_id, ticket_type_id, event_id, IF(user_id = 7, 8, 7), REPEAT('a', 64) FROM tickets LIMIT 1`,
  ],
  [
    'Mã QR không phải hex',
    'chk_tickets_qr',
    `INSERT INTO tickets (order_id, ticket_type_id, event_id, user_id, qr_token)
     SELECT order_id, ticket_type_id, event_id, user_id, REPEAT('z', 64) FROM tickets LIMIT 1`,
  ],
  [
    'Sang tên vé đã phát hành',
    'Không đổi được mã QR',
    `UPDATE tickets SET user_id = IF(user_id = 7, 8, 7) ${ONE_TICKET}`,
  ],
  ['Huỷ vé không ghi giờ huỷ', 'chk_tickets_cancelled', `UPDATE tickets SET status = 'cancelled' ${ONE_TICKET}`],
  [
    'Huỷ vé đã check-in',
    'đã check-in',
    "UPDATE tickets SET status = 'cancelled', cancelled_at = NOW() WHERE id IN (SELECT ticket_id FROM checkins) LIMIT 1",
  ],
  [
    'Dùng lại vé đã huỷ',
    'không dùng lại',
    "UPDATE tickets SET status = 'valid', cancelled_at = NULL WHERE status = 'cancelled' LIMIT 1",
    `UPDATE tickets SET status = 'cancelled', cancelled_at = NOW() ${ONE_TICKET}`,
  ],
  [
    'Check-in vé đã huỷ',
    'Vé đã bị huỷ',
    "INSERT INTO checkins (ticket_id, event_id, checked_in_by) SELECT id, event_id, 1 FROM tickets WHERE status = 'cancelled' LIMIT 1",
    `UPDATE tickets SET status = 'cancelled', cancelled_at = NOW() ${ONE_TICKET}`,
  ],
  [
    'Check-in một vé hai lần',
    'uq_checkin_ticket',
    'INSERT INTO checkins (ticket_id, event_id, checked_in_by) SELECT ticket_id, event_id, 1 FROM checkins LIMIT 1',
  ],
  [
    'Check-in ghi sai sự kiện',
    'fk_ci_ticket_event',
    `INSERT INTO checkins (ticket_id, event_id, checked_in_by)
     SELECT t.id, e.id, 1 FROM tickets t JOIN events e ON e.id <> t.event_id WHERE t.id NOT IN (SELECT ticket_id FROM checkins) LIMIT 1`,
  ],
  [
    'Video trả phí giá 0',
    'chk_videos_paid_price',
    "UPDATE videos SET visibility = 'paid', price = 0 ORDER BY id LIMIT 1",
  ],
  [
    'Video gắn phiên của sự kiện khác',
    'Phiên không thuộc',
    'UPDATE videos v JOIN event_sessions s ON s.event_id <> v.event_id SET v.session_id = s.id WHERE v.id = 1',
  ],
  [
    'Hai chương cùng mốc giây',
    'uq_chapters_start',
    "INSERT INTO video_chapters (video_id, start_seconds, title) SELECT video_id, start_seconds, 'x' FROM video_chapters LIMIT 1",
  ],
  [
    'Mốc chương vượt độ dài video',
    'Mốc chương vượt',
    "INSERT INTO video_chapters (video_id, start_seconds, title) VALUES (1, 999999, 'x')",
  ],
  ['Bình luận rỗng', 'chk_vc_content', "INSERT INTO video_comments (video_id, user_id, content) VALUES (1, 7, ' ')"],
  [
    'Q&A gắn phiên của sự kiện khác',
    'Phiên trình bày không thuộc',
    `INSERT INTO qa_sessions (event_id, session_id, title, code, created_by)
     SELECT e.id, s.id, 'x', 'THU', 4 FROM events e JOIN event_sessions s ON s.event_id <> e.id LIMIT 1`,
  ],
  [
    'Đóng Q&A không ghi giờ đóng',
    'chk_qas_closed',
    "INSERT INTO qa_sessions (event_id, title, code, status, created_by) VALUES (1, 'x', 'THU', 'closed', 4)",
  ],
  [
    'Câu hỏi rỗng',
    'chk_qaq_content',
    "INSERT INTO qa_questions (qa_session_id, display_name, content) SELECT id, 'a', '' FROM qa_sessions LIMIT 1",
  ],
  ['Phiên chat không có chủ', 'chk_cs_owner', "INSERT INTO chat_sessions (mode) VALUES ('agent')"],
  ['Phản hồi 6 sao', 'chk_fb_rating', 'UPDATE feedbacks SET rating = 6 ORDER BY id LIMIT 1'],
  [
    'Phản hồi lần hai cho cùng sự kiện',
    'uq_feedback',
    'INSERT INTO feedbacks (event_id, user_id, rating) SELECT event_id, user_id, 5 FROM feedbacks LIMIT 1',
  ],
  [
    'Phản hồi của người chưa check-in',
    'Chỉ người đã check-in',
    `INSERT INTO feedbacks (event_id, user_id, rating)
     SELECT e.id, 7, 5 FROM events e WHERE NOT EXISTS (SELECT 1 FROM tickets t WHERE t.event_id = e.id AND t.user_id = 7) LIMIT 1`,
  ],
  ['Độ tin cậy cảm xúc 1,5', 'chk_fb_score', 'UPDATE feedbacks SET sentiment_score = 1.5 ORDER BY id LIMIT 1'],
  [
    'Sửa nhật ký quản trị',
    'Không sửa được nhật ký',
    "UPDATE audit_logs SET action = 'x' ORDER BY id DESC LIMIT 1",
    "INSERT INTO audit_logs (actor_id, action, target_type) VALUES (1, 'thu', 'thu')",
  ],
];

async function main() {
  const triggers = await db.one(
    'SELECT COUNT(*) AS n FROM information_schema.triggers WHERE trigger_schema = DATABASE()',
  );
  assert.ok(triggers.n >= 12, 'Chưa nạp trigger: chạy npm run db:procedures');
  const failures = [];
  const conn = await db.pool.getConnection();
  try {
    for (const [label, expected, sql, ...setup] of CASES) {
      await conn.beginTransaction();
      try {
        for (const s of setup) await conn.query(s);
        const [r] = await conn.query(sql).catch((err) => {
          if (!err.message.includes(expected)) failures.push(`${label}: mong ${expected}, nhận "${err.message}"`);
          return [null];
        });
        if (r) failures.push(`${label}: KHÔNG bị chặn (${r.affectedRows} dòng)`);
      } finally {
        await conn.rollback();
      }
    }
  } finally {
    conn.release();
  }
  if (failures.length) throw new Error(`${failures.length}/${CASES.length} luật sai:\n- ${failures.join('\n- ')}`);
  console.info(`✔ ${CASES.length}/${CASES.length} dữ liệu vô lý ghi thẳng vào CSDL đều bị đúng ràng buộc chặn`);

  // Số liệu dẫn xuất trong seed phải khớp dữ liệu gốc.
  const drift = await db.query(
    `SELECT tt.id FROM ticket_types tt
      WHERE tt.sold <> (SELECT COUNT(*) FROM tickets t WHERE t.ticket_type_id = tt.id AND t.status = 'valid')
                     + (SELECT COALESCE(SUM(oi.quantity), 0) FROM order_items oi JOIN orders o ON o.id = oi.order_id
                         WHERE oi.ticket_type_id = tt.id AND o.status = 'pending')`,
  );
  assert.deepEqual(drift, [], 'ticket_types.sold lệch số vé thật');
  const totals = await db.query(
    `SELECT o.id FROM orders o
      WHERE o.total_amount <> (SELECT COALESCE(SUM(quantity * unit_price), 0) FROM order_items WHERE order_id = o.id)`,
  );
  assert.deepEqual(totals, [], 'orders.total_amount lệch tổng các dòng');
  console.info('✔ Số vé đã bán và tổng tiền đơn khớp dữ liệu gốc');
}

main()
  .catch((err) => {
    console.error(`✘ ${err.message}`);
    process.exitCode = 1;
  })
  .finally(() => process.exit(process.exitCode || 0));
