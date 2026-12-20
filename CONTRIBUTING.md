# 컨벤션

이 프로젝트에서 지키는 코드, 커밋, 브랜치 규칙입니다.

## 커밋

[Conventional Commits](https://www.conventionalcommits.org/ko/v1.0.0/)를 간단하게 씁니다.

```
타입: 무엇을 했는지
타입(범위): 무엇을 했는지
```

- 범위(`scope`)는 선택입니다. 예전 커밋처럼 `fix(collector): ...` 같이 바뀐 영역을 적을 수 있습니다.
- 설명은 한국어로 써도 됩니다.
- 커밋 하나에는 한 가지 변경만 담습니다.

타입:

- `feat`: 새 기능
- `fix`: 버그 수정
- `refactor`: 동작은 그대로 두고 구조만 바꿈
- `style`: 포맷만 바꿈 (동작, 구조 변화 없음)
- `docs`: 문서
- `chore`: 설정, 패키지, 빌드
- `test`: 테스트

예시:

```
docs: 이슈 템플릿 추가
feat(transfer): 환승 확률로 환승 버스 선택
fix(collector): 하루 순환 정류소 수를 11곳으로 줄임
```

## 브랜치

- `develop`: 개발 기본 브랜치. 모든 PR은 여기로 올립니다.
- `main`: 배포용. 배포할 때 `develop`을 합칩니다.
- 작업 브랜치: `타입/이슈번호-짧은-설명`. 이슈가 없는 작업은 `타입/짧은-설명`
  - 예: `docs/22-templates-and-conventions`, `feat/transfer-chance`, `fix/place-card-route-mode`

## 이슈

- `feat`, `fix`처럼 동작이 바뀌는 작업은 이슈를 먼저 만듭니다.
- `refactor`, `chore`, `docs`, `style`처럼 동작이 바뀌지 않는 작업은 이슈 없이 PR만 올립니다.

## PR

- PR 제목은 커밋과 같은 형식(`타입: 무엇을 했는지`)으로 쓰고, 타입과 같은 라벨을 답니다.
- 이슈 하나에 PR 하나. PR 설명은 `.github/pull_request_template.md`를 따릅니다.
- 머지 전에 `pnpm lint`, `npx tsc --noEmit`, `pnpm test`가 통과해야 합니다. `workers/`를 바꿨으면 `pnpm --dir workers/collector test`도 통과해야 합니다. 그리고 브라우저(모바일 크기)에서 직접 확인합니다.
- 커밋은 squash 하지 않고 그대로 머지합니다.

## 코드

포맷터(Prettier 등) 설정 파일과 `format` 스크립트는 없습니다. 린트는 ESLint(`eslint.config.mjs`, `eslint-config-next/core-web-vitals`, `eslint-config-next/typescript`)를 씁니다. 커밋 전에 `pnpm lint`, `npx tsc --noEmit`, `pnpm test`(`workers/` 변경 시 `pnpm --dir workers/collector test`)를 돌립니다.

- `eslint.config.mjs`의 `WORKER_SHARED_FILES`에 올라간 파일은 Cloudflare Worker(`workers/collector`)와 같이 번들되므로 `server-only`, `next/*`, `@/` 별칭, `process.env`를 쓰면 린트 에러가 납니다.
- 【확인 필요: Prettier 등 포맷터를 도입할지, 현재처럼 ESLint만 유지할지】
- 【확인 필요: `src/shared/transfer.ts`가 `WORKER_SHARED_FILES`에 빠져 있는 것이 의도인지 (현재 `workers/collector/src/`에서는 import하지 않음)】

이름:

- 변수, 함수: `camelCase`
- 타입(`type`, `interface`), 컴포넌트: `PascalCase`
- 상수: `UPPER_SNAKE_CASE`. 시간·거리 등 단위가 있으면 이름 끝에 붙이는 경우가 많습니다. 예: `DEFAULT_TIMEOUT_MS`, `SEOUL_SEARCH_RADIUS_M`, `CLOCK_TOLERANCE_SECONDS`, `TRANSFER_FALLBACK_SLACK_SEC`
- 훅: `use`로 시작하는 `camelCase`. 예: `useNow`, `useGeolocation`
- 파일:
  - 컴포넌트(`src/components/`, `src/app/**/_components/`): `PascalCase.tsx`
  - 훅(`src/hooks/`): `useXxx.ts`
  - 유틸·공유 모듈(`src/utils/`, `src/shared/`): `camelCase.ts` (예: `recentRoutes.ts`, `routeQuery.ts`)
  - Worker(`workers/collector/src/`): `kebab-case.ts` (예: `alert-monitor.ts`, `leave-by.ts`, `prediction-errors.ts`)
  - API 모듈(`src/apis/`): 역할에 따라 `*.server.ts`, `client.ts`, `*.query.ts`, `parse.ts`, `types.ts`
  - 테스트: `src/`는 대상 파일 옆에 `*.test.ts`, `workers/collector/`는 `test/*.test.ts`
- 【확인 필요: `src/`의 파일명(`camelCase`)과 `workers/collector/src/`의 파일명(`kebab-case`)을 그대로 유지할지 통일할지】
- 【확인 필요: 상수 단위 접미사 표기를 통일할지 (`SECONDS` vs `SEC` 혼재)】
- 【확인 필요: `src/assets/`에서 `Logo.tsx`(PascalCase)와 `icons.tsx`, `wordmark.ts`(소문자)가 섞여 있는 기준을 정할지】
- 【확인 필요: `type`과 `interface` 사용 기준을 정할지 (현재 `src/`·`workers/collector/src/`에 `interface` 91개, `type` 77개 혼재)】

API와 React Query:

- 외부·백엔드 API 코드는 `src/apis/` 아래 도메인별 폴더에 둡니다(`daejeon/`, `seoul/`, `tago/`, `kakao/`, `live/`, `favorites/`, `margins/`, `push/`, `firebase/`).
- 서버 전용 코드(`*.server.ts`)는 파일 맨 위에 `import "server-only";`를 둡니다.
- 브라우저에서 호출하는 코드는 `client.ts`, React Query 훅은 `src/apis/queries/use*.query.ts`에 둡니다.
- Worker와 공유하는 파서·타입·헬퍼(`daejeon/parse.ts`, `seoul/parse.ts`, `http.ts`, `errors.ts` 등)는 `server-only` 없이 분리합니다.
- API 테스트용 mock 응답은 `src/apis/__fixtures__/`에 둡니다.

작성:

- `export default`는 Next.js App Router 진입점(`src/app/layout.tsx`, `src/app/manifest.ts`, `src/app/page.tsx`, `src/app/routes/page.tsx`, `src/app/routes/[id]/page.tsx`)과 Cloudflare Worker 진입점(`workers/collector/src/index.ts`)에서만 씁니다.
- `class`는 커스텀 에러(`ApiError`, `FavoritesError`, `PushError`, `LiveFetchError`, `AuthError`), Cloudflare `DurableObject` 상속(`AlertMonitor`, `StopMonitor`), `D1Sink`에서만 쓰고 나머지는 함수로 작성합니다.
- 주석은 한국어로, 코드만 보고는 알 수 없는 "왜"를 적습니다.
- 【확인 필요: 커스텀 에러·`DurableObject`·`D1Sink` 외 일반 코드에서 `class`를 금지한다는 규칙으로 확정할지】
- 【확인 필요: `"use client"` 배치 기준을 문서에 명시할지 (현재 `src/hooks/` 안에서도 일부 훅만 `"use client"`를 선언함)】
