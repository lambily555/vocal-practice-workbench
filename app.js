const panels = new Map();
const $ = id => document.getElementById(id) ?? [...panels.values()].map(p => p.dialog.querySelector('#'+id) ?? (p.dialog.id === id ? p.dialog : null)).find(Boolean);
function closePanel(id) {
  const panel = panels.get(id);
  if (!panel) return $(id).close();
  panel.restore();
  panel.win.close();
  window.focus();
}
function openPanel(id) {
  const existing = panels.get(id);
  if (existing && !existing.win.closed) { existing.win.focus(); return; }
  const dialog = $(id);
  const win = window.open('about:blank', 'practice-'+id, 'popup,width=1080,height=800');
  if (!win) { dialog.showModal(); return; }
  const doc = win.document;
  doc.title = dialog.querySelector('h2').textContent + ' · 练唱工作台';
  doc.documentElement.lang = 'zh-CN';
  const sheet = doc.createElement('link');
  sheet.rel = 'stylesheet'; sheet.href = new URL('style.css', document.baseURI).href;
  doc.head.append(sheet);
  doc.body.className = 'panel-window';
  function restore() {
    if (!panels.has(id)) return;
    dialog.close();
    document.body.append(dialog);
    panels.delete(id);
  }
  panels.set(id,{win,dialog,restore});
  doc.body.append(dialog);
  dialog.show();
  dialog.querySelector('form').onsubmit = event => {
    if (panels.has(id)) { event.preventDefault(); closePanel(id); }
  };
  win.addEventListener('pagehide',restore,{once:true});
  win.focus();
}
const video = $('video');
const phrase = [0, 2, 4, 2, 0];
const syllables = ['来', '唱', '一', '个', '音'];
const frameStep = 0.06;
let audio, stream, recorder, timer, started, active, current, previous;
let playbackGain, toneGain;
const takes = [];
let takeNumber = 0;
const takeModes = { free: '自由清唱', note: '单音练习', phrase: '短句练习' };
let face, pose, trackers;
let working = false;
window.addEventListener('beforeunload', event => {
  if (!active && !(working && recorder?.state === 'inactive' && current && !current.saved)) return;
  event.preventDefault();
  event.returnValue = '';
  if (recorder?.state === 'recording') recorder.stop();
});
const taps = [];
function tapTempo(now) {
  const interval = now - (taps.at(-1) ?? now);
  if (interval > 2000) taps.length = 0;
  else if (taps.length && interval < 250) return;
  taps.push(now);
  if (taps.length > 5) taps.shift();
  const bpm = taps.length >= 3 ? Math.round(60000 * (taps.length - 1) / (now - taps[0])) : null;
  $('tapTempo').textContent = bpm === null ? '继续点拍' : bpm + ' BPM · 点拍';
}
$('tapTempo').onclick = () => tapTempo(performance.now());
const savedVolume = Number(localStorage.getItem('playbackVolume') ?? 100);
$('appVolume').value = Number.isFinite(savedVolume) ? savedVolume : 100;

function applyVolume() {
  const level = Number($('appVolume').value);
  $('volumeValue').value = level + '%';
  if (playbackGain) playbackGain.gain.value = working ? 0 : level / 100;
  if (toneGain) toneGain.gain.value = level / 100;
}
$('appVolume').oninput = () => {
  localStorage.setItem('playbackVolume', $('appVolume').value);
  applyVolume();
};
applyVolume();
const faceContours = {
  mouth: [
    [61,40,37,0,267,270,291,321,314,17,84,91,61],
    [78,82,13,312,308,317,14,87,78]
  ],
  jaw: [[234,93,132,58,172,136,150,176,148,152,377,400,379,365,397,288,361,323,454]],
  face: [
    [234,127,162,21,54,103,67,109,10,338,297,332,284,251,389,356,454],
    [70,63,105,66,107], [336,296,334,293,300],
    [33,160,158,133,153,144,33], [362,385,387,263,373,380,362],
    [168,6,197,195,5,4,2], [98,97,2,326,327]
  ]
};
const contourColors = { mouth: '#82e2be', jaw: '#d5b773', face: '#88c6e7', posture: '#c5a9eb' };

function makeButton(label, action, parent) {
  const button = document.createElement('button');
  button.textContent = label;
  button.onclick = action;
  parent.append(button);
  return button;
}

for (let note = 21; note <= 108; note++) $('target').add(new Option(noteName(note), note));
$('target').value = 60;
for (let note = 60; note <= 83; note++) {
  const key = makeButton(noteName(note), () => {
    if (working) return;
    const selected = Number(key.dataset.note);
    $('target').value = selected;
    updateSetup();
    sound([selected], true);
  }, $('keyboard'));
  key.dataset.note = note;
  if (noteName(note).includes('♯')) key.className = 'sharp';
}

function setup() {
  return { drill: $('drill').value, mode: $('mode').value, root: Number($('target').value) };
}

function targetAt(take, time) {
  if (take.mode === 'free') return null;
  if (take.mode === 'note') return take.root;
  const interval = phrase[Math.floor(time)];
  return interval === undefined ? null : take.root + interval;
}

async function sound(notes, piano = false) {
  if (working || !notes.length) return;
  if (Number($('appVolume').value) === 0) {
    $('status').textContent = '播放音量为 0%，请在设置中调高后试听。';
    return;
  }
  audio ??= new AudioContext();
  await audio.resume();
  if (!toneGain) {
    toneGain = audio.createGain();
    toneGain.connect(audio.destination);
  }
  applyVolume();
  notes.forEach((note, index) => {
    const start = audio.currentTime + index + 0.02;
    if (piano) {
      soundPiano(note, start);
      return;
    }
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.frequency.value = frequency(note);
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(0.16, start + .025);
    gain.gain.linearRampToValueAtTime(0, start + 0.84);
    oscillator.connect(gain).connect(toneGain);
    oscillator.start(start);
    oscillator.stop(start + 0.86);
  });
  toneUntil = performance.now() + notes.length * 1000;
}
function soundPiano(note, start) {
  const hz = frequency(note);
  const bass = hz < 131;
  const treble = hz >= 1046;
  // Keep bass audible on small speakers through its upper partials.
  const levels = bass ? [.075, .095, .07, .04, .022, .012]
    : treble ? [.12, .025, .008]
    : [.14, .06, .026, .014, .007];
  levels.forEach((level, index) => {
    const harmonic = index + 1;
    const partial = hz * harmonic * Math.sqrt(1 + .00015 * (harmonic ** 2 - 1));
    if (partial >= audio.sampleRate * .45) return;
    const oscillator = audio.createOscillator();
    const envelope = audio.createGain();
    const decay = (treble ? .26 : bass ? .83 : .59) / Math.sqrt(harmonic);
    oscillator.frequency.value = partial;
    envelope.gain.setValueAtTime(0, start);
    envelope.gain.linearRampToValueAtTime(level, start + .009);
    envelope.gain.exponentialRampToValueAtTime(level * .25, start + .045);
    envelope.gain.exponentialRampToValueAtTime(.0002, start + decay);
    envelope.gain.linearRampToValueAtTime(0, start + decay + .02);
    oscillator.connect(envelope).connect(toneGain);
    oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
    oscillator.start(start);
    oscillator.stop(start + decay + .025);
  });
}
let toneUntil = 0;

function quizNotes() {
  const { mode, root } = setup();
  if (mode === 'free') return [];
  return mode === 'phrase' ? phrase.map(interval => root + interval) : [root];
}
$('listen').onclick = () => sound(quizNotes());
$('mode').onchange = updateSetup;
$('target').onchange = updateSetup;

function updateSetup() {
  const free = setup().mode === 'free';
  $('targetLabel').hidden = free;
  $('listen').hidden = free;
  const take = active ?? current;
  paint(take, take?.frames.at(-1)?.time ?? 0);
  showLyrics(take ?? setup());
}

function showLyrics(take) {
  $('lyrics').replaceChildren();
  if (take.mode !== 'phrase') return;
  syllables.forEach((label, index) => makeButton(
    label + ' · ' + noteName(take.root + phrase[index]),
    () => active || !current ? sound([take.root + phrase[index]]) : seek(index),
    $('lyrics')
  ));
}

