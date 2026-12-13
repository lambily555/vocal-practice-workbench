function pitch(samples, rate) {
  const size = samples.length >> 1;
  let energy = 0;
  for (let i = 0; i < size; i++) energy += samples[i] ** 2;
  if (energy / size < 0.000025) return null;
  const maxLag = Math.min(size, Math.floor(rate / 65));
  const minLag = Math.max(2, Math.floor(rate / 3200));
  const difference = new Float32Array(maxLag + 1);
  let sum = 0;
  for (let lag = 1; lag <= maxLag; lag++) {
    let error = 0;
    for (let i = 0; i < size; i++) error += (samples[i] - samples[i + lag]) ** 2;
    sum += error;
    difference[lag] = sum ? error * lag / sum : 1;
  }
  for (let lag = minLag; lag < maxLag - 1; lag++) {
    if (difference[lag] >= 0.15 || difference[lag] > difference[lag - 1]) continue;
    while (lag < maxLag - 1 && difference[lag + 1] < difference[lag]) lag++;
    const [a, b, c] = difference.subarray(lag - 1, lag + 2);
    const offset = (a - c) / (2 * (a - 2 * b + c));
    const hz = rate / (lag + (Number.isFinite(offset) ? Math.max(-.5, Math.min(.5, offset)) : 0));
    if (hz <= 3200) return hz;
  }
  return null;
}
const midi = hz => 69 + 12 * Math.log2(hz / 440);
const frequency = note => 440 * 2 ** ((note - 69) / 12);
const noteName = note => ['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'][note % 12] + (Math.floor(note / 12) - 1);
if (typeof module !== 'undefined') module.exports = { pitch, midi, frequency };
