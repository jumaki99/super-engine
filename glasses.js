// G2 안경 화면에 대화를 띄운다.
// Even Realities 앱의 WebView 안에서만 켜진다. 일반 브라우저에서는 SDK를 불러오지 않는다.
// index.html 은 window.g2Glasses 의 message / status / clear 만 부른다.
(() => {
  const LINE_HEIGHT = 27, PADDING = 4, WIDTH = 576;
  const HEAD_HEIGHT = LINE_HEIGHT + PADDING * 2;
  const BODY_HEIGHT = 288 - HEAD_HEIGHT;
  const LINE_WIDTH = WIDTH - PADDING * 2 - 8; // 글꼴 폭 계산 오차에 대비한 여유 8px
  const BODY_LINES = Math.floor((BODY_HEIGHT - PADDING * 2) / LINE_HEIGHT);
  const MAX_PAGE_BYTES = 900; // 시뮬레이터 기준 한 칸 999바이트 제한보다 조금 작게
  const MAX_PAGES = 200;
  const HEAD = { containerID: 1, containerName: 'head' };
  const BODY = { containerID: 2, containerName: 'body' };
  const WELCOME = { title: 'G2 대화', body: '휴대폰에서 말하거나 입력하면 여기에 보입니다.' };

  let bridge = null, font = null, started = false;
  let pages = [], index = 0, note = '';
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

  // 긴 글을 안경 한 화면에 들어가는 조각으로 나눈다.
  function paginate(text) {
    const out = [];
    let page = '', count = 0;
    for (const line of wrap(text)) {
      const joined = count ? page + '\n' + line : line;
      if (count && (count === BODY_LINES || byteLength(joined) > MAX_PAGE_BYTES)) {
        out.push(page);
        page = line; count = 1;
      } else { page = joined; count++; }
    }
    if (count) out.push(page);
    return out;
  }

  const plain = (text) => text.replace(/\*\*|`/g, '').replace(/^#+\s+/gm, '');

  function addPages(title, text) {
    const parts = paginate(plain(text));
    if (!parts.length) return;
    index = pages.length;
    parts.forEach((body, i) => pages.push({ title: parts.length > 1 ? `${title} ${i + 1}/${parts.length}` : title, body }));
    const extra = Math.max(0, pages.length - MAX_PAGES);
    pages.splice(0, extra);
    index = Math.max(0, index - extra);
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
        const head = font.pxTruncate((note ? `${page.title} · ${note}` : page.title).replace(/\s+/g, ' '), LINE_WIDTH);
        for (const [box, content] of [[HEAD, head], [BODY, page.body]]) {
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
      waiting.splice(0).forEach((args) => addPages(...args));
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

      const box = { xPosition: 0, width: WIDTH, paddingLength: PADDING, borderWidth: 0 };
      const page = {
        containerTotalNum: 2,
        textObject: [
          { ...box, ...HEAD, yPosition: 0, height: HEAD_HEIGHT, content: WELCOME.title, textColor: 2, isEventCapture: 0 },
          { ...box, ...BODY, yPosition: HEAD_HEIGHT, height: BODY_HEIGHT, content: WELCOME.body, isEventCapture: 1 },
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
      message(title, text) { font ? addPages(title, text) : waiting.push([title, text]); },
      status(text, isError) {
        if (isError) { note = ''; this.message('오류', text); } else { note = text; draw(); }
      },
      clear() { pages = []; index = 0; note = ''; waiting.length = 0; draw(); },
    };
    start();
  }

  if (window.flutter_inappwebview) activate();
  else for (const name of ['flutterInAppWebViewPlatformReady', 'evenAppBridgeReady']) window.addEventListener(name, activate, { once: true });
})();
