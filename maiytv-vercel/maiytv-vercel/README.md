# 마을이야기TV의 Vercel 배포

현재 운영 사이트의 HTML, 채널 25개, 최신 일반 영상 조회, 등록·삭제 요청 양식을 옮긴 버전입니다. 기존 ChatGPT Sites 프로젝트와 별도로 배포합니다.

## 1. GitHub 저장소 준비

압축을 풀고 폴더 안의 파일을 GitHub 비공개 저장소에 올립니다. 기존 백업을 그대로 보관하려면 새 저장소나 별도 브랜치를 사용하세요. 배포할 루트에 `vercel.json`, `package.json`, `index.html`, `api/`가 있어야 합니다.

## 2. PostgreSQL 준비

1. Neon, Supabase 등에서 PostgreSQL 데이터베이스를 만듭니다.
2. 데이터베이스 관리 화면의 SQL 편집기에서 `db/schema.sql`을 실행합니다.
3. 제공자가 발급한 PostgreSQL 연결 주소를 준비합니다. 로그인 정보가 들어 있으므로 GitHub 파일이나 채팅에 붙여넣지 마세요. 제공자가 풀링 주소를 제공하면 Vercel에는 그 주소를 사용하세요.

로컬에서는 Node.js 22를 설치하고 `.env.example`을 `.env.local`로 복사해 연결 주소를 지정한 다음, `npm ci`와 `npm run db:setup`으로 같은 스키마를 적용할 수 있습니다.

## 3. Vercel 연결

1. Vercel의 **Add New → Project**에서 GitHub 저장소를 가져옵니다.
2. **Framework Preset**은 **Other**를 선택합니다. **Root Directory**는 설계 파일이 들어 있는 배포 루트를 가리킵니다.
3. **Environment Variables**에 `DATABASE_URL`을 추가합니다. 미리보기에서도 신청 기능을 시험하려면 Preview 환경에도 별도 테스트 DB 주소를 설정하세요.
4. **Deploy**를 누릅니다. `vercel.json`에 빌드 명령과 출력 폴더가 지정되어 있습니다.

## 4. 배포 확인

- 홈에서 채널을 클릭해 유튜브 플레이어를 여는지 확인합니다.
- `/api/latest-videos`에서 채널별 최신 영상 응답을 확인합니다.
- `/register`에서 테스트 등록과 삭제 요청을 제출한 뒤 데이터베이스에서 확인합니다. 테스트 기록은 데이터베이스 관리 화면에서 지울 수 있습니다.
- 모든 기능을 확인한 후 도메인을 연결합니다.

## 운영 데이터

등록 신청은 `channel_requests`, 삭제 요청은 `channel_removal_requests` 테이블에 저장됩니다. 신청을 접수해도 채널 목록은 운영자 검토 후 수정합니다. 데이터베이스 백업은 이 배포 소스와 별도입니다. 실제 요청 기록이 쌓였다면 도메인을 이전하기 전에 별도로 옮겨야 합니다.
