// P6.05 — kiểm thử trên MySQL riêng với schema SEMS. Chạy node database/tests/support-flow.js.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const bcrypt = require('bcryptjs');
const db = require('../../src/config/db');
const support = require('../../src/modules/support/support.service');

async function main() {
  const users = [];
  async function createUser(role) {
    const name = `Thử hỗ trợ ${role}`;
    const email = `${randomUUID()}@sems.local`;
    const result = await db.query('INSERT INTO users (full_name, email, password_hash, role) VALUES (?, ?, ?, ?)', [
      name,
      email,
      await bcrypt.hash(randomUUID(), 10),
      role,
    ]);
    users.push(result.insertId);
    return { id: result.insertId, full_name: name, email, role };
  }

  try {
    const user = await createUser('attendee');
    const staff = await createUser('admin');
    const agent = await db.query("INSERT INTO chat_sessions (user_id, mode) VALUES (?, 'agent')", [user.id]);
    await db.query("INSERT INTO chat_messages (session_id, sender, content) VALUES (?, 'user', ?)", [
      agent.insertId,
      'Cần tra cứu vé',
    ]);
    const requests = await Promise.all(
      Array.from({ length: 6 }, () => support.requestSupport(user, { agentSessionId: agent.insertId })),
    );
    const id = requests[0].support_session_id;
    assert.equal(requests.filter((r) => r.created).length, 1, 'Chỉ tạo một phiên khi nhiều tab cùng yêu cầu');
    assert.ok(requests.every((r) => r.support_session_id === id && r.status === 'waiting'));
    await support.accept(staff, id);
    const connected = await support.getSession(staff, id);
    assert.equal(connected.staff_id, staff.id);
    assert.equal(connected.agent_history[0].content, 'Cần tra cứu vé');
    assert.equal((await support.sendMessage(staff, id, 'Chào bạn')).sender, 'staff');

    // Tin đang gửi có thể đến trước lệnh đóng, nhưng không được ghi sau tin kết thúc.
    const [sent, ...closed] = await Promise.allSettled([
      support.sendMessage(user, id, 'Cảm ơn'),
      support.close(staff, id),
      support.close(user, id),
    ]);
    assert.ok(closed.every((r) => r.status === 'fulfilled'));
    if (sent.status === 'rejected') assert.equal(sent.reason.code, 'CONFLICT');
    await assert.rejects(support.sendMessage(staff, id, 'Gửi muộn'), { code: 'CONFLICT' });
    const session = await support.getSession(user, id);
    assert.equal(session.status, 'closed');
    assert.equal(session.messages.filter((m) => m.sender === 'system' && m.content.includes('đã đóng')).length, 1);
    assert.match(session.messages.at(-1).content, /đã đóng/);
    assert.equal(await support.getCurrent(user), null);
    assert.notEqual((await support.requestSupport(user)).support_session_id, id);
    console.info('✔ Yêu cầu đồng thời, nhận phiên, lịch sử trợ lý, gửi và đóng đồng thời, mở phiên mới');
  } finally {
    if (users.length) {
      await db.query('DELETE FROM chat_sessions WHERE user_id IN (?)', [users]);
      await db.query('DELETE FROM users WHERE id IN (?)', [users]);
    }
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => db.pool.end());
