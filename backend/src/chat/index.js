// 채팅 시작 — index.js에서 한 줄로 부른다: startChat(server, { allowedOrigins })
// 운영 부품(Firebase 저장소, firebase-admin 인증)을 조립한다. 실패해도 할일 API는 계속 동작한다

const { attachChat } = require('./chat-socket');
const { createChatService } = require('./chat-service');
const { createFirebaseStore } = require('./chat-store-firebase');

function startChat(httpServer, { allowedOrigins }) {
  try {
    const { admin, auth } = require('../firebase-admin');
    const store = createFirebaseStore(admin.database());
    // 기존 팀원 추가와 같은 방식: 가입자 확인은 firebase-admin auth
    const lookup = (fn) => async (key) => {
      try {
        const user = await fn(key);
        return { uid: user.uid };
      } catch (err) {
        if (err.code === 'auth/user-not-found' || err.code === 'auth/invalid-uid') return null;
        throw err;
      }
    };
    const chat = attachChat(httpServer, {
      allowedOrigins,
      verifyIdToken: (token) => auth.verifyIdToken(token),
      createService: (io) => createChatService({
        store,
        ...io,
        findUserByEmail: lookup((email) => auth.getUserByEmail(email)),
        findUserByUid: lookup((uid) => auth.getUser(uid)),
      }),
    });
    console.log('[chat] Socket.IO 채팅 시작');
    return chat;
  } catch (err) {
    console.error('[chat] 채팅을 시작하지 못했습니다 — 할일 기능은 계속 동작합니다:', err.message);
    return null;
  }
}

module.exports = { startChat };
