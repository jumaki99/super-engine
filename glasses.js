// G2 안경 화면에 대화를 띄운다.
// Even Realities 앱의 WebView 안에서만 켜진다. 일반 브라우저에서는 SDK를 불러오지 않는다.
// index.html 은 window.g2Glasses 의 message / status / clear 만 부른다.
(() => {
  // 위 칸은 내 말, 가운데 줄은 제목과 상태, 아래 칸은 AI의 답.
  const LINE_HEIGHT = 27, PADDING = 3, BORDER = 1, WIDTH = 576, HEIGHT = 288;
  const EDGE = (PADDING + BORDER) * 2;
  const ASK_LINES = 2;
  const ASK_HEIGHT = LINE_HEIGHT * ASK_LINES + EDGE;
  const BODY_TOP = ASK_HEIGHT + LINE_HEIGHT;
  const BODY_HEIGHT = HEIGHT - BODY_TOP;
  const BODY_LINES = Math.floor((BODY_HEIGHT - EDGE) / LINE_HEIGHT);
  const LINE_WIDTH = WIDTH - EDGE - 8; // 글꼴 폭 계산 오차에 대비한 여유 8px
  const MAX_PAGE_BYTES = 900; // 시뮬레이터 기준 한 칸 999바이트 제한보다 조금 작게
  const MAX_PAGES = 200;
  const ASK = { containerID: 1, containerName: 'ask' };
  const HEAD = { containerID: 2, containerName: 'head' };
  const BODY = { containerID: 3, containerName: 'body' };
  const ME = '나';
  const WELCOME = { ask: '내가 한 말이 여기에 보입니다.', title: 'G2 대화', body: '휴대폰에서 말하거나 입력하면 답이 여기에 보입니다.' };

  let bridge = null, font = null, started = false;
  let pages = [], index = 0, note = '', turn = null;
  let shown = {}, drawing = false, dirty = false;
  const waiting = []; // 글꼴 폭 계산이 준비되기 전에 들어온 대화

  const byteLength = (s) => new TextEncoder().encode(s).length;

  // 줄바꿈을 직접 넣는다. 안경에 맡기면 한글을 끊는 자리가 달라 줄 수를 정확히 알 수 없다.
  function wrap(text) {
    const lines = [];
    for (const paragraph of text.trim().split(/\n+/)) {
      let line = '';
      for (const word of paragraph.split(/\s+/).filter(Boolean)) {
        const joined = line ? line + ' ' + word : word;
        if (font.getTextWidth(joined) <= LINE_WIDTH) { line = joined; continue; }
        if (line) lines.push(line);
        line = '';
        for (const ch of word) { // 한 줄보다 긴 단어(주소 등)는 글자 단위로 끊는다
          if (font.getTextWidth(line + ch) > LINE_WIDTH) { lines.push(line); line = ''; }
          line += ch;
        }
      }
      if (line) lines.push(line);
    }
    return lines;
  }

  // 긴 글을 안경 한 칸에 들어가는 조각으로 나눈다.
  function paginate(text, maxLines) {
    const out = [];
    let page = '', count = 0;
    for (const line of wrap(text)) {
      const joined = count ? page + '\n' + line : line;
      if (count && (count === maxLines || byteLength(joined) > MAX_PAGE_BYTES)) {
        out.push(page);
        page = line; count = 1;
      } else { page = joined; count++; }
    }
    if (count) out.push(page);
    return out;
  }

  const plain = (text) => text.replace(/\*\*|`/g, '').replace(/^#+\s+/gm, '');

  // 질문과 답 한 쌍을 쪽으로 만든다. 질문이 두 줄을 넘으면 질문도 쪽마다 이어서 보인다.
  function turnPages({ ask, title, answer }) {
    const asks = paginate(ask, ASK_LINES), bodies = paginate(plain(answer), BODY_LINES);
    const total = Math.max(asks.length, bodies.length, 1);
    return Array.from({ length: total }, (_, i) => ({
      ask: asks[Math.min(i, asks.length - 1)] || '',
      title: total > 1 ? `${title} ${i + 1}/${total}`.trim() : title,
      body: bodies[Math.min(i, bodies.length - 1)] || '',
    }));
  }

  function addMessage(title, text) {
    if (!text.trim()) return;
    if (title !== ME && turn && !turn.answer) {
      pages.length = turn.start; // 답을 기다리던 쪽을 답이 있는 쪽으로 바꾼다
      Object.assign(turn, { title, answer: text });
    } else {
      turn = title === ME ? { ask: `${ME}: ${text}`, title: '', answer: '' } : { ask: '', title, answer: text };
      turn.start = pages.length;
    }
    pages.push(...turnPages(turn));
    const extra = Math.min(turn.start, Math.max(0, pages.length - MAX_PAGES));
    pages.splice(0, extra);
    turn.start -= extra;
    index = turn.start;
    draw();
  }

  function move(step) {
    const next = Math.min(pages.length - 1, Math.max(0, index + step));
    if (next === index || !pages.length) return;
    index = next;
    draw();
  }

  // 안경으로는 한 번에 하나씩만 보내고, 보내는 동안 바뀐 내용은 마지막 것만 다시 보낸다.
  async function draw() {
    dirty = true;
    if (!started || drawing) return;
    drawing = true;
    try {
      while (dirty) {
        dirty = false;
        const page = pages[index] || WELCOME;
        const head = font.pxTruncate([page.title, note].filter(Boolean).join(' · ').replace(/\s+/g, ' '), LINE_WIDTH);
        for (const [box, text] of [[ASK, page.ask], [HEAD, head], [BODY, page.body]]) {
          const content = text || ' '; // 빈 글자는 이전 내용이 남을 수 있어 빈칸으로 지운다
          if (shown[box.containerName] === content) continue;
          if (!await bridge.textContainerUpgrade({ ...box, content })) throw new Error('안경이 글자를 받지 못했습니다');
          shown[box.containerName] = content;
        }
      }
      phoneNote('안경 화면에 대화를 띄우고 있습니다.');
    } catch (e) {
      shown = {}; // 다음에 그릴 때 전부 다시 보낸다
      phoneNote('안경 표시 오류: ' + e.message, 'bad');
    } finally {
      drawing = false;
    }
  }

  function phoneNote(text, cls = '') {
    let p = document.getElementById('glassesNote');
    if (!p) {
      p = document.createElement('p');
      p.id = 'glassesNote';
      document.querySelector('h1').after(p);
    }
    p.textContent = text;
    p.className = 'hint ' + cls;
  }

  async function start() {
    try {
      const [sdk, pretext] = await Promise.all([import('./vendor/even_hub_sdk.js'), import('./vendor/pretext.js')]);
      font = pretext;
      waiting.splice(0).forEach((args) => addMessage(...args));
      bridge = await sdk.waitForEvenAppBridge();

      const E = sdk.OsEventTypeList;
      bridge.onEvenHubEvent((event) => {
        const e = event.textEvent || event.sysEvent;
        if (!e) return;
        // 값이 0인 CLICK_EVENT 는 전송 중 빠져 undefined 로 올 수 있다.
        const type = e.eventType ?? E.CLICK_EVENT;
        if (type === E.SCROLL_BOTTOM_EVENT || type === E.CLICK_EVENT) move(1);
        else if (type === E.SCROLL_TOP_EVENT) move(-1);
        else if (type === E.DOUBLE_CLICK_EVENT) bridge.shutDownPageContainer(1); // 끝낼지 묻는 창
        else if (type === E.FOREGROUND_ENTER_EVENT) { shown = {}; draw(); }
      });

      const cell = { xPosition: 0, width: WIDTH, paddingLength: PADDING, borderWidth: BORDER, borderColor: 6, borderRadius: 4 };
      const page = {
        containerTotalNum: 3,
        textObject: [
          { ...cell, ...ASK, yPosition: 0, height: ASK_HEIGHT, content: WELCOME.ask, textColor: 3, isEventCapture: 0 },
          { ...HEAD, xPosition: PADDING + BORDER, width: WIDTH - EDGE, paddingLength: 0, borderWidth: 0, yPosition: ASK_HEIGHT, height: LINE_HEIGHT, content: WELCOME.title, textColor: 2, isEventCapture: 0 },
          { ...cell, ...BODY, yPosition: BODY_TOP, height: BODY_HEIGHT, content: WELCOME.body, isEventCapture: 1 },
        ],
      };
      // 시작 화면은 한 번만 만들 수 있어서, 페이지를 새로 고친 경우에는 다시 그리기로 이어간다.
      const result = await bridge.createStartUpPageContainer(page);
      if (result !== sdk.StartUpPageCreateResult.success && !await bridge.rebuildPageContainer(page)) {
        throw new Error('안경 화면을 만들지 못했습니다 (코드 ' + result + ')');
      }
      started = true;
      draw();
    } catch (e) {
      phoneNote('안경 표시 오류: ' + e.message, 'bad');
    }
  }

  let active = false;
  function activate() {
    if (active) return;
    active = true;
    window.g2Glasses = {
      message(title, text) { font ? addMessage(title, text) : waiting.push([title, text]); },
      status(text, isError) {
        if (isError) { note = ''; this.message('오류', text); } else { note = text; draw(); }
      },
      clear() { pages = []; index = 0; turn = null; note = ''; waiting.length = 0; draw(); },
    };
    start();
  }

  if (window.flutter_inappwebview) activate();
  else for (const name of ['flutterInAppWebViewPlatformReady', 'evenAppBridgeReady']) window.addEventListener(name, activate, { once: true });
})();