async function loadTrackers() {
  const base = new URL('models/', document.baseURI).href;
  const { FilesetResolver, FaceLandmarker, PoseLandmarker } = await import(base + 'vision_bundle.mjs');
  const vision = await FilesetResolver.forVisionTasks(base + 'wasm');
  await Promise.allSettled([
    FaceLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: base + 'face_landmarker.task' },
      runningMode: 'VIDEO', outputFacialTransformationMatrixes: true
    }).then(model => { face = model; }),
    PoseLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: base + 'pose_landmarker_lite.task' },
      runningMode: 'VIDEO'
    }).then(model => { pose = model; })
  ]);
}

function readMotion(now, take) {
  if (!take.video || video.readyState < 2) return null;
  const result = face?.detectForVideo(video, now);
  const landmarks = result?.faceLandmarks[0];
  const body = pose?.detectForVideo(video, now)?.landmarks[0];
  const matrix = result?.facialTransformationMatrixes[0]?.data;
  const distance = (a, b) => Math.hypot((landmarks[a].x - landmarks[b].x) * video.videoWidth,
    (landmarks[a].y - landmarks[b].y) * video.videoHeight);
  const eyeWidth = landmarks ? distance(33, 263) : null;
  const ratio = eyeWidth ? distance(13, 14) / eyeWidth : null;
  const lipWidth = eyeWidth ? distance(61, 291) / eyeWidth : null;
  const jaw = eyeWidth ? distance(2, 152) / eyeWidth : null;
  take.jawBaseline ??= jaw;
  const headAngle = matrix ? Math.atan2(matrix[6], matrix[10]) * 180 / Math.PI : null;
  const shoulder = body?.[11]?.visibility > 0.55 && body?.[12]?.visibility > 0.55
    ? [body[11], body[12]] : [];
  const contours = landmarks ? Object.entries(faceContours).flatMap(([group, lines]) =>
    lines.map(indices => ({ group, points: indices.map(index => landmarks[index]) }))) : [];
  if (shoulder.length) {
    const [left, right] = shoulder;
    const midpoint = { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 };
    contours.push({ group: 'posture', points: shoulder });
    if (landmarks) contours.push({ group: 'posture', points: [landmarks[152], midpoint], dashed: true });
  }
  return contours.length ? { ratio, lipWidth, jawShift: jaw == null ? null : jaw - take.jawBaseline, headAngle, contours } : null;
}

function watch(analyser, take) {
  const samples = new Float32Array(analyser.fftSize);
  const bins = new Uint8Array(analyser.frequencyBinCount);
  let motion;
  let frameCount = 0;
  timer = setInterval(() => {
    const now = performance.now();
    const time = (now - started) / 1000;
    if (time >= 90) {
      recorder.stop();
      return;
    }
    if (time < 0) return;
    analyser.getFloatTimeDomainData(samples);
    analyser.getByteFrequencyData(bins);
    const hz = pitch(samples, audio.sampleRate);
    if (!(frameCount++ % 2)) {
      try { motion = readMotion(now, take); } catch { motion = null; }
    }
    const spectrum = Array.from({ length: 200 }, (_, i) =>
      bins[Math.round(i * 25 * analyser.fftSize / audio.sampleRate)]);
    const rms = Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);
    take.frames.push({ time, hz, motion, spectrum, rms, detail: pitchDetail(samples,audio.sampleRate), periodicity: cycleMatch(samples,audio.sampleRate,hz), axisCenter: followPitch(take, hz) });
    paint(take, time);
  }, frameStep * 1000);
}

function followPitch(take, hz) {
  if (take.mode !== 'free') return null;
  const center = take.frames.at(-1)?.axisCenter ?? null;
  if (!hz) return center;
  const note = Math.round(midi(hz));
  if (center === null) return note;
  if (Math.abs(note - center) <= 4) return center;
  const recent = take.frames.slice(-2);
  const direction = Math.sign(note - center);
  return recent.length === 2 && recent.every(frame =>
    frame.hz && direction * (Math.round(midi(frame.hz)) - center) > 4) ? note : center;
}

function lock(value) {
  working = value;
  applyVolume();
  for (const id of ['camera', 'mode', 'target', 'drill']) $(id).disabled = value;
  $('listen').disabled = value || setup().mode === 'free';
  $('play').disabled = value || !current;
  $('seek').disabled = value || !current;
  $('swap').disabled = value || !previous;
  $('feedback').disabled = value || !current;
  $('takeLibrary').disabled = value;
  $('micInput').disabled = $('micTest').disabled = value;
  $('micGain').disabled = value;
  $('micNoise').disabled = value;
}


const micInput = $('micInput');
let micId = localStorage.getItem('recordingMic') || '';
let micTrial;
const micGain = $('micGain');
const micNoise = $('micNoise');
micNoise.checked = localStorage.getItem('micNoise') !== 'off';
micNoise.onchange = () => {
  localStorage.setItem('micNoise', micNoise.checked ? 'on' : 'off');
  if (micTrial) {
    stopMicTest();
    $('micTest').click();
  }
};
function updateMicGain() {
  const db = micGain.valueAsNumber;
  $('micGainValue').textContent = (db > 0 ? '+' : '') + db + ' dB';
  if (micTrial?.gain) {
    micTrial.gain.gain.setTargetAtTime(10 ** (db / 20), micTrial.context.currentTime, .01);
  }
}
function loadMicGain() {
  micGain.value = localStorage.getItem('micGain:' + micId) ?? '0';
  updateMicGain();
}
loadMicGain();
micGain.oninput = () => {
  updateMicGain();
  localStorage.setItem('micGain:' + micId, micGain.value);
};
function inputGain(context, source) {
  const gain = context.createGain();
  gain.gain.value = 10 ** (micGain.valueAsNumber / 20);
  if (micNoise.checked) {
    const filter = context.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 55;
    filter.Q.value = -3;
    source.connect(filter).connect(gain);
  } else {
    source.connect(gain);
  }
  return gain;
}
const guardModules = new WeakMap();
async function protectPeaks(context, gain, ceiling = .62) {
  if (!guardModules.has(context)) {
    guardModules.set(context, context.audioWorklet.addModule('peak-guard.js').catch(error => {
      guardModules.delete(context);
      throw error;
    }));
  }
  await guardModules.get(context);
  const guard = new AudioWorkletNode(context, 'peak-guard', {
    channelCount: 2, channelCountMode: 'explicit', outputChannelCount: [2],
    processorOptions: { ceiling }
  });
  gain.connect(guard);
  return guard;
}
function micConstraints() {
  return {
    echoCancellation: false, noiseSuppression: micNoise.checked, autoGainControl: false,
    ...(micId ? { deviceId: { exact: micId } } : {})
  };
}

async function refreshMics() {
  const inputs = (await navigator.mediaDevices.enumerateDevices())
    .filter(device => device.kind === 'audioinput' && device.deviceId && device.deviceId !== 'default');
  micInput.replaceChildren(new Option('系统默认', ''),
    ...inputs.map((device, i) => new Option(device.label || '麦克风 ' + (i + 1), device.deviceId)));
  if (micId && !inputs.some(device => device.deviceId === micId)) {
    micInput.add(new Option('上次选择的麦克风（暂不可用）', micId));
  }
  micInput.value = micId;
}

function stopMicTest(message) {
  const test = micTrial;
  micTrial = null;
  clearInterval(test?.timer);
  test?.stream?.getTracks().forEach(track => track.stop());
  test?.context?.close().catch(() => {});
  $('micTest').textContent = '开始试音';
  $('micLevel').value = -60;
  $('micDb').textContent = '—';
  if (message) $('micStatus').textContent = message;
}

