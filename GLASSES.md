# G2 안경에 대화 띄우기

Even Realities 앱 안에서 이 페이지를 열면 내가 한 말과 AI의 답이 G2 안경에 뜹니다. 일반 브라우저에서는 안경 기능이 켜지지 않고 원래대로 동작합니다.

첫 화면은 네 칸입니다: 대화(Claude 또는 GPT), 상시 대화, Gemini, 알림. `●`가 붙은 밝은 칸이 고른 칸입니다.

| 안경에서 | 네 칸 화면 | 넓힌 화면 |
| --- | --- | --- |
| 아래로 쓸기 | 다음 칸 고르기 | 다음 쪽 |
| 위로 쓸기 | 앞 칸 고르기 | 이전 쪽, 이전 대화 |
| 한 번 누르기 | 고른 칸 넓히기 | 네 칸으로 돌아가기 |
| 두 번 누르기 | 앱을 끝낼지 묻는 창 | 네 칸으로 돌아가기 |

상시 대화는 칸을 넓힌 동안 듣고, 네 칸으로 돌아가면 멈춥니다. 설정에서 말을 알아듣는 방법을 고릅니다.

- 브라우저 음성 인식: 추가 비용이 없습니다. Even 앱 안에서는 안 될 수 있습니다.
- 안경 마이크 + Gemini: Even 앱 안에서만 됩니다. 말소리가 감지된 부분이 Google Gemini로 전송되고 Gemini 키로 사용량이 청구될 수 있습니다.

## 안경에 설치하기

Even 앱 2.2.10 이상이 필요합니다. 이미 Even Hub에 만든 앱에 올리려면 `app.json`의 `package_id`를 그 앱의 것으로 바꾸고 `version`을 올리세요.

```bash
mkdir -p dist && cp -r index.html glasses.js live.js vendor dist/
npx @evenrealities/evenhub-cli pack app.json dist -o g2chat.ehpk
```

만들어진 `g2chat.ehpk`를 [Even Hub](https://hub.evenrealities.com)에 올립니다.

## 컴퓨터에서 시험하기

```bash
python3 -m http.server 5173
npx @evenrealities/evenhub-simulator http://127.0.0.1:5173/index.html
```
