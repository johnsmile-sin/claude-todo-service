// 주간 리포트 계산 — 화면과 무관한 순수 함수
// 기준: 이번 주 = 월~일 (사용자 시간대), 완료일 = completedAt의 로컬 날짜

import { toDateKey, addDays, weekRange, isInRange } from './date-utils.js';
import { isDone, isTrashed, isOverdue } from './todo-model.js';

export const REPORT_WEEKS = 8;

// 완료 시각 기록은 0단계 배포(2026-12-03 13:11 KST) 때 시작됐다.
// 그 전에 완료한 할일은 이전(마이그레이션) 때 '마지막 수정 시각'을 완료 시각으로 채웠는데,
// 이전 당일에 열어 보기만 해도 수정 시각이 바뀌어 실제 완료일과 다를 수 있다.
// → 이 시각 이전의 완료 시각은 '알 수 없음'으로 보고 리포트 집계에서 뺀다.
export const COMPLETION_TRACKED_SINCE = '2026-12-03T04:30:00.000Z';
const TRACKED_SINCE_MS = Date.parse(COMPLETION_TRACKED_SINCE);

// 리포트에 쓸 수 있는 완료 시각인지 (완료 상태가 아니면 false)
export function hasKnownCompletion(todo) {
  if (!isDone(todo) || !todo.completedAt || todo.completedAtEstimated) return false;
  const t = Date.parse(todo.completedAt);
  return Number.isFinite(t) && t >= TRACKED_SINCE_MS;
}

export function completedKey(todo) {
  return hasKnownCompletion(todo) ? toDateKey(new Date(todo.completedAt)) : null;
}

export function weeklyReport(todos, today) {
  const live  = todos.filter(t => !isTrashed(t));
  const week  = weekRange(today);
  const done  = live.filter(hasKnownCompletion);
  // 완료했지만 완료 시각을 알 수 없어 집계에서 뺀 개수 (화면에 안내)
  const unknownCompleted = live.filter(t => isDone(t) && !hasKnownCompletion(t)).length;

  // 이번 주에 완료한 일
  const completedThisWeek = done.filter(t => isInRange(completedKey(t), week));

  // 이번 주 마감인 일 중 완료 비율 (마감 달성률)
  const dueThisWeek = live.filter(t => isInRange(t.dueDate, week));
  const dueDone     = dueThisWeek.filter(isDone);
  const rate = dueThisWeek.length ? Math.round((dueDone.length / dueThisWeek.length) * 100) : null;

  // 이번 주 완료 중 마감일을 지킨 비율 (제때 완료율)
  const withDue = completedThisWeek.filter(t => t.dueDate);
  const onTime  = withDue.filter(t => completedKey(t) <= t.dueDate).length;
  const onTimeRate = withDue.length ? Math.round((onTime / withDue.length) * 100) : null;

  // 요일별 완료 수 (월~일)
  const days = Array.from({ length: 7 }, (_, i) => {
    const key = addDays(week.start, i);
    const future = key > today;
    // 아직 오지 않은 날은 0이 아니라 '값 없음'(null)
    return { key, count: future ? null : done.filter(t => completedKey(t) === key).length, future, today: key === today };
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
    unknownCompleted,
    weeks,
  };
}
