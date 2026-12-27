// Chuẩn phân trang chung: ?page=1&limit=12, limit tối đa 50.
const MAX_PAGE = 1000000; // ?page=9999… khổng lồ làm OFFSET thành số mũ, MySQL báo lỗi cú pháp

function getPaging(query, defaultLimit = 12) {
  const page = Math.min(MAX_PAGE, Math.max(1, parseInt(query.page, 10) || 1));
  const limit = Math.min(50, Math.max(1, parseInt(query.limit, 10) || defaultLimit));
  return { page, limit, offset: (page - 1) * limit };
}

function buildMeta({ page, limit }, total) {
  return { page, limit, total, total_pages: Math.max(1, Math.ceil(total / limit)) };
}

module.exports = { getPaging, buildMeta };
