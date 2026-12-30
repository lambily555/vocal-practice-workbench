const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const context = {};
vm.runInNewContext(fs.readFileSync(require.resolve('../review.js'),'utf8'),context);
const {breathWindow,breathReview,cycleMatch} = context;
function sample(db, cents = () => 0, rate = .06, drill = 'sing') {
  const frames = Array.from({length:18}, (_,i) => {
    const time = rate*i + .002*Math.sin(i);
    return {time,rms:10**(db(time,i)/20),hz:220*2**(cents(time,i)/1200)};
  });
  return {frames,drill};
}
const fade = t => -18-14*t;
const pulse = t => -24+7*Math.sin(2*Math.PI*5*t);
const fall = t => -65*t;
const flat = () => -24;
const kind = take => breathWindow(take,17)?.kind;
assert.equal(kind(sample(flat)),'steady');
assert.equal(kind(sample(fade)),'fade');
assert.equal(kind(sample(t=>-36+14*t)),'rise');
assert.equal(kind(sample(pulse)),'dynamic');
for (const hz of [4,4.7,5.5,6.3,7]) {
  for (const db of [flat,pulse,fade]) {
    const take = sample(db,t=>55*Math.sin(2*Math.PI*hz*t+.2));
    assert.equal(kind(take),'vibrato',hz+' Hz');
    assert.equal(breathReview(take)[0].warning,false);
  }
}
assert.equal(kind(sample(fade,fall)),'drop');
assert.equal(kind(sample(flat,fall)),'drift');
const irregular = (_,i)=>[0,30,-34,24,15,-28,37,-21,-33,30,34,-10,-35,32,-19,20,32,-25][i];
assert.equal(kind(sample(flat,irregular)),'drift');
assert.equal(kind(sample((t,i)=>-23+irregular(t,i)/4,irregular)),'unstable');
const weak = sample(fade);
weak.frames.forEach((f,i)=>f.periodicity=i<10?.99:.86);
assert.equal(kind(weak),'weaker');
const gap = sample(fade,fall);
gap.frames[7].hz = null;
assert.equal(kind(gap),undefined);
assert.equal(kind(sample(fade,t=>t>.5?200:0)),undefined);
assert.equal(kind(sample(fade,t=>t>.5?-100:0)),undefined);
const hiss = sample(fade,()=>0,.06,'hiss');
hiss.frames.forEach(f=>f.hz=null);
assert.equal(breathReview(hiss)[0].warning,false);
const wave = Float32Array.from({length:4096},(_,i)=>Math.sin(2*Math.PI*440*i/48000));
assert(cycleMatch(wave,48000,440)>.99);
assert(cycleMatch(wave,48000,310)<.1);
const two = sample(fade,fall);
const second = two.frames.map(f=>({...f,time:f.time+2}));
two.frames.push(...second);
assert.equal(breathReview(two).filter(w=>w.warning).length,2);
const moved = sample(fade,fall);
moved.frames.forEach((f,i)=>f.motion={headAngle:i});
assert(breathReview(moved)[0].cue.includes('头肩'));
const noisy = sample(fade);
noisy.frames.forEach((f,i)=>f.periodicity=i<10?.83:.81);
assert.equal(breathReview(noisy)[0].warning,false);
console.log('Breath checks passed');


const {pitch}=require('../pitch.js');
for(const freq of [110,220,440,880]){
 for(const speed of [4,5.5,6.5,7]){
 let phase=0;
 const signal=Float32Array.from({length:60000},(_,i)=>{
  const t=i/48000, mod=Math.sin(t*speed*2*Math.PI);
  phase+=2*Math.PI*freq*2**(mod*50/1200)/48000;
  return (.15+.07*mod)*(Math.sin(phase)+.2*Math.sin(phase*2));
 });
 const frames=Array.from({length:18},(_,i)=>{
  const x=signal.subarray(i*2880,i*2880+4096), hz=pitch(x,48000);
  return {time:i*.06,hz,rms:Math.sqrt(x.reduce((a,b)=>a+b*b,0)/x.length),periodicity:cycleMatch(x,48000,hz)}
 });
 const w=breathWindow({frames},17);
 assert.equal(w?.kind,'vibrato'); assert(Math.abs(w.rate-speed)<.25)
 }
}
console.log('16 waveform checks passed');
