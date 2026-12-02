# MY TODO — 할일 관리 앱

Firebase 기반 할일 관리 웹 앱입니다.  
회원가입·로그인 후 개인 할일을 추가·완료·삭제할 수 있으며, 데이터는 Render에 배포된 백엔드 서버를 거쳐 Firebase Realtime Database에 저장됩니다.

---

## 주요 기능

### 인증
| 기능 | 설명 |
|------|------|
| 회원가입 | 소속·이름·아이디(이메일)·비밀번호 입력 후 가입 |
| 로그인 | 이메일 + 비밀번호 인증 (Firebase Authentication) |
| 비밀번호 찾기 | 가입 이메일로 재설정 링크 발송 |
| 유저 바 | 상단에 소속·이름(이메일) 표시 + 로그아웃 버튼 |

### 할일 관리
| 기능 | 설명 |
|------|------|
| 할일 추가 | 제목·일정(날짜)·메모 입력 |
| 완료 체크 | 체크박스 클릭 → 취소선 + 흐림 처리 |
| ⭐ 중요 표시 | 에디터에서 중요 토글 → 황금색 테두리 강조 |
| 중요 필터 | `전체` / `⭐ 중요` 탭으로 목록 필터링 |
| 할일 삭제 | 확인 모달 후 삭제 |
| 작성자 표시 | 각 할일 카드에 작성자 이름 표시 |
| 자동 저장 | 입력 후 400ms 디바운스 자동 저장 |

### 정렬 · 필터
| 기능 | 설명 |
|------|------|
| 자동 정렬 | ⭐ 중요 → 일반 (마감일 순) → 완료 항목 순 |
| 마감일 배지 | 오늘(노란색) / 기한 초과(빨간색) / 완료(초록색) |
| 중요 카운트 | 헤더에 `N개 남음 · ⭐ K개` 표시 |
| 검색 | 제목·메모 키워드 실시간 검색 + 하이라이트 |

### 기술
| 기능 | 설명 |
|------|------|
| 동기화 | 5초마다 백엔드에서 할일 목록을 다시 불러와 반영 (폴링) |
| 반응형 | 데스크탑·태블릿·모바일 지원 |

---

## 개발 언어

| 언어 | 사용 위치 | 비고 |
|------|------|------|
| JavaScript | 프론트엔드 (`memo-app/*.js`) | 브라우저에서 실행, ES Modules (`import`/`export`), 프레임워크 없음 |
| JavaScript (Node.js) | 백엔드 (`backend/`) | Node.js 18 이상 (내장 `fetch` 사용), CommonJS (`require`) |
| HTML5 | 화면 구조 (`memo-app/*.html`) | 페이지 4개 |
| CSS3 | 스타일 (`memo-app/style.css`) | 반응형 레이아웃 |
| JSON | Firebase 보안 규칙, 데이터 형식 | API 요청·응답 형식 |

> TypeScript, 빌드 도구(Webpack·Vite 등)는 사용하지 않습니다.

---

## 기술 스택

- **Frontend** — HTML5, CSS3, Vanilla JavaScript (ES Modules)
- **Backend** — Node.js, Express, firebase-admin
- **인증** — Firebase Authentication (Email / Password)
- **데이터베이스** — Firebase Realtime Database
- **배포** — 프론트엔드: Vercel / 백엔드: Render
- **버전 관리** — Git + GitHub
- **CI/CD** — GitHub → Vercel 자동 배포

---

## 시스템 구조

```
브라우저 (Vercel, memo-app/)
   │  fetch + Authorization: Bearer <idToken>
   ▼
백엔드 서버 (Render, backend/)
   │  Firebase Auth REST API / Realtime Database REST API
   ▼
Firebase (Authentication + Realtime Database)
```

프론트엔드는 Firebase를 직접 호출하지 않습니다.  
모든 요청은 [api.js](api.js)를 통해 Render 백엔드(`https://claude-todo-service.onrender.com`)로 보내고, 백엔드가 Firebase를 대신 호출합니다.

### Render 백엔드의 역할

