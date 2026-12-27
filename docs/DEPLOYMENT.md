# 배포 가이드 — 3단계로 Apify Store에 올리기

> 대상 계정: **feedtools-kr** (기존 Apify 계정). 이 문서는 *절차*만 다루며, 실제 `apify push`·공개 전환·과금 설정은 계정 소유자가 Console/CLI에서 실행한다.
> 비밀키·API 토큰·`.env` 파일은 절대 커밋하지 않는다.

---

## 0단계 (선행 확인, 5분)

| 확인 항목 | 확인 위치 | 비고 |
|---|---|---|
| Apify CLI 로그인 | 터미널: `apify login` | 브라우저 OAuth. 또는 `APIFY_TOKEN` 환경변수(로컬 셸에만) |
| 결제·출금 정보(KYC) | Console → Development → Insights → Payouts | 이미 `Identity verified` + PayPal 등록 완료 |
| Node.js 22 | `node --version` | 로컬 테스트/샘플 재생성용 (`apify push`는 CLI만 있으면 됨) |
| 기존 Actor와 이름 충돌 없음 | Console → Actors | 새 Actor 이름: `shopify-woocommerce-catalog-auditor` (기존 `product-feed-validator`, `local-business-website-audit`와 겹치지 않음) |

---

## 1단계 — 로컬에서 먼저 검증 (인터넷 불필요, 1분)

```bash
cd projects/apify-catalog-auditor
npm install
npm test            # 전체 테스트 PASS 확인 (SSRF·robots·정규화·HTML 분석·점수·diff·E2E 과금 포함)
npm run sample      # examples/sample-output.json / .csv 재생성 (선택)
```

성공 기준: `ℹ tests 79`, `ℹ pass 79`, `ℹ fail 0` (전체 로그: `docs/TEST_RESULTS.txt`).
문제가 있으면 여기서 고친 뒤 2단계로 간다.

> **2호 빌드 0.0.1에서 걸렸던 3건은 이미 반영되어 있다.**
> 1. `.actor/dataset_schema.json`의 `fields.$schema` = `http://json-schema.org/draft-07/schema#`
> 2. `.actor/output_schema.json` 신설 + 모든 properties에 `"type": "string"` + `actor.json`에 `"output": "./output_schema.json"`
> 3. `.actor/input_schema.json`의 `prefill`이 실제 작동하는 공개 URL 2곳 (`https://www.allbirds.com`, `https://demo.woostify.com`) — `helloWorld` 없음
>
> `test/actor-config.test.js`가 이 3가지를 매 테스트 실행마다 검사한다.

---

## 2단계 — 배포 (둘 중 하나 선택)

### 방법 A — `apify push` (가장 빠름)

```bash
cd projects/apify-catalog-auditor
apify push feedtools-kr/shopify-woocommerce-catalog-auditor
```

- `.actor/actor.json`을 읽어 Docker 이미지(`Dockerfile`, `apify/actor-node:22`)를 빌드하고 새 버전을 만든다.
- 처음 한 번은 Actor가 새로 생성된다. 콘솔에 `Build finished`가 뜨면 성공.
- Actor 이름을 나중에 바꾸려면 `.actor/actor.json`의 `name`을 수정하고 다시 `apify push`.
- 업데이트할 때는 `.actor/actor.json`의 `"version"`을 `"0.1"` → `"0.2"`처럼 올려서 push하면 버전 이력이 남는다.

### 방법 B — GitHub 연동 (자동 재빌드)

1. 이 폴더를 GitHub 저장소에 푸시한다 (저장소 루트 = 이 프로젝트 폴더, 또는 모노레포면 하위 경로 `projects/apify-catalog-auditor`).
   ```bash
   git init && git add . && git commit -m "Add Shopify & WooCommerce catalog auditor actor"
   git remote add origin <repo-url> && git push -u origin main
   ```
2. Apify Console → **Actors → Create new → Empty Actor** → **Settings → Source → Git repository**에서 위 저장소·브랜치·**Root path**(모노레포인 경우 `projects/apify-catalog-auditor`)를 지정한다.
3. 저장소가 연결되면 푸시할 때마다 자동 빌드된다. 첫 빌드는 **Builds** 탭에서 `Build finished` 확인.

> 빌드 로그에서 `npm install --omit=dev` 성공, `Node.js version: v22.x`를 확인한다. 실패 시 대개 `.actor/actor.json` 경로(`dockerfile: "../Dockerfile"`)나 `package-lock.json` 문제다.

---

## 3단계 — Console 설정 → Publish (10~15분)

Console → **Actors → shopify-woocommerce-catalog-auditor** 순서로 진행한다.

