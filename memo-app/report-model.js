// 주간 리포트 계산 — 화면과 무관한 순수 함수
// 기준: 이번 주 = 월~일 (사용자 시간대), 완료일 = completedAt의 로컬 날짜

import { toDateKey, addDays, weekRange, isInRange } from './date-utils.js';
import { isDone, isTrashed, isOverdue } from './todo-model.js';

export const REPORT_WEEKS = 8;

export function completedKey(todo) {
  if (!todo.completedAt) return null;
  const d = new Date(todo.completedAt);
  return Number.isNaN(d.getTime()) ? null : toDateKey(d);
}

export function weeklyReport(todos, today) {
  const live  = todos.filter(t => !isTrashed(t));
  const week  = weekRange(today);
  const done  = live.filter(t => isDone(t) && completedKey(t));

  // 이번 주에 완료한 일
  const completedThisWeek = done.filter(t => isInRange(completedKey(t), week));

  // 이번 주 마감인 일 중 완료 비율 (마감 완료율)
  const dueThisWeek = live.filter(t => isInRange(t.dueDate, week));
  const dueDone     = dueThisWeek.filter(isDone);
  const rate = dueThisWeek.length ? Math.round((dueDone.length / dueThisWeek.length) * 100) : null;

  // 이번 주 완료 중 마감일을 지킨 비율 (기한 내 완료율)
  const withDue = completedThisWeek.filter(t => t.dueDate);
  const onTime  = withDue.filter(t => completedKey(t) <= t.dueDate).length;
  const onTimeRate = withDue.length ? Math.round((onTime / withDue.length) * 100) : null;

  // 요일별 완료 수 (월~일)
  const days = Array.from({ length: 7 }, (_, i) => {
    const key = addDays(week.start, i);
    return { key, count: done.filter(t => completedKey(t) === key).length, future: key > today, today: key === today };
  });

  // 최근 8주 완료 수 (마지막이 이번 주)
  const weeks = Array.from({ length: REPORT_WEEKS }, (_, i) => {
    const start = addDays(week.start, -7 * (REPORT_WEEKS - 1 - i));
    const range = { start, end: addDays(start, 6) };
    return { ...range, count: done.filter(t => isInRange(completedKey(t), range)).length, current: i === REPORT_WEEKS - 1 };
  });

  // 연속 달성일: 하루 1개 이상 완료한 날이 끊기지 않고 이어진 일수
  // 오늘 아직 완료가 없으면 어제까지의 연속을 보여준다 (오늘 안에 이어갈 수 있으므로)
  const doneDays = new Set(done.map(completedKey));
  let cursor = doneDays.has(today) ? today : addDays(today, -1);
  let streak = 0;
  while (doneDays.has(cursor)) { streak++; cursor = addDays(cursor, -1); }

  return {
    week,
    completed:      completedThisWeek.length,
    lastWeek:       weeks[REPORT_WEEKS - 2].count,
    dueTotal:       dueThisWeek.length,
    dueDone:        dueDone.length,
    rate,
    onTime,
    onTimeTotal:    withDue.length,
    onTimeRate,
    overdue:        live.filter(t => isOverdue(t, today)).length,
    streak,
    streakToday:    doneDays.has(today),
    days,
    weeks,
  };
}
