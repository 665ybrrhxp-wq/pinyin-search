# AI 사진 인식 중계 서버 (Cloudflare Worker)

병음 사전의 **✨ AI로 읽기** 버튼이 쓰는 작은 서버입니다.
AI API 키를 공개 사이트에 넣지 않고 여기(Cloudflare 비밀값)에만 두고, 아는 사람만 비밀번호로 쓰게 합니다.
**Claude 가 읽습니다.** Gemini 예비는 기본으로 꺼 두었습니다(`AI_PROVIDERS = "claude"`). 다시 켜면(`"claude,gemini"`) Claude 가 붐비거나 실패할 때 Gemini 가 이어서 읽습니다.

```
병음 사전(브라우저) ──비밀번호──▶ 이 Worker ──API 키──▶ Claude (Gemini 예비는 꺼 둠)
```

- **비밀번호**: 사람마다 따로 줄 수 있음 (`이름:비밀번호` 여러 개). 한 명만 막고 싶으면 그 항목만 지우면 됨.
- **하루 상한**: 전체 `DAILY_LIMIT_TOTAL`(기본 100회), 한 사람 `DAILY_LIMIT_PER_USER`(기본 20회). 한국 날짜 기준으로 매일 초기화.
- **사진은 저장하지 않음** (Claude 로 전달만). Gemini 예비를 다시 켜면, Gemini **무료** 키로 처리될 때 Google 이 입력을 서비스 개선에 쓸 수 있음 (앱 안내 문구도 함께 바꿀 것).
- 비용: Cloudflare Workers 무료 플랜 + Claude API 크레딧(Sonnet 5.5·effort low, 작은 사진 실측 약 $0.0012~0.0015/장 — 큰 휴대폰 사진은 토큰이 더 늘 수 있음, 실제 토큰은 `npx wrangler tail` 로그의 in/out).
  하루 상한(전체 100회)이 있어 하루 비용은 많아야 몇십 센트 수준. Claude Console 에서 월 사용 한도(spend limit)도 걸어 두면 안전.

## 처음 설정 (한 번만)

준비물: 구글 계정, Cloudflare 계정(무료), 이 저장소(`pinyin-search/relay` 폴더)

1. **(선택, 예비 AI 용) Gemini API 키 받기** — https://aistudio.google.com/apikey 에서 *Create API key* → 키 복사 (남에게 보여 주지 말 것)
2. **Cloudflare 가입** — https://dash.cloudflare.com/sign-up (무료 플랜)
3. 터미널에서 `pinyin-search/relay` 폴더로 이동 후:

```bash
npx wrangler login
```
브라우저가 열리면 Cloudflare 로그인 → *Allow*.

```bash
npx wrangler kv namespace create OCR_USAGE
```
출력된 `id = "…"` 값을 `wrangler.toml` 의 `REPLACE_WITH_KV_NAMESPACE_ID` 자리에 넣기.

```bash
npx wrangler secret put GEMINI_API_KEY
```
물으면 1번에서 복사한 키를 붙여넣기.

```bash
npx wrangler secret put ACCESS_PASSWORDS
```
물으면 `나:긴비밀번호1,친구1:긴비밀번호2` 처럼 입력 (쉼표로 구분, 비밀번호에 쉼표는 못 씀, 12자 이상 추천).

```bash
npx wrangler deploy
```
마지막에 나오는 주소(예: `https://pinyin-ocr-relay.<내이름>.workers.dev`)를
`docs/lib/ocr.js` 의 `AI_RELAY_URL` 에 넣고 커밋·푸시하면 앱에 ✨ 버튼이 나타납니다.

확인: 브라우저에서 `<주소>/health` → `"geminiKey":true, "passwords":2, "usageStore":true` 와 사용할 모델 이름이 보이면 정상.

## Claude 연결 (선택, 권장)

1. https://platform.claude.com/settings/keys 에서 API 키 만들기 (크레딧이 있는 조직에서)
2. `relay` 폴더에서:

```bash
npx wrangler secret put ANTHROPIC_API_KEY
```
물으면 키를 붙여넣기. 확인: `<주소>/health` 에 `"claude":{"model":"claude-sonnet-5-5","keyCheck":{"ok":true…}}`.

모델·깊이는 `wrangler.toml` 의 `CLAUDE_MODEL`(opus-5-5 / sonnet-5-5 / haiku-5-5), `CLAUDE_EFFORT`(low/medium/high), 순서는 `AI_PROVIDERS`.

### 모델 비교 결과 (2026-11-17, effort low) — 기본값 Sonnet 5.5 의 근거

| | 합성 사진 10장×2회 | 실제 거리 간판 사진 3장×3회 (확실한 글자 인식) | 시간 중앙값 (실제 사진) | 사진 1장 비용 (실제 사진) |
|---|---|---|---|---|
| Opus 5.5 | 100% | 100% (9/9 무결) | 3.5초 | 약 $0.0048 |
| **Sonnet 5.5** | 100% | 100% (9/9 무결) | **1.4초** | 약 $0.0012 |
| Haiku 5.5 | 100% | 97% (5/9 무결, 特產禮→特座複 등, 회차마다 다름) | 2.9초 | 약 $0.0002 |

