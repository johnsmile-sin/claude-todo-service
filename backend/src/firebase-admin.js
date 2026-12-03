const admin = require('firebase-admin');

// 서비스 계정 정보
// 1순위: FIREBASE_SERVICE_ACCOUNT — Firebase 콘솔에서 받은 JSON 파일 내용을 통째로 넣은 값 (가장 간단)
// 2순위: FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY 를 따로 넣은 값
function loadServiceAccount() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (raw) {
    try {
      const json = JSON.parse(raw);
      return {
        projectId:   json.project_id,
        clientEmail: json.client_email,
        privateKey:  String(json.private_key || '').replace(/\\n/g, '\n'),
      };
    } catch {
      console.error('[firebase-admin] FIREBASE_SERVICE_ACCOUNT 값이 올바른 JSON이 아닙니다 — 개별 변수로 시도합니다');
    }
  }
  return {
    projectId:   process.env.FIREBASE_PROJECT_ID,
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
    privateKey:  process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
  };
}

admin.initializeApp({
  credential: admin.credential.cert(loadServiceAccount()),
  databaseURL: (process.env.FIREBASE_DATABASE_URL || '').replace(/\/$/, '') || undefined,
});

const auth   = admin.auth();
const DB_URL = (process.env.FIREBASE_DATABASE_URL || '').replace(/\/$/, '');

// 사용자 ID 토큰으로 Firebase REST API 호출 (서비스 계정 키 서명 불필요)
async function dbRequest(method, path, body, idToken) {
  const url = `${DB_URL}${path}.json?auth=${idToken}`;
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body:    body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`DB ${res.status}: ${text}`);
  }
  return res.json();
}

module.exports = { auth, dbRequest };
