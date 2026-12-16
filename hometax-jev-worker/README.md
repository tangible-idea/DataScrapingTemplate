# 홈택스 JEV 분류 서버 (Cloudflare Workers)

`hometax-sort-extension`의 AI 분류 요청을 받아 JEV(TypeSafe)를 대신 호출합니다. JEV API 키는 Cloudflare 비밀값으로만 보관합니다.

## 배포
```bash
npm install
npx wrangler login
npx wrangler d1 create hometax-jev     # 나온 database_id를 wrangler.jsonc에 입력
npm run db:init
npm run deploy                          # 나온 주소를 ../hometax-sort-extension/config.js에 입력
npx wrangler secret put JEV_KEY         # JEV API 키를 프롬프트에 직접 입력
```

## 이용 제한
로그인이나 코드 없이 누구나 무료로 씁니다. JEV 요금은 키 주인에게 청구되므로 `wrangler.jsonc`에서 하루 호출 수를 제한합니다.
- `DAILY_PER_IP`: 접속 주소(IP)별 상한
- `DAILY_TOTAL`: 전체 상한. 하루 최대 비용은 이 값으로 정해짐
- 새로 JEV를 호출한 가맹점만 셉니다. 이미 분류된 가맹점은 저장된 결과를 쓰고 차감하지 않습니다.

## 저장하는 정보
접속 주소의 해시와 당일 사용량, 가맹점 정보의 해시와 분류 결과. 가맹점명과 IP 원문은 저장하거나 로그에 남기지 않습니다.

질문이나 분류 항목(`src/question.js`)을 바꾸면 `VERSION`의 `v1`을 올리고, 항목을 추가하면 확장 `content.js`의 `CATS`에도 추가하세요.
