/* global module */
/* poster-art.js — chọn hình minh hoạ và tông màu áp phích cho sự kiện, video chưa có ảnh (public/img/poster-art.svg).
   Dùng chung hai phía để cùng một sự kiện luôn ra cùng một hình:
   - Server: src/utils/posterArt.js require file này; view gọi posterArt(title, category), posterTone(id).
   - Trình duyệt: window.ssPosterArt, thêm element(title, category) tạo sẵn thẻ <svg>.
   Thêm hình mới: vẽ một <symbol> trong poster-art.svg rồi thêm luật ở RULES. */
(function (root) {
  'use strict';

  // Xếp từ cụ thể tới chung: luật khớp đầu tiên thắng.
  const RULES = [
    [/alumni/, 'spread'],
    [/chatbot|mô hình ngôn ngữ|ngôn ngữ tự nhiên|\bnlp\b|\bllm\b/, 'chat'],
    [/khuếch tán|sinh ảnh|nhiếp ảnh|triển lãm/, 'diff'],
    [/thị giác|đếm vật thể|nhận dạng/, 'count'],
    [/hackathon|24 giờ/, 'hack'],
    [/từ notebook|mlops|phân tích dữ liệu|dữ liệu/, 'drift'],
    [/thi đấu|thuật toán|đồ thị|\bucpc\b|wecode|lập trình thi/, 'graph'],
    [/devops|docker|ci\/cd|\bgit\b|github/, 'ops'],
    [/giao diện|ui\/ux|figma|react native|điện thoại/, 'ui'],
    [/toeic|thi thử/, 'exam'],
    [/\bcv\b|phỏng vấn|việc làm|tuyển dụng|career|nghề nghiệp|trainee/, 'cv'],
    [/gọi vốn|nhà đầu tư|hạt giống|demo day/, 'seed'],
    [/startup|khởi nghiệp|pháp lý|ý tưởng/, 'startup'],
    [/marketing|socket|real-time|an toàn thông tin|truyền thông/, 'spread'],
    [/bóng đá|cs league|cờ vua|thể thao/, 'sport'],
    [/acoustic|âm nhạc|đêm nhạc/, 'music'],
    [/hội trại|\bcs2\b|cắm trại/, 'camp'],
    [/mùa h[èẻ] xanh|tình nguyện|về nguồn|xuân|thiện nguyện|chiến dịch/, 'field'],
    [/học máy|machine learning|trí tuệ nhân tạo|\bai\b/, 'ml'],
    [/thuyết trình|đại hội|hội nghị|lễ |gặp mặt|tập huấn|seminar|talkshow|gian hàng/, 'slide'],
  ];

  const BY_CATEGORY = [
    [/công nghệ/, 'ml'],
    [/khởi nghiệp/, 'startup'],
    [/kỹ năng|học thuật|đoàn/, 'slide'],
    [/thể thao/, 'sport'],
    [/tuyển dụng|nghề/, 'cv'],
    [/tình nguyện/, 'field'],
  ];

  /** Tên hình trong poster-art.svg cho một sự kiện (hoặc video, truyền tên sự kiện của video). */
  function posterArt(title, category) {
    const name = String(title || '')
      .normalize('NFC')
      .toLowerCase();
    const group = String(category || '')
      .normalize('NFC')
      .toLowerCase();
    const hit = RULES.find(([re]) => re.test(name)) || BY_CATEGORY.find(([re]) => re.test(group));
    return hit ? hit[1] : 'spread';
  }

  /** Tông nền 1–4 theo mã sự kiện, để các thẻ cạnh nhau không trùng màu. */
  const posterTone = (id) => ((Number(id) || 0) % 4) + 1;

  const lib = { posterArt, posterTone };

  if (typeof module === 'object' && module.exports) {
    module.exports = lib;
    return;
  }

  const SVG = 'http://www.w3.org/2000/svg';
  const sprite = (document.currentScript && document.currentScript.dataset.sprite) || '/img/poster-art.svg';

  /** Thẻ <svg> hình minh hoạ, giống partial components/art.ejs. */
  lib.element = function (title, category) {
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('class', 'ss-art');
    svg.setAttribute('viewBox', '0 0 400 400');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(SVG, 'use');
    use.setAttribute('href', `${sprite}#${posterArt(title, category)}`);
    svg.append(use);
    return svg;
  };
  root.ssPosterArt = lib;
})(typeof window === 'undefined' ? globalThis : window);
