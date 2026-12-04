// 주간 리포트 계산 테스트 (2차-4)
import test from 'node:test';
import assert from 'node:assert/strict';
import { weeklyReport } from '../memo-app/report-model.js';

// 로컬 시간 기준 'YYYY-MM-DD' 정오의 ISO 문자열 (시간대와 무관하게 같은 날짜가 되도록)
const at = (key) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d, 12).toISOString(); };
const done = (id, completed, extra = {}) => ({ id, status: 'done', done: true, completedAt: at(completed), ...extra });
const open = (id, extra = {}) => ({ id, status: 'todo', done: false, ...extra });

const TODAY = '2026-12-24'; // 목요일, 이번 주 12/21(월) ~ 12/27(일) — 모든 완료가 완료 시각 기록 시작(12/3) 이후

test('이번 주 완료 수와 지난주 비교', () => {
  const r = weeklyReport([
    done('a', '2026-12-21'), done('b', '2026-12-24'),
    done('c', '2026-12-16'),                       // 지난주
    done('d', '2026-12-22', { deletedAt: at('2026-12-23') }), // 휴지통 제외
  ], TODAY);
  assert.equal(r.completed, 2);
  assert.equal(r.lastWeek, 1);
  assert.deepEqual(r.week, { start: '2026-12-21', end: '2026-12-27' });
});

test('마감 완료율: 이번 주 마감 중 완료 비율, 없으면 null', () => {
  const r = weeklyReport([
    done('a', '2026-12-22', { dueDate: '2026-12-23' }),
    open('b', { dueDate: '2026-12-26' }),
    open('c', { dueDate: '2026-12-31' }), // 다음 주 — 제외
  ], TODAY);
  assert.equal(r.dueTotal, 2);
  assert.equal(r.dueDone, 1);
  assert.equal(r.rate, 50);
  assert.equal(weeklyReport([], TODAY).rate, null);
});

test('기한 내 완료율', () => {
  const r = weeklyReport([
    done('a', '2026-12-22', { dueDate: '2026-12-23' }), // 기한 내
    done('b', '2026-12-24', { dueDate: '2026-12-22' }), // 늦음
    done('c', '2026-12-23'),                            // 마감 없음 — 제외
  ], TODAY);
  assert.equal(r.onTimeTotal, 2);
  assert.equal(r.onTime, 1);
  assert.equal(r.onTimeRate, 50);
});

test('지연 건수', () => {
  const r = weeklyReport([open('a', { dueDate: '2026-12-22' }), open('b', { dueDate: '2026-12-26' })], TODAY);
  assert.equal(r.overdue, 1);
});

test('요일별·주별 막대 데이터', () => {
  const r = weeklyReport([done('a', '2026-12-22'), done('b', '2026-12-22'), done('c', '2026-12-11')], TODAY);
  assert.equal(r.days.length, 7);
  assert.equal(r.days[1].count, 2);          // 화요일
  assert.equal(r.days[3].today, true);       // 목요일 = 오늘
  assert.equal(r.days[4].future, true);      // 금요일은 아직
  assert.equal(r.weeks.length, 8);
  assert.equal(r.weeks[7].current, true);
  assert.equal(r.weeks[7].count, 2);
  assert.equal(r.weeks[5].count, 1);         // 12/7 주
});

test('연속 달성일: 오늘 포함 / 오늘 아직이면 어제까지 / 끊기면 0', () => {
  const days = ['2026-12-22', '2026-12-23', '2026-12-24'];
  assert.equal(weeklyReport(days.map((d, i) => done(`x${i}`, d)), TODAY).streak, 3);
  const r = weeklyReport([done('a', '2026-12-22'), done('b', '2026-12-23')], TODAY);
  assert.equal(r.streak, 2);
  assert.equal(r.streakToday, false);
  assert.equal(weeklyReport([done('a', '2026-12-21')], TODAY).streak, 0);
});


test('완료 시각 기록 전(0단계 이전) 완료는 집계에서 빼고 개수만 알려 준다', () => {
  const legacy = { id: 'old', status: 'done', done: true, dueDate: '2026-06-05', completedAt: '2026-12-02T23:00:00.000Z' };
  const noTime = { id: 'nt', status: 'done', done: true };
  const flagged = done('f', '2026-12-22', { completedAtEstimated: true });
  const r = weeklyReport([legacy, noTime, flagged, done('a', '2026-12-22', { dueDate: '2026-12-23' })], TODAY);
  assert.equal(r.completed, 1);
  assert.equal(r.unknownCompleted, 3);
  assert.equal(r.onTimeTotal, 1);
  assert.equal(r.onTimeRate, 100);
  assert.equal(r.weeks.reduce((n, w) => n + w.count, 0), 1);
});

test('12/3 이전 완료가 오늘 완료로 보이지 않는다 (리뷰에서 본 사례)', () => {
  const at3 = '2026-12-03T01:00:00.000Z'; // 12/3 10시 KST — 이전 당일의 수정 시각
  const r = weeklyReport([1, 2, 3, 4].map(i => ({ id: 'x' + i, status: 'done', done: true, dueDate: '2026-06-05', completedAt: at3 })), '2026-12-04');
  assert.equal(r.completed, 0);
  assert.equal(r.lastWeek, 0);
  assert.equal(r.onTimeRate, null);
  assert.equal(r.streak, 0);
  assert.equal(r.unknownCompleted, 4);
});

test('아직 오지 않은 날은 0이 아니라 null', () => {
  const r = weeklyReport([], TODAY);
  assert.equal(r.days[3].count, 0);     // 오늘(목)
  assert.equal(r.days[4].count, null);  // 금
  assert.equal(r.days[6].count, null);  // 일
});