$('settings').onclick = () => {
  $('settingsDialog').showModal();
  refreshMics().catch(() => {});
};
const micDialog = $('settingsDialog');
function closeMicTest() {
  stopMicTest('开始试音后，用平时唱歌的音量唱几秒。');
}
micDialog.querySelector('form').onsubmit = closeMicTest;
micDialog.oncancel = closeMicTest;
micDialog.onclose = () => { if (!micDialog.open) closeMicTest(); };
micInput.onchange = () => {
  micId = micInput.value;
  localStorage.setItem('recordingMic', micId);
  stopMicTest('已切换麦克风，点击开始试音。');
  loadMicGain();
};
navigator.mediaDevices?.addEventListener('devicechange', () => {
  if ($('settingsDialog').open) refreshMics().catch(() => {});
});
$('micTest').onclick = async () => {
  if (micTrial) return stopMicTest('试音已停止。');
  const test = micTrial = {};
  $('micTest').textContent = '停止试音';
  $('micStatus').textContent = '正在打开麦克风…';
  try {
    test.stream = await navigator.mediaDevices.getUserMedia({ audio: micConstraints() });
    if (test !== micTrial || !$('settingsDialog').open) {
      test.stream.getTracks().forEach(track => track.stop());
      return;
    }
    test.context = new AudioContext();
    const analyser = test.context.createAnalyser();
    const raw = test.context.createAnalyser();
    test.context.createMediaStreamSource(test.stream).connect(raw);
    test.gain = inputGain(test.context, raw);
    const protectedInput = await protectPeaks(test.context,test.gain);
    if (test !== micTrial) return;
    protectedInput.connect(analyser);
    await test.context.resume();
    if (test !== micTrial) return;
    refreshMics().catch(() => {});
    test.stream.getAudioTracks()[0].onended = () => stopMicTest('麦克风已断开，请重新选择。');
    const samples = new Float32Array(analyser.fftSize);
    function readLevel() {
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const sample of samples) {
        sum += sample * sample;
      }
      const db = 10 * Math.log10(sum / samples.length);
      $('micLevel').value = Math.max(-60, db);
      $('micDb').textContent = Number.isFinite(db) ? db.toFixed(1) + ' dBFS' : '−∞ dBFS';
      raw.getFloatTimeDomainData(samples);
      const inputPeak = samples.reduce((p,v)=>Math.max(p, Math.abs(v)),0);
      $('micStatus').textContent = inputPeak >= .99 ? '麦克风输入接近满幅，请调低设备音量或离远一点。'
        : inputPeak * test.gain.gain.value > .62 ? '强音保护中 · 已自动降低增益，电平表显示处理后的声音。'
        : db < -55 ? '暂未收到明显声音，请试唱并检查麦克风是否静音。'
        : db < -38 ? '信号偏弱，可以靠近麦克风再试唱。' : '已收到声音。';
    }
    readLevel();
    test.timer = setInterval(readLevel, 120);
  } catch (error) {
    if (test !== micTrial) return;
    stopMicTest(error.name === 'NotAllowedError' ? '麦克风权限未开启，请在系统或浏览器中允许。'
      : '麦克风无法使用。请检查连接，或切换到系统默认。');
    refreshMics().catch(() => {});
  }
};

$('record').onclick = async () => {
  if (recorder?.state === 'recording') {
    $('record').disabled = true;
    recorder.stop();
    return;
  }
  if (working) return;
  const settings = setup();
  if (performance.now() < toneUntil) {
    $('status').textContent = '目标音播放完毕后再开始录制。';
    return;
  }
  for (const id of [...panels.keys()]) closePanel(id);
  lock(true);
  $('record').disabled = true;
  const take = { ...settings, video: $('camera').checked, frames: [] };
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: micConstraints(),
      video: take.video ? { width: 640, height: 480 } : false
    });
    audio ??= new AudioContext();
    await audio.resume();
    const source = audio.createMediaStreamSource(stream);
    const analyser = audio.createAnalyser();
    analyser.fftSize = 2 ** Math.ceil(Math.log2(audio.sampleRate * .08));
    const gain = inputGain(audio, source);
    const limited = await protectPeaks(audio, gain);
    limited.connect(analyser);
    const output = audio.createMediaStreamDestination();
    limited.connect(output);
    recorder = new MediaRecorder(new MediaStream([...output.stream.getAudioTracks(), ...stream.getVideoTracks()]), {audioBitsPerSecond:128000});
    const chunks = [];
    recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
    recorder.onstop = async () => {
      clearInterval(timer);
      source.disconnect();
      gain.disconnect();
      limited.disconnect();
      limited.port.postMessage('stop');
      output.stream.getAudioTracks().forEach(track => track.stop());
      stream.getTracks().forEach(track => track.stop());
      active = null;
      let saved = false;
      if (chunks.length) {
        const blob = new Blob(chunks, { type: recorder.mimeType });
        previous = current;
        take.url = URL.createObjectURL(blob);
        take.duration = (performance.now() - started) / 1000;
        take.number = ++takeNumber;
        take.recordedAt = new Date().toISOString();
        take.id = crypto.randomUUID();
        take.mimeType = recorder.mimeType;
        takes.push(take);
        current = take;
        $('status').textContent = '正在保存录制副本…';
        try {
          const { url, ...recording } = take;
          await recordingStore.save(recording, new Uint8Array(await blob.arrayBuffer()));
          take.saved = saved = true;
        } catch {
          $('status').textContent = '无法保存到本机。这段录制暂时保留在当前窗口。';
        }
      }
      lock(false);
      $('record').disabled = false;
      $('record').textContent = '● 开始录制';
      openTake();
      if (saved) $('status').textContent = '录制已保存。点击标记回看，或再唱一遍对比。';
      if (!chunks.length) $('status').textContent = '没有取得有效录音。';
    };
    video.pause();
    video.removeAttribute('src');
    video.srcObject = stream;
    video.muted = true;
    video.play().catch(() => {});
    active = take;
    $('placeholder').hidden = take.video;
    $('placeholder').textContent = '仅录音';
    $('flags').replaceChildren();
    showLyrics(take);
    if (take.video) {
      trackers ??= loadTrackers().catch(() => { trackers = null; });
      trackers.then(() => {
        if (active === take && (!face || !pose)) $('status').textContent = '部分动作模型未加载，音准和录像仍可使用。';
      });
    }
    recorder.start();
    started = performance.now();
    watch(analyser, take);
    $('record').disabled = false;
    $('record').textContent = '■ 结束录制';
    $('status').textContent = take.mode === 'phrase' ? '录制中 · 按歌词顺序，每字约一秒。' : '录制中 · 最长 90 秒';
  } catch (error) {
    stream?.getTracks().forEach(track => track.stop());
    active = null;
    lock(false);
    $('record').disabled = false;
    $('status').textContent = '无法开始录制（' + error.name + '）。请检查 Windows 设备权限，或关闭摄像头重试。';
  }
};

// Keep the original charts and files intact when upgrading breath feedback.
const breathCache = new WeakMap();
const replayFeedback = new WeakMap();
function replayWindow(take,index,time) {
  if (!replayFeedback.has(take.frames)) replayFeedback.set(take.frames,breathReview(take));
  return replayFeedback.get(take.frames).find(w=>w.kind && time>=w.time && time<=w.end)
    ?? breathWindow(take,index);
}
async function measureTrack(take) {
  const bytes = take.url ? await (await fetch(take.url)).arrayBuffer()
    : new Uint8Array(await recordingStore.audio(take.id)).buffer;
  const decoder = new OfflineAudioContext(1, 1, 48000);
  const buffer = await decoder.decodeAudioData(bytes);
  const samples = buffer.getChannelData(0);
  const result = {mode: take.mode, frames: []};
  for (const frame of take.frames) {
    const end = Math.round(frame.time * buffer.sampleRate);
    const slice = end>=4096 && end<=samples.length ? samples.subarray(end-4096,end) : null;
    const hz = slice ? pitch(slice,buffer.sampleRate) : frame.hz;
    const periodicity = slice ? cycleMatch(slice,buffer.sampleRate,hz) : frame.periodicity;
    const detail = slice ? pitchDetail(slice,buffer.sampleRate) : [];
    const rms = slice ? Math.sqrt(slice.reduce((s,v)=>s+v*v,0)/slice.length) : frame.rms;
    result.frames.push({...frame, hz, periodicity, detail, rms, axisCenter: followPitch(result, hz)});
    if (result.frames.length % 80 === 0) await new Promise(resolve => setTimeout(resolve, 0));
  }
  return {...take,frames:result.frames};
}

