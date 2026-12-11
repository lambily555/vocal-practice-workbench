function practiceFeedback(take, other) {
  const findings = [];
  const voiced = take.frames.filter(frame => frame.hz);
  if (!voiced.length) return findings;

  const add = (time, title, advice) => findings.push({ time, title, advice });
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
  if (pitchDrift) add(pitchDrift.time, pitchDrift.label,
    '这段连续至少 0.32 秒偏离目标 45 音分以上。先试听目标音，' +
    (pitchDrift.label.endsWith('偏高') ? '把音轻轻往下调' : '把音轻轻往上调') +
    '，哼到与目标接近，再用原来的元音重唱。回看音高线和目标线的距离。');

  if (take.mode === 'note') {
    const first = voiced[0].time;
    const last = voiced.at(-1).time;
    const gap = firstRun(frame => !frame.hz && frame.time > first && frame.time < last ? '长音中间未检出稳定音高' : '', .18);
    if (gap) add(gap.time, gap.label,
      '先回听这段，确认是停顿、背景声还是音高真的断开。再把同一个音缩短到约两秒，以舒服的音量重唱，比较连续性。');
  }

  const angles = take.frames.filter(frame => frame.time <= 1 && frame.motion?.headAngle != null)
    .map(frame => frame.motion.headAngle).sort((a, b) => a - b);
  if (angles.length >= 4) {
    const baseline = angles[Math.floor(angles.length / 2)];
    const shift = firstRun(frame => frame.hz && frame.motion?.headAngle != null
      && Math.abs(frame.motion.headAngle - baseline) > 12 ? '发声时头部俯仰变化' : '', .32);
    if (shift) add(shift.time, '发声时头部俯仰偏离起始姿势超过 12°',
      '这个变化持续至少 0.32 秒。如果并非有意做动作，把歌词放到视线高度，保持头部舒适，再唱同一句，回看该处俯仰是否减小。');
  }

  // Compare thirds of a continuous, approximately single-note passage.
  const median = values => {
    const sorted = values.slice().sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };
  let reportedPitch = false, reportedLevel = false;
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
    const pitches = groups.map(group => median(group.map(item => midi(item.hz))));
    const change = Math.round(100 * (pitches[2] - pitches[0]));
    if (!reportedPitch && take.mode === 'free' && Math.abs(change) >= 35
        && (pitches[1]-pitches[0])*Math.sign(change) > .08
        && (pitches[2]-pitches[1])*Math.sign(change) > .08) {
      add(begin, '持续音逐渐' + (change > 0 ? '升高' : '降低'),
        span + '，后段比前段' + (change > 0 ? '高' : '低') + Math.abs(change) + ' 音分。如果这句想唱平，先单唱这个元音一秒，再带回歌词。重录时看音高线的首尾是否更接近。有意滑音可以保留。');
      reportedPitch = true;
    }
    if (!reportedLevel && segment.every(item => Number.isFinite(item.rms) && item.rms > 0)) {
      const levels = groups.map(group => 20 * Math.log10(median(group.map(item => item.rms))));
      const delta = Math.round(levels[2] - levels[0]);
      if (Math.abs(delta) >= 8 && Math.abs(change) <= 30
          && (levels[1]-levels[0])*Math.sign(delta) > 1
          && (levels[2]-levels[1])*Math.sign(delta) > 1) {
        add(begin, '同一音附近的录入音量逐渐' + (delta > 0 ? '增大' : '减小'),
          span + '，后段录入电平比前段' + (delta > 0 ? '高' : '低') + Math.abs(delta) + ' dB。如果希望音量均匀，固定麦克风距离，用舒服的音量延长同一个元音，再比较首尾音量。有意渐强或渐弱可以保留。');
        reportedLevel = true;
      }
    }
    if (reportedPitch && reportedLevel) break;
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
    add(voiced[0].time, comparison,
      '固定麦克风距离，用同一个音和元音录两遍，回听音色并比较频谱。');
  }
  if (!findings.length) {
    add(voiced[0].time, '本遍未发现符合条件的持续异常',
      '检出的第一个音在 ' + voiced[0].time.toFixed(1) + ' 秒，最后一个在 ' + voiced.at(-1).time.toFixed(1) + ' 秒。' +
      (take.mode === 'free' ? '自由演唱没有目标旋律。要核对某个音是否唱准，可切到单音练习，选定目标后重唱。' : '可以定位回听，再选择想练的音重录比较。'));
  }
  return findings;
}
