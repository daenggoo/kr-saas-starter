# KR SaaS Starter

카카오 로그인과 토스페이먼츠 정기결제가 붙은 Next.js 스타터 킷. 한국에서 구독 서비스를 만들 때마다 다시 짜는 부분만 담았다.
결제 코드는 대부분 [`src/lib/billing.ts`](src/lib/billing.ts) 한 파일에 있다.

## 들어 있는 것

- 카카오 로그인 (Better Auth). 비즈 앱이 아니어서 이메일을 받지 못해도 동작한다.
- 토스페이먼츠 카드 등록(빌링키), 첫 결제, 매달 자동 청구, 카드 변경
- 구독 해지와 해지 취소. 해지해도 이미 낸 기간이 끝날 때까지 쓸 수 있다.
- 카드가 거절되면 1일, 3일, 5일 뒤 재시도. 네 번째도 거절되면 구독을 끝낸다.
- 중복 결제 방지. 두 탭에서 동시에 결제하거나 토스 응답이 끊겨도 두 번 결제하지 않는다.
- 빌링키 암호화 저장 (AES-256-GCM)
- Next.js 16, React 19, TypeScript, PostgreSQL. ORM 없이 SQL로 썼다.

## 아직 없는 것

- 환불, 영수증, 결제 내역 화면
- 토스 웹훅
- 결제 실패와 해지 알림 (이메일, 알림톡)
- 여러 요금제, 쿠폰, 무료 체험
- 화면 디자인. 동작을 확인할 만큼만 있다.

## 시작하기

Node.js 22.12 이상과 Docker가 필요하다. 명령은 macOS, Linux, WSL 기준이다.

```bash
git clone https://github.com/daenggoo/kr-saas-starter.git
cd kr-saas-starter
npm install
cp .env.example .env
```

`.env`를 채운다. 카카오와 토스페이먼츠 키는 아래 설명대로 받고, 나머지 비밀 값은 직접 만든다.

| 변수 | 만드는 명령 |
|---|---|
| `BETTER_AUTH_SECRET` | `openssl rand -base64 32` |
| `CRON_SECRET` | `openssl rand -hex 32` |
| `BILLING_KEY_SECRET` | `openssl rand -hex 32` |

DB를 켜고 테이블을 만든 뒤 서버를 띄운다.

```bash
docker compose up -d --wait db
npm run db:migrate   # 로그인 테이블 (Better Auth)
npm run db:schema    # 결제 테이블
npm run dev          # http://localhost:3210
```

## 카카오 앱 설정

- developers.kakao.com에서 [앱] > [앱 생성]으로 앱을 만든다.
- [앱] > [플랫폼 키] > [REST API 키] 화면에서 아래 세 가지를 한다.
  - 키 값을 `KAKAO_CLIENT_ID`에 넣는다.
  - [클라이언트 시크릿]의 카카오 로그인용 코드를 `KAKAO_CLIENT_SECRET`에 넣는다.
  - [카카오 로그인 리다이렉트 URI]에 `http://localhost:3210/api/auth/callback/kakao`를 등록하고 저장한다.
- [카카오 로그인] > [사용 설정]에서 상태를 ON으로 바꾼다.
- [카카오 로그인] > [동의항목]에서 닉네임과 프로필 사진을 설정한다. 비즈 앱이 아니어도 된다.
- 이메일은 요청하지 않는다. 사용자 이메일 칸에는 `kakao-<카카오 회원번호>@kakao.invalid`가 들어간다.
- 비즈 앱이라 카카오계정(이메일) 동의항목을 쓸 수 있으면, `src/lib/auth.ts`의 `scope`에 `"account_email"`을 추가한다. 그러면 실제 이메일이 저장된다.

## 토스페이먼츠 설정 (테스트)

- https://app.tosspayments.com/signup 에서 가입한다. "비즈니스 회원가입" 화면으로 넘어가는 것이 정상이다.
  토스 비즈니스 계정이 이미 있어도 이 주소에서 본인인증까지 진행한다. 그래야 그 계정이 토스페이먼츠에 연결된다.
  연결하지 않으면 토스페이먼츠 로그인이 실패하고, 비밀번호 찾기에서도 없는 계정이라고 나온다.
- PC에서 https://developers.tosspayments.com/my/api-keys 를 열고 위쪽 탭에서 테스트를 고른다. 휴대폰에서는 볼 수 없다.
- "API 개별 연동 키"의 클라이언트 키(`test_ck_`로 시작)를 `NEXT_PUBLIC_TOSS_CLIENT_KEY`에,
  시크릿 키(`test_sk_`로 시작)를 `TOSS_SECRET_KEY`에 넣는다. 보안 키와 주문서형·결제창형 연동 키(`test_gck_`로 시작)는 넣지 않는다.
