// AI02 — dùng cùng quy tắc khi chạy công cụ và khi chấm tham số của Gemini.
const { TOOLS } = require('./tools');

const schemas = new Map(TOOLS.map((tool) => [tool.name, tool.parametersJsonSchema]));

function validDate(value) {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  // JavaScript tự đổi 30/02 sang tháng 3. So lại ngày UTC để loại ngày không tồn tại.
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Chỉ lấy trường trong khai báo công cụ. Trả null nếu không có công cụ tương ứng. */
function parseToolArgs(name, args = {}, { capLimit = false } = {}) {
  const schema = schemas.get(name);
  if (!schema) return null;
  const values = {};
  const errors = {};
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    return { values, errors: { args: 'Tham số công cụ phải là một đối tượng.' } };
  }

  for (const [key, rule] of Object.entries(schema.properties)) {
    const raw = Object.hasOwn(args, key) ? args[key] : undefined;
    if (raw === undefined && !schema.required?.includes(key)) continue;
    const text = typeof raw === 'string' ? raw.trim() : '';
    if (rule.type === 'integer') {
      const number = /^\d+$/.test(text) ? Number(text) : raw;
      if (!Number.isSafeInteger(number) || number < (rule.minimum ?? 1)) {
        errors[key] = `${key} phải là số nguyên dương.`;
      } else if (rule.maximum !== undefined && number > rule.maximum) {
        // Khi chạy vẫn trả tối đa 5 thẻ. Khi chấm, yêu cầu vượt giới hạn là tham số sai.
        if (capLimit && key === 'limit') values[key] = rule.maximum;
        else errors[key] = `${key} không được vượt quá ${rule.maximum}.`;
      } else values[key] = number;
      continue;
    }

    const value = rule.enum || key === 'category_slug' ? text.toLowerCase() : text;
    if (!value) {
      errors[key] = `${key} phải là chuỗi có nội dung.`;
    } else if (rule.enum && !rule.enum.includes(value)) {
      errors[key] = `${key} chỉ nhận một trong các giá trị ${rule.enum.join(', ')}.`;
    } else if ((key === 'from_date' || key === 'to_date') && !validDate(value)) {
      errors[key] = `${key} phải là ngày hợp lệ theo dạng YYYY-MM-DD.`;
    } else if (key === 'category_slug' && !/^[a-z0-9-]{1,100}$/.test(value)) {
      errors[key] = 'category_slug chỉ gồm chữ không dấu, số và dấu gạch ngang, tối đa 100 ký tự.';
    } else if (key === 'query' || key === 'question') {
      const [min, max] = name === 'ask_event_docs' ? [3, 500] : [1, 300];
      const length = Array.from(value).length;
      if (length < min || length > max) errors[key] = `${key} phải dài từ ${min} đến ${max} ký tự.`;
    }
    if (!errors[key]) values[key] = value;
  }
  if (values.from_date && values.to_date && values.from_date > values.to_date) {
    errors.to_date = 'to_date phải cùng ngày hoặc sau from_date.';
  }
  return { values, errors };
}

module.exports = { parseToolArgs };
