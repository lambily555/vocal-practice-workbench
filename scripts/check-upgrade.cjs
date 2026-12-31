const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const { createReadStream, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync } = require('node:fs');
const { createHash } = require('node:crypto');
const { createServer } = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const { setTimeout: wait } = require('node:timers/promises');

require('./test-breath.cjs');
const [baseline, oldZip, candidateZip] = process.argv.slice(2);
assert(baseline && oldZip && candidateZip, 'Expected the previous release tag and both ZIP paths');
const root = path.resolve(__dirname, '..');
const work = mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'vocal-upgrade-'));
const system = process.env.SystemRoot || 'C:\\Windows';
const tar = path.join(system, 'System32', 'tar.exe');

function unpack(file, folder) {
  mkdirSync(folder, { recursive: true });
  if (path.extname(file) === '.zip') {
    execFileSync('pwsh', ['-NoProfile', '-Command',
      '[IO.Compression.ZipFile]::ExtractToDirectory($env:PRACTICE_UPGRADE_ZIP, $env:PRACTICE_UPGRADE_FOLDER, $true)'], {
      env: { ...process.env, PRACTICE_UPGRADE_ZIP: path.resolve(file), PRACTICE_UPGRADE_FOLDER: folder }
    });
  } else {
    execFileSync(tar, ['-xf', path.resolve(file), '-C', folder]);
  }
}

async function browser(port, url) {
  for (let i = 0; i < 300; i++) {
    const pages = await fetch('http://127.0.0.1:' + port + '/json/list').then(r => r.json()).catch(() => []);
    const page = pages.find(item => item.url === url);
    if (page) return page.webSocketDebuggerUrl;
    await wait(200);
  }
  throw Error('Could not connect to ' + url);
}

