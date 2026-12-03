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

// 키 형식이 잘못돼도 서버는 뜨게 한다: 로그인·할일(사용자 토큰 사용)은 계속 동작하고,
// 서비스 계정이 필요한 회원가입·팀 기능만 실패한다. /api/health?deep=1 에서 원인 확인 가능
const databaseURL = (process.env.FIREBASE_DATABASE_URL || '').replace(/\/$/, '') || undefined;
let credentialError = null;
try {
  admin.initializeApp({ credential: admin.credential.cert(loadServiceAccount()), databaseURL });
} catch (err) {
  credentialError = err;
  console.error('[firebase-admin] 서비스 계정 키를 읽지 못했습니다 — 회원가입·팀 기능이 동작하지 않습니다:', err.message);
  admin.initializeApp({ projectId: loadServiceAccount().projectId || process.env.FIREBASE_PROJECT_ID, databaseURL });
}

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

// 서비스 계정 권한으로 DB 호출 (보안 규칙을 거치지 않음)
// 팀 공간처럼 여러 사용자가 함께 쓰는 데이터 전용 — 호출하는 쪽에서 반드시 팀원 여부를 먼저 확인할 것
async function adminDb(method, path, body) {
  const ref = admin.database().ref(path);
  switch (method) {
    case 'GET':    return (await ref.once('value')).val();
    case 'POST':   { const r = ref.push(); await r.set(body); return { name: r.key }; }
    case 'PUT':    await ref.set(body); return body;
    case 'PATCH':  await ref.update(body); return body;  // 'a/b' 형태의 여러 경로 동시 수정 지원
    case 'DELETE': await ref.remove(); return null;
    default: throw new Error(`unsupported method ${method}`);
  }
}

// 키 점검용: 저장된 서비스 계정으로 '지금' 새 토큰을 받아 본다 (SDK의 토큰 캐시를 쓰지 않음)
async function checkCredentialFresh() {
  if (credentialError) throw credentialError;
  const cred = admin.credential.cert(loadServiceAccount());
  const token = await cred.getAccessToken();
  return !!(token && token.access_token);
}

module.exports = { admin, auth, dbRequest, adminDb, checkCredentialFresh };