async function openTake() {
  $('feedback').textContent='问题与练法';
  $('feedback').disabled=working || !current;
  if (panels.has('review')) closePanel('review');
  video.srcObject = null;
  if (!current) {
    video.removeAttribute('src');
    video.load();
    $('placeholder').hidden = false;
    $('placeholder').textContent = '开始录制后显示人像和动作关键点';
    $('seek').max = 0;
    $('flags').replaceChildren();
    updateSetup();
    return;
  }
  const take = current;
  video.pause();
  video.removeAttribute('src');
  video.muted = false;
  $('placeholder').hidden = take.video;
  $('placeholder').textContent = '仅录音';
  $('seek').max = take.duration;
  $('seek').value = 0;
  showLyrics(take);
  showFlags(take);
  const needsReview = !take.frames[0]?.detail && !breathCache.has(take) && take.frames.length>=10 && take.drill!=='hiss';
  if (needsReview) {
    $('feedback').disabled=true;
    $('feedback').textContent='正在复测…';
  }
  paint(take, 0);
  if (!take.url) {
    try {
      const bytes = await recordingStore.audio(take.id);
      if (current !== take || working) return;
      take.url = URL.createObjectURL(new Blob([bytes], { type: take.mimeType }));
    } catch {
      if (current === take) {
        $('status').textContent = '这段录制的音视频无法读取。';
        $('feedback').textContent='问题与练法';
        $('feedback').disabled=working;
      }
      return;
    }
  }
  video.src = take.url;
  if (needsReview) {
    try {
      breathCache.set(take,await measureTrack(take));
      if (current===take && !working) paint(take,video.currentTime);
    } catch {
      if (current===take && !working) $('status').textContent='原音轨复测失败，仅显示原有分析。';
    } finally {
      if(current===take) {
        $('feedback').disabled=working;
        $('feedback').textContent='问题与练法';
      }
    }
  }
}

function seek(time) {
  if (!current || working) return;
  video.currentTime = Math.min(time, current.duration);
  paint(current, video.currentTime);
}
$('seek').oninput = event => seek(Number(event.target.value));
async function playRecording() {
  audio ??= new AudioContext();
  await audio.resume();
  if (!playbackGain) {
    const gain = audio.createGain();
    const guard = await protectPeaks(audio,gain,.90);
    if (!playbackGain) {
      audio.createMediaElementSource(video).connect(gain);
      guard.connect(audio.destination);
      playbackGain = gain;
    } else guard.port.postMessage('stop');
  }
  applyVolume();
  await video.play();
}

$('play').onclick = async () => {
  if (!video.paused) return video.pause();
  try {
    await playRecording();
  } catch {
    $('status').textContent = '无法播放这段录制。';
  }
};
video.onplay = video.onpause = video.onended = () => {
  const playing = !video.paused && !video.ended && !working;
  $('play').classList.toggle('playing', playing);
  const label = playing ? '暂停' : '播放';
  $('play').setAttribute('aria-label', label);
  $('play').title = label;
};
video.ontimeupdate = () => { if (current && !working) paint(current, video.currentTime); };
$('swap').onclick = () => {
  [current, previous] = [previous, current];
  openTake();
  $('status').textContent = '已切换录制版本。灰线显示另一遍的音高。';
};
function renderTakeList() {
  const list = $('takeList');
  list.replaceChildren();
  if (!takes.length) {
    list.textContent = '还没有录制副本。';
    return;
  }
  for (const take of [...takes].reverse()) {
    const row = document.createElement('article');
    const details = document.createElement('div');
    const title = document.createElement('h3');
    title.textContent = (take.name || '录制 ' + take.number) + (take === current ? ' · 当前回放' : '');
    const meta = document.createElement('p');
    meta.textContent = [
      new Date(take.recordedAt).toLocaleString('zh-CN', { hour12: false }),
      take.duration.toFixed(1) + ' 秒', takeModes[take.mode], take.video ? '视频' : '录音',
      ...(take.saved ? [] : ['尚未保存到本机'])
    ].join(' · ');
    details.append(title, meta);
    row.append(details);
    const actions = document.createElement('div');
    actions.className = 'controls';
    async function selectTake() {
      if (working) return;
      closePanel('library');
      if (current !== take) previous = current;
      current = take;
      lock(false);
      await openTake();
      if (current === take && !working) await $('play').onclick();
    }
    const cover = makeButton(take.video ? '载入首帧…' : '♫  仅录音', selectTake, row);
    cover.className = 'take-cover';
    cover.setAttribute('aria-label','回看 ' + title.textContent);
    row.prepend(cover);
    if (take.video) {
      const observer = new list.ownerDocument.defaultView.IntersectionObserver(entries => {
        if (!entries.some(entry => entry.isIntersecting)) return;
        observer.disconnect();
        showCover(take,cover);
      });
      observer.observe(cover);
    }
    makeButton('回看', selectTake, actions);
    makeButton('重测音高', async event => {
      const button = event.currentTarget;
      button.disabled = true;
      button.textContent = '分析中…';
      try {
        const result = await measureTrack(take);
        breathCache.delete(take);
        if (!takes.includes(take) || working) return;
        take.frames = result.frames;
        await selectTake();
        $('status').textContent = '已按原音轨重测音高，本次打开期间有效。';
      } catch {
        button.textContent = '重测失败，重试';
      } finally {
        button.disabled = false;
        if (button.textContent === '分析中…') button.textContent = '重测音高';
      }
    }, actions);
    if (!take.saved) makeButton('重试保存', async event => {
      event.currentTarget.disabled = true;
      try {
        const {url,cover,saved,...recording} = take;
        const media = await fetch(url);
        await recordingStore.save(recording,new Uint8Array(await media.arrayBuffer()));
        take.saved = true;
      } finally { renderTakeList(); }
    }, actions);
    makeButton('重命名', () => {
      if (actions.querySelector('input')) return;
      const input = document.createElement('input');
      input.value = take.name || '录制 ' + take.number;
      input.maxLength = 80;
      input.setAttribute('aria-label','副本名称');
      actions.append(input);
      input.focus(); input.select();
      const save = makeButton('保存名称', async () => {
        const name = input.value.trim();
        if (!name) return input.focus();
        save.disabled = true;
        try {
          if (take.saved) await recordingStore.rename(take.id,name);
          take.name = name;
          renderTakeList();
        } catch { save.disabled = false; input.setCustomValidity('保存失败，请重试'); input.reportValidity(); }
      }, actions);
      input.onkeydown = event => { if (event.key === 'Enter' && !event.isComposing) save.click(); };
    }, actions);
    makeButton('删除', () => deleteTake(take), actions)
      .setAttribute('aria-label', '删除录制 ' + take.number);
    row.append(actions);
    list.append(row);
  }
}

async function showCover(take, button) {
  const preview = document.createElement('video');
  let url;
  try {
    if (!take.cover) {
      url = take.url || URL.createObjectURL(new Blob([await recordingStore.audio(take.id)],{type:take.mimeType}));
      preview.muted = true;
      await new Promise((resolve,reject) => {
        preview.onloadeddata = resolve; preview.onerror = reject; preview.src = url;
      });
      const image = document.createElement('canvas');
      image.width = 256; image.height = Math.max(1,Math.round(256*preview.videoHeight/preview.videoWidth));
      const ctx = image.getContext('2d', {willReadFrequently:true});
      for (const offset of [0,.12,.3,.6,1,2,4]) {
        if (offset >= take.duration) break;
        if (offset) {
          await new Promise((resolve,reject) => {
            const timer = setTimeout(resolve,1500);
            preview.onseeked = () => { clearTimeout(timer); resolve(); };
            preview.onerror = () => { clearTimeout(timer); reject(Error('无法读取画面')); };
            preview.currentTime = offset;
          });
        }
        ctx.drawImage(preview,0,0,image.width,image.height);
        const pixels = ctx.getImageData(0,0,image.width,image.height).data;
        let visible = 0;
        for (let i = 0; i < pixels.length; i += 64) {
          if (Math.max(pixels[i],pixels[i+1],pixels[i+2]) > 16) visible++;
        }
        if (visible > pixels.length/64*.015) break;
      }
      take.cover = image.toDataURL('image/jpeg',.78);
    }
    const img = document.createElement('img');
    img.src = take.cover; img.alt = '录制首帧';
    button.replaceChildren(img);
  } catch { button.textContent = '▶ 回看视频'; }
  finally {
    preview.removeAttribute('src'); preview.load();
    if (url && url !== take.url) URL.revokeObjectURL(url);
  }
}

