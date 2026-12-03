const test   = require('node:test');
const assert = require('node:assert/strict');
const { ValidationError } = require('../src/lib/todo-schema');
const {
  validateTeamName, normalizeEmail, isMember, isOwner, publicTeam, validateAssignee,
} = require('../src/lib/team-schema');

const team = {
  name: '경영지원팀', ownerId: 'u1',
  members: {
    u1: { name: '홍길동', email: 'a@x.com', role: 'owner' },
    u2: { name: '김철수', email: 'b@x.com', role: 'member' },
    u3: { name: '가나다', email: 'c@x.com', role: 'member' },
  },
};

test('팀 이름: 공백 정리, 빈 값·30자 초과 거부', () => {
  assert.equal(validateTeamName('  팀  '), '팀');
  assert.throws(() => validateTeamName('   '), ValidationError);
  assert.throws(() => validateTeamName('a'.repeat(31)), ValidationError);
  assert.throws(() => validateTeamName(3), ValidationError);
});

test('이메일: 소문자·공백 정리, 형식 검사', () => {
  assert.equal(normalizeEmail('  Kim@Example.COM '), 'kim@example.com');
  assert.throws(() => normalizeEmail('kim'), ValidationError);
});

test('팀원·팀장 판별', () => {
  assert.equal(isMember(team, 'u2'), true);
  assert.equal(isMember(team, 'u9'), false);
  assert.equal(isMember(null, 'u1'), false);
  assert.equal(isOwner(team, 'u1'), true);
  assert.equal(isOwner(team, 'u2'), false);
});

test('화면용 팀 정보: 팀장 먼저, 이후 이름순, 내 역할', () => {
  const p = publicTeam('t1', team, 'u2');
  assert.equal(p.role, 'member');
  assert.deepEqual(p.members.map(m => m.uid), ['u1', 'u3', 'u2']);
  assert.equal(publicTeam('t1', team, 'u1').role, 'owner');
});

test('담당자: 팀원만, 빈 값은 해제', () => {
  assert.deepEqual(validateAssignee(team, 'u2'), { assigneeId: 'u2', assigneeName: '김철수' });
  assert.deepEqual(validateAssignee(team, null), { assigneeId: null, assigneeName: null });
  assert.deepEqual(validateAssignee(team, ''), { assigneeId: null, assigneeName: null });
  assert.throws(() => validateAssignee(team, 'u9'), ValidationError);
  assert.throws(() => validateAssignee(team, 5), ValidationError);
});