- 테스트 키로는 실제 돈이 나가지 않는다. 카드 등록 창에는 국내에서 발급한 카드 번호의 앞 6~8자리만 실제와 같게 넣으면 된다.
  나머지 번호, 유효기간, 생년월일은 임의로 넣어도 된다. 본인인증 화면이 나오면 `000000`을 넣는다.
  `NOT_SUPPORTED_CARD_TYPE` 오류가 나오면 다른 카드의 앞자리로 다시 해 본다.
- `NEXT_PUBLIC_TOSS_CLIENT_KEY`를 바꾸면 `npm run build`를 다시 해야 한다. `npm run dev`는 재시작만 하면 된다.

## 결제 흐름

- **첫 결제**: 카드를 등록하면 바로 첫 달 요금을 결제하고 구독을 시작한다. 다음 결제일은 한국 시간으로 한 달 뒤 같은 날이다.
  31일에 시작하면 매달 마지막 날에 결제한다.
- **자동 청구**: 하루에 한 번 `GET /api/cron/charge`를 부르면 결제일이 된 구독을 청구한다. 두 번 불러도 한 번만 청구한다.
  crontab 예: `0 9 * * * curl -s -H "Authorization: Bearer <CRON_SECRET>" http://localhost:3210/api/cron/charge`
- **거절**: 카드가 거절되면 1일, 3일, 5일 뒤에 다시 시도하고, 네 번째도 거절되면 구독을 끝낸다. 재시도 중에도 Pro 기능을 쓸 수 있다.
- **설정 오류**: 잘못된 키나 금액처럼 카드와 관계없는 오류는 거절로 세지 않고 다음 날 다시 청구한다. 이때 자동 청구 주소는 500으로
  답하고 이유를 로그에 남긴다.
- **카드 변경**: 구독 중이면 카드만 바뀌고 결제하지 않는다. 재시도 중이면 새 카드로 바로 결제한다.
- **해지**: 다음 청구를 멈춘다. 낸 기간이 끝나기 전에는 해지를 취소할 수 있다. 재시도 중에 해지하면 바로 끝난다.
- **응답이 끊긴 결제**: 결과를 모르는 결제는 `PENDING`으로 남기고 그 사용자의 새 결제를 막는다. 10분이 지나면 대시보드를 열 때나
  자동 청구를 할 때 주문번호로 토스에 조회해 `DONE`이나 `FAILED`로 바꾼다.

요금과 상품 이름은 `src/lib/billing.ts`의 `PLAN`, 재시도 간격은 `src/lib/subscription.ts`의 `RETRY_DAYS`에서 바꾼다.
구독자 전용 페이지는 `src/app/dashboard/pro/page.tsx`처럼 `hasAccess`로 막는다.

## 테스트

```bash
npm test             # 두 탭 동시 결제, 응답 끊김, 작업 중복 실행, 결제일 계산 등
npm run typecheck
npm run lint
```

`npm test`는 DB가 켜져 있어야 한다. 가짜 토스 응답과 별도 스키마(`kss_test`)를 쓰므로 앱 데이터는 건드리지 않는다.

자동 청구를 바로 시험하려면 결제일을 지금으로 바꾼 뒤 위의 `curl`을 부른다.

```bash
docker compose exec db psql -U kss -d kss -c "UPDATE subscription SET next_charge_at = now() WHERE status <> 'canceled'"
```

## 실서비스 전에 할 일

- 토스페이먼츠에 자동결제를 신청한다. 추가 심사와 계약이 필요하고, 정기 구독형 서비스가 아니면 쓸 수 없다. 끝나면 라이브 키로 바꾼다.
- 테스트로 만든 구독과 카드 정보를 DB에서 지운다.
- `BETTER_AUTH_URL`을 서비스 주소로 바꾸고, 카카오 앱에도 그 주소의 리다이렉트 URI를 등록한다.
- nginx 같은 프록시 뒤에 두면 `Host` 헤더를 그대로 넘긴다(`proxy_set_header Host $host;`). 넘기지 않으면 구독 해지 버튼이 동작하지 않는다.
- `BILLING_KEY_SECRET`을 DB와 다른 곳에 보관한다. 잃어버리면 모든 사용자가 카드를 다시 등록해야 한다.
- 자동 청구 주소를 하루에 한 번 부르는 작업을 등록한다. Vercel 예약 작업은 `CRON_SECRET`을 같은 헤더로 보내 준다.

## Pro

가입부터 실결제 전환까지의 설정 가이드와 업데이트를 담은 Pro 버전을 준비하고 있다. https://kr-saas-starter.pages.dev

## 라이선스

[MIT](LICENSE). 카카오, 토스페이먼츠와 관계없는 개인 프로젝트다.