async function deleteTake(take) {
  if (!window.confirm('删除录制 ' + take.number + '？删除后无法恢复。')) return;
  const buttons = $('takeList').querySelectorAll('button');
  buttons.forEach(button => { button.disabled = true; });
  try {
    if (take.saved) await recordingStore.remove(take.id);
  } catch {
    buttons.forEach(button => { button.disabled = false; });
    $('status').textContent = '这段录制未能删除，请稍后重试。';
    return;
  }
  const selected = take === current;
  if (selected) video.pause();
  takes.splice(takes.indexOf(take), 1);
  if (take.url) URL.revokeObjectURL(take.url);
  if (selected) current = takes.at(-1) ?? null;
  if (selected || previous === take) previous = takes.findLast(item => item !== current) ?? null;
  lock(false);
  if (selected) openTake();
  else paint(current, video.currentTime);
  renderTakeList();
  $('status').textContent = '已删除录制 ' + take.number + '。';
}

$('takeLibrary').onclick = () => {
  video.pause();
  openPanel('library');
  renderTakeList();
};
function feedbackPlot(take, { metric, time, end, rate }) {
  const level = metric === 'level' || metric === 'breath';
  const labels = { breath:'收音强弱 · 色带为观察区间', level: '录入音量', head: '头部俯仰', mouth: '相对唇开度', pitch: '实唱音高',
    beat: '实唱音高 · 竖线为练习拍点', rhythm: '实唱音高 · 台阶处为换音', gap: '检出音高 · 空白为未检出' };
  if (!labels[metric]) return null;
  const from = rate ? time : Math.max(0,time-.6);
  const to = rate ? end : Math.min(take.duration, end ? end + .4 : time + 1.6);
  if (!(to > from)) return null;
  const samples = take.frames.filter(f => f.time >= from && f.time <= to).map(f => {
    const value = level ? (f.rms > 0 ? 20*Math.log10(f.rms) : null) : metric === 'head' ? f.motion?.headAngle
      : metric === 'mouth' ? f.motion?.ratio : f.hz ? midi(f.hz) : null;
    return { time: f.time, value };
  });
  if (!level && rate) {
    samples.length=0;
    labels.pitch='颤动音高估计 · 已排除短暂倍频';
    for (const f of take.frames) {
      if(f.time<from || f.time>to) continue;
      if (f.detail?.length) f.detail.forEach((h,i)=>samples.push({time:f.time+(i-2)*.02,value:h?midi(h):null}));
      else samples.push({time:f.time,value:f.hz?midi(f.hz):null});
    }
    const center=middle(samples.map(s=>s.value).filter(Number.isFinite));
    for(const s of samples) if(s.value!=null && Math.abs(s.value-center-12)<.65) s.value-=12;
  }
  const values = samples.map(f => f.value).filter(Number.isFinite);
  if (!values.length) return null;
  const target = metric === 'pitch' ? targetAt(take, time) : null;
  if (target != null) values.push(target);
  const margin = level ? 2 : metric === 'mouth' ? .02 : metric === 'head' ? 2 : .25;
  const low = Math.min(...values)-margin, high = Math.max(...values)+margin;
  const figure = document.createElement('figure'), chart = document.createElement('canvas');
  chart.width = 720; chart.height = 86;
  const ctx = chart.getContext('2d');
  const x = t => 4 + 712*(t-from)/(to-from);
  const y = v => 78 - 70*(v-low)/(high-low);
  const marker = (t,color) => { ctx.fillStyle = color; ctx.fillRect(x(t), 2, 2, 81); };
  if (metric === 'beat') for (let t = Math.ceil(from); t <= to; t++) marker(t,'#d5b773');
  if (end) { ctx.fillStyle = '#82e2be20'; ctx.fillRect(x(time),2,x(end)-x(time),81); }
  marker(time,'#97a9a6');
  if (target != null) {
    ctx.strokeStyle = '#d5b773'; ctx.setLineDash([6,5]); ctx.beginPath();
    ctx.moveTo(0,y(target)); ctx.lineTo(720,y(target)); ctx.stroke(); ctx.setLineDash([]);
  }
  ctx.fillStyle = ctx.strokeStyle = '#82e2be'; ctx.lineWidth = 3;
  ctx.beginPath();
  let last = null;
  for (const sample of samples) {
    if (!Number.isFinite(sample.value)) { last = null; continue; }
    const px = x(sample.time), py = y(sample.value);
    if (level) ctx.fillRect(px-2, py, 4, 84-py);
    else if (last === null || sample.time-last > .2) ctx.moveTo(px,py);
    else ctx.lineTo(px,py);
    last = sample.time;
  }
  ctx.stroke();
  const caption = document.createElement('figcaption');
  caption.textContent = from.toFixed(1) + '–' + to.toFixed(1) + ' 秒 · ' + labels[metric] + (target != null ? ' · 虚线为目标音' : '');
  figure.append(chart,caption);
  return figure;
}

$('feedback').onclick = () => {
  if (!current || working) return;
  video.pause();
  openPanel('review');
  const container = $('findings');
  container.replaceChildren();
  const measured = breathCache.get(current) ?? current;
  const findings = practiceFeedback(current, previous, measured);
  if (!findings.length) container.textContent = '这段没有检出稳定的人声音高。可以在安静处录一个短长音再看。';
  for (const finding of findings) {
    const { time, title, advice, cue } = finding;
    const article = document.createElement('article');
    const heading = document.createElement('h3');
    heading.textContent = title;
    const description = document.createElement('p');
    description.textContent = cue;
    article.append(heading);
    const plot = feedbackPlot(finding.metric==='breath' ? measured : current, finding);
    if (plot) article.append(plot);
    if (finding.warning || finding.rate) {
      const pitchPlot = feedbackPlot(measured,{...finding,metric:'pitch'});
      if (pitchPlot) article.append(pitchPlot);
    }
    article.append(description);
    makeButton('▶ ' + time.toFixed(1) + ' 秒 · 回听', async () => {
      closePanel('review');
      if (working) return;
      seek(Math.max(0,time-.35));
      try { await playRecording(); } catch { $('status').textContent = '已定位到片段，点播放即可回听。'; }
    }, article);
    const lessons = {
      pitch:['单音听唱','BV1My411z7kb/'], beat:['四分音符拍点','BV1TY411c7oD/'],
      rhythm:['拍手练节奏','BV1YT4y1R716/'], mouth:['元音咬字练习','BV1p6HC6nELe/?p=54'],
      level:['声音强弱控制','BV1m3GT6wE1q/'], gap:['气息稳定与分配','BV1Z64y157fM/'],
      head:['演唱姿势课程','BV1Ma411k7ha/']
    };
    const lesson = lessons[finding.warning ? 'gap' : finding.metric];
    if (finding.warning) {
      const key = 'intent:'+current.id+':'+time.toFixed(3);
      const toggle = makeButton('', () => {
        if (localStorage.getItem(key)) localStorage.removeItem(key);
        else localStorage.setItem(key,'1');
        showIntent();
      }, article);
      function showIntent() {
        const intentional = !!localStorage.getItem(key);
        toggle.textContent = intentional ? '撤销标记' : '这是有意的';
        heading.textContent = intentional ? title.replace('建议回听','已标记有意') : title;
        description.textContent = intentional ? '已按你的标记保留这段表达，无需纠正。' : cue;
        const link = article.querySelector('a');
        if (link) link.hidden = intentional;
      }
      showIntent();
    }
    if (lesson) {
      const link = document.createElement('a');
      link.href = 'https://www.bilibili.com/video/' + lesson[1];
      link.textContent = '跟练视频 · ' + lesson[0];
      link.target = '_blank'; link.rel = 'noopener noreferrer';
      if (recordingStore.lesson) link.onclick = event => { event.preventDefault(); recordingStore.lesson(link.href); };
      if (finding.warning && localStorage.getItem('intent:'+current.id+':'+time.toFixed(3))) link.hidden=true;
      article.append(link);
    }
    const details = document.createElement('details'), summary = document.createElement('summary');
    summary.textContent = '查看判断依据';
    details.append(summary, document.createTextNode(advice));
    article.append(details);
    container.append(article);
  }
};

