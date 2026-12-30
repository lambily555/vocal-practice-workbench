function breathWindow(take, end) {
  if (end < 17) return null;
  const frames = take.frames.slice(end-17,end+1);
  const start = frames[0].time, stop = frames.at(-1).time;
  if (stop-start > 1.45 || stop-start < .8 ||
      frames.some((f,i) => !(f.rms > .0015) || (i && f.time-frames[i-1].time > .18))) return null;
  if (take.drill !== 'hiss') {
    const hz = frames.map(f => f.hz);
    if (hz.some(h => !(h > 0)) || Math.max(...hz)/Math.min(...hz) > 1.09) return null;
  }
  // Median of three frames suppresses brief consonants and isolated peaks.
  const levels = Array.from({length:6}, (_,i) => 20*Math.log10(
    frames.slice(i*3,i*3+3).map(f=>f.rms).sort((a,b)=>a-b)[1]));
  const range = Math.round(Math.max(...levels)-Math.min(...levels));
  const change = (levels[5]+levels[4]-levels[1]-levels[0])/2;
  const kind = range <= 4 ? 'steady' : change <= -7 ? 'fade' : change >= 7 ? 'rise'
    : range >= 8 ? 'swing' : 'moving';
  return {kind,range,start,stop};
}

const breathNames = {steady:'音量平稳',moving:'轻微变化',fade:'逐渐变弱',rise:'逐渐变强',swing:'强弱起伏'};
function breathReview(take) {
  const spans = [];
  let last, best;
  for (let i=17; i<take.frames.length; i++) {
    const w = breathWindow(take,i);
    if (!w) continue;
    if (!best || w.range < best.range) best = w;
    if (w.kind === 'steady' || w.kind === 'moving') continue;
    if (last && w.start <= last.stop) {
      last.stop = w.stop;
      if (last.kind !== w.kind) last.kind = 'swing';
      last.range = Math.max(last.range,w.range);
    } else spans.push(last = w);
  }
  const hiss = take.drill === 'hiss';
  if (!best) return hiss ? [{time:0,title:'嘶音 · 连续信号不足',
    cue:'靠近麦克风，在安静处轻发「嘶」两三秒。',advice:'未收到约一秒连续且足够清晰的信号。'}] : [];
  if (!spans.length) spans.push(best);
  const tips = {
    fade:'把这句拆短，在前面自然换气。先轻哼两秒，末尾保持和开头一样清楚，再加歌词。',
    rise:'放轻开头，保持同样的音量哼「嗯」两秒，再把这句唱一遍，不要越唱越推。',
    swing:'自然吸气，轻发均匀的「嘶」，再用同样的节奏哼「嗯」两三秒，最后唱回这一小段。',
    steady:'试着从轻哼过渡到短句，再对照这段的音量曲线。',
    moving:'用舒服的中音轻哼两三秒，对比开头和结尾的响度。'
  };
  return spans.map(({start,stop,kind,range}) => ({
    time:start,end:stop,metric:'breath',
    title:'气息参考 · '+start.toFixed(1)+'–'+stop.toFixed(1)+' 秒 · '+breathNames[kind],
    cue:hiss ? '自然吸气，肩膀放松，轻发两三秒「嘶」。保持声音均匀，舒服就停，再换轻哼。' : tips[kind],
    advice:(hiss?'嘶音模式仅看连续声音，环境声也会影响结果。':'只比较音高相近的连续发声。')+
      '这段约一秒内的最大电平差为 '+range+' dB。麦克风距离、咬字和有意强弱也会改变音量，不能直接测量气流。有意的变化可以保留。'
  }));
}

