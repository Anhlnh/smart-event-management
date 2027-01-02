// Tìm kiếm theo từ khoá cho tiếng Việt, chạy trong bộ nhớ Node (không cần ai-service). Dùng ở events.search.js (AI01)
// làm phương án dự phòng. Hàm thuần: không đụng DB, không đụng req/res.
//   - BM25 trên từ đơn và cặp từ liền nhau (đa số từ tiếng Việt có hai âm tiết), tiêu đề nặng hơn mô tả.
//   - Gõ không dấu vẫn tìm được; gõ có dấu thì ưu tiên đúng dấu ("đêm nhạc" không ra "đếm vật thể").
//   - Từ đồng nghĩa/viết tắt thường gặp, tự sửa lỗi gõ một, hai chữ cái.
const K1 = 1.2;
const B = 0.6;

const fold = (s) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');

const tokenize = (text) =>
  String(text || '')
    .normalize('NFC')
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) || [];

// Từ không mang nghĩa khi tìm. "su", "kien" nằm ở cụm từ rỗng bên dưới vì tách riêng thì vẫn có nghĩa ("sự nghiệp").
const STOP = new Set(
  (
    'cho của và các những về có là để ở tại với trong một khi được từ đến này như nào gì mình tôi bạn người buổi tìm muốn ' +
    'cần hãy giúp xem lại không chưa đã đang sẽ rất thì mà ra vào lên bằng theo do vì nên hay hoặc cùng giữa mỗi cái việc ' +
    'phần dựa trên the of and a an to for in on with is'
  ).split(' '),
);
const EMPTY_PHRASES = [
  /(?<![\p{L}\p{N}])(?:sự kiện|su kien|chương trình|chuong trinh|hoạt động|hoat dong)(?![\p{L}\p{N}])/gu,
];

// Mỗi nhóm là các cách gọi cùng một thứ. Viết có dấu; so khớp trên bản không dấu.
const SYNONYMS = [
  ['ai', 'trí tuệ nhân tạo', 'artificial intelligence'],
  ['học máy', 'machine learning', 'ml'],
  ['học sâu', 'deep learning'],
  ['llm', 'mô hình ngôn ngữ lớn'],
  ['nlp', 'xử lý ngôn ngữ tự nhiên'],
  ['thị giác máy tính', 'computer vision'],
  ['khởi nghiệp', 'startup', 'start up'],
  ['gọi vốn', 'đầu tư', 'pitching'],
  ['bóng đá', 'đá bóng', 'đá banh'],
  ['ca nhạc', 'âm nhạc', 'đêm nhạc', 'văn nghệ', 'acoustic'],
  ['việc làm', 'tuyển dụng', 'thực tập'],
  ['cv', 'hồ sơ xin việc'],
  ['cựu sinh viên', 'alumni'],
  ['khmt', 'khoa học máy tính'],
  ['mhx', 'mùa hè xanh'],
  ['xtn', 'xuân tình nguyện'],
  ['giao diện', 'ui', 'ux'],
  ['điện thoại', 'mobile', 'di động'],
  ['thuyết trình', 'presentation'],
  ['lập trình', 'code', 'coding'],
  ['real time', 'realtime', 'thời gian thực'],
  ['về nguồn', 'liệt sĩ', 'nghĩa trang'],
  ['sức khoẻ', 'sức khỏe'],
  ['cuộc thi', 'contest', 'giải đấu'],
  ['du học', 'sau đại học'],
].map((group) => group.map((p) => fold(p)));

const stripEmpty = (query) =>
  EMPTY_PHRASES.reduce(
    (s, re) => s.replace(re, ' '),
    String(query || '')
      .normalize('NFC')
      .toLowerCase(),
  );

/** Câu còn từ nào đáng tìm không, sau khi bỏ hư từ và các cụm chung chung như "sự kiện". */
const hasKeywords = (query) => tokenize(stripEmpty(query)).some((t) => !STOP.has(t));

/** Khoảng cách sửa (có đổi chỗ hai chữ liền nhau), dừng sớm khi vượt max. */
function editDistance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2 = [];
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    let low = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev.at(j) + 1, row.at(j - 1) + 1, prev.at(j - 1) + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2.at(j - 2) + 1);
      row.push(v);
      low = Math.min(low, v);
    }
    if (low > max) return max + 1;
    prev2 = prev;
    prev = row;
  }
  return prev.at(-1);
}

// "máy tính" luôn là một từ nên "máy" không ghép với chữ đứng trước: "khoa học máy tính" không chứa cụm "học máy".
const splitsWord = (tokens, i) => fold(tokens.at(i + 1)) === 'may' && fold(tokens[i + 2] || '') === 'tinh';
const bigrams = (tokens) => tokens.slice(1).flatMap((t, i) => (splitsWord(tokens, i) ? [] : [`${tokens.at(i)} ${t}`]));