function showFlags(take) {
  $('flags').replaceChildren();
  let group = null;
  function addFlag() {
    if (group?.count >= 6) {
      const label = group.time.toFixed(1) + ' 秒 · ' + group.label;
      makeButton(label, () => seek(groupStart), $('flags'));
      const groupStart = group.time;
    }
  }
  const headBaseline = take.frames.filter(frame => frame.time < 1 && frame.motion?.headAngle != null)
    .map(frame => frame.motion.headAngle).sort((a, b) => a - b);
  const baseline = headBaseline[Math.floor(headBaseline.length / 2)];
  for (const frame of take.frames) {
    const target = targetAt(take, frame.time);
    const cents = frame.hz && target !== null ? (midi(frame.hz) - target) * 100 : 0;
    const changed = frame.motion?.headAngle != null && Math.abs(frame.motion.headAngle - baseline) > 12;
    const label = Math.abs(cents) >= 45 ? noteName(target) + (cents > 0 ? ' 持续偏高' : ' 持续偏低')
      : changed ? '头部俯仰变化' : '';
    if (group?.label === label && label) group.count++;
    else {
      addFlag();
      group = label ? { label, count: 1, time: frame.time } : null;
    }
  }
  addFlag();
  if (!$('flags').children.length) {
    $('flags').textContent = take.frames.some(frame => frame.hz)
      ? '这一遍没有持续偏离或明显头部变化标记。' : '没有检测到稳定人声。';
  }
}

function canvas(id) {
  const element = $(id);
  const context = element.getContext('2d');
  context.clearRect(0, 0, element.width, element.height);
  return [context, element.width, element.height];
}

function plotCanvas(id) {
  const element = $(id);
  const { width, height } = element.getBoundingClientRect();
  const scale = window.devicePixelRatio || 1;
  const pixelsWide = Math.round(width * scale);
  const pixelsHigh = Math.round(height * scale);
  if (element.width !== pixelsWide) element.width = pixelsWide;
  if (element.height !== pixelsHigh) element.height = pixelsHigh;
  const context = element.getContext('2d');
  context.setTransform(scale, 0, 0, scale, 0, 0);
  context.clearRect(0, 0, width, height);
  return [context, width, height];
}

function trace(context, points, color, dashed = false) {
  context.strokeStyle = color;
  context.lineWidth = 2;
  context.setLineDash(dashed ? [6, 5] : []);
  context.beginPath();
  let connected = false;
  for (const point of points) {
    if (point) {
      if (connected) context.lineTo(...point);
      else context.moveTo(...point);
    }
    connected = Boolean(point);
  }
  context.stroke();
  context.setLineDash([]);
}

let manualCenter = null, visibleCenter = 61, pianoOpen = false, dragAxis = null;
const axisHalfSpan = () => pianoOpen ? 10 : 6;
const axisCanvas = $('chart');
function redrawAxis() {
  const time = active ? active.frames.at(-1)?.time ?? 0 : video.currentTime;
  paint(active ?? current, time);
}
function scrollAxis(center) {
  manualCenter = Math.max(21 + axisHalfSpan(), Math.min(108 - axisHalfSpan(), Math.round(center)));
  $('axisFollow').hidden = false;
  redrawAxis();
}
$('axisKeys').onclick = () => {
  pianoOpen = !pianoOpen;
  $('axisKeys').setAttribute('aria-pressed', pianoOpen);
  redrawAxis();
};
$('axisFollow').onclick = () => {
  manualCenter = null;
  $('axisFollow').hidden = true;
  redrawAxis();
};
axisCanvas.style.touchAction = 'pan-x';
axisCanvas.onwheel = event => {
  if (event.offsetX > (pianoOpen ? 80 : 40)) return;
  event.preventDefault();
  scrollAxis(visibleCenter - Math.sign(event.deltaY));
};
axisCanvas.onpointerdown = event => {
  if (event.offsetX >= (pianoOpen ? 80 : 40)) return;
  axisCanvas.setPointerCapture(event.pointerId);
  dragAxis = {top:event.clientY, center:visibleCenter, moved:false};
};
axisCanvas.onpointermove = event => {
  if (!dragAxis) return;
  const delta = event.clientY - dragAxis.top;
  if (Math.abs(delta) > 4) dragAxis.moved = true;
  if (dragAxis.moved) scrollAxis(dragAxis.center + delta * (2 * axisHalfSpan()) / (axisCanvas.clientHeight - 27));
};
axisCanvas.onpointercancel = () => { dragAxis = null; };
axisCanvas.onpointerup = () => { dragAxis = null; };
const pianoKeys = document.createElement('div');
pianoKeys.className = 'axis-piano';
pianoKeys.hidden = true;
pianoKeys.setAttribute('role', 'group');
pianoKeys.setAttribute('aria-label', '竖向钢琴键盘');
axisCanvas.parentElement.classList.add('piano-host');
axisCanvas.after(pianoKeys);
pianoKeys.onwheel = event => {
  event.preventDefault();
  scrollAxis(visibleCenter - Math.sign(event.deltaY));
};
pianoKeys.onpointerdown = event => {
  const key = event.target.closest('button');
  if (!key || event.button !== 0) return;
  pianoKeys.setPointerCapture(event.pointerId);
  dragAxis = {top:event.clientY, center:visibleCenter, moved:false, note:Number(key.dataset.note)};
};
pianoKeys.onpointermove = axisCanvas.onpointermove;
pianoKeys.onpointercancel = axisCanvas.onpointercancel;
pianoKeys.onlostpointercapture = axisCanvas.onpointercancel;
pianoKeys.onpointerup = () => {
  const gesture = dragAxis;
  dragAxis = null;
  if (gesture && !gesture.moved) playPianoKey(gesture.note);
};
pianoKeys.onclick = event => {
  const key = event.target.closest('button');
  if (event.detail === 0 && key) playPianoKey(Number(key.dataset.note));
};
function playPianoKey(note) {
  sound([note], true).catch(() => {
    $('status').textContent = '琴键声音未能播放，请重试。';
  });
}
let pianoLayout = '';
function renderAxisPiano(height, center) {
  pianoKeys.hidden = !pianoOpen;
  if (!pianoOpen) return;
  pianoKeys.style.top = axisCanvas.offsetTop + 'px';
  pianoKeys.style.left = axisCanvas.offsetLeft + 'px';
  pianoKeys.style.height = height - 15 + 'px';
  const layout = center + '/' + height;
  if (pianoLayout === layout) return;
  pianoLayout = layout;
  pianoKeys.replaceChildren();
  const half = axisHalfSpan();
  const step = (height - 27) / (2 * half);
  const y = note => 7 + (center + half - note) * step;
  for (let note = Math.min(108, center + half + 1); note >= Math.max(21, center - half - 1); note--) {
    const name = noteName(note);
    const black = name.includes('♯');
    const above = note < 108 && noteName(note + 1).includes('♯') ? 1 : .5;
    const below = note > 21 && noteName(note - 1).includes('♯') ? 1 : .5;
    const key = document.createElement('button');
    key.type = 'button';
    key.dataset.note = note;
    key.className = black ? 'black-key' : 'white-key';
    key.setAttribute('aria-label', name);
    if (!black) key.textContent = note === 60 ? '中央 C4' : name;
    key.style.top = y(note) - step * (black ? .36 : above) + 'px';
    key.style.height = step * (black ? .72 : above + below) + 'px';
    pianoKeys.append(key);
  }
}