| 역할 | 설명 | 코드 |
|------|------|------|
| 로그인·회원가입 | 이메일·비밀번호로 Firebase 인증을 호출하고 idToken 반환 | `backend/src/routes/auth.js` |
| 토큰 검증 | 요청마다 idToken을 `verifyIdToken`으로 확인 | `backend/src/middleware/auth.js` |
| 할일 CRUD | 할일 조회·생성·수정·삭제를 Realtime Database에 요청 | `backend/src/routes/todos.js` |
| 프로필 조회 | 소속·이름·이메일 조회 | `backend/src/routes/users.js` |
| CORS 제어 | `FRONTEND_URL`에 등록된 도메인 요청만 허용 | `backend/index.js` |

> 백엔드는 **사용자의 idToken**으로 DB를 호출하므로 Firebase 보안 규칙이 그대로 적용됩니다.  
> 규칙이 맞지 않으면 Render 로그에 `"error" : "Permission denied"`가 찍히고 화면에는 데이터가 보이지 않습니다.

### API 엔드포인트

| 메서드 | 경로 | 설명 | 인증 |
|------|------|------|------|
| POST | `/api/auth/login` | 로그인 | - |
| POST | `/api/auth/signup` | 회원가입 | - |
| POST | `/api/auth/logout` | 로그아웃 (refresh token 폐기) | 선택 |
| POST | `/api/auth/forgot-password` | 비밀번호 재설정 메일 발송 | - |
| GET | `/api/users/me` | 내 프로필 조회 | 필요 |
| GET | `/api/todos` | 할일 목록 | 필요 |
| POST | `/api/todos` | 할일 생성 | 필요 |
| PATCH | `/api/todos/:id` | 할일 수정 | 필요 |
| DELETE | `/api/todos/:id` | 할일 삭제 | 필요 |

---

## 페이지 구조

```
index.html            로그인 페이지 (진입점)
signup.html           회원가입 페이지
forgot-password.html  비밀번호 찾기 페이지
app.html              할일 앱 메인 페이지
```

### 페이지 이동 흐름

```
접속
 └─ index.html (로그인)
     ├─ 로그인 성공        → app.html
     ├─ 이미 로그인 중     → app.html (자동 리다이렉트)
     ├─ 회원가입 링크      → signup.html
     │    └─ 가입 완료     → app.html
     └─ 비밀번호 찾기      → forgot-password.html
          └─ 뒤로가기      → index.html

app.html (로그인 필요)
 └─ 미로그인 접속         → index.html (자동 리다이렉트)
 └─ 로그아웃 버튼         → index.html
```

---

## 파일 구조

```
claude-todo-service/        프로젝트 루트 (git 레포)
├── .gitignore
├── backend/                백엔드 서버 (Render 배포)
│   ├── index.js                Express 서버 진입점 · CORS 설정
│   ├── package.json
│   ├── .env.example            환경변수 예시
│   └── src/
│       ├── firebase-admin.js   Firebase Admin 초기화 · DB REST 호출 헬퍼
│       ├── middleware/
│       │   └── auth.js         idToken 검증 미들웨어
│       └── routes/
│           ├── auth.js         로그인·회원가입·로그아웃·비밀번호 찾기
│           ├── todos.js        할일 CRUD
│           └── users.js        프로필 조회
└── memo-app/               프론트엔드 (Vercel Root Directory)
    ├── api.js                  백엔드 API 호출 모듈 (BASE_URL 설정)
    ├── firebase-config.js      (사용 안 함 — 백엔드로 이전됨)
    ├── index.html              로그인 페이지
    ├── login.js                로그인 로직
    ├── signup.html             회원가입 페이지
    ├── signup.js               회원가입 로직
    ├── forgot-password.html    비밀번호 찾기 페이지
    ├── forgot-password.js      비밀번호 찾기 로직
    ├── app.html                할일 앱 메인 페이지
    ├── app.js                  할일 앱 로직
    ├── style.css               공통 스타일
    └── README.md               이 파일
```

---

## Firebase 데이터 구조

```
(root)
├── users/
│   └── {uid}/
│       ├── org        소속
│       ├── name       이름
│       ├── email      이메일
│       └── createdAt  가입일시
│
└── todos/
    └── {uid}/
        └── {todoId}/
            ├── title       할일 제목
            ├── dueDate     마감일 (yyyy-MM-dd)
            ├── notes       메모
            ├── done        완료 여부 (boolean)
            ├── important   중요 여부 (boolean)
            ├── authorName  작성자 이름
            ├── authorId    작성자 UID
            ├── createdAt   생성일시
            └── updatedAt   수정일시
```