async function connect(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  let sequence = 0;
  function call(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      socket.onmessage = event => {
        const reply = JSON.parse(event.data);
        if (reply.id !== id) return;
        const failure = reply.error ?? reply.result?.exceptionDetails;
        if (failure) reject(Error(JSON.stringify(failure)));
        else resolve(reply.result);
      };
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  return { call, close: () => socket.close() };
}

async function check(address, expected) {
  const connection = await connect(address);
  const evaluate = async expression => (await connection.call('Runtime.evaluate', {
    expression, awaitPromise: true, returnByValue: true, userGesture: true
  })).result.value;
  try {
    for (let i = 0; i < 80; i++) {
      if (await evaluate("Boolean(window.recordingStore && document.getElementById('record')?.disabled === false)")) break;
      await wait(125);
    }
    const result = await evaluate(`(${exercise})(${JSON.stringify(expected ?? null)})`);
    if (expected) {
      await evaluate(`(() => {
        document.getElementById('feedback').click();
        if (!panels.get('review') || !$('findings').textContent.trim()) throw Error('Independent review window missing');
        closePanel('review');
      })()`);
    }
    return result;
  } finally {
    connection.close();
  }
}

async function exercise(expected) {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const control = id => document.getElementById(id);
  if (!expected) {
    if ((await recordingStore.list()).length) throw Error('Test data folder was not empty');
    const input = new AudioContext();
    await input.resume();
    const capture = input.createMediaStreamDestination();
    const tone = input.createOscillator();
    const gain = input.createGain();
    tone.frequency.value = 440;
    gain.gain.value = .05;
    tone.connect(gain).connect(capture);
    tone.start();
    const scene = document.createElement('canvas');
    scene.width = 120; scene.height = 80;
    const camera = scene.captureStream(10);
    capture.stream.addTrack(camera.getVideoTracks()[0]);
    const draw = setInterval(() => {
      const ctx = scene.getContext('2d');
      ctx.fillStyle = active?.frames.length > 5 ? '#e29651' : 'black';
      ctx.fillRect(0,0,120,80);
    },90);
    if (control('micInput')) {
      control('micInput').add(new Option('测试麦克风','test-mic'));
      control('micInput').value = 'test-mic';
      control('micInput').onchange();
    }
    navigator.mediaDevices.getUserMedia = async constraints => {
      if (control('micInput') && constraints.audio.deviceId?.exact !== 'test-mic') throw Error('Selected microphone was not used');
      return capture.stream;
    };
    control('camera').checked = true;
    control('record').click();
    for (let i = 0; i < 50 && !active; i++) await wait(100);
    if (!active) throw Error(control('status').textContent);
    await wait(1400);
    control('record').click();
    for (let i = 0; i < 50 && working; i++) await wait(100);
    clearInterval(draw);
    await input.close();
    if (!current?.saved) throw Error(control('status').textContent);
  }
  const rows = await recordingStore.list();
  if (rows.length !== 1) throw Error('Expected one recording, got ' + rows.length);
  const item = rows[0];
  const bytes = await recordingStore.audio(item.id);
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
  const result = { id: item.id, digest, bytes: bytes.byteLength, frames: item.frames.length };
  if (result.bytes < 100 || result.frames < 5) throw Error('Recording is incomplete');
  if (expected) {
    if (JSON.stringify(result) !== JSON.stringify(expected)) throw Error('Recording changed during upgrade');
    control('takeLibrary').click();
    if (!panels.get('library')?.win || !$('library').open || !$('takeList').textContent.includes('录制 ' + item.number)) {
      throw Error('Recording missing from the library');
    }
    const oldRow = [...$('takeList').querySelectorAll('article')].find(row => row.textContent.includes('录制 ' + item.number));
    const renameButton = [...oldRow.querySelectorAll('button')].find(b => b.textContent === '重命名');
    renameButton.click();
    $('takeList').querySelector('input').value = '升级回放测试';
    await [...$('takeList').querySelectorAll('button')].find(b => b.textContent === '保存名称').onclick();
    if ((await recordingStore.list())[0].name !== '升级回放测试') throw Error('Rename was not saved');
    const afterRename = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await recordingStore.audio(item.id))));
    if (String(afterRename) !== String(digest)) throw Error('Renaming changed media');
    for (let i = 0; i < 120 && !$('takeList').querySelector('.take-cover img'); i++) await wait(100);
    if (!$('takeList').querySelector('.take-cover img')) throw Error('Video cover missing');
    const cover = $('takeList').querySelector('.take-cover img');
    await cover.decode();
    const sample = document.createElement('canvas').getContext('2d');
    sample.drawImage(cover,0,0,1,1);
    if (sample.getImageData(0,0,1,1).data[0] < 60) throw Error('Video cover is a blank startup frame');
    await $('takeList').querySelector('.take-cover').onclick();
    if (panels.has('library') || current.id !== item.id) throw Error('Video selection failed');
    video.pause();
    for (let i = 0; i < 50 && (!video.src || video.readyState < 2); i++) await wait(100);
    control('appVolume').value = 0;
    control('appVolume').oninput();
    await control('play').onclick();
    for (let i = 0; i < 25 && video.currentTime < .15; i++) await wait(100);
    if (video.currentTime < .15) throw Error('Recording could not be played after upgrade');
    video.pause();
    if (control('micInput')) {
      const context = new AudioContext();
      await context.resume();
      const destination = context.createMediaStreamDestination();
      const oscillator = context.createOscillator();
      const volume = context.createGain();
      volume.gain.value = .0045;
      oscillator.connect(volume).connect(destination);
      oscillator.start();
      const trial = destination.stream.getAudioTracks()[0];
      navigator.mediaDevices.enumerateDevices = async () => [
        {kind:'audioinput',deviceId:'test-mic',label:'测试麦克风'}
      ];
      navigator.mediaDevices.getUserMedia = async constraints => {
        if (constraints.audio.deviceId?.exact !== 'test-mic' || constraints.video || !constraints.audio.noiseSuppression) throw Error('Wrong test input');
        return new MediaStream([trial]);
      };
      control('settings').click();
      await wait(100);
      control('micInput').value = 'test-mic';
      control('micInput').onchange();
      const offline = new OfflineAudioContext(1, 48000, 48000);
      const signal = offline.createBuffer(1, 48000, 48000);
      const data = signal.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        const phase = 2 * Math.PI * i / 48000;
        data[i] = .003 * Math.sin(20 * phase) + .002 * Math.sin(220 * phase);
      }
      const source = offline.createBufferSource();
      source.buffer = signal;
      inputGain(offline, source).connect(offline.destination);
      source.start();
      const rendered = (await offline.startRendering()).getChannelData(0);
      function amplitude(hz, start) {
        let x = 0, y = 0;
        for (let i = start; i < start + 4800; i++) {
          const angle = 2 * Math.PI * hz * i / 48000;
          x += rendered[i] * Math.cos(angle);
          y += rendered[i] * Math.sin(angle);
        }
        return Math.hypot(x,y) / 2400;
      }
      if (amplitude(20,4800) > .0005 || amplitude(220,0) < .0018 || amplitude(220,43200) < .0018) throw Error('Input filter regression');
      await control('micTest').onclick();
      // Keep the reference tone fixed so only the microphone slider changes the meter.
      async function expectLevel(expected) {
        let actual;
        for (let i=0; i<50; i++) {
          await wait(100);
          actual=control('micLevel').value;
          if (Math.abs(actual-expected)<2) return;
        }
        throw Error('Live microphone gain: expected '+expected+' dBFS, got '+actual+
          ', gain '+control('micGain').value+', source '+context.state);
      }
      await expectLevel(-50);
      control('micGain').value = '20';
      control('micGain').oninput();
      await expectLevel(-30);
      control('micGain').value = '30';
      control('micGain').oninput();
      await expectLevel(-20);
      control('micGain').value = '20';
      control('micGain').oninput();
      await expectLevel(-30);
      control('settingsDialog').querySelector('form').requestSubmit();
      if (trial.readyState !== 'ended') throw Error('Microphone test did not release its track');
      const recordingInput = context.createMediaStreamDestination();
      volume.connect(recordingInput);
      navigator.mediaDevices.getUserMedia = async () => recordingInput.stream;
      control('camera').checked = false;
      await control('record').onclick();
      await wait(1200);
      if (!active) throw Error('Gain recording failed');
      control('record').click();
      for (let i = 0; i < 50 && working; i++) await wait(100);
      const recorded = await recordingStore.audio(current.id);
      const decoded = await context.decodeAudioData(new Uint8Array(recorded).buffer);
      const samples = decoded.getChannelData(0);
      const rms = Math.sqrt(samples.reduce((sum,v) => sum + v*v,0) / samples.length);
      if (rms < .018 || rms > .05 || !current.frames.some(f => f.hz)) throw Error('Recorded gain failed');
      // Check the waveform too: a clipped signal can still pass a peak test.
      const bench = new OfflineAudioContext(1, 48000, 48000);
      const sine = bench.createOscillator();
      const boost = bench.createGain();
      boost.gain.value = .15 * 10**(30/20);
      sine.connect(boost);
      const limited = await protectPeaks(bench,boost);
      limited.connect(bench.destination);
      sine.start();
      const wave = (await bench.startRendering()).getChannelData(0);
      let x=0, y=0, power=0;
      for(let i=24000;i<48000;i++) {
        const phase = 2*Math.PI*440*i/48000;
        x+=wave[i]*Math.cos(phase);
        y+=wave[i]*Math.sin(phase);
        power+=wave[i]**2;
      }
      const fundamental = 2*(x*x+y*y)/24000;
      if (!(power>1000 && (power-fundamental)/power < .0001)) throw Error('Distorted +30 dB reference tone');

      // Exercise maximum gain through the actual encoder and decoder.
      const strongInput = context.createMediaStreamDestination();
      const strong = context.createGain();
      strong.gain.value = .15;
      oscillator.connect(strong).connect(strongInput);
      navigator.mediaDevices.getUserMedia = async () => strongInput.stream;
      control('micGain').value = '30';
      control('micGain').oninput();
      await control('record').onclick();
      if (!active) throw Error('Maximum gain recording failed');
      await wait(1200);
      control('record').click();
      for (let i=0; i<50 && working; i++) await wait(100);
      if (working || !current.saved) throw Error('Maximum gain recording not saved');
      const loudBytes = await recordingStore.audio(current.id);
      const loud = await context.decodeAudioData(new Uint8Array(loudBytes).buffer);
      const channel = loud.getChannelData(0);
      const peak = channel.reduce((max,x)=>Math.max(max,Math.abs(x)),0);
      const steady = channel.subarray(Math.floor(.4*loud.sampleRate),Math.floor(.9*loud.sampleRate));
      const level = Math.sqrt(steady.reduce((sum,x)=>sum+x*x,0)/steady.length);
      if (!(peak < .99 && level > .25 && level < .55)) throw Error('Maximum gain peak/RMS: '+peak+'/'+level);
      await context.close();

    }

    control('appVolume').value = 100;
    control('appVolume').oninput();
    audio ??= new AudioContext();
    await audio.resume();
    if (!toneGain) {
      toneGain = audio.createGain();
      toneGain.connect(audio.destination);
    }
    const meter = audio.createAnalyser();
    toneGain.connect(meter);
    const waveform = new Float32Array(meter.fftSize);
    control('axisKeys').click();
    for (const note of [21, 36, 60, 61, 84, 108]) {
      scrollAxis(note);
      const key = document.querySelector('.axis-piano button[data-note="' + note + '"]');
      if (!key) throw Error('Piano key missing');
      key.click();
      await wait(120);
      meter.getFloatTimeDomainData(waveform);
      if (!waveform.some(value => Math.abs(value) > .01)) throw Error('Silent piano key ' + note);
      await wait(850);
    }
    toneGain.disconnect(meter);
  }
  return result;
}

