// Similarity one pitch period apart. This measures waveform repetition, not airflow.
function cycleMatch(samples, rate, hz) {
  if (!(hz > 0)) return null;
  const lag = Math.round(rate/hz);
  let xy = 0, xx = 0, yy = 0;
  for (let i = lag; i < samples.length; i++) {
    const x = samples[i], y = samples[i-lag];
    xy += x*y; xx += x*x; yy += y*y;
  }
  return xx && yy ? Math.round(1000*xy/Math.sqrt(xx*yy))/1000 : null;
}

function middle(values) {
  const sorted = [...values].sort((a,b)=>a-b);
  return sorted[Math.floor(sorted.length/2)];
}

// Fit a periodic pitch modulation using actual timestamps, after removing pitch drift.
function detrend(times,cents) {
  const mean = a => a.reduce((s,v)=>s+v,0)/a.length;
  const t = mean(times), p = mean(cents);
  const slope = mean(times.map((v,i)=>(v-t)*(cents[i]-p)))/mean(times.map(v=>(v-t)**2));
  return cents.map((v,i)=>v-p-slope*(times[i]-t));
}

function modulation(times, residual, short=false) {
  const energy = residual.reduce((s,v)=>s+v*v,0);
  if (energy < residual.length*(short?8:10)**2) return 0;
  let best = short ? .59 : .66, rate = 0;
  const limit = Math.min(7.5, .48*(times.length-1)/times.at(-1));
  for (let hz=3.5; hz<=limit; hz+=.125) {
    let ss=0, cc=0, sc=0, ys=0, yc=0;
    for (let i=0; i<times.length; i++) {
      const phase = times[i]*2*Math.PI*hz;
      const s = Math.sin(phase), c = Math.cos(phase);
      ss+=s*s; cc+=c*c; sc+=s*c; ys+=residual[i]*s; yc+=residual[i]*c;
    }
    const fit = (cc*ys*ys+ss*yc*yc-2*sc*ys*yc)/((ss*cc-sc*sc)*energy);
    if (fit > best) { best=fit; rate=hz; }
  }
  return rate;
}

const breathNames = {quiet:'弱声收尾 · 依据不足',steady:'相对平稳',fade:'渐弱',rise:'渐强',dynamic:'强弱变化',vibrato:'疑似规律颤音',
  drift:'音高变化',drop:'变弱伴音高下滑',unstable:'强弱与音高不规则波动',weaker:'变弱伴周期性下降'};
// Three overlapping 40 ms windows retain short pitch cycles between display frames.
function pitchDetail(samples, rate) {
  const step = Math.max(1,Math.round(rate/12000));
  const size = Math.floor(.04*rate/step);
  const x = new Float32Array(size);
  return [40,20,0].map(ms=>{
    const start = samples.length-Math.round(ms*rate/1000)-size*step;
    if (start<0) return null;
    let energy=0;
    for(let i=0;i<size;i++){
      let sum=0;
      for(let j=0;j<step;j++) sum+=samples[start+i*step+j];
      x[i]=sum/step;
      energy+=x[i]*x[i];
    }
    if (energy<size*6e-6) return null;
    let norm=2*energy, prev=0, before=0;
    for(let lag=1;lag<size*.36;lag++){
      norm-=x[lag-1]**2+x[size-lag]**2;
      let cross=0;
      for(let i=lag;i<size;i++) cross+=x[i]*x[i-lag];
      const v=2*cross/norm;
      if(lag>=5 && prev>.84 && prev>before && prev>=v){
        const offset=.5*(before-v)/(before-2*prev+v);
        return Math.round(10*rate/step/(lag-1+offset))/10;
      }
      before=prev; prev=v;
    }
    return null;
  });
}

function shortVibrato(take,end) {
  if(end<9 || take.drill==='hiss' || !take.frames[end]?.detail) return null;
  const frames=take.frames.slice(end-9,end+1);
  const hz=frames.flatMap(f=>f.detail || []);
  if(hz.length!==30 || hz.some(v=>!(v>0))) return null;
  const start=frames[0].time, stop=frames.at(-1).time;
  if(frames.some((f,i)=>i && Math.abs(f.time-frames[i-1].time-.06)>.025)) return null;
  const times=frames.flatMap(f=>[0,.02,.04].map(dt=>f.time-start+dt));
  // A dominant second harmonic can briefly double the estimated fundamental.
  const center=middle(hz);
  const cents=hz.map(h=>1200*Math.log2(h/center));
  const doubled=cents.filter(c=>Math.abs(c-1200)<65);
  if(doubled.length<=6) {
    for(let i=0;i<cents.length;i++) if(Math.abs(cents[i]-1200)<65) cents[i]-=1200;
  }
  if(Math.max(...cents)-Math.min(...cents)>100) return null;
  const delta=a=>Math.round(middle(a.slice(-6))-middle(a.slice(0,6)));
  const pitch=delta(cents);
  if(Math.abs(pitch)>40) return null;
  const residual=detrend(times,cents);
  const rate=modulation(times,residual,true);
  if(!rate || rate*times.at(-1)<3) return null;
  const levels=frames.map(f=>20*Math.log10(f.rms));
  return {start,stop,rate,pitch,kind:'vibrato',warning:false,change:delta(levels),
    range:Math.round(Math.max(...levels)-Math.min(...levels)),scatter:Math.round(middle(residual.map(Math.abs)))};
}