/**
 * Lập chỉ mục. docs: [{ id, fields: [{ text, weight }] }].
 * Mỗi trường được đếm riêng rồi cộng theo trọng số; cặp từ không nối qua hai trường.
 */
function buildIndex(docs) {
  const df = new Map();
  const words = new Set();
  const written = new Map(); // dạng không dấu → cách viết có dấu gặp đầu tiên, để hiện câu đã sửa cho đúng chính tả
  const items = docs.map((doc) => {
    const tf = new Map();
    let len = 0;
    for (const { text, weight } of doc.fields) {
      const raw = tokenize(text);
      const plain = raw.map(fold);
      len += raw.length;
      plain.forEach((t, i) => {
        words.add(t);
        if (!written.has(t) || written.get(t) === t) written.set(t, raw.at(i));
      });
      // '=' đánh dấu dạng có dấu, để phân biệt với dạng không dấu.
      const terms = [...plain, ...bigrams(plain), ...raw.map((t) => `=${t}`), ...bigrams(raw).map((t) => `=${t}`)];
      for (const t of terms) tf.set(t, (tf.get(t) || 0) + weight);
    }
    for (const t of tf.keys()) df.set(t, (df.get(t) || 0) + 1);
    return { id: doc.id, tf, len };
  });
  const avgLen = items.reduce((s, d) => s + d.len, 0) / Math.max(items.length, 1);
  return { items, df, words: [...words], written, avgLen };
}

const SYNONYM_WORDS = new Set(SYNONYMS.flat().flatMap((p) => p.split(' ')));

/**
 * Từ gần nhất trong kho khi người dùng gõ sai. Chỉ thử với từ dài từ 4 chữ cái, chữ đầu phải đúng.
 * Nhiều từ gần ngang nhau thì chọn từ hay đi với từ đứng cạnh: "khởi nghệp" → "nghiệp", không phải "nghe".
 */
function correct(index, word, before, after) {
  if (word.length < 4 || /\d/.test(word) || index.df.has(word) || SYNONYM_WORDS.has(word)) return null;
  const max = word.length >= 8 ? 2 : 1;
  const df = (term) => index.df.get(term) || 0;
  let best = null;
  for (const w of index.words) {
    if (w.length < 4 || w[0] !== word[0]) continue;
    const d = editDistance(word, w, max);
    if (d > max) continue;
    const near = (before ? df(`${before} ${w}`) : 0) + (after ? df(`${w} ${after}`) : 0);
    const rank = near * 1000 - d * 100 + Math.min(df(w), 99);
    if (!best || rank > best.rank) best = { w, rank };
  }
  return best && best.w;
}

/**
 * Phân tích câu tìm thành các ý; mỗi ý là danh sách cách viết [{ term, weight }] và chỉ tính cách khớp tốt nhất.
 * Trả { concepts, corrected } với corrected là câu đã sửa lỗi gõ (null nếu không sửa gì).
 */
function parseQuery(index, query) {
  const all = tokenize(stripEmpty(query));
  const kept = all.filter((t) => !STOP.has(t));
  const raw = kept.length ? kept : all;
  const fixes = new Map();
  raw.forEach((t, i) => {
    const fix = correct(index, fold(t), i > 0 ? fold(raw.at(i - 1)) : '', fold(raw.at(i + 1) || ''));
    if (fix) fixes.set(t, fix);
  });
  const plain = raw.map((t) => fixes.get(t) || fold(t));
  const accented = raw.some((t) => fold(t) !== t);
  // Câu có dấu: khớp đúng dấu được đủ điểm, chỉ khớp phần không dấu được ít điểm hơn hẳn.
  // Chữ gõ thiếu dấu giữa câu có dấu ("lập trinh web") thì không trừ điểm phần đó.
  const variants = (exact, loose, weight) =>
    accented && exact !== null
      ? [
          { term: `=${exact}`, weight },
          { term: loose, weight: weight * (exact.split(' ').some((t) => fold(t) === t) ? 1 : 0.25) },
        ]
      : [{ term: loose, weight }];

  const joined = ` ${plain.join(' ')} `;
  const synonymsOf = (phrase) => {
    const group = SYNONYMS.find((g) => g.includes(phrase));
    return group ? group.filter((p) => p !== phrase) : [];
  };
  const phraseTerms = (phrase, weight) => {
    const parts = phrase.split(' ');
    if (parts.length <= 2) return [{ term: phrase, weight }];
    const pairs = bigrams(parts);
    return pairs.map((term) => ({ term, weight: weight / pairs.length, all: true }));
  };

  const concepts = [];
  const pairs = plain.slice(1).flatMap((t, i) => {
    if (splitsWord(plain, i)) return [];
    const exact = raw.slice(i, i + 2);
    const loose = `${plain.at(i)} ${t}`;
    return [{ i, loose, options: variants(exact.some((w) => fixes.has(w)) ? null : exact.join(' '), loose, 1) }];
  });
  // Từ ghép đã biết ("học máy", "bóng đá") tính là một ý: tài liệu có "học" và "máy" nằm rời nhau không được coi là khớp.
  const inPhrase = new Set();
  for (const { i, loose, options } of pairs) {
    if (inPhrase.has(i) || !SYNONYMS.some((g) => g.includes(loose))) continue;
    inPhrase.add(i).add(i + 1);
    const same = synonymsOf(loose).filter((p) => p.split(' ').length <= 2);
    concepts.push({ weight: 2, options: [...options, ...same.map((term) => ({ term, weight: 0.8 }))] });
  }
  plain.forEach((p, i) => {
    if (inPhrase.has(i)) return;
    concepts.push({ weight: 1, options: variants(fixes.has(raw.at(i)) ? null : raw.at(i), p, 1) });
  });
  for (const { options } of pairs) concepts.push({ weight: 1.6, options, bonus: true });
  for (const group of SYNONYMS) {
    for (const phrase of group) {
      if (!joined.includes(` ${phrase} `)) continue;
      const alternatives = synonymsOf(phrase).map((s) => phraseTerms(s, 0.8));
      concepts.push({ weight: 1.8, groups: alternatives, bonus: true });
      break;
    }
  }
  const last = plain.at(-1);
  if (last && last.length >= 3 && !index.df.has(last)) {
    const starts = index.words.filter((w) => w.startsWith(last)).slice(0, 8);
    if (starts.length) concepts.push({ weight: 0.8, options: starts.map((term) => ({ term, weight: 1 })) });
  }
  const corrected = fixes.size
    ? tokenize(query)
        .map((t) => (fixes.has(t) ? index.written.get(fixes.get(t)) : t))
        .join(' ')
    : null;
  return { concepts, corrected, size: plain.length };
}