async function launch(executable, args, port, url, expected) {
  const app = spawn(executable, ['--remote-debugging-port=' + port, ...args], {
    windowsHide: true, stdio: 'ignore'
  });
  let spawnError;
  app.on('error', error => { spawnError = error; });
  const ended = new Promise(resolve => app.once('close', resolve));
  try {
    return await check(await browser(port, url), expected);
  } catch (error) {
    throw spawnError ?? error;
  } finally {
    if (app.exitCode === null && !spawnError) {
      try {
        const info = await fetch('http://127.0.0.1:' + port + '/json/version').then(r => r.json());
        const connection = await connect(info.webSocketDebuggerUrl);
        await Promise.race([connection.call('Browser.close'), wait(1000)]);
        connection.close();
      } catch {}
      await Promise.race([ended, wait(2000)]);
      if (app.exitCode === null) app.kill();
    }
    await ended;
  }
}

async function desktop() {
  const candidate = path.join(work, 'candidate');
  unpack(candidateZip, candidate);
  const appFiles = ['main.cjs', 'preload.cjs', 'take-store.cjs', 'index.html', 'style.css',
    'app.js', 'peak-guard.js', 'pitch.js', 'review.js', 'web-store.js', '练唱工作台.ico'];
  const modelFiles = readdirSync(path.join(root, 'models'), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile()).map(entry => path.relative(root, path.join(entry.parentPath, entry.name)));
  const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex');
  for (const file of [...appFiles, ...modelFiles]) {
    assert.equal(hash(path.join(candidate, 'VocalPractice', 'app', file)), hash(path.join(root, file)), file);
  }
  console.log('Windows: every application and model file matches the release commit.');
  const install = path.join(work, 'installed');
  const bundle = path.join(install, 'VocalPractice');
  const executable = path.join(bundle, 'electron', 'electron.exe');
  const args = [path.join(bundle, 'app', 'main.cjs')];
  unpack(oldZip, install);
  const old = await launch(executable, args, 9324, 'studio://local/index.html');
  for (let attempt = 0; ; attempt++) {
    try { unpack(candidateZip, install); break; }
    catch (error) {
      if (attempt >= 4 || !/being used by another process/i.test(String(error.stderr))) throw error;
      await wait(1500);
    }
  }
  await launch(executable, args, 9324, 'studio://local/index.html', old);
  console.log('Windows: recording retained with identical bytes and playable after in-place upgrade.');
}

