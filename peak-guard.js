// Delay the signal by 6 ms and smooth the required attenuation over that interval.
// Both channels follow the same envelope. No per-sample clipping or makeup gain.
class PeakGuard extends AudioWorkletProcessor {
  constructor({processorOptions}) {
    super();
    this.ceiling = processorOptions.ceiling;
    this.delay = Math.ceil(sampleRate * .006);
    this.hold = Math.ceil(sampleRate * .04);
    this.release = 10 ** (30 / (20 * sampleRate)); // recover at 30 dB/s
    this.ring = [new Float32Array(this.delay), new Float32Array(this.delay)];
    this.gains = new Float64Array(this.delay).fill(1);
    this.sum = this.delay;
    this.index = 0;
    this.gain = 1;
    this.wait = 0;
    this.port.onmessage = () => { this.closed = true; };
  }

  process([input], [output]) {
    if (this.closed) return false;
    if (!input.length) return true;
    for (let i = 0; i < output[0].length; i++) {
      const peak = Math.max(Math.abs(input[0][i]), Math.abs(input[1]?.[i] ?? 0));
      if (this.wait > 0) this.wait--;
      else this.gain = Math.min(1, this.gain * this.release);
      if (peak * this.gain >= this.ceiling) {
        this.gain = this.ceiling / peak;
        this.wait = this.hold;
      }
      const j = this.index;
      const smooth = this.sum / this.delay;
      for (let c = 0; c < output.length; c++) {
        output[c][i] = this.ring[c][j] * smooth;
        this.ring[c][j] = input[c][i];
      }
      this.sum += this.gain - this.gains[j];
      this.gains[j] = this.gain;
      this.index = (j + 1) % this.delay;
    }
    return true;
  }
}

registerProcessor('peak-guard', PeakGuard);
