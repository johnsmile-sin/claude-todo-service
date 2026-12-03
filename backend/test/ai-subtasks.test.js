const test   = require('node:test');
const assert = require('node:assert/strict');
const { ValidationError } = require('../src/lib/todo-schema');
const {
  validateRequest, buildUserMessage, normalizeSuggestions, createRateLimiter, OUTPUT_SCHEMA,
} = require('../src/lib/ai-subtasks');

test('요청 검증: 메모 필수, 길이 제한, 기존 항목 정리', () => {
  assert.throws(() => validateRequest({ notes: '   ' }), ValidationError);
  assert.throws(() => validateRequest({}), ValidationError);
  assert.throws(() => validateRequest({ notes: 'a'.repeat(20001) }), ValidationError);
  const r = validateRequest({ title: 't', notes: '회의 준비', existing: ['자료', '', 3, '  '] });
  assert.deepEqual(r, { title: 't', notes: '회의 준비', existing: ['자료'] });
});

test('사용자 메시지: 메모는 <memo> 안에, 기존 항목 나열', () => {
  const msg = buildUserMessage({ title: '보고서', notes: '초안 쓰기', existing: ['자료 정리'] });
  assert.match(msg, /할일 제목: 보고서/);
  assert.match(msg, /- 자료 정리/);
  assert.match(msg, /<memo>\n초안 쓰기\n<\/memo>/);
  assert.match(buildUserMessage({ title: '', notes: 'x', existing: [] }), /\(없음\)/);
});

test('응답 정리: 번호·글머리 제거, 빈 값·중복·기존 항목 제거', () => {
  const out = normalizeSuggestions(
    ['1. 견적 받기', '- 견적 받기', '  ', 'Report to lead', 'report to lead', '자료 정리', 42, '[ ] 회의실 예약'],
    ['자료 정리'],
  );
  assert.deepEqual(out, ['견적 받기', 'Report to lead', '회의실 예약']);
  assert.deepEqual(normalizeSuggestions(null), []);
});

test('응답 정리: 최대 20개, 항목 200자', () => {
  const many = Array.from({ length: 30 }, (_, i) => `항목 ${i}`);
  assert.equal(normalizeSuggestions(many).length, 20);
  assert.equal(normalizeSuggestions(['a'.repeat(300)])[0].length, 200);
});

test('호출 제한: 시간 창 안에서 횟수 제한, 지나면 다시 허용', () => {
  const allow = createRateLimiter({ limit: 2, windowMs: 1000 });
  assert.equal(allow('u', 0), true);
  assert.equal(allow('u', 10), true);
  assert.equal(allow('u', 20), false);
  assert.equal(allow('other', 20), true);
  assert.equal(allow('u', 1500), true);
});

test('출력 스키마: 구조화된 출력 요건 (required + additionalProperties false)', () => {
  assert.deepEqual(OUTPUT_SCHEMA.required, ['subtasks']);
  assert.equal(OUTPUT_SCHEMA.additionalProperties, false);
});
