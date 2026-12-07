// JSON Schema cho AI03 (tạo sự kiện từ poster). Khớp EventDraft trong docs/API_CONTRACT.md mục 4.
// Mọi trường cho phép null: AI không chắc thì để null, giao diện tô vàng để ban tổ chức điền.
const nullableString = { type: ['string', 'null'] };
const dateTime = { type: ['string', 'null'], description: 'Định dạng "YYYY-MM-DD HH:mm:ss", giờ Việt Nam' };

module.exports = {
  type: 'object',
  properties: {
    title: nullableString,
    category_hint: nullableString,
    mode: { type: ['string', 'null'], enum: ['offline', 'online', 'hybrid', null] },
    venue: nullableString,
    online_url: nullableString,
    start_at: dateTime,
    end_at: dateTime,
    sessions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: nullableString,
          start_at: dateTime,
          end_at: dateTime,
          speaker_names: { type: 'array', items: { type: 'string' } },
        },
        required: ['title', 'start_at', 'end_at', 'speaker_names'],
      },
    },
    speakers: {
      type: 'array',
      items: {
        type: 'object',
        properties: { name: { type: 'string' }, title: nullableString },
        required: ['name', 'title'],
      },
    },
    ticket_types: {
      type: 'array',
      items: {
        type: 'object',
        properties: { name: { type: 'string' }, price: { type: ['integer', 'null'], minimum: 0 } },
        required: ['name', 'price'],
      },
    },
    description: nullableString,
  },
  required: [
    'title',
    'category_hint',
    'mode',
    'venue',
    'online_url',
    'start_at',
    'end_at',
    'sessions',
    'speakers',
    'ticket_types',
    'description',
  ],
};