function breathWindow(take, end) {
  const short=shortVibrato(take,end);
  if(short) {
    for (const offset of [1,2]) {
      const prev=shortVibrato(take,end-offset);
      if(prev && Math.abs(prev.rate-short.rate)<=.65) return {...short,start:prev.start};
    }
  }
  if (end < 17) return null;
  const frames = take.frames.slice(end-17,end+1);
  const start = frames[0].time, stop = frames.at(-1).time;
  if (stop-start > 1.45 || stop-start < .8 ||
      frames.some((f,i) => !(f.rms > .0015) || (i && f.time-frames[i-1].time > .18))) return null;
  const levels = frames.map(f=>20*Math.log10(f.rms));
  const difference = a => middle(a.slice(-5))-middle(a.slice(0,5));
  const change = Math.round(difference(levels));
  const sorted = [...levels].sort((a,b)=>a-b);
  const range = Math.round(sorted.at(-2)-sorted[1]);
  const kind = change <= -6 ? 'fade' : change >= 6 ? 'rise' : range>=6 ? 'dynamic' : 'steady';
  const w = {start,stop,kind,range,change,warning:false};
  if (take.drill === 'hiss') return w;
  if (frames.some(f=>!(f.hz>0))) return null;
  const cents = frames.map(f=>1200*Math.log2(f.hz/frames[0].hz));
  const span = Math.max(...cents)-Math.min(...cents);
  if (span>180) return null;
  const times = frames.map(f=>f.time-start);
  const residual = detrend(times,cents);
  w.rate = modulation(times,residual);
  w.pitch = Math.round(difference(cents));
  w.scatter = Math.round(middle(residual.map(Math.abs)));
  if (w.rate) return {...w,kind:'vibrato'};
  if (span>95 || cents.some((v,i)=>i && Math.abs(v-cents[i-1])>85)) return null;

  // Compare short-term pitch movement with recent voiced frames in this take.
  const steps = [];
  for (let i=Math.max(1,end-180); i<=end-18; i++) {
    const a=take.frames[i-1], b=take.frames[i];
    if (!a.hz || !b.hz || b.time-a.time>.12) continue;
    const step = Math.abs(1200*Math.log2(b.hz/a.hz));
    if (step<80) steps.push(step);
  }
  if (steps.length>=36) w.baseline = Math.round(middle(steps));
  const unusual = w.scatter>=Math.max(18,1.4*(w.baseline||0));
  const similarity = frames.map(f=>f.periodicity);
  if (similarity.every(Number.isFinite)) w.loss = Math.round(-100*difference(similarity));
  const angles = frames.map(f=>f.motion?.headAngle).filter(Number.isFinite);
  const shoulders = frames.map(f=>f.motion?.contours?.find(c=>c.group==='posture')?.points)
    .filter(points=>points?.length===2).map(([a,b])=>(a.y+b.y)/2);
  w.moved = (angles.length>=8 && Math.abs(difference(angles))>10) ||
    (shoulders.length>=8 && Math.abs(difference(shoulders))>.04);
  if (change<=-6 && w.pitch<=-35) w.kind='drop';
  else if (change<=-6 && w.loss>=10) w.kind=(middle(levels.slice(-5)) < -32 || (change<=-18 && Math.abs(w.pitch)<20)) ? 'quiet' : 'weaker';
  else if (unusual && range>=8 && Math.abs(change)<6) w.kind='unstable';
  else if (w.scatter>=18 || Math.abs(w.pitch)>=35) w.kind='drift';
  w.warning = ['drop','weaker','unstable'].includes(w.kind);
  return w;
}