쉬운 사진은 셋 다 같고, 어려운 사진에서 Haiku 가 틀림. Opus 는 Sonnet 보다 나은 점 없이 느리고 비쌈.

추가 비교 (위키미디어 공용 무료 사진 9장×2회 — 손글씨 5장·실제 사진 4장, 확실히 읽히는 글자만 정답, 순서 무관·번간체 동일 취급):

| | 손글씨 오류율 | 실제 사진 오류율 | 시간 중앙값 | 사진 1장 비용 |
|---|---|---|---|---|
| Opus 5.5 | 1.3% | 0.0% | 3.9초 | 약 $0.011 |
| **Sonnet 5.5** | 2.8% | 0.3% | **2.0초** | 약 $0.0055 |
| Haiku 5.5 | 10.2% | 1.6% | 2.9초 | 약 $0.0006 |

손글씨에서는 Opus 가 Sonnet 보다 오류가 절반. Sonnet 은 붓글씨 메뉴에서 한 번 없는 줄(苦瓜, 가격 줄)을 지어냄.
세 모델 모두 붓글씨 頭 를 頸 로 읽음. 교재 사진은 다운로드 제한으로 이번에 빠짐.

다시 비교하려면: `wrangler.toml` 의 `EVAL_DAILY_LIMIT` 를 `"100"` 으로 바꿔 deploy →
`node scripts/eval-ocr.js --cases <cases.json> --img <사진 폴더> --rounds 2` (비밀번호는 실행 중 입력) → 끝나면 `"0"` 으로 되돌려 deploy.

## 발음 음성 `/tts` (단어장 MP4 만들기용)

`GET /tts?tl=zh-CN|ko&q=글자` — Google 번역 음성(MP3)을 대신 받아 CORS 헤더를 붙여 돌려줍니다.
앱은 `<audio>` 로 바로 재생할 수는 있지만, 단어장을 소리 파일 하나로 이어 붙이려면 소리 데이터가 필요하고
Google 응답에는 CORS 헤더가 없어 브라우저가 직접 읽지 못하기 때문입니다.

- 비밀번호·API 키 불필요 (AI 키가 없어도 동작), 사용 횟수에 세지 않음
- 병음 사전 사이트(`ALLOWED_ORIGINS`)에서 온 요청만 받음 — Origin 없는 요청은 403
- 언어는 중국어(`zh-CN`)·한국어(`ko`)만, 글자는 200자까지 (앱은 100자 단위로 나눠 보냄)
- 같은 글자는 Cloudflare 캐시에 7일 보관 · 로그에는 글자 수만 남김
- 비공식 무료 음성이라 Google 이 막으면 MP4 만들기가 실패할 수 있음 (모두 듣기는 브라우저가 직접 재생하므로 영향 적음)

## 배포가 아무 말 없이 끝날 때 (한글 경로 문제)

wrangler 4.167 은 폴더 경로에 한글(예: `중국어 TSC`)이 있으면 `Uploaded` 없이 조용히 죽습니다(종료 코드 127 / 0xC0000409).
`src`, `wrangler.toml`, `package*.json`, `node_modules` 를 영문 경로 폴더에 복사해서 그 안에서 `npx wrangler deploy` 하면 됩니다
(비밀값은 Cloudflare 에 저장되어 있어 다시 넣을 필요 없음). 배포 후 `/health` 로 확인.

## 바꾸고 싶을 때

| 하고 싶은 것 | 방법 |
|---|---|
| 사람마다 비밀번호 새로 만들기 | `node scripts/set-passwords.mjs 나 민수 지영` — 이름마다 무작위 비밀번호(약 59비트)를 만들어 **터미널에만** 보여 주고, 확인(y)하면 `wrangler secret put` 으로 바로 저장 (파일·명령 기록에 남지 않음). 지금 있는 목록을 통째로 바꾸므로 예전 비밀번호는 더 이상 안 됨. 하루 한도는 이름별로 따로 셈 |
| 비밀번호 추가·삭제 (직접) | `npx wrangler secret put ACCESS_PASSWORDS` 로 전체 목록(`이름:비밀번호,…`)을 다시 입력 |
| 하루 상한 변경 | `wrangler.toml` 의 `DAILY_LIMIT_*` 수정 → `npx wrangler deploy` |
| Gemini 모델 고정 | `GEMINI_MODEL = "gemini-…"` 입력 → deploy (비워 두면 `src/index.js` 의 `MODEL_PLAN` 순서) |
| Claude 모델·깊이 | `CLAUDE_MODEL`, `CLAUDE_EFFORT` 수정 → deploy |
| Gemini 예비 다시 켜기 | `AI_PROVIDERS = "claude,gemini"` → deploy (앱의 AI 안내 문구에 Google 전송 안내를 다시 넣을 것) |
| 모델 비교 평가 | 위 「모델 비교 결과」 참고 (`EVAL_DAILY_LIMIT`) |
| 키 교체 | `npx wrangler secret put GEMINI_API_KEY` |
| 실시간 로그 | `npx wrangler tail` |

PC 에서 진짜 계정 없이 화면 흐름만 확인하려면 `node scripts/dev-relay.js` (가짜 Gemini, 비밀번호 `local-test-pass`).
