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
    '先试听目标音，用舒服的音量哼一遍，再用同一个元音重唱。回放对照偏差有没有变小。');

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
    if (shift) add(shift.time, shift.label,
      '点回看，观察头部动作是在起音前还是之后。保持视线自然、音量接近，再唱一次，比较音高和听感。');
  }

  add(voiced[0].time, '起音回听',
    '从第一个检出的音回听。用同一个元音、同一音高，各录一次平常的起音和较轻的起音，比较哪次听起来更连贯。录音无法判定声带闭合程度。');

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
  const comparison = firstBand != null && otherBand != null
    ? '频谱对比 · ' + noteName(replayNote) + ' 的 2–5 kHz 相对能量 ' + firstBand + '%／' + otherBand + '%（这遍／另一遍）'
    : '共鸣练习 · 比较同一个音的音色';
  add(voiced[0].time, comparison,
    '固定麦克风距离，用同一个音和元音录两遍。可先轻哼再开口唱一次，回听并比较频谱。音色和频谱的变化无法定位到某个腔体。');
  return findings;
}
