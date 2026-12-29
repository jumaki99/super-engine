// 계속 듣는 두 기능. 듣기는 하나를 함께 쓰므로 같은 말에 두 번 답하지 않는다.
// - 상시 대화와 번역(on = 'live' 또는 'translate'): 들리는 말마다 답한다.
// - 제미나이 호출(wake): "제미나이"로 시작하는 말에만 Gemini 칸이 답한다.
// index.html 의 send / speaking / setStatus 를 쓰고, 안경 마이크는 glasses.js 를 통해 연다.
(() => {
  const RATE = 16000;            // 안경 마이크: 16kHz, 16비트, 모노
  const END_SILENCE = 0.9;       // 이만큼(초) 조용하면 말이 끝난 것으로 본다
  const MIN_SPEECH = 0.3, MAX_SPEECH = 30, PRE_ROLL = 0.4;
  const MIN_LEVEL = 400;         // 이보다 작은 소리는 말로 보지 않는다
  const CALL_WAIT = 8000;        // 이름만 불렀을 때 질문을 기다리는 시간
  // 음성 인식이 이름을 다르게 적는 경우까지 받는다.
  const WAKE = /^\s*(?:(?:헤이|하이|오케이|야|hey|ok)[\s,]*)?(?:제\s?미나이|재미나이|지미나이|제미니|gemini)(?:야|아)?(?=$|[\s,.!?~])[\s,.!?~]*/i;
  let run = 0;                   // 듣기를 켜고 끌 때마다 바뀐다. 이전 반복이 남아 이어지지 않게 한다.
  let listening = false, glassesMic = false;
  const state = { on: '', wake: false };
  let calledUntil = 0;
  let cancelListen = null;

  const pause = (ms) => new Promise((r) => setTimeout(r, ms));

  // 브라우저 음성 인식으로 한 마디를 듣는다. 말이 없으면 ''.
  function listenBrowser() {
    return new Promise((resolve, reject) => {
      const r = new SR();
      let text = '', error = '';
      r.lang = state.on === 'translate' ? $('foreign').value : 'ko-KR'; r.interimResults = false; r.continuous = false;
      r.onresult = (e) => { text = [...e.results].map((x) => x[0].transcript).join(' '); };
      r.onerror = (e) => { if (!['no-speech', 'aborted'].includes(e.error)) error = MIC_ERRORS[e.error] || '음성 인식 오류: ' + e.error; };
      r.onend = () => { error ? reject(new Error(error + (window.g2Glasses ? ' 안 되면 설정에서 "안경 마이크 + Gemini"를 골라 주세요.' : ''))) : resolve(text.trim()); };
      cancelListen = () => { text = ''; r.abort(); resolve(''); };
      r.start();
    });
  }

  // 안경 마이크 소리에서 한 마디를 잘라 Gemini로 받아쓴다.
  function recordGlasses() {
    return new Promise((resolve) => {
      let chunks = [], length = 0, speech = 0, silence = 0, floor = MIN_LEVEL / 3;
      const finish = (result) => { window.g2Glasses.onAudio = null; resolve(result); };
      cancelListen = () => finish(null);
      window.g2Glasses.onAudio = (bytes) => {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const samples = new Int16Array(bytes.byteLength >> 1);
        let sum = 0;
        for (let i = 0; i < samples.length; i++) { samples[i] = view.getInt16(i * 2, true); sum += samples[i] ** 2; }
        if (!samples.length) return;
        const level = Math.sqrt(sum / samples.length), seconds = samples.length / RATE;
        const loud = level > Math.max(MIN_LEVEL, floor * 3);
        chunks.push(samples); length += seconds;
        if (loud) { speech += seconds; silence = 0; }
        else {
          silence += seconds;
          floor = floor * 0.95 + level * 0.05; // 주변 소음에 맞춘다
          if (speech < MIN_SPEECH) {
            if (silence >= END_SILENCE) speech = 0;
            if (!speech) while (chunks.length > 1 && length - chunks[0].length / RATE >= PRE_ROLL) length -= chunks.shift().length / RATE;
          }
        }
        if ((speech >= MIN_SPEECH && silence >= END_SILENCE) || length >= MAX_SPEECH) finish(speech >= MIN_SPEECH ? chunks : null);
      };
    });
  }

  function wavBase64(chunks) {
    const count = chunks.reduce((n, c) => n + c.length, 0);
    const view = new DataView(new ArrayBuffer(44 + count * 2));
    const ascii = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
    ascii(0, 'RIFF'); view.setUint32(4, 36 + count * 2, true); ascii(8, 'WAVEfmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, RATE, true); view.setUint32(28, RATE * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    ascii(36, 'data'); view.setUint32(40, count * 2, true);
    let at = 44;
    for (const c of chunks) for (const v of c) { view.setInt16(at, v, true); at += 2; }
    const bytes = new Uint8Array(view.buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(binary);
  }

  async function listenGlasses(isCurrent) {
    const chunks = await recordGlasses();
    if (!chunks || !isCurrent()) return '';
    if (state.on) setStatus('받아쓰는 중…', '', state.on);
    return callGemini($('geminiKey').value.trim(), { contents: [{ role: 'user', parts: [
      { text: '이 녹음에서 들리는 말을 말한 언어의 글자로 그대로 받아써. 번역하지 마. 설명이나 따옴표 없이 받아쓴 글만 써. 사람 말이 없으면 아무것도 쓰지 마.' },
      { inlineData: { mimeType: 'audio/wav', data: wavBase64(chunks) } },
    ] }] }, { allowEmpty: true });
  }

  function show() {
    $('liveBtn').textContent = state.on ? '그만 듣기' : '듣기 시작';
    $('liveBtn').classList.toggle('on', !!state.on);
    $('wakeBtn').textContent = state.wake ? '제미나이 호출 끄기' : '제미나이 호출 켜기';
    $('wakeBtn').classList.toggle('on', state.wake);
    window.g2Glasses?.status('gemini', state.wake ? '"제미나이"라고 부르세요' : '');
    updateMic();
  }

  // 답하는 중이거나 답을 읽는 중이면 기다린다. 자기 목소리를 듣지 않기 위해서다.
  async function quiet() {
    while (busy || rec) await pause(200);
    // 읽기가 끝났다는 신호가 오지 않는 브라우저도 있어 시간 제한을 둔다.
    await Promise.race([speaking, pause(5000 + lastReply.length * 300)]);
  }

  async function handle(text) {
    const called = state.wake && WAKE.test(text);
    const forGemini = called || (state.wake && Date.now() < calledUntil);
    if (!forGemini) {
      // 실패하면 send 가 오류를 이미 보여 줬으므로 조용히 멈춘다.
      const where = state.on;
      if (where === 'translate' && glassesMic && /^[가-힣\s\d.,!?~]+$/.test(text)) return; // 번역 중에 들린 내 한국어는 넘긴다
      if (where && !await send(text, where) && state.on === where) setLive('', true);
      return;
    }
    calledUntil = 0;
    const question = called ? text.replace(WAKE, '') : text;
    selectRoom('gemini');
    window.g2Glasses?.open('gemini');
    if (question) { await send(question, 'gemini'); return; }
    setStatus('네, 말씀하세요.', '', 'gemini');
    if ($('speak').checked) await Promise.race([speak('네, 말씀하세요.'), pause(4000)]);
    calledUntil = Date.now() + CALL_WAIT;
  }

  async function listen() {
    const mine = ++run, isCurrent = () => run === mine;
    listening = true;
    glassesMic = $('stt').value === 'gemini';
    try {
      if (glassesMic) {
        if (!$('geminiKey').value.trim()) throw new Error('안경 마이크로 들으려면 설정에 Gemini API 키를 넣어주세요.');
        if (!window.g2Glasses) throw new Error('안경 마이크는 Even 앱 안에서만 쓸 수 있어요.');
        await window.g2Glasses.microphone(true);
      } else if (!SR) {
        throw new Error('여기서는 브라우저 음성 인식을 쓸 수 없어요. 설정에서 "안경 마이크 + Gemini"를 골라 주세요.');
      }
      while (isCurrent()) {
        await quiet();
        if (!isCurrent()) break;
        if (state.on) setStatus('듣는 중…', '', state.on);
        else if (Date.now() > calledUntil) show();
        const text = await (glassesMic ? listenGlasses(isCurrent) : listenBrowser());
        cancelListen = null;
        if (!isCurrent()) break;
        if (text) await handle(text); else await pause(300);
      }
    } catch (e) {
      if (!isCurrent()) return;
      const where = state.on || 'gemini';
      state.on = ''; state.wake = false;
      update();
      setStatus(e.message, 'bad', where);
    }
  }

  function update() {
    show();
    if (state.on || state.wake) { if (!listening) listen(); return; }
    if (!listening) return;
    run++;
    listening = false;
    hush();
    if (glassesMic) window.g2Glasses?.microphone(false).catch(() => {});
  }

  function hush() { cancelListen?.(); cancelListen = null; }

  // where: 'live', 'translate', 또는 끌 때 ''
  function setLive(where, keepStatus) {
    const before = state.on;
    if (before === where) return;
    state.on = where;
    hush(); // 언어가 달라질 수 있어 듣던 것을 새로 시작한다
    update();
    if (before && !keepStatus) { stopSpeaking(); setStatus('', '', before); }
  }

  function setWake(on) {
    if (state.wake === on) return;
    state.wake = on;
    store.set('wake', on ? '1' : '0');
    update();
  }

  Object.assign(state, { start: setLive, stop: () => setLive(''), setWake, hush,
    resume() { if (store.get('wake', '0') === '1') setWake(true); } });
  window.g2Live = state;
  $('liveBtn').addEventListener('click', () => { unlockAudio(); setLive(state.on ? '' : room); });
  $('wakeBtn').addEventListener('click', () => { unlockAudio(); setWake(!state.wake); });
  $('stt').addEventListener('change', () => { setLive(''); setWake(false); });
})();