/**
 * Tìm trong chỉ mục. Trả { results: [{ id, score }], corrected }, điểm giảm dần.
 * Bỏ các tài liệu khớp quá ít so với câu tìm hoặc kém xa kết quả tốt nhất, để không lẫn kết quả lạc đề.
 */
function searchIndex(index, query, { minRatio = 0.28 } = {}) {
  const { concepts, corrected, size } = parseQuery(index, query);
  if (!size) return { results: [], corrected: null };
  // Câu một, hai từ phải khớp gần trọn: "nấu ăn" không được ra sự kiện chỉ có chữ "ăn".
  const minCoverage = size <= 2 ? 0.55 : 0.3;
  const n = index.items.length;
  const idf = (term) => {
    const d = index.df.get(term) || 0;
    return d ? Math.log(1 + (n - d + 0.5) / (d + 0.5)) : 0;
  };
  // Từ không có trong kho vẫn được tính vào mẫu số của độ phủ: câu toàn từ lạ thì không có kết quả.
  const unknown = Math.log(1 + n);
  const base = concepts.filter((c) => !c.bonus);
  const best = (c) => Math.max(...c.options.map((o) => idf(o.term) * o.weight)) || unknown;
  const total = base.reduce((s, c) => s + best(c), 0) || 1;

  const scoreTerm = (doc, { term, weight }) => {
    const tf = doc.tf.get(term);
    if (!tf) return 0;
    return weight * idf(term) * ((tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * doc.len) / index.avgLen)));
  };
  const scored = [];
  for (const doc of index.items) {
    let score = 0;
    let covered = 0;
    let bySynonym = false;
    for (const c of concepts) {
      let s;
      if (c.groups) {
        s = Math.max(
          0,
          ...c.groups.map((terms) => {
            const parts = terms.map((t) => scoreTerm(doc, t));
            return parts.every((v) => v > 0) ? parts.reduce((a, b) => a + b, 0) : 0;
          }),
        );
        if (s > 0) bySynonym = true;
      } else {
        s = Math.max(...c.options.map((o) => scoreTerm(doc, o)));
        if (!c.bonus && s > 0)
          covered += Math.max(...c.options.map((o) => (doc.tf.has(o.term) ? idf(o.term) * o.weight : 0)));
      }
      score += s * c.weight;
    }
    const coverage = covered / total;
    if (score > 0 && (coverage >= minCoverage || bySynonym)) {
      scored.push({ id: doc.id, score: score * (0.4 + 0.6 * Math.min(1, coverage)) });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  const top = scored.length ? scored[0].score : 0;
  return { results: scored.filter((r) => r.score >= top * minRatio), corrected };
}

/** Câu chung chung kiểu "sự kiện", "chương trình": không có từ khoá nhưng người dùng muốn xem danh sách. */
const isGeneric = (query) =>
  !hasKeywords(query) && EMPTY_PHRASES.some((re) => String(query).toLowerCase().search(re) >= 0);

module.exports = { buildIndex, isGeneric, hasKeywords, searchIndex };
