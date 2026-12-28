# G2 안경에 대화 띄우기

Even Realities 앱 안에서 이 페이지를 열면 내가 한 말과 AI의 답이 G2 안경에 뜹니다. 일반 브라우저에서는 안경 기능이 켜지지 않고 원래대로 동작합니다.

위 칸에는 내가 한 말이 두 줄, 아래 칸에는 AI의 답이 일곱 줄까지 보입니다. 더 길면 쪽으로 나뉩니다.

| 안경에서 | 하는 일 |
| --- | --- |
| 아래로 쓸기, 한 번 누르기 | 다음 쪽 |
| 위로 쓸기 | 이전 쪽, 이전 대화 |
| 두 번 누르기 | 앱을 끝낼지 묻는 창 |

## 안경에 설치하기

Even 앱 2.2.10 이상이 필요합니다. 이미 Even Hub에 만든 앱에 올리려면 `app.json`의 `package_id`를 그 앱의 것으로 바꾸고 `version`을 올리세요.

```bash
mkdir -p dist && cp -r index.html glasses.js vendor dist/
npx @evenrealities/evenhub-cli pack app.json dist -o g2chat.ehpk
```

만들어진 `g2chat.ehpk`를 [Even Hub](https://hub.evenrealities.com)에 올립니다.

## 컴퓨터에서 시험하기

```bash
python3 -m http.server 5173
npx @evenrealities/evenhub-simulator http://127.0.0.1:5173/index.html
```
