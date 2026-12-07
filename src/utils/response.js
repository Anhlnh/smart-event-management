// Gắn res.ok() để mọi API trả cùng một format: { ok: true, data, meta? }.
// Lỗi KHÔNG trả ở đây: throw AppError, error middleware sẽ định dạng.
function responseHelpers(req, res, next) {
  res.ok = (data = null, meta = undefined) => {
    const body = { ok: true, data };
    if (meta) body.meta = meta;
    return res.json(body);
  };
  res.created = (data = null) => res.status(201).json({ ok: true, data });
  next();
}

module.exports = { responseHelpers };
