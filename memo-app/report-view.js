// 주간 리포트 창 — 숫자 타일 4개 + 막대 차트 2개(요일별, 최근 8주) + 표 보기
// 차트는 단일 계열이라 범례 없이 제목으로 설명, 막대마다 마우스·키보드 툴팁

import * as store from './store.js';
import { todayKey, fromDateKey } from './date-utils.js';
import { weeklyReport } from './report-model.js';
import { icon } from './icons.js';

const modal   = document.getElementById('reportModal');
const body    = document.getElementById('reportBody');
const btnOpen = document.getElementById('btnReport');
const btnClose = document.getElementById('btnReportClose');
const WEEKDAYS = ['월', '화', '수', '목', '금', '토', '일'];

let lastFocus = null;

export function init() {
  btnOpen.addEventListener('click', open);
  btnClose.addEventListener('click', close);
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
  modal.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } });
}

export function isOpen() { return !modal.classList.contains('hidden'); }

function open() {
  lastFocus = document.activeElement;
  render();
  modal.classList.remove('hidden');
  btnClose.focus();
}

function close() {
  modal.classList.add('hidden');
  if (lastFocus) lastFocus.focus();
}

const md = (key) => { const d = fromDateKey(key); return `${d.getMonth() + 1}월 ${d.getDate()}일`; };
const short = (key) => { const d = fromDateKey(key); return `${d.getMonth() + 1}/${d.getDate()}`; };

function render() {
  const r = weeklyReport(store.getTodos(), todayKey());
  const diff = r.completed - r.lastWeek;
  const diffText = diff === 0 ? '지난주와 같아요' : `지난주보다 ${Math.abs(diff)}개 ${diff > 0 ? '많아요 ▲' : '적어요 ▼'}`;

  body.innerHTML = `
    <p class="report-range">이번 주 · ${md(r.week.start)} ~ ${md(r.week.end)}</p>

    <div class="stat-grid">
      ${tile('이번 주 완료', `${r.completed}<small>개</small>`, diffText)}
      ${tile('마감 달성률', r.rate === null ? '—' : `${r.rate}<small>%</small>`,
             r.rate === null ? '이번 주가 마감인 할일이 없어요' : `이번 주가 마감인 ${r.dueTotal}개 중 ${r.dueDone}개를 끝냈어요`)}
      ${tile('제때 완료율', r.onTimeRate === null ? '—' : `${r.onTimeRate}<small>%</small>`,
             r.onTimeRate === null ? '이번 주에 끝낸 일 중 마감일 있는 일이 없어요' : `이번 주에 끝낸 ${r.onTimeTotal}개 중 ${r.onTime}개가 마감일 안에 끝났어요`)}
      ${tile('연속 달성', `${r.streak}<small>일</small>`,
             r.streak === 0 ? '오늘 하나 완료하면 시작돼요'
               : r.streakToday ? '오늘도 달성했어요' : '오늘 하나 완료하면 이어져요')}
    </div>
    ${r.unknownCompleted > 0 ? `<p class="report-note">완료 시각이 기록되기 전(12월 3일 이전)에 끝낸 ${r.unknownCompleted}개는 완료일을 알 수 없어 집계에서 뺐어요</p>` : ''}
    ${r.overdue > 0 ? `<p class="report-alert" role="status">${icon('alert')}지금 지연된 할일이 ${r.overdue}개 있어요</p>` : ''}

    <div class="report-charts">
      ${barChart({
        title: '요일별 완료',
        bars: r.days.map((d, i) => ({
          axis: d.today ? `${WEEKDAYS[i]}·오늘` : WEEKDAYS[i],
          value: d.count,
          tip: d.future ? `${md(d.key)} (${WEEKDAYS[i]}) · 아직 오지 않은 날` : `${md(d.key)} (${WEEKDAYS[i]}) · ${d.count}개 완료`,
          muted: d.future,
          strong: d.today,
        })),
      })}
      ${barChart({
        title: `최근 ${r.weeks.length}주 완료`,
        bars: r.weeks.map(w => ({
          axis: w.current ? '이번 주' : short(w.start),
          value: w.count,
          tip: `${md(w.start)} ~ ${md(w.end)} · ${w.count}개 완료`,
          strong: w.current,
        })),
      })}
    </div>

    <details class="report-details">
      <summary>표로 보기</summary>
      ${tables(r)}
    </details>
  `;
}

function tile(label, value, sub) {
  return `
    <div class="stat-tile">
      <div class="stat-label">${label}</div>
      <div class="stat-value">${value}</div>
      <div class="stat-sub">${sub}</div>
    </div>`;
}

// 단일 계열 막대 차트: 막대 끝 4px 둥글게, 막대 사이 간격, 최댓값과 강조 막대만 숫자 직접 표시
function barChart({ title, bars }) {
  const max = Math.max(1, ...bars.map(b => b.value || 0));
  const maxIdx = bars.findIndex(b => b.value === max && b.value > 0);
  const cols = bars.map((b, i) => {
    const h = b.value ? Math.max(4, Math.round((b.value / max) * 100)) : 0;
    const showValue = b.value > 0 && (i === maxIdx || b.strong);
    // 값이 없는 날(아직 오지 않은 날)은 0 막대 대신 '—'
    const plot = b.value === null
      ? '<span class="bar-none" aria-hidden="true">—</span>'
      : `<div class="bar" style="height:${h}%"></div>`;
    return `
      <div class="bar-col${b.muted ? ' muted' : ''}${b.strong ? ' strong' : ''}" tabindex="0" role="img" aria-label="${b.tip}" data-tip="${b.tip}">
        <div class="bar-area">
          ${showValue ? `<span class="bar-value" style="bottom:${h}%">${b.value}</span>` : ''}
          ${plot}
        </div>
        <div class="bar-axis">${b.axis}</div>
      </div>`;
  }).join('');
  return `
    <figure class="bar-chart">
      <figcaption>${title}</figcaption>
      <div class="bar-plot">${cols}</div>
    </figure>`;
}

function tables(r) {
  const dayRows  = r.days.map((d, i) => `<tr><td>${md(d.key)} (${WEEKDAYS[i]})</td><td>${d.count === null ? '—' : d.count}</td></tr>`).join('');
  const weekRows = r.weeks.map(w => `<tr><td>${md(w.start)} ~ ${md(w.end)}</td><td>${w.count}</td></tr>`).join('');
  return `
    <div class="report-tables">
      <table><caption>요일별 완료</caption><thead><tr><th>날짜</th><th>완료</th></tr></thead><tbody>${dayRows}</tbody></table>
      <table><caption>주별 완료</caption><thead><tr><th>주</th><th>완료</th></tr></thead><tbody>${weekRows}</tbody></table>
    </div>`;
}
