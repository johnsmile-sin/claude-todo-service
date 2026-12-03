// 개인 공간 할일: /api/todos
// 사용자 본인의 ID 토큰으로 DB를 호출하므로 Firebase 보안 규칙(본인 데이터만)이 그대로 적용된다
const authMiddleware       = require('../middleware/auth');
const { dbRequest }        = require('../firebase-admin');
const { createTodoRouter } = require('../lib/todo-router');

const router = createTodoRouter({
  base: (req) => `/todos/${req.uid}`,
  db:   (req) => (method, path, body) => dbRequest(method, path, body ?? null, req.idToken),
});

module.exports = [authMiddleware, router];
