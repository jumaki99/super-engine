// G2 안경 화면에 대화를 띄운다.
// Even Realities 앱의 WebView 안에서만 켜진다. 일반 브라우저에서는 SDK를 불러오지 않는다.
// index.html 과 live.js 는 window.g2Glasses 를, 이 파일은 window.g2App(칸을 넓히고 닫을 때)을 부른다.
(() => {
  // 맨 위 한 줄은 시간, 날씨, 안경과 링 배터리. 그 아래가 본 화면이다.
  // 첫 화면은 네 칸이고, 고른 칸을 누르면 그 칸이 전체 화면으로 넓어진다.
  // 넓힌 화면: 위 칸은 내 말, 가운데 줄은 제목과 상태, 아래 칸은 AI의 답.
  const LINE_HEIGHT = 27, PADDING = 3, BORDER = 1, RADIUS = 8, WIDTH = 576, HEIGHT = 288;
  const EDGE = (PADDING + BORDER) * 2;
  const SPARE = 8; // 글꼴 폭 계산 오차에 대비한 여유
  const TOP = LINE_HEIGHT + 3; // 상태 줄이 차지하는 높이
  const GAP = 6, CELL_PADDING = 6;
  const CELL_WIDTH = (WIDTH - GAP) / 2, CELL_HEIGHT = (HEIGHT - TOP - GAP) / 2;
  const CELL_EDGE = (CELL_PADDING + BORDER) * 2;
  const CELL_TEXT_WIDTH = CELL_WIDTH - CELL_EDGE - SPARE;
  const CELL_LINES = Math.floor((CELL_HEIGHT - CELL_EDGE) / LINE_HEIGHT);
  const ASK_LINES = 2;
  const ASK_HEIGHT = LINE_HEIGHT * ASK_LINES + EDGE;
  const HEAD_TOP = TOP + ASK_HEIGHT;
  const BODY_TOP = HEAD_TOP + LINE_HEIGHT;
  const BODY_HEIGHT = HEIGHT - BODY_TOP;
  const BODY_LINES = Math.floor((BODY_HEIGHT - EDGE) / LINE_HEIGHT);
  const FULL_TEXT_WIDTH = WIDTH - EDGE - SPARE;
  const MAX_PAGE_BYTES = 900; // 시뮬레이터 기준 한 칸 999바이트 제한보다 조금 작게
  const MAX_PAGES = 200;
  const ME = '나';

  // 기능 목록과 네 칸의 배치는 index.html 이 정한다.
  const rooms = Object.fromEntries(Object.entries(window.g2App.features).map(([key, { name, hint, detail = hint }]) =>
    [key, { key, name, hint, detail, pages: [], index: 0, turn: null, note: '' }]));
  let slots = [...window.g2App.slots];

  let bridge = null, font = null, sdk = null, started = false;
  let selected = 0, zoomed = ''; // 고른 칸의 자리, 넓힌 기능(없으면 네 칸 화면)
  let shown = {}, shownLayout = '', drawing = false, dirty = false;
  const PARTIAL_EVERY = 120;
  let latest = null, partialTimer = 0;
  const waiting = []; // 글꼴 폭 계산이 준비되기 전에 들어온 대화

  const byteLength = (s) => new TextEncoder().encode(s).length;

  // 줄바꿈을 직접 넣는다. 안경에 맡기면 한글을 끊는 자리가 달라 줄 수를 정확히 알 수 없다.
  function wrap(text, width) {
    const lines = [];
    for (const paragraph of text.trim().split(/\n+/)) {
      let line = '';
      for (const word of paragraph.split(/\s+/).filter(Boolean)) {
        const joined = line ? line + ' ' + word : word;
        if (font.getTextWidth(joined) <= width) { line = joined; continue; }
        if (line) lines.push(line);
        line = '';
        for (const ch of word) { // 한 줄보다 긴 단어(주소 등)는 글자 단위로 끊는다
          if (font.getTextWidth(line + ch) > width) { lines.push(line); line = ''; }
          line += ch;
        }
      }
      if (line) lines.push(line);
    }
    return lines;
  }

  // 긴 글을 안경 한 칸에 들어가는 조각으로 나눈다.
  function paginate(text, maxLines, width = FULL_TEXT_WIDTH) {
    const out = [];
    let page = '', count = 0;
    for (const line of wrap(text, width)) {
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

  // open: 아직 받는 중인 답
  function addMessage(key, title, text, open = false) {
    const r = rooms[key];
    if (!r || !text.trim()) return;
    const at = r.index - (r.turn?.start || 0);
    const growing = r.turn?.open; // 받는 중이던 답이면 보고 있던 쪽을 그대로 둔다
    if (title !== ME && r.turn && (!r.turn.answer || growing)) {
      r.pages.length = r.turn.start; // 답을 기다리던 쪽을 답이 있는 쪽으로 바꾼다
      Object.assign(r.turn, { title, answer: text, open });
    } else {
      r.turn = title === ME ? { ask: key === 'translate' ? text : `${ME}: ${text}`, title: '', answer: '' } : { ask: '', title, answer: text };
      r.turn.start = r.pages.length;
    }
    r.pages.push(...turnPages(r.turn));
    const extra = Math.min(r.turn.start, Math.max(0, r.pages.length - MAX_PAGES));
    r.pages.splice(0, extra);
    r.turn.start -= extra;
    r.index = Math.min(r.pages.length - 1, r.turn.start + (growing && title !== ME ? Math.max(0, at) : 0));
    draw();
  }

  // 원고는 상태 줄과 제목 한 줄만 두고 화면을 다 쓴다.
  const SCRIPT_TOP = TOP + LINE_HEIGHT;
  const SCRIPT_LINES = Math.floor((HEIGHT - SCRIPT_TOP - EDGE) / LINE_HEIGHT);
  function setScript(text) {
    if (!font) return;
    const r = rooms.prompter, parts = paginate(text, SCRIPT_LINES);
    r.pages = parts.map((body, i) => ({ title: `${i + 1}/${parts.length}`, body }));
    r.index = Math.min(r.index, Math.max(0, parts.length - 1));
    draw();
  }

  function move(step) {
    if (zoomed) {
      const r = rooms[zoomed], next = r.index + step;
      if (next < 0 || next >= r.pages.length) return;
      r.index = next;
    } else {
      const next = selected + step;
      if (next < 0 || next >= slots.length) return;
      selected = next;
    }
    draw();
  }

  function setZoom(key) {
    if (zoomed === key) return;
    zoomed = key;
    draw();
    if (key) window.g2App.opened(key); else window.g2App.closed();
  }

  // 네 칸 화면의 한 칸: 이름 한 줄, 질문 한 줄, 답 앞부분.
  function cellText(i) {
    const r = rooms[slots[i]], lines = [(i === selected ? '● ' : '○ ') + r.name];
    if (r.turn?.ask) lines.push(r.turn.ask.replace(/\s+/g, ' '));
    if (r.note) lines.push(r.note);
    const left = CELL_LINES - lines.length;
    const parts = paginate(r.turn ? plain(r.turn.answer) : r.pages.length ? r.pages[r.index].body : r.note ? '' : r.hint, left, CELL_TEXT_WIDTH);
    const preview = parts.length > 1 ? parts[0].slice(0, -1) + '…' : parts[0];
    return [...lines.map((line) => font.pxTruncate(line, CELL_TEXT_WIDTH)), preview].filter(Boolean).join('\n');
  }

  // ---------- 상태 줄 ----------
  const WEATHER_EVERY = 30 * 60 * 1000;
  const battery = { glasses: null, ring: null };
  let weather = { icon: 'cloud', text: '--' }, weatherAt = 0;

  // WMO 날씨 코드를 그림 이름으로
  function weatherIcon(code) {
    if (code <= 1) return 'sun';
    if (code <= 2) return 'partly';
    if (code <= 3) return 'cloud';
    if (code <= 48) return 'fog';
    if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
    if (code >= 95) return 'thunder';
    return 'rain';
  }

  async function updateWeather() {
    if (Date.now() - weatherAt < WEATHER_EVERY) return;
    weatherAt = Date.now();
    try {
      const here = await bridge.getAppLocation({ accuracy: sdk.AppLocationAccuracy.Low, timeoutMs: 10000 });
      if (!here) return;
      // 날씨에는 대략의 위치면 충분해서 소수 첫째 자리(약 10km)까지만 보낸다.
      const res = await fetch('https://api.open-meteo.com/v1/forecast?current=temperature_2m,weather_code'
        + `&latitude=${here.latitude.toFixed(1)}&longitude=${here.longitude.toFixed(1)}`);
      const { current } = await res.json();
      weather = { icon: weatherIcon(current.weather_code), text: Math.round(current.temperature_2m) + '°' };
      draw();
    } catch { /* 날씨를 못 받으면 이전 값이나 -- 를 그대로 둔다 */ }
  }

  // 상태에는 기기 종류가 없으므로, 기기 정보와 일련번호가 맞을 때만 안경인지 링인지 정한다.
  async function updateBattery(status) {
    const info = await bridge.getDeviceInfo().catch(() => null);
    const now = status || info?.status;
    if (!info || !now || now.sn !== info.sn) return;
    battery[info.isRing() ? 'ring' : 'glasses'] = now.isConnected() && now.batteryLevel >= 0 ? now.batteryLevel : null;
    draw();
  }

  // 안경 글꼴에는 이런 그림 문자가 없어서 작은 흑백 그림을 직접 그려 보낸다.
  const ICON_WIDTH = 30, ICON_HEIGHT = 26;
  const CLOUD = 'M8 21h13a4.5 4.5 0 0 0 .5-9 7 7 0 0 0-13.5-1.5A5.3 5.3 0 0 0 8 21z';
  const SMALL_CLOUD = 'M8 16h13a4 4 0 0 0 .5-8 6.5 6.5 0 0 0-12.5-1A4.6 4.6 0 0 0 8 16z';
  const ICONS = {
    glasses: 'M3 9h9v5a4.5 4.5 0 0 1-9 0zM18 9h9v5a4.5 4.5 0 0 1-9 0zM12 11q3-2 6 0',
    ring: 'M15 10a7 7 0 1 0 .01 0zM11 3h8l2 3-6 4-6-4z',
    sun: 'M15 8.5a4.5 4.5 0 1 0 .01 0zM15 2v3M15 21v3M4 13h3M23 13h3M7.5 5.5l2 2M20.5 18.5l2 2M22.5 5.5l-2 2M9.5 18.5l-2 2',
    partly: 'M13 6a4.5 4.5 0 0 1 8.5 2.5M17 1v1.5M24 4l-1.5 1M10 4l1.5 1' + 'M8 22h13a4 4 0 0 0 .5-8 6.5 6.5 0 0 0-12.5-1A4.6 4.6 0 0 0 8 22z',
    cloud: CLOUD,
    fog: 'M4 7h22M7 12h18M4 17h20M8 22h16',
    rain: SMALL_CLOUD + 'M10 19l-1.5 4M16 19l-1.5 4M22 19l-1.5 4',
    snow: SMALL_CLOUD + 'M9 20v.1M15 20v.1M21 20v.1M12 24v.1M18 24v.1',
    thunder: SMALL_CLOUD + 'M16 16l-4 5h5l-3 4',
  };
  const iconCache = {};
  function iconPixels(name) {
    if (iconCache[name]) return iconCache[name];
    const canvas = Object.assign(document.createElement('canvas'), { width: ICON_WIDTH, height: ICON_HEIGHT });
    const g = canvas.getContext('2d');
    g.fillRect(0, 0, ICON_WIDTH, ICON_HEIGHT);
    Object.assign(g, { strokeStyle: '#fff', lineWidth: 2, lineCap: 'round', lineJoin: 'round' });
    g.stroke(new Path2D(ICONS[name]));
    const rgba = g.getImageData(0, 0, ICON_WIDTH, ICON_HEIGHT).data;
    return iconCache[name] = Array.from({ length: ICON_WIDTH * ICON_HEIGHT }, (_, i) => rgba[i * 4]);
  }

  // 그림 자리는 고정이고, 그 사이 글자는 빈칸으로 밀어 맞춘다.
  const WEATHER_X = 96, GLASSES_X = 394, RING_X = 488, ICON_GAP = 5;
  function padTo(text, width) {
    while (font.getTextWidth(text + ' ') <= width) text += ' ';
    return text;
  }

  function topBar() {
    const time = new Date().toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
    const percent = (v) => (v === null ? '--' : v + '%');
    const bar = { yPosition: 0, height: LINE_HEIGHT, paddingLength: 0, borderWidth: 0, textColor: 3, isEventCapture: 0 };
    const left = PADDING + BORDER, right = GLASSES_X + ICON_WIDTH + ICON_GAP;
    return [
      { ...bar, containerID: 8, containerName: 'topLeft', xPosition: left, width: GLASSES_X - left,
        content: padTo(time, WEATHER_X + ICON_WIDTH + ICON_GAP - left) + weather.text },
      { ...bar, containerID: 9, containerName: 'topRight', xPosition: right, width: WIDTH - right,
        content: padTo(percent(battery.glasses), RING_X + ICON_WIDTH + ICON_GAP - right) + percent(battery.ring) },
    ];
  }
  const topIcons = () => [
    { containerID: 10, containerName: 'iconSky', xPosition: WEATHER_X, icon: weather.icon },
    { containerID: 11, containerName: 'iconGlass', xPosition: GLASSES_X, icon: 'glasses' },
    { containerID: 12, containerName: 'iconRing', xPosition: RING_X, icon: 'ring' },
  ];

  // 지금 보여야 할 칸들. 배치(layout)가 같으면 글자만 바꾸고, 다르면 화면을 다시 만든다.
  function screen() {
    const cell = { paddingLength: PADDING, borderWidth: BORDER, borderColor: 6, borderRadius: RADIUS, isEventCapture: 0 };
    if (!zoomed) {
      return { layout: 'grid', boxes: [...topBar(), ...slots.map((_, i) => ({
        ...cell, paddingLength: CELL_PADDING, containerID: i + 1, containerName: 'cell' + i,
        xPosition: (i % 2) * (CELL_WIDTH + GAP), yPosition: TOP + (i >> 1) * (CELL_HEIGHT + GAP), width: CELL_WIDTH, height: CELL_HEIGHT,
        textColor: i === selected ? 4 : 2, isEventCapture: i === 0 ? 1 : 0, content: cellText(i),
      }))] };
    }
    const r = rooms[zoomed];
    const page = r.pages[r.index] || { ask: '', title: '', body: r.detail };
    const head = [r.name, page.title === r.name ? '' : page.title.replace(r.name + ' ', ''), r.note].filter(Boolean).join(' · ');
    const headBox = { ...cell, containerID: 6, containerName: 'head', xPosition: PADDING + BORDER, width: WIDTH - EDGE, height: LINE_HEIGHT,
      paddingLength: 0, borderWidth: 0, textColor: 2, content: font.pxTruncate(head.replace(/\s+/g, ' '), FULL_TEXT_WIDTH) };
    if (r.key === 'prompter') {
      return { layout: 'script', boxes: [
        ...topBar(),
        { ...headBox, yPosition: TOP },
        { ...cell, containerID: 7, containerName: 'body', xPosition: 0, yPosition: SCRIPT_TOP, width: WIDTH, height: HEIGHT - SCRIPT_TOP,
          textColor: 4, isEventCapture: 1, content: page.body },
      ] };
    }
    // 빈 글자는 이전 내용이 남을 수 있어 빈칸으로 지운다
    return { layout: 'full', boxes: [
      ...topBar(),
      { ...cell, containerID: 5, containerName: 'ask', xPosition: 0, yPosition: TOP, width: WIDTH, height: ASK_HEIGHT,
        textColor: 3, content: page.ask || ({ alerts: '카카오톡과 휴대폰 알림', translate: '상대방이 한 말이 여기에 보입니다.' }[r.key] || '내가 한 말이 여기에 보입니다.') },
      { ...headBox, yPosition: HEAD_TOP },
      { ...cell, containerID: 7, containerName: 'body', xPosition: 0, yPosition: BODY_TOP, width: WIDTH, height: BODY_HEIGHT,
        textColor: 4, isEventCapture: 1, content: page.body || ' ' },
    ] };
  }

  const container = ({ layout, boxes }) => {
    const images = topIcons().map(({ icon, ...box }) => ({ ...box, yPosition: 0, width: ICON_WIDTH, height: ICON_HEIGHT }));
    return { containerTotalNum: boxes.length + images.length, textObject: boxes, imageObject: images,
      ...(layout === 'grid' && { menuObject: { menuItems: Object.values(rooms).map((r, i) => ({ itemID: i + 1, itemName: r.name })) } }) };
  };
  function remember({ layout, boxes }) {
    shownLayout = layout;
    shown = Object.fromEntries(boxes.map((b) => [b.containerName, b.textColor + b.content]));
  }

  // 안경으로는 한 번에 하나씩만 보내고, 보내는 동안 바뀐 내용은 마지막 것만 다시 보낸다.
  async function draw() {
    dirty = true;
    if (!started || drawing) return;
    drawing = true;
    try {
      while (dirty) {
        dirty = false;
        const next = screen();
        if (next.layout !== shownLayout) {
          if (!await bridge.rebuildPageContainer(container(next))) throw new Error('안경 화면을 바꾸지 못했습니다');
          remember(next);
          continue;
        }
        for (const { containerID, containerName, content, textColor } of next.boxes) {
          if (shown[containerName] === textColor + content) continue;
          if (!await bridge.textContainerUpgrade({ containerID, containerName, content, textColor })) throw new Error('안경이 글자를 받지 못했습니다');
          shown[containerName] = textColor + content;
        }
        // 그림은 느려서 글자를 다 보낸 뒤 하나씩 보내고, 새로 그릴 것이 생기면 글자부터 다시 보낸다.
        for (const { containerID, containerName, icon } of topIcons()) {
          if (dirty) break;
          if (shown[containerName] === icon) continue;
          const result = await bridge.updateImageRawData({ containerID, containerName, imageData: iconPixels(icon) });
          if (result !== sdk.ImageRawDataUpdateResult.success) console.warn('안경 그림 전송 실패:', containerName, result);
          shown[containerName] = icon; // 그림이 실패해도 대화 글자는 계속 보인다
        }
      }
      phoneNote('안경 화면에 대화를 띄우고 있습니다.');
    } catch (e) {
      shown = {}; shownLayout = ''; // 다음에 그릴 때 전부 다시 보낸다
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
      let pretext;
      [sdk, pretext] = await Promise.all([import('./vendor/even_hub_sdk.js'), import('./vendor/pretext.js')]);
      font = pretext;
      setScript(window.g2App.script);
      waiting.splice(0).forEach((args) => addMessage(...args));
      bridge = await sdk.waitForEvenAppBridge();

      const E = sdk.OsEventTypeList;
      bridge.onEvenHubEvent((event) => {
        if (event.audioEvent) { window.g2Glasses.onAudio?.(event.audioEvent.audioPcm); return; }
        // 네 칸 화면의 메뉴: 고른 칸을 다른 기능으로 바꾼다
        const picked = event.menuItemClickEvent && Object.keys(rooms)[event.menuItemClickEvent.itemID - 1];
        if (picked) { window.g2App.setSlot(selected, picked); return; }
        const e = event.textEvent || event.sysEvent;
        if (!e) return;
        // 값이 0인 CLICK_EVENT 는 전송 중 빠져 undefined 로 올 수 있다.
        const type = e.eventType ?? E.CLICK_EVENT;
        if (type === E.SCROLL_BOTTOM_EVENT) move(1);
        else if (type === E.SCROLL_TOP_EVENT) move(-1);
        else if (type === E.CLICK_EVENT) setZoom(zoomed ? '' : slots[selected]);
        else if (type === E.DOUBLE_CLICK_EVENT) { if (zoomed) setZoom(''); else bridge.shutDownPageContainer(1); } // 끝낼지 묻는 창
        else if (type === E.FOREGROUND_ENTER_EVENT) { shown = {}; shownLayout = ''; draw(); updateBattery(); updateWeather(); }
      });

      const first = screen();
      // 시작 화면은 한 번만 만들 수 있어서, 페이지를 새로 고친 경우에는 다시 그리기로 이어간다.
      const result = await bridge.createStartUpPageContainer(container(first));
      if (result !== sdk.StartUpPageCreateResult.success && !await bridge.rebuildPageContainer(container(first))) {
        throw new Error('안경 화면을 만들지 못했습니다 (코드 ' + result + ')');
      }
      remember(first);
      started = true;
      draw();
      bridge.onDeviceStatusChanged(updateBattery);
      updateBattery();
      updateWeather();
      window.g2App.ready();
      setInterval(() => { draw(); updateWeather(); }, 10000); // 바뀐 글자가 없으면 안경으로 보내지 않는다
    } catch (e) {
      phoneNote('안경 표시 오류: ' + e.message, 'bad');
    }
  }

  let active = false;
  function activate() {
    if (active) return;
    active = true;
    window.g2Glasses = {
      onAudio: null, // 안경 마이크를 켠 동안 소리 조각(16kHz 16비트 PCM)을 받을 함수
      // 받는 중인 답. 너무 자주 보내면 안경 쪽에 밀리므로 간격을 두고 마지막 것만 보낸다.
      partial(key, title, text) {
        latest = [key, title, text, true];
        if (!font || partialTimer) return;
        partialTimer = setTimeout(() => { partialTimer = 0; if (latest) addMessage(...latest); latest = null; }, PARTIAL_EVERY);
      },
      setScript,
      message(key, title, text) {
        latest = null;
        font ? addMessage(key, title, text) : waiting.push([key, title, text]);
      },
      status(key, text, isError) {
        const r = rooms[key];
        r.note = isError ? '' : text;
        if (isError) this.message(key, '오류', text); else draw();
      },
      clear(key) { Object.assign(rooms[key], { pages: [], index: 0, turn: null, note: '' }); draw(); },
      open(key) { zoomed = key; if (slots.includes(key)) selected = slots.indexOf(key); draw(); },
      // 휴대폰에서 칸을 고르면 안경도 따라간다
      select(key) { selected = slots.indexOf(key); if (zoomed) zoomed = key; draw(); },
      setSlots(next) { slots = [...next]; if (zoomed && !slots.includes(zoomed)) zoomed = ''; draw(); },
      async microphone(on) {
        if (!started) throw new Error('안경 화면이 아직 준비되지 않았어요. 잠시 후 다시 해 주세요.');
        if (!await bridge.audioControl(on, sdk.AudioInputSource.Glasses) && on) throw new Error('안경 마이크를 켜지 못했어요. 연결과 권한을 확인해 주세요.');
      },
    };
    start();
  }

  if (window.flutter_inappwebview) activate();
  else for (const name of ['flutterInAppWebViewPlatformReady', 'evenAppBridgeReady']) window.addEventListener(name, activate, { once: true });
})();
