/* organizer-stats.js — trang O11 (P5.11): vẽ 6 biểu đồ Chart.js từ data-stats. Màu lấy từ biến CSS trong tokens.css. */
(function () {
  'use strict';
  const sel = document.querySelector('[data-autosubmit]');
  if (sel) sel.addEventListener('change', () => sel.form.submit());

  const root = document.getElementById('statsCharts');
  if (!root || typeof window.Chart === 'undefined') return;
  const s = JSON.parse(root.dataset.stats);
  const charts = [];

  function draw(id, hasData, config) {
    if (!hasData) {
      document.getElementById(id).closest('.ss-chart').classList.add('d-none');
      document.querySelector(`[data-empty-for="${id}"]`).classList.remove('d-none');
      return;
    }
    charts.push(new window.Chart(document.getElementById(id), config));
  }
  const money = (v) => `${Number(v).toLocaleString('vi-VN')} ₫`;
  const noLegend = { plugins: { legend: { display: false } } };

  // Canvas không tự đổi màu theo CSS: vẽ lại mỗi khi người dùng đổi chế độ sáng/tối.
  function render() {
    charts.splice(0).forEach((chart) => chart.destroy());
    const css = getComputedStyle(document.documentElement);
    const c = (name) => css.getPropertyValue(name).trim();
    const color = {
      primary: c('--ss-primary'),
      secondary: c('--ss-secondary'),
      accent: c('--ss-accent-soft'),
      success: c('--ss-success'),
      warning: c('--ss-warning'),
      danger: c('--ss-danger'),
      muted: c('--ss-border-strong'),
      text: c('--ss-text-muted'),
    };
    window.Chart.defaults.color = color.text;
    window.Chart.defaults.borderColor = c('--ss-border');
    window.Chart.defaults.font.family = c('--bs-body-font-family') || 'sans-serif';
    window.Chart.defaults.maintainAspectRatio = false;

    draw('chDaily', s.daily.length > 0, {
      type: 'line',
      data: {
        labels: s.daily.map((d) => d.day.split('-').reverse().slice(0, 2).join('/')),
        datasets: [
          {
            label: 'Vé',
            data: s.daily.map((d) => d.n),
            borderColor: color.primary,
            backgroundColor: color.accent,
            fill: true,
            tension: 0.25,
          },
        ],
      },
      options: { ...noLegend, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } },
    });
    draw('chCheckin', s.checkin.total > 0, {
      type: 'doughnut',
      data: {
        labels: ['Đã check-in', 'Chưa check-in'],
        datasets: [
          {
            data: [s.checkin.checked, s.checkin.total - s.checkin.checked],
            backgroundColor: [color.success, color.muted],
          },
        ],
      },
    });
    draw(
      'chRevenue',
      s.revenue.some((r) => r.revenue > 0),
      {
        type: 'bar',
        data: {
          labels: s.revenue.map((r) => r.name),
          datasets: [{ label: 'Doanh thu', data: s.revenue.map((r) => r.revenue), backgroundColor: color.secondary }],
        },
        options: {
          ...noLegend,
          scales: { y: { beginAtZero: true, ticks: { callback: money } } },
          plugins: { legend: { display: false }, tooltip: { callbacks: { label: (ctx) => money(ctx.raw) } } },
        },
      },
    );
    draw(
      'chVideo',
      s.videoViews.some((v) => v.viewers > 0),
      {
        type: 'bar',
        data: {
          labels: s.videoViews.map((v) => v.title),
          datasets: [{ label: 'Người xem', data: s.videoViews.map((v) => v.viewers), backgroundColor: color.primary }],
        },
        options: { ...noLegend, indexAxis: 'y', scales: { x: { beginAtZero: true, ticks: { precision: 0 } } } },
      },
    );
    draw('chRating', s.ratings.total > 0, {
      type: 'bar',
      data: {
        labels: ['1★', '2★', '3★', '4★', '5★'],
        datasets: [{ label: 'Phản hồi', data: s.ratings.counts, backgroundColor: color.warning }],
      },
      options: { ...noLegend, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } },
    });
    const sent = s.sentiment;
    draw('chSentiment', sent.positive + sent.neutral + sent.negative > 0, {
      type: 'doughnut',
      data: {
        labels: ['Tích cực', 'Trung lập', 'Tiêu cực'],
        datasets: [
          {
            data: [sent.positive, sent.neutral, sent.negative],
            backgroundColor: [color.success, color.muted, color.danger],
          },
        ],
      },
    });
  }

  render();
  document.addEventListener('ss:theme', render);
})();