async function web() {
  const archive = path.join(work, 'old-web.tar');
  const previous = path.join(work, 'old-web');
  execFileSync('git', ['archive', '-o', archive, baseline], { cwd: root });
  unpack(archive, previous);
  const chrome = process.env.CHROME_PATH || path.join(process.env.ProgramFiles || 'C:\\Program Files',
    'Google', 'Chrome', 'Application', 'chrome.exe');
  assert(existsSync(chrome), 'Chrome is required for the browser upgrade test');
  let source = previous;
  const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm' };
  const server = createServer((request, response) => {
    const pathname = new URL(request.url, 'http://localhost').pathname;
    const prefix = '/vocal-practice-workbench/';
    const file = path.resolve(source, pathname.slice(prefix.length) || 'index.html');
    if (!pathname.startsWith(prefix) || !file.startsWith(source + path.sep)) {
      response.writeHead(404).end();
      return;
    }
    const stream = createReadStream(file);
    stream.on('error', () => response.writeHead(404).end());
    stream.on('open', () => {
      response.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
      response.setHeader('Cache-Control', 'no-store');
      stream.pipe(response);
    });
  });
  await promisify(server.listen.bind(server))(0, '127.0.0.1');
  const url = 'http://127.0.0.1:' + server.address().port + '/vocal-practice-workbench/';
  const args = ['--headless=new', '--no-first-run', '--user-data-dir=' + path.join(work, 'chrome'), url];
  try {
    const old = await launch(chrome, args, 9326, url);
    source = root;
    await launch(chrome, args, 9326, url, old);
    console.log('Web: recording retained with identical bytes and playable on the same origin after upgrade.');
  } finally {
    await promisify(server.close.bind(server))();
  }
}

desktop().then(web).finally(() => {
  rmSync(work, { recursive: true, force: true, maxRetries: 3 });
}).catch(error => { console.error(error); process.exitCode = 1; });
