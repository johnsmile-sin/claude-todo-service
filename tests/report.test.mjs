// 주간 리포트 계산 테스트 (2차-4)
import test from 'node:test';
import assert from 'node:assert/strict';
import { weeklyReport } from '../memo-app/report-model.js';

// 로컬 시간 기준 'YYYY-MM-DD' 정오의 ISO 문자열 (시간대와 무관하게 같은 날짜가 되도록)
const at = (key) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d, 12).toISOString(); };
const done = (id, completed, extra = {}) => ({ id, status: 'done', done: true, completedAt: at(completed), ...extra });
const open = (id, extra = {}) => ({ id, status: 'todo', done: false, ...extra });

const TODAY = '2026-12-03'; // 목요일, 이번 주 11/30(월) ~ 12/6(일)

test('이번 주 완료 수와 지난주 비교', () => {
  const r = weeklyReport([
    done('a', '2026-11-30'), done('b', '2026-12-03'),
    done('c', '2026-11-25'),                       // 지난주
    done('d', '2026-12-01', { deletedAt: at('2026-12-02') }), // 휴지통 제외
  ], TODAY);
  assert.equal(r.completed, 2);
  assert.equal(r.lastWeek, 1);
  assert.deepEqual(r.week, { start: '2026-11-30', end: '2026-12-06' });
});

test('마감 완료율: 이번 주 마감 중 완료 비율, 없으면 null', () => {
  const r = weeklyReport([
    done('a', '2026-12-01', { dueDate: '2026-12-02' }),
    open('b', { dueDate: '2026-12-05' }),
    open('c', { dueDate: '2026-12-10' }), // 다음 주 — 제외
  ], TODAY);
  assert.equal(r.dueTotal, 2);
  assert.equal(r.dueDone, 1);
  assert.equal(r.rate, 50);
  assert.equal(weeklyReport([], TODAY).rate, null);
});

test('기한 내 완료율', () => {
  const r = weeklyReport([
    done('a', '2026-12-01', { dueDate: '2026-12-02' }), // 기한 내
    done('b', '2026-12-03', { dueDate: '2026-12-01' }), // 늦음
    done('c', '2026-12-02'),                            // 마감 없음 — 제외
  ], TODAY);
  assert.equal(r.onTimeTotal, 2);
  assert.equal(r.onTime, 1);
  assert.equal(r.onTimeRate, 50);
});

test('지연 건수', () => {
  const r = weeklyReport([open('a', { dueDate: '2026-12-01' }), open('b', { dueDate: '2026-12-05' })], TODAY);
  assert.equal(r.overdue, 1);
});

test('요일별·주별 막대 데이터', () => {
  const r = weeklyReport([done('a', '2026-12-01'), done('b', '2026-12-01'), done('c', '2026-11-20')], TODAY);
  assert.equal(r.days.length, 7);
  assert.equal(r.days[1].count, 2);          // 화요일
  assert.equal(r.days[3].today, true);       // 목요일 = 오늘
  assert.equal(r.days[4].future, true);      // 금요일은 아직
  assert.equal(r.weeks.length, 8);
  assert.equal(r.weeks[7].current, true);
  assert.equal(r.weeks[7].count, 2);
  assert.equal(r.weeks[5].count, 1);         // 11/16 주
});

test('연속 달성일: 오늘 포함 / 오늘 아직이면 어제까지 / 끊기면 0', () => {
  const days = ['2026-12-01', '2026-12-02', '2026-12-03'];
  assert.equal(weeklyReport(days.map((d, i) => done(`x${i}`, d)), TODAY).streak, 3);
  const r = weeklyReport([done('a', '2026-12-01'), done('b', '2026-12-02')], TODAY);
  assert.equal(r.streak, 2);
  assert.equal(r.streakToday, false);
  assert.equal(weeklyReport([done('a', '2026-11-30')], TODAY).streak, 0);
});