### 3-1. 입력·출력 확인
- **Input 탭**: `Store URLs to audit`에 `https://www.allbirds.com`과 `https://demo.woostify.com`이 **prefill**되어 있는지 확인 (`{"helloWorld":123}` 같은 잘못된 예시가 없는지).
- **Example run** (또는 *Try for free*)로 1회 실행 → **Output → Stores** 뷰에 2건, `auditStatus: "audited"`, `platform`이 각각 `shopify` / `woocommerce`, `catalogScore` 숫자, `topIssues` 배열이 보이면 OK. 요금 미설정 상태라 실제 과금은 없다.
- **Storage 탭**: 기본 키값 스토어에 `SUMMARY`, 이름 있는 스토어 `catalog-auditor-state`에 `store-<hash>` 스냅샷 2개가 생겼는지 확인.

### 3-2. 정보·카테고리
- **Title**: `Shopify & WooCommerce Catalog Auditor — Product Data Quality, SEO & Price Monitor`
- **Description**: `.actor/actor.json` 설명 그대로 (카탈로그 데이터 품질 + 스토어프론트 SEO + 정책 링크 + Product 구조화 데이터 + 0~100 점수 + 신규/가격/재고 변화 감지).
- **Categories**: Console은 자동 배정만 제공한다. 원하는 카테고리(예: E-commerce, SEO, Developer tools, Price monitoring)가 빠졌으면 **Give feedback**으로 요청.
- **README**: `README.md` 자동 연결 (키워드: Shopify catalog audit, WooCommerce store audit, product data quality, missing SKU, image alt text, Product structured data, price monitor, stock monitor, products.json, Store API).

### 3-3. 수익화(Pay per event) — `docs/MONETIZATION.md`의 값을 그대로 입력
- Publishing → **Monetization → Set up monetization**
  1. Pricing: 기본(동일 가격 또는 Store 할인).
  2. **Primary event**: `store-audited` 선택.
  3. Default events: `apify-actor-start` **유지**, `apify-default-dataset-item` **삭제**(또는 $0).
  4. Additional events: 이름 `store-audited`, 제목 `Store audited`, 설명은 `docs/MONETIZATION.md` 참고, 가격 **$0.004** (Bronze $0.004 · Silver $0.0036 · Gold $0.0032).
  5. Advanced options → Minimal max cost per run **$0.02**. "Users absorb platform costs"는 **끄기**.
  6. Finish monetization setup.

### 3-4. 공개
- **Publishing → Publish to Store** → 검토 항목(입력 예시 실제 동작, README, 카테고리, 가격) 확인 후 제출.
- 공개 후 공개 URL은 `https://apify.com/feedtools-kr/shopify-woocommerce-catalog-auditor` 형태가 된다.

---

## 배포 후 검증 체크리스트

```bash
# 1) 공개 Actor 정보 확인 (토큰 없이)
curl -s "https://api.apify.com/v2/acts/feedtools-kr~shopify-woocommerce-catalog-auditor" | head -c 600

# 2) CLI로 실제 실행 (우리가 보낸 입력으로)
apify call feedtools-kr/shopify-woocommerce-catalog-auditor \
  --input '{"storeUrls":[{"url":"https://www.allbirds.com"}],"maxProductsPerStore":50}'

# 3) 동기 실행으로 데이터셋 아이템 받기 (토큰 필요, 값은 환경변수로만)
curl -s -X POST "https://api.apify.com/v2/acts/feedtools-kr~shopify-woocommerce-catalog-auditor/run-sync-get-dataset-items?token=$APIFY_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"storeUrls":[{"url":"https://www.allbirds.com"}],"maxProductsPerStore":50}' | head -c 800
```

- [ ] `allbirds.com` 1건이 `auditStatus: "audited"`, `platform: "shopify"`, `catalogScore` 0~100, `topIssues` 배열로 반환된다.
- [ ] 유료 플랜 테스트 계정에서 실행 시 기본 키값 스토어 `SUMMARY`에 `chargedEvents`가 찍힌다(무료 플랜이면 첫 25건은 `freeEventsUsed`로 집계).
- [ ] 같은 입력으로 두 번 실행하면 두 번째 `changes.status: "compared"`이고 `catalog-auditor-state` 스냅샷이 갱신된다.
- [ ] `robots.txt`로 차단된 스토어는 `auditStatus: "skipped"`, `chargeable: false`로 반환된다.
- [ ] Console **Insights → Runs**에서 오류 없이 완료(상태 SUCCEEDED) 확인.

## 롤백 / 업데이트

- 코드 수정 → `.actor/actor.json`의 `version` 올림 → `apify push` (GitHub 연동이면 push만).
- 문제가 생기면 Console → **Builds**에서 이전 빌드로 되돌리거나, `version`을 되돌려 재배포한다.
- 가격 인하는 즉시 반영, 가격 인상·이벤트 추가는 14일 유예가 적용된다(사용자가 없으면 즉시).