function breathReview(take) {
  const spans = [];
  let last, best;
  const trills=[];
  const endings=[];
  for (let i=10; i<take.frames.length; i++) {
    const w = breathWindow(take,i);
    if (!w) continue;
    if (!best || w.rate && !best.rate || !best.rate && w.range>best.range) best=w;
    if (w.kind==='quiet') {
      const quiet=endings.at(-1);
      if(quiet && w.start<=quiet.stop) quiet.stop=w.stop;
      else endings.push(w);
    }
    if (w.rate) {
      const prev=trills.at(-1);
      if(prev && w.start<=prev.stop) prev.stop=w.stop;
      else trills.push(w);
    }
    if (!w.warning) continue;
    if (last && w.start<=last.stop) last.stop=w.stop;
    else spans.push(last=w);
  }
  const hiss = take.drill==='hiss';
  if (!best) return hiss ? [{time:0,title:'嘶音 · 连续信号不足',
    cue:'靠近麦克风，在安静处轻发「嘶」两三秒。',advice:'未收到约一秒连续且足够清晰的信号。'}] : [];
  for(const quiet of endings) {
    if(!spans.some(w=>w.start<=quiet.stop && w.stop>=quiet.start)) spans.push(quiet);
  }
  spans.push(...trills);
  spans.sort((a,b)=>a.start-b.start);
  if (!spans.length) spans.push(best);
  return spans.map(w=>{
    const {start,stop,kind,warning,range,change,pitch,rate,loss,scatter,moved} = w;
    const ending = !take.frames.some(f=>f.time>stop+.01 && f.time<stop+.3 && f.hz);
    let cue = '未见多项信号同时异常。有意的强弱处理可以保留。';
    if (hiss) cue='自然吸气，肩放松，轻发两三秒「嘶」。这里只观察声音强弱。';
    if (rate) cue='音高有规律地往复，约每秒 '+rate.toFixed(1)+' 次。若是有意颤音，无需压平。';
    if (kind==='quiet') cue='弱声时底噪会影响周期相似度，仅凭这两项不判断气息失稳。';
    if (kind==='drop') cue=(ending?'停顿前':'这段')+'声音变弱，音高也下滑。若想唱平，提前换气，先轻哼两秒，再唱回短句。';
    if (kind==='weaker') cue='轻哼两秒，再换同一元音，保持话筒距离。若是有意轻声收尾，可以保留。';
    if (kind==='unstable') cue='先轻发均匀的「嘶」，再用舒服的音高哼两秒，最后带回短句，对比起伏。';
    if (moved && warning) cue='同时有头肩动作，先固定话筒距离复唱，排除收音变化。';
    const evidence = ['强弱跨度 '+range+' dB','首尾电平差 '+change+' dB'];
    if (!hiss) evidence.push('音高变化 '+pitch+' 音分', '去趋势后典型偏差 '+scatter+' 音分',
      loss==null?'未使用声波周期数据':'周期相似度变化 '+(-loss)+' 个百分点');
    if (w.baseline!=null) evidence.push('本遍此前相邻帧音高变化中位数 '+w.baseline+' 音分');
    if (warning) evidence.push('提示依据'+(moved?'较弱，动作可能影响收音':loss>=10 && pitch<=-35?'较强，三项同时变化':'有限，两项同时变化'));
    return {time:start,end:stop,metric:'breath',warning,rate,kind,range,pitch,cue,
      title:(hiss?'嘶音':warning?'建议回听':'气息参考')+' · '+start.toFixed(1)+'–'+stop.toFixed(1)+' 秒 · '+breathNames[kind],
      advice:'起始分析窗口内，'+evidence.join('，')+'。'+(warning?'多项变化同时出现，也可能是滑音、收尾、咬字或话筒移动。':'')+'不能直接测量气流或判断演唱意图。'};
  });
}

function practiceFeedback(take, other, measured=take) {
  const findings = breathReview(measured);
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
  let reportedPitch = false, reportedMouth = false;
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
    if (!reportedPitch && !findings.some(f=>f.metric==='breath' && f.time<=frame.time && f.end>=begin) && take.mode === 'free' && Math.abs(change) >= 35
        && (pitches[1]-pitches[0])*Math.sign(change) > .08
        && (pitches[2]-pitches[1])*Math.sign(change) > .08) {
      add('pitch', '若想唱平，先单唱这个元音一秒，再带回歌词。', begin, '持续音逐渐' + (change > 0 ? '升高' : '降低'),
        span + '，后段比前段' + (change > 0 ? '高' : '低') + Math.abs(change) + ' 音分。如果这句想唱平，先单唱这个元音一秒，再带回歌词。重录时看音高线的首尾是否更接近。有意滑音可以保留。');
      reportedPitch = true;
    }
    if (reportedPitch && reportedMouth) break;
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
