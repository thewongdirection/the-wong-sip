/**
 * Hands the page raw audio in blocks of about 100 ms, for live translation.
 * A plain file in public/ because the security policy only allows scripts
 * served from this site, and the build would turn a small module into a data: URL.
 */
class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Float32Array(Math.round(sampleRate / 10));
    this.filled = 0;
  }

  process(inputs) {
    // With nothing connected this sends silence, which keeps the session open.
    const input = inputs[0][0];
    const length = input ? input.length : 128;
    for (let i = 0; i < length; i++) {
      this.block[this.filled++] = input ? input[i] : 0;
      if (this.filled === this.block.length) {
        this.port.postMessage(this.block);
        this.filled = 0;
      }
    }
    return true;
  }
}

registerProcessor('capture', CaptureProcessor);
