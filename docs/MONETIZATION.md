# 수익화 설정 — Pay-Per-Event (`store-audited`)

코드의 단일 기준은 `src/pricing.js`다. 아래 값은 Apify Console → **Publishing → Monetization → Set up monetization**에서 그대로 입력한다.

## 1. 이벤트 설계

| 항목 | 값 |
|---|---|
| 가격 모델 | **Pay per event (PPE)** |
| Primary event | `store-audited` — **$0.004** / 1개 스토어 |
| 이벤트 제목 | `Store audited` |
| 이벤트 설명 | `One Shopify or WooCommerce store catalog audited: product data quality checks (descriptions, images, alt text, SKU, prices, duplicates), storefront SEO & policy checks, 0-100 Catalog Health Score, prioritized fixes and price/stock change detection. Unsupported, robots-disallowed or unreachable stores are free.` |
| 티어별 가격 (권장) | FREE $0.004 · BRONZE $0.004 · SILVER $0.0036(−10%) · GOLD $0.0032(−20%) |
| 합성 이벤트 | `apify-actor-start` **유지** / `apify-default-dataset-item` **삭제 또는 $0** |
| 최소 max cost per run | **$0.02** (약 5개 스토어) |
| Users absorb platform costs | **끄기** (켜면 품질 점수·전환율 하락) |

### 과금 기준 (코드가 실제로 charge하는 시점)

- `auditStatus === "audited"` — 공개 카탈로그(Shopify `/products.json` 또는 WooCommerce Store API)를 실제로 읽어 점수·이슈가 담긴 레코드를 **데이터셋에 저장한 직후** `Actor.charge({ eventName: 'store-audited', count: 1 })` 호출.
- `not_supported` (Shopify/WooCommerce 공개 카탈로그 없음, 빈 카탈로그/비밀번호 보호) · `skipped` (`robots.txt` 차단) · `error` (타임아웃·DNS·SSRF 차단·리다이렉트 과다·잘못된 URL) → `chargeable: false`, **과금 없음**.
- `eventChargeLimitReached === true`를 받으면 새 스토어 스케줄링을 즉시 중단한다.
- 스토어당 기본 최대 500개 상품(및 홈페이지·robots·sitemap·샘플 상품페이지 1개)을 추가 과금 없이 포함한다.

### 무료 티어 25건

`src/main.js`는 `APIFY_USER_IS_PAYING !== "1"`인 사용자(무료 플랜)에게 **실행당 첫 25개 스토어의 `store-audited`를 무료**로 처리한다(그 다음부터 charge). 즉:

| 사용자 | 25개 스토어 실행 | 100개 스토어 실행 | 1,000개 스토어 실행 |
|---|---|---|---|
| 무료 플랜 (FREE) | 0건 과금 | 75건 과금 | 975건 과금 |
| 유료 플랜 | 25건 과금 | 100건 과금 | 1,000건 과금 |

무료 사용자는 Apify 수익 계산에서 제외되며(플랫폼 비용은 Apify 부담), 무료 체험을 충분히 하게 해 유료 전환을 높이는 장치다. README·입력 설명에도 이 내용을 명시해 "조용한 제한"으로 보이지 않게 한다.

## 2. 가격 경쟁력 (2026-12 조사)

| 서비스 | 범위 | 가격 |
|---|---|---|
| **이 Actor** | Shopify + WooCommerce (데이터 품질 + SEO + 정책 + 구조화 데이터 + 변화 감지) | **$4 / 1,000 stores** |
| `byusuklu/shopify-store-audit` | Shopify 전용 CRO·SEO 27체크 | $9.90 / 1,000 stores |
| `siftwright_data/shopify-store-auditor` | Shopify 전용 카탈로그 감사 | $30 / 1,000 stores + $0.50 / 1,000 product rows |
| Shopify/WooCommerce 카탈로그 스크래퍼 (앵커 상품) | 추출만 (감사 없음) | $0.30~$1.20 / 1,000 products |
| Agentic commerce / GEO 진단 | Shopify 중심 | $6~$15 / 1,000 |

→ **2호($4/1,000)와 같은 단가 라인**을 유지하면서, Shopify 전용 감사 대비 **2.5~7.5배 저렴**하고 **WooCommerce(전 세계 4.3M 매장)를 포함한 유일한 이중 플랫폼 카탈로그 감사 도구**다.

## 3. 수익 계산 예시

`수익 = 0.8 × 이벤트 매출 − 플랫폼 사용료` (프록시 0원, 외부 유료 API 0개, 256~512MB·스토어당 수 초 수준이라 플랫폼 사용료는 1,000건당 몇 센트)

| 규모 | 매출 | 크리에이터 몫(80%) | 비고 |
|---|---|---|---|
| 1,000개 스토어 | $4.00 | $3.20 − 플랫폼 사용료 | |
| 5,000개 스토어 | $20.00 | $16.00 − 사용료 | PayPal/Wise 최소 지급액 $20 매출선 도달 |
| 10,000개 스토어 | $40.00 | $32.00 − 사용료 | |
| 50,000개 스토어 | $200.00 | $160.00 − 사용료 | |

- 최소 지급액: PayPal/Wise **$20** (미달 시 이월, 12개월 연속 미달 시 소멸). 은행 송금 $100.
- 지급 일정: 매월 11일 인보이스 → 21~25일 지급. KYC는 이미 통과(Identity verified), PayPal 등록 완료.

## 4. Console 입력 순서 (요약)

1. Publishing → Monetization → **Set up monetization**
2. Pricing: Store 할인 적용(또는 동일 가격)
3. **Primary event**: `store-audited`
4. Default events: `apify-actor-start` 유지, `apify-default-dataset-item` 삭제
5. Additional events 추가:
   - Event name: `store-audited`
   - Event title: `Store audited`
   - Description: 위 표의 설명
   - Price: **$0.004** (FREE·BRONZE), SILVER $0.0036, GOLD $0.0032
6. Advanced options: Minimal max cost per run **$0.02**, "Users absorb platform costs" **OFF**
7. Summary 확인 → **Finish monetization setup**
8. Publishing → **Publish to Store**

## 5. 첫 구매자를 위한 Store 문구 팁

- 제목/설명에 구매자가 검색하는 말을 넣는다: `Shopify catalog audit`, `WooCommerce store audit`, `product data quality`, `missing SKU`, `image alt text`, `Product structured data`, `price monitor`, `stock monitor`, `products.json`, `WooCommerce Store API`.
- 입력 예시는 실제 성공하는 공개 스토어 2곳(`https://www.allbirds.com`, `https://demo.woostify.com`)으로 prefill되어 있고, 실측으로도 통과한다.
- 가격은 "**$4 per 1,000 stores**"로 요약해 경쟁(스토어당 $0.01~$0.03) 대비 가격 우위를 강조한다.
- README의 출력 예시·체크 표·변화 감지(`trackChanges`) 설명을 그대로 Store 페이지에 노출한다.
- 스케줄(매일/매주) + `changes` 뷰로 "경쟁사 신규 상품·가격·재고 변화 감지" 사용 사례를 전면에 내세운다.
