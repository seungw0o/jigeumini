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

포맷은 Prettier에, 린트는 ESLint에 맡깁니다. ESLint 설정은 `eslint.config.mjs`에 있고, `eslint-config-next/core-web-vitals`와 `eslint-config-next/typescript` 규칙을 씁니다. Prettier 설정은 별도 PR에서 추가합니다.

커밋 전에 `pnpm format`, `pnpm lint`, `npx tsc --noEmit`, `pnpm test`를 돌립니다. `workers/`를 바꿨으면 `pnpm --dir workers/collector test`도 돌립니다.

Worker 공유 파일:

- `eslint.config.mjs`에 있는 `WORKER_SHARED_FILES` 목록의 파일은 Cloudflare Worker(`workers/collector`)와 함께 번들됩니다. 이 파일들에서 `server-only`, `next/*`, `@/` 별칭, `process.env`를 쓰면 린트 에러가 납니다.
- 공유 파일이 import하는 파일도 Worker에 함께 번들되므로 목록에 같이 넣습니다. 예: `src/shared/estimate.ts`가 import하는 `src/shared/transfer.ts`
- `src/shared/transfer.ts`는 별도 PR에서 목록에 추가합니다.

이름:

- 변수, 함수: `camelCase`
- 타입(`type`, `interface`), 컴포넌트: `PascalCase`
- 상수: `UPPER_SNAKE_CASE`
  - 시간, 거리, 크기처럼 단위가 있는 값에는 짧은 접미사(`_MS`, `_SEC`, `_MIN`, `_M`, `_PX`)만 붙입니다. `_SECONDS`나 `_S`는 쓰지 않습니다.
  - 예: `DEFAULT_TIMEOUT_MS`, `TRANSFER_FALLBACK_SLACK_SEC`, `SEOUL_SEARCH_RADIUS_M`
  - 기존 상수 이름은 별도 PR에서 바꿉니다.
- 훅: `use`로 시작하는 `camelCase`. 예: `useNow`, `useGeolocation`
- 파일: 컴포넌트, 훅, 에셋을 포함해 모든 파일 이름을 `kebab-case`로 씁니다.
  - 컴포넌트(`src/components/`, `src/app/**/_components/`): `kebab-case.tsx` (예: `main-search-bar.tsx`)
  - 훅(`src/hooks/`): `use-*.ts` (예: `use-geolocation.ts`)
  - 유틸, 공유 모듈(`src/utils/`, `src/shared/`): `kebab-case.ts` (예: `recent-routes.ts`)
  - 에셋(`src/assets/`): `kebab-case.tsx`, `kebab-case.ts` (예: `logo.tsx`, `icons.tsx`, `wordmark.ts`)
  - Worker(`workers/collector/src/`): `kebab-case.ts` (예: `alert-monitor.ts`, `leave-by.ts`, `prediction-errors.ts`)
  - API 모듈(`src/apis/`): `kebab-case`로 쓰고 역할 접미사는 그대로 둡니다 (`*.server.ts`, `client.ts`, `*.query.ts`, `parse.ts`, `types.ts`).
  - 테스트: `src/`에서는 대상 파일 옆에 `*.test.ts`를, `workers/collector/`에서는 `test/*.test.ts`를 둡니다.
  - 코드 안에서 쓰는 컴포넌트, 훅, 타입 이름(`MainSearchBar`, `useGeolocation`)은 그대로 둡니다.
  - Next.js 특수 파일(`page.tsx`, `layout.tsx`, `manifest.ts`)은 정해진 이름을 그대로 씁니다.
  - 기존 파일 이름은 별도 PR에서 바꿉니다.

API와 React Query:

- 외부 API와 백엔드 API 코드는 `src/apis/` 아래 도메인별 폴더(`daejeon/`, `seoul/`, `tago/`, `kakao/`, `live/`, `favorites/`, `margins/`, `push/`, `firebase/`)에 둡니다.
- 서버 전용 코드(`*.server.ts`)는 파일 맨 위에 `import "server-only";`를 둡니다.
- 브라우저에서 호출하는 코드는 `client.ts`에 둡니다.
- React Query 훅은 `src/apis/queries/use*.query.ts`에 둡니다.
- Worker와 공유하는 파서, 타입, 헬퍼(`daejeon/parse.ts`, `seoul/parse.ts`, `http.ts`, `errors.ts` 등)는 `server-only`를 넣지 않은 파일로 분리합니다.
- API 테스트용 mock 응답은 `src/apis/__fixtures__/`에 둡니다.

작성:

- `export default`는 아래 진입점 파일에서만 씁니다.
  - Next.js App Router: `src/app/layout.tsx`, `src/app/manifest.ts`, `src/app/page.tsx`, `src/app/routes/page.tsx`, `src/app/routes/[id]/page.tsx`
  - Cloudflare Worker: `workers/collector/src/index.ts`
- 객체 형태는 `interface`로 선언합니다.
  - `type`은 유니온(`"stop" | "transfer"` 등), 인터섹션, mapped type, conditional type, 원시 타입이나 튜플의 별칭처럼 `type` 기능이 필요할 때만 씁니다.
  - 객체 형태를 확장할 때는 인터섹션(`&`)보다 `interface ... extends`를 씁니다.
  - 출처: [TypeScript Handbook - Differences Between Type Aliases and Interfaces](https://www.typescriptlang.org/docs/handbook/2/everyday-types.html#differences-between-type-aliases-and-interfaces) ("use interface until you need to use features from type")
- `class` 대신 함수를 씁니다. 플랫폼이 `class`를 요구하는 아래 두 경우만 예외입니다.
  - `Error` 하위 클래스: `ApiError`, `FavoritesError`, `PushError`, `LiveFetchError`, `AuthError` 같은 커스텀 에러
  - Cloudflare `DurableObject` 하위 클래스: `AlertMonitor`, `StopMonitor`
- 아직 `class`로 남아 있는 `D1Sink`는 별도 PR에서 함수로 바꿉니다.
- `"use client"`는 상태, 이펙트, 이벤트 핸들러, 브라우저 API를 쓰는 컴포넌트 파일에만 붙입니다. 위치는 파일 맨 위, `import`보다 위입니다.
  - 훅과 유틸에는 붙이지 않습니다. 클라이언트 컴포넌트가 import한 파일은 자동으로 클라이언트 코드에 포함되기 때문입니다.
  - layout이나 page 전체에 붙이지 않고, 상호작용이 있는 작은 컴포넌트에 붙여 클라이언트 번들을 작게 유지합니다.
  - 출처: Next.js 문서 `node_modules/next/dist/docs/01-app/01-getting-started/05-server-and-client-components.md`
  - 현재 `"use client"`가 붙어 있는 훅은 안전하다고 확인되면 별도 PR에서 정리합니다.
- 주석은 한국어로, 코드만 보고는 알 수 없는 "왜"를 적습니다.