---

## Firebase 콘솔 설정

앱을 정상적으로 사용하려면 Firebase 콘솔에서 아래 두 가지를 활성화해야 합니다.

### 1. Authentication — 이메일/비밀번호 로그인 활성화

```
Firebase 콘솔 → Authentication → Sign-in method
→ Email/Password → 사용 설정
```

### 2. Realtime Database — 보안 규칙 설정

인증된 사용자만 자신의 데이터에 접근 가능:

```json
{
  "rules": {
    "users": {
      "$uid": {
        ".read":  "$uid === auth.uid",
        ".write": "$uid === auth.uid"
      }
    },
    "todos": {
      "$uid": {
        ".read":  "$uid === auth.uid",
        ".write": "$uid === auth.uid"
      }
    }
  }
}
```

---

## Render 백엔드 설정

Render 대시보드 → `claude-todo-service` → **Environment**에 아래 환경변수를 등록합니다.

| 변수 | 설명 |
|------|------|
| `FRONTEND_URL` | 프론트엔드 도메인 (CORS 허용) — `https://memo-app-nu-eight.vercel.app` |
| `FIREBASE_API_KEY` | Firebase Web API Key (프로젝트 설정 > 일반) |
| `FIREBASE_PROJECT_ID` | `vibe-coding-backend-b283f` |
| `FIREBASE_DATABASE_URL` | `https://vibe-coding-backend-b283f-default-rtdb.asia-southeast1.firebasedatabase.app` |
| `FIREBASE_CLIENT_EMAIL` | 서비스 계정 이메일 (프로젝트 설정 > 서비스 계정) |
| `FIREBASE_PRIVATE_KEY` | 서비스 계정 비공개 키 — **외부에 공유 금지** |

- Start Command: `npm start` (Root Directory: `backend`)
- 환경변수를 저장하면 서버가 자동으로 재시작됩니다.
- 무료 요금제는 일정 시간 요청이 없으면 서버가 잠들어, 첫 접속 시 30~60초 지연될 수 있습니다.

### 문제 해결

| 증상 | 확인할 곳 |
|------|------|
| 로딩 화면에서 멈춤 | Render 서버가 깨어나는 중 (1분 정도 대기) |
| 로그인은 되는데 데이터가 안 보임 | Render **Logs**에서 `[todos GET]` / `[users/me]` 에러 확인 → `Permission denied`면 Firebase 보안 규칙 확인 |
| 모든 요청 실패 (CORS 에러) | `FRONTEND_URL`이 실제 Vercel 도메인과 일치하는지 확인 |

---

## CI/CD

| 항목 | 프론트엔드 | 백엔드 |
|------|------|------|
| 레포지토리 | github.com/johnsmile-sin/claude-todo-service | 동일 |
| 브랜치 | `main` | `main` |
| Root Directory | `memo-app` | `backend` |
| 배포 환경 | Vercel Production | Render Web Service |
| 배포 트리거 | `main` 브랜치 push 시 자동 배포 | Render 설정에 따름 (Auto-Deploy 또는 수동 Deploy) |

### 배포 방법

```bash
git add .
git commit -m "변경 내용 설명"
git push origin main
# → Vercel이 자동으로 감지하여 약 30초 내 배포 완료
```

---

## 배포 URL

| 환경 | URL |
|------|-----|
| 프론트엔드 (Vercel) | https://memo-app-nu-eight.vercel.app |
| 백엔드 (Render) | https://claude-todo-service.onrender.com |

---

## 로컬 실행

### 1. 백엔드

```bash
cd backend
cp .env.example .env   # 실제 값으로 수정
npm install
npm run dev            # http://localhost:3000
```

### 2. 프론트엔드

[api.js](api.js)의 `BASE_URL`이 Render 주소로 고정되어 있으므로, 로컬 백엔드를 쓰려면 임시로 `http://localhost:3000`으로 바꿉니다. (커밋 전 원복)

ES Module은 `file://`로 열면 차단되므로 HTTP 서버로 실행합니다.  
백엔드 CORS가 `5500` 포트를 허용하므로 5500 포트를 사용하세요.

```bash
cd memo-app
python -m http.server 5500
# 또는 VS Code Live Server (기본 5500)
```

브라우저에서 `http://localhost:5500` 접속
