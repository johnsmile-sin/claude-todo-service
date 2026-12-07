require('dotenv').config();
const express = require('express');
const cors    = require('cors');

const authRoutes  = require('./src/routes/auth');
const todosRoutes = require('./src/routes/todos');
const usersRoutes = require('./src/routes/users');
const teamsRoutes = require('./src/routes/teams');

const app  = express();
const PORT = process.env.PORT || 3000;

const allowedOrigins = [
  'http://localhost:5500',
  'http://127.0.0.1:5500',
  'http://localhost:3000',
  ...(process.env.FRONTEND_URL ? [process.env.FRONTEND_URL] : []),
];
app.use(cors({
  origin: (origin, cb) => cb(null, !origin || allowedOrigins.includes(origin)),
  credentials: true,
}));
app.use(express.json());
app.use((req, _res, next) => { console.log(`${req.method} ${req.path}`); next(); });

// 배포 확인용 (인증 불필요) — 스키마 버전이 바뀌면 새 서버가 떠 있는 것
// ?deep=1: 서비스 계정 키로 Google 토큰 발급이 되는지, DB 주소가 있는지 점검 (비밀값은 내보내지 않고 통과 여부만, 1분 캐시)
let deepCache = null;
app.get('/api/health', async (req, res) => {
  // api: 서버 기능이 바뀔 때마다 올린다 (3 = 태그·프로젝트·반복, 4 = 팀 공간·담당자, 6 = AI 기능 삭제, 7 = 토큰 갱신, 8 = 채팅, 9 = 채팅 읽음 표시)
  const out = { ok: true, schemaVersion: require('./src/lib/todo-schema').SCHEMA_VERSION, api: 9 };
  if (req.query.deep) {
    // 1분 캐시 (외부 호출이 잦아지지 않도록), 매번 저장된 키로 새 토큰을 받아 확인
    if (!deepCache || Date.now() - deepCache.at > 60 * 1000) {
      let adminCredential = false;
      let reason = '';
      try {
        adminCredential = await require('./src/firebase-admin').checkCredentialFresh();
      } catch (err) {
        reason = String(err.code || err.message || 'error').slice(0, 80);
      }
      deepCache = {
        at: Date.now(),
        adminCredential,
        adminReason: reason,
        databaseUrl: !!process.env.FIREBASE_DATABASE_URL,
        check: 'fresh', // 캐시 없이 새 토큰으로 점검한 결과라는 표시
      };
    }
    const { at, ...rest } = deepCache;
    Object.assign(out, rest);
  }
  res.json(out);
});

app.use('/api/auth',  authRoutes);
app.use('/api/todos', todosRoutes);
app.use('/api/users', usersRoutes);
app.use('/api/teams', teamsRoutes);

const server = app.listen(PORT, () => console.log(`Server running on port ${PORT}`));

// 채팅 (Socket.IO) — 같은 서버·같은 포트에 붙인다. 코드: src/chat/, 문서: docs/chat/
require('./src/chat').startChat(server, { allowedOrigins });
