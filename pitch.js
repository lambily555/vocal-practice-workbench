function pitch(samples, rate) {
  const size = samples.length >> 1;
  let energy = 0;
  for (let i = 0; i < size; i++) energy += samples[i] ** 2;
  if (energy / size < 0.000025) return null;
  const maxLag = Math.min(size, Math.ceil(rate / 26.5) + 1);
  const minLag = Math.max(2, Math.floor(rate / 4310));
  let sum = 0, a = Infinity, b = Infinity;
  const step = Math.max(1, Math.floor(size / 512));
  for (let lag = 1; lag <= maxLag; lag++) {
    let error = 0;
    for (let i = 0; i < size; i += step) error += (samples[i] - samples[i + lag]) ** 2;
    const period = lag - 1;
    if (period >= minLag && sum > 0 && b * period < .15 * sum && b < a && b <= error) {
      const offset = (a - error) / (2 * (a - 2 * b + error));
      const hz = rate / (period + offset);
      if (hz >= 26.72 && hz <= 4309) return hz;
    }
    sum += error;
    a = b;
    b = error;
  }
  return null;
}
const midi = hz => 69 + 12 * Math.log2(hz / 440);
const frequency = note => 440 * 2 ** ((note - 69) / 12);
const noteName = note => ['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'][note % 12] + (Math.floor(note / 12) - 1);
if (typeof module !== 'undefined') module.exports = { pitch, midi, frequency };