function chart(take, time, axisCenter) {
  const [ctx, width, height] = plotCanvas('chart');
  const other = active ? current : previous;
  const comparison = other?.mode === take.mode ? other : null;
  const live = active === take;
  const end = live ? Math.max(5, time) : Math.max(5, take.duration ?? 0, comparison?.duration ?? 0);
  const start = live ? Math.max(0, end - 12) : 0;
  const span = end - start;
  const free = take.mode === 'free';
  const half = axisHalfSpan();
  const center = Math.max(21 + half, Math.min(108 - half, manualCenter ?? (free ? axisCenter ?? 61 : take.root + 1)));
  visibleCenter = center;
  const notes = [center - half, center + half];
  if (!free && manualCenter === null && !pianoOpen) {
    for (const item of [take, comparison]) for (const frame of item?.frames ?? []) {
      if (!frame.hz || frame.time < start || frame.time > end) continue;
      const note = midi(frame.hz);
      notes[0] = Math.min(notes[0], note - 1);
      notes[1] = Math.max(notes[1], note + 1);
    }
  }
  const left = pianoOpen ? 80 : 40;
  const x = t => left + (t - start) / span * (width - left - 17);
  const y = n => 7 + (notes[1] - n) / (notes[1] - notes[0]) * (height - 27);
  ctx.font = free ? Math.min(13, Math.max(8, Math.floor((height - 27) / 12))) + 'px sans-serif' : '13px sans-serif';
  renderAxisPiano(height, center);
  let lastLabel = Infinity;
  for (let n = Math.ceil(notes[0]); n <= notes[1]; n++) {
    const sharp = noteName(n).includes('♯');
    if (sharp || lastLabel - y(n) < (free ? 8 : 13)) continue;
    lastLabel = y(n);
    ctx.fillStyle = '#a2b3ae';
    if (!pianoOpen) ctx.fillText(noteName(n), 2, y(n) + 4);
    trace(ctx, [[left, y(n)], [width, y(n)]], '#303c39');
  }
  if (take.mode === 'note') trace(ctx, [[x(start), y(take.root)], [x(end), y(take.root)]], '#d5b773', true);
  if (take.mode === 'phrase') phrase.forEach((interval, i) => {
    if (i + 1 > start) trace(ctx, [[x(Math.max(i, start)), y(take.root + interval)],
      [x(Math.min(i + 1, end)), y(take.root + interval)]], '#d5b773', true);
  });
  const line = item => item?.frames.filter(frame => frame.time >= start && frame.time <= end)
    .map(frame => frame.hz ? [x(frame.time), y(midi(frame.hz))] : null) ?? [];
  ctx.save();
  ctx.beginPath();
  ctx.rect(left, 5, width - left, height - 22);
  ctx.clip();
  trace(ctx, line(comparison), '#879695');
  trace(ctx, line(take), '#82e2be');
  trace(ctx, [[x(time), 5], [x(time), height - 17]], '#a2b3ae');
  const latest = live ? take.frames.at(-1) : null;
  if (latest?.hz) {
    ctx.beginPath();
    ctx.arc(x(latest.time), y(midi(latest.hz)), 3, 0, 2 * Math.PI);
    ctx.fillStyle = '#82e2be';
    ctx.fill();
  }
  ctx.restore();
  ctx.font = '13px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#a2b3ae';
  for (let i = 0; i <= 5; i++) {
    const tick = start + i * span / 5;
    ctx.fillText(tick.toFixed(0) + 's', x(tick), height - 2);
  }
  ctx.textAlign = 'start';
  $('chart').onclick = event => {
    if (event.offsetX >= left) seek(Math.max(0, start + (event.offsetX - left) / (width - left - 17) * span));
  };
}

function drawTract(motion) {
  const [ctx, width, height] = canvas('tract');
  const tracked = motion?.ratio != null;
  const opening = Math.min(38, (motion?.ratio ?? 0) * 110);
  const jawDrop = Math.max(-7, Math.min(26, (motion?.jawShift ?? 0) * 90));
  const moving = tracked ? '#82e2be' : '#a2b3ae';
  $('tractStatus').textContent = tracked ? '相对唇开度 ' + Math.round(motion.ratio * 100) + '%' : '等待人像';
  ctx.save();
  ctx.translate(width / 2, height / 2);
  ctx.scale(1.1, 1.1);
  // Center the head and neck silhouette independently of its callouts.
  ctx.translate(-154, -145);

  function shape(outline, stroke, fill) {
    const path = new Path2D(outline);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill(path);
    }
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.7;
    ctx.stroke(path);
  }

  const atlas = '#56879b';
  shape('M78 309 C99 284 97 244 78 205 C49 180 29 147 31 95 C30 29 71 -22 139 -23 C205 -25 247 14 249 83 Q247 100 261 109 L276 121 Q278 130 255 132 Q252 141 261 150 Q270 155 263 164', '#8ab8ca');
  shape('M73 165 C30 135 35 63 65 24 C104 -23 175 -22 216 18 Q246 48 238 86 Q224 105 194 100 Q149 93 119 119 Q90 147 73 165 Z', atlas, '#15252c');
  shape('M83 132 C66 86 87 48 120 34 Q177 9 213 50 M216 89 Q224 68 239 76 Q246 86 234 96 Q225 100 216 89 Z', '#385d71');
  for (let i = 0; i < 5; i++) {
    const y = 181 + i * 25, x = 98 + Math.min(i, 4) * 2;
    shape(`M${x} ${y} q9 -4 19 -2 l2 18 q-9 5 -20 3 Z`, '#466779', '#192a32');
  }
  shape('M147 133 Q166 101 204 102 Q224 102 249 122 Q234 134 206 133 L166 143 Z', '#6f928d', '#233b38');
  shape('M166 127 Q194 113 226 119 M177 134 Q201 124 229 126 M204 105 Q212 110 226 111', '#739e94');
  shape('M147 133 Q144 159 145 184 Q147 206 140 224 Q133 245 137 271 L139 312 L168 312 L167 275 Q158 250 169 227 Q185 209 201 198 Q219 184 232 168 L252 163 Q226 148 195 152 Q171 151 161 158 L165 143 Z', '#5c8a87', '#203937');
  shape('M144 167 Q149 179 153 171 Q153 163 157 160', '#d5b773');
  shape('M247 159 L245 170 Q238 174 232 170 L234 155', '#cbd7cf', '#b0beb2');
  shape('M264 164 Q255 158 245 160 L250 166 Q258 167 264 164 Z', moving, '#395e55');
  const lipY = 171 + opening;
  const chinY = 214 + jawDrop + opening * .54;
  shape(`M217 ${chinY + 30} Q190 ${chinY + 42} 184 310`, atlas);
  shape('M264 ' + lipY + ' Q261 ' + (lipY + 16) + ' 244 ' + (chinY - 9)
    + ' Q224 ' + chinY + ' 217 ' + (chinY + 30), moving);
  shape('M264 ' + lipY + ' Q252 ' + (lipY - 5) + ' 241 ' + (lipY + 2)
    + ' Q251 ' + (lipY + 9) + ' 264 ' + lipY + ' Z', moving, '#395e55');
  shape('M241 ' + (lipY + 2) + ' L234 ' + (lipY - 7) + ' Q228 ' + (lipY - 6)
    + ' 230 ' + (lipY + 3) + ' L240 ' + (lipY + 8), moving, '#677f76');
  shape('M237 ' + (lipY + 10) + ' Q220 ' + (chinY + 1) + ' 197 ' + (chinY - 2)
    + ' Q180 ' + (chinY - 5) + ' 171 ' + (chinY - 19), moving);
  const drop = opening * .48;
  const roof = [[157,160],[187,135],[236,155]];
  const dorsum = [[174,182+drop],[187,150+drop],[215,172+drop]];
  function curve([a,b,c]) { return `M${a} Q${b} ${c}`; }
  function point([a,b,c], t) {
    const u = 1-t;
    return a.map((v,k) => u*u*v + 2*u*t*b[k] + t*t*c[k]);
  }
  shape(curve(roof), '#dec487');
  shape(curve(dorsum) + ` Q224 ${184+drop} 230 ${lipY+2} Q224 ${chinY-5} 194 ${chinY-9} Q174 220 164 231 Q158 207 ${dorsum[0]} Z`, '#c59e85', '#483a36');
  const fan = new Path2D();
  for (let i = 0; i <= 27; i++) {
    const t = i/27;
    fan.moveTo(...point(dorsum, .16 + .61*t));
    fan.lineTo(...point(roof, t));
  }
  ctx.strokeStyle = '#d8b77c';
  ctx.lineWidth = .8;
  ctx.stroke(fan);
  shape('M164 240 Q151 235 157 219 Q163 224 167 232 M139 266 L152 270 L165 266', '#d5b773');
  shape('M141 281 L164 281 M141 290 L166 290 M142 299 L166 299', '#5c8a87');
  ctx.font = '14px sans-serif';
  function label(name, x, y, endX, endY, color = '#b2c1bb') {
    const edge = x < endX ? x + ctx.measureText(name).width + 4 : x - 4;
    trace(ctx, [[endX, endY], [edge + (x < endX ? 7 : -7), y - 4], [edge, y - 4]], color);
    ctx.fillStyle = color;
    ctx.fillText(name, x, y);
  }
  label('鼻腔', 312, 103, 215, 112);
  label('硬腭', 312, 140, 224, 151);
  label('唇口', 312, 170 + opening * .45, 269, (164 + lipY) / 2, moving);
  label('下颌', 312, chinY + 16, 242, chinY - 5, moving);
  label('软腭', 18, 177, 151, 166, '#d5b773');
  label('咽腔', 18, 217, 143, 206);
  label('舌体', 312, 199 + opening * .48, 204, 189 + drop, '#d4a38d');
  label('声带', 18, 270, 148, 268, '#d5b773');
  label('气管', 312, 304, 165, 292);
  ctx.restore();
}