function practiceFeedback(take, other) {
  const findings = breathReview(take);
  if (!findings.length && take.frames.length) findings.push({
    title:'气息参考 · 持续音样本不足',time:take.frames.find(f=>f.hz)?.time ?? 0,
    cue:'选「② 轻哼」，用舒服的中音轻哼两三秒，再选「③ 短句」唱回原句。',
    advice:'换音、停顿或声音太轻时无法连续比较约一秒的响度，不能据此判断气息不稳。'
  });
  if (take.drill === 'hiss') return findings;
  const voiced = take.frames.filter(frame => frame.hz);
  if (!voiced.length) return findings;

  const add = (metric, cue, time, title, advice) => findings.push({ metric, cue, time, title, advice });
  function firstRun(classify, duration) {
    let start, last, previousLabel;
    for (const frame of take.frames) {
      const label = classify(frame);
      if (!label || label !== previousLabel || frame.time - last > .20) start = frame.time;
      if (label && frame.time - start >= duration) return { time: start, label };
      last = frame.time;
      previousLabel = label;
    }
    return null;
  }

  const pitchDrift = firstRun(frame => {
    const target = targetAt(take, frame.time);
    if (!frame.hz || target === null) return '';
    const cents = (midi(frame.hz) - target) * 100;
    return Math.abs(cents) >= 45 ? noteName(target) + (cents > 0 ? ' 持续偏高' : ' 持续偏低') : '';
  }, .32);
  if (pitchDrift) add('pitch', '先听目标音，再轻哼并靠近虚线。', pitchDrift.time, pitchDrift.label,
    '这段连续至少 0.32 秒偏离目标 45 音分以上。先试听目标音，' +
    (pitchDrift.label.endsWith('偏高') ? '把音轻轻往下调' : '把音轻轻往上调') +
    '，哼到与目标接近，再用原来的元音重唱。回看音高线和目标线的距离。');

  if (take.mode === 'note') {
    const first = voiced[0].time;
    const last = voiced.at(-1).time;
    const gap = firstRun(frame => !frame.hz && frame.time > first && frame.time < last ? '长音中间未检出稳定音高' : '', .18);
    if (gap) add('gap', '把长音缩短到两秒，再试着连贯唱完。', gap.time, gap.label,
      '先回听这段，确认是停顿、背景声还是音高真的断开。再把同一个音缩短到约两秒，以舒服的音量重唱，比较连续性。');
  }

  const angles = take.frames.filter(frame => frame.time <= 1 && frame.motion?.headAngle != null)
    .map(frame => frame.motion.headAngle).sort((a, b) => a - b);
  if (angles.length >= 4) {
    const baseline = angles[Math.floor(angles.length / 2)];
    const shift = firstRun(frame => frame.hz && frame.motion?.headAngle != null
      && Math.abs(frame.motion.headAngle - baseline) > 12 ? '发声时头部俯仰变化' : '', .32);
    if (shift) add('head', '把歌词放到视线高度，再唱同一句。', shift.time, '发声时头部俯仰偏离起始姿势超过 12°',
      '这个变化持续至少 0.32 秒。如果并非有意做动作，把歌词放到视线高度，保持头部舒适，再唱同一句，回看该处俯仰是否减小。');
  }

  // Compare thirds of a continuous, approximately single-note passage.
  const median = values => {
    const sorted = values.slice().sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };
  if (take.mode === 'phrase') {
    for (let beat = 1; beat < phrase.length; beat++) {
      const target = targetAt(take, beat);
      const arrival = firstRun(frame => frame.hz && frame.time >= beat - .45 && frame.time < beat + .85
        && Math.abs(midi(frame.hz) - target) < .45 ? 'target' : '', .11);
      const prepared = voiced.some(frame => frame.time >= beat - .8 && frame.time < beat - .35
        && Math.abs(midi(frame.hz) - targetAt(take, beat - .5)) < .45);
      if (!arrival || !prepared || Math.abs(arrival.time - beat) < .22) continue;
      const late = arrival.time > beat;
      add('beat', '先每秒拍手一次念词，再让换音落在拍上。', arrival.time, '第 ' + (beat + 1) + ' 拍的目标音' + (late ? '到得较晚' : '提前出现'),
        '目标在 ' + beat.toFixed(1) + ' 秒，稳定唱到 ' + noteName(target) + ' 的时间' +
        (late ? '晚' : '早') + '约 ' + Math.abs(arrival.time - beat).toFixed(2) +
        ' 秒。先按每秒一拍拍手念这两个字，再哼旋律，比较换音和拍手是否重合。滑入目标音也会影响这个读数。');
      break;
    }
  }
  if (take.mode === 'free') {
    for (let i = 1; i < take.frames.length - 1; i++) {
      if (take.frames[i].hz || !take.frames[i-1].hz) continue;
      const before = take.frames[i-1], begin = take.frames[i].time;
      let end = i;
      while (end < take.frames.length && !take.frames[end].hz) end++;
      const after = take.frames[end];
      i = end - 1;
      if (!after || after.time - begin < .25 || after.time - begin > .8
          || Math.abs(midi(after.hz) - midi(before.hz)) > .4) continue;
      add('gap', '先回听停顿。若想连唱，在前一句末尾换气再试。', begin, '同音附近出现短暂停顿', '在 ' + begin.toFixed(1) + ' 秒附近，约 ' +
        (after.time - begin).toFixed(2) + ' 秒未检出稳定音高，前后回到相近的音。回听是否是辅音、换气或有意停顿。如果想连贯唱完却在这里换气，先在前一句结尾标出舒服的换气点，再把这一小句连起来唱。');
      break;
    }
    const changes = [];
    let candidate, since, confirmed, lastTime, activeAccent;
    for (const frame of take.frames) {
      if (!frame.hz || frame.time - lastTime > .2) {
        if (changes.length >= 5) break;
        changes.length = 0;
        candidate = confirmed = activeAccent = undefined;
      }
      lastTime = frame.time;
      if (!frame.hz) continue;
      const note = Math.round(midi(frame.hz));
      if (candidate !== note) { candidate = note; since = frame.time; }
      if (frame.time - since < .13) continue;
      if (confirmed !== note) {
        confirmed = note;
        activeAccent = { time: since, levels: [] };
        changes.push(activeAccent);
      }
      if (frame.rms > 0) activeAccent.levels.push(frame.rms);
      if (changes.length === 9) break;
    }
    if (changes.length >= 5) {
      const intervals = changes.slice(1).map((event,i) => event.time - changes[i].time);
      const typical = median(intervals);
      const i = intervals.indexOf(Math.max(...intervals));
      if (intervals[i] > 1.6 * typical && intervals[i] - typical > .18) {
        add('rhythm', '想唱成等长音符时，先轻拍念词，再带回旋律。', changes[i].time, '这次换音之间留得较长',
          '这段连续音高变化中，相邻换音通常相隔 ' + typical.toFixed(2) + ' 秒，这一次相隔 ' +
          intervals[i].toFixed(2) + ' 秒。如果这里想唱成等长音符，先边轻拍边念词，再按同样的节奏唱；有意延长可以保留。');
      }
      const measured = changes.filter(event => event.levels.length >= 2);
      if (measured.length >= 5) {
        const levels = measured.map(event => 20 * Math.log10(median(event.levels)));
        const peak = Math.max(...levels), difference = Math.round(peak - median(levels));
        if (difference >= 6) add('level', '先拍手念词，把重音放在想强调的字上。', measured[levels.indexOf(peak)].time, '这一音的重音较突出',
          '这一音的录入电平比这组音的中间水平高约 ' + difference +
          ' dB。回听它是否落在你想强调的字上；若重音错位，先拍手念词，只强调目标字，再带回旋律。');
      }
    }
  }
  let reportedPitch = false, reportedLevel = false, reportedMouth = false;
  let start = 0;
  for (let end = 0; end < take.frames.length; end++) {
    const frame = take.frames[end];
    if (!frame.hz) { start = end + 1; continue; }
    if (end && frame.time - take.frames[end - 1].time > .2) start = end;
    while (frame.time - take.frames[start].time > 1.05) start++;
    const begin = take.frames[start].time;
    if (frame.time - begin < .9) continue;
    const segment = take.frames.slice(start, end + 1);
    const notes = segment.map(item => midi(item.hz));
    if (Math.max(...notes) - Math.min(...notes) > .95) continue;
    const groups = [[], [], []];
    for (const item of segment) {
      groups[Math.min(2, Math.floor(3 * (item.time - begin) / (frame.time - begin)))].push(item);
    }
    if (groups.some(group => group.length < 2)) continue;
    const span = begin.toFixed(1) + '–' + frame.time.toFixed(1) + ' 秒';
    if (!reportedMouth && segment.every(item => Number.isFinite(item.motion?.ratio))) {
      const openings = groups.map(group => median(group.map(item => item.motion.ratio)));
      const narrowing = openings[0] - openings[2];
      if (narrowing > .08 && openings[2] < openings[0] * .6 && openings[0] > openings[1] && openings[1] > openings[2]) {
        add('mouth', '若是同一元音，试着唱到字尾再收唇。', begin, '持续音中唇口逐渐收小', span + '，唇间距从眼间距的 ' +
          Math.round(openings[0]*100) + '% 收到 ' + Math.round(openings[2]*100) +
          '%。如果这里是同一个元音且听起来提前收尾，试着把元音保持到字尾再收唇，重唱后对照录像。换字或圆唇时自然收口可以保留。');
        reportedMouth = true;
      }
    }
    const pitches = groups.map(group => median(group.map(item => midi(item.hz))));
    const change = Math.round(100 * (pitches[2] - pitches[0]));
    if (!reportedPitch && take.mode === 'free' && Math.abs(change) >= 35
        && (pitches[1]-pitches[0])*Math.sign(change) > .08
        && (pitches[2]-pitches[1])*Math.sign(change) > .08) {
      add('pitch', '若想唱平，先单唱这个元音一秒，再带回歌词。', begin, '持续音逐渐' + (change > 0 ? '升高' : '降低'),
        span + '，后段比前段' + (change > 0 ? '高' : '低') + Math.abs(change) + ' 音分。如果这句想唱平，先单唱这个元音一秒，再带回歌词。重录时看音高线的首尾是否更接近。有意滑音可以保留。');
      reportedPitch = true;
    }
    if (!reportedLevel && !findings.some(f => f.metric === 'breath' && f.time <= segment.at(-1).time && f.end >= begin) && segment.every(item => Number.isFinite(item.rms) && item.rms > 0)) {
      const levels = groups.map(group => 20 * Math.log10(median(group.map(item => item.rms))));
      const delta = Math.round(levels[2] - levels[0]);
      if (Math.abs(delta) >= 8 && Math.abs(change) <= 30
          && (levels[1]-levels[0])*Math.sign(delta) > 1
          && (levels[2]-levels[1])*Math.sign(delta) > 1) {
        add('level', '固定话筒距离，用均匀音量把这个元音再唱一遍。', begin, '同一音附近的录入音量逐渐' + (delta > 0 ? '增大' : '减小'),
          span + '，后段录入电平比前段' + (delta > 0 ? '高' : '低') + Math.abs(delta) + ' dB。如果希望音量均匀，固定麦克风距离，用舒服的音量延长同一个元音，再比较首尾音量。有意渐强或渐弱可以保留。');
        reportedLevel = true;
      }
    }
    if (reportedPitch && reportedLevel && reportedMouth) break;
  }

  const replayNote = Math.round(midi(voiced[0].hz));
  const bandBalance = recording => {
    const frames = recording?.frames.filter(frame => frame.hz && frame.spectrum?.length >= 200
      && Math.abs(midi(frame.hz) - replayNote) <= .35) ?? [];
    if (frames.length < 6) return null;
    let upper = 0, total = 0;
    for (const frame of frames) for (let bin = 4; bin < 200; bin++) {
      const value = frame.spectrum[bin];
      if (!value) continue;
      const power = 10 ** ((value / 255 * 70 - 100) / 10);
      total += power;
      if (bin >= 80) upper += power;
    }
    return total && upper ? Math.round(100 * upper / total) : null;
  };
  const firstBand = bandBalance(take);
  const otherBand = take.mode === 'note' && other?.mode === 'note' && other.root === take.root
    ? bandBalance(other) : null;
  if (firstBand != null && otherBand != null) {
    const comparison = '频谱对比 · ' + noteName(replayNote) + ' 的 2–5 kHz 相对能量 ' + firstBand + '%／' + otherBand + '%（这遍／另一遍）';
    add('spectrum', '固定话筒距离，回听两遍同一元音的音色。', voiced[0].time, comparison,
      '固定麦克风距离，用同一个音和元音录两遍，回听音色并比较频谱。');
  }
  if (!findings.length) {
    add('summary', '想专练某个音时，可选单音练习再录一遍。', voiced[0].time, '本遍未发现符合条件的持续异常',
      '检出的第一个音在 ' + voiced[0].time.toFixed(1) + ' 秒，最后一个在 ' + voiced.at(-1).time.toFixed(1) + ' 秒。' +
      (take.mode === 'free' ? '自由演唱没有目标旋律。要核对某个音是否唱准，可切到单音练习，选定目标后重唱。' : '可以定位回听，再选择想练的音重录比较。'));
  }
  return findings;
}
