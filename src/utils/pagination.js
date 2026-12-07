// Chuẩn phân trang chung: ?page=1&limit=12, limit tối đa 50.
function getPaging(query, defaultLimit = 12) {
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const limit = Math.min(50, Math.max(1, parseInt(query.limit, 10) || defaultLimit));
  return { page, limit, offset: (page - 1) * limit };
}

function buildMeta({ page, limit }, total) {
  return { page, limit, total, total_pages: Math.max(1, Math.ceil(total / limit)) };
}

module.exports = { getPaging, buildMeta };