function visuals(frame, take) {
  const motion = frame?.motion;
  const [overlay] = canvas('overlay');
  const box = $('overlay').getBoundingClientRect();
  if (box.width && box.height) {
    const layer = $('overlay');
    if (layer.width !== Math.round(box.width) || layer.height !== Math.round(box.height)) {
      layer.width = Math.round(box.width);
      layer.height = Math.round(box.height);
    }
    const ratio = video.videoWidth / video.videoHeight || 4 / 3;
    const fit = Math.max(box.width, box.height * ratio);
    const tall = fit / ratio;
    overlay.fillStyle = '#82e2be';
    motion?.contours.forEach(({ points, group, dashed }) => trace(overlay, points.map(point => [
      (box.width - fit) / 2 + point.x * fit, (box.height - tall) / 2 + point.y * tall
    ]), contourColors[group], dashed));
  }
  $('motion').textContent = motion
    ? [motion.ratio == null ? '未检测到完整面部' : '',
      motion.headAngle == null ? '' : '头部俯仰 ' + Math.round(motion.headAngle) + '°',
      motion.contours.some(line => line.group === 'posture') ? '已追踪双肩' : '请让双肩入镜'].filter(Boolean).join('　')
    : take.video === false ? '仅录音' : '等待画面关键点';
  drawTract(motion);
  const [spectrum, width, height] = plotCanvas('spectrum');
  const narrow = width < 170;
  const ticks = narrow ? 2 : 5;
  const plotWidth = width - (narrow ? 34 : 43);
  spectrum.font = (narrow ? 9 : 12) + 'px sans-serif';
  spectrum.fillStyle = '#a2b3ae';
  for (let i = 0; i <= ticks; i++) {
    const x = 9 + i * plotWidth / ticks;
    trace(spectrum, [[x, 4], [x, height - 18]], '#35423f');
    spectrum.fillText(i * 5 / ticks + (narrow ? '' : ' kHz'), x, height - 3);
  }
  trace(spectrum, frame?.spectrum.map((value, index) => [
    9 + index / 200 * plotWidth, (height - 20) * (1 - value / 255)
  ]) ?? [], '#82e2be');
}

$('drill').onchange = () => {
  $('breathTip').textContent = {
    sing:'仅多项同时变化才提示回听，无法直接测量气流。',
    hiss:'自然吸气，肩放松。轻发均匀的「嘶」两三秒，不憋气。',
    hum:'舒服的中音轻哼「嗯」两三秒，起音和收尾都要轻。',
    line:'先哼再唱一句，提前换气。对比长音前后，别硬撑。'
  }[$('drill').value];
};

function paint(recording, time) {
  const take = recording ?? { ...setup(), frames: [] };
  const frame = active ? take.frames.at(-1) : take.frames.find(item => Math.abs(item.time - time) < frameStep);
  const target = targetAt(take, time);
  const free = take.mode === 'free';
  $('targetLegend').hidden = free;
  $('tuner').hidden = !free;
  $('reading').hidden = free;
  const index = active ? take.frames.length-1 : take.frames.indexOf(frame);
  const w = active ? breathWindow(take,index) : replayWindow(breathCache.get(take) ?? take,index,time);
  const prefix = active ? '实时' : recording ? '回放' : '气息参考';
  const label = take.drill === 'hiss' ? '嘶音' : '持续音';
  const measure = w?.rate ? w.rate.toFixed(1)+' Hz' : w?.warning && w.kind==='drop'
    ? w.pitch+' 音分' : w?.range+' dB';
  $('breathRead').textContent = prefix + ' · ' + label + (w
    ? ' ' + breathNames[w.kind] + ' · ' + measure
    : recording ? ' · 等待连续约 1 秒' : ' · 开始录制后显示');
  $('breathRead').style.color = w?.warning ? '#f3c477' : 'var(--mint)';
  const actual = frame?.hz ? Math.round(midi(frame.hz)) : null;
  $('inputRms').textContent = frame?.rms == null ? '—' : frame.rms === 0 ? '−∞' : (20 * Math.log10(frame.rms)).toFixed(1);
  const cents = actual !== null && target !== null ? Math.round((midi(frame.hz) - target) * 100) : null;
  $('reading').textContent = (actual === null ? '等待发声' : noteName(actual) + ' · ' + frame.hz.toFixed(1) + ' Hz'
    + (cents === null ? '' : ' · ' + (Math.abs(cents) <= 15 ? '接近目标' : cents > 0 ? '偏高' : '偏低') + ' ' + Math.abs(cents) + ' 音分'));
  if (free) {
    const noteCents = actual === null ? 0 : Math.round((midi(frame.hz) - actual) * 100);
    const signed = noteCents > 0 ? '+' + noteCents : String(noteCents);
    const unit = signed + ' 音分';
    $('tunerNote').textContent = actual === null ? '—' : noteName(actual);
    $('tunerHz').textContent = actual === null ? '等待发声' : frame.hz.toFixed(1) + ' Hz';
    $('tunerCents').textContent = actual === null ? '' : unit;
    $('tunerNeedle').hidden = actual === null;
    $('tunerNeedle').style.left = (noteCents + 50) + '%';
    $('tunerMeter').setAttribute('aria-valuenow', noteCents);
    $('tunerMeter').setAttribute('aria-valuetext', actual === null ? '等待发声' : noteName(actual) + '，' + unit);
  }
  $('time').textContent = time.toFixed(1) + ' 秒';
  if (!active) $('seek').value = time;
  const anchor = actual ?? target;
  const firstKey = Number($('keyboard').firstElementChild.dataset.note);
  if (anchor != null && (anchor < firstKey || anchor >= firstKey + 24)) {
    let note = Math.max(21, Math.min(85, 12 * Math.floor(anchor / 12)));
    for (const key of $('keyboard').children) {
      key.dataset.note = note;
      key.textContent = noteName(note++);
      key.classList.toggle('sharp', key.textContent.includes('♯'));
    }
  }
  for (const key of $('keyboard').children) {
    key.classList.toggle('target', Number(key.dataset.note) === target);
    key.classList.toggle('actual', Number(key.dataset.note) === actual);
  }
  Array.from($('lyrics').children).forEach((word, i) => word.classList.toggle('active', i === Math.floor(time)));
  chart(take, time, frame?.axisCenter);
  visuals(frame, take);
}
updateSetup();
async function restoreTakes() {
  lock(true);
  $('record').disabled = true;
  try {
    const saved = (await recordingStore.list()).map(take => ({ ...take, saved: true }));
    takes.push(...saved);
    takeNumber = saved.reduce((max, take) => Math.max(max, take.number), 0);
    current = takes.at(-1) ?? null;
    previous = takes.at(-2) ?? null;
  } catch {
    $('status').textContent = '无法读取本机录制副本。';
  } finally {
    lock(false);
    $('record').disabled = false;
  }
  if (current) openTake();
}
restoreTakes();
const plotResize = new ResizeObserver(() => paint(active ?? current,
  active ? active.frames.at(-1)?.time ?? 0 : current ? video.currentTime : 0));
plotResize.observe($('chart'));
plotResize.observe($('spectrum'));
