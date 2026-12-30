// Stage 53: makes another voice of the one that comes in (client/disguise.js), on the browser's
// audio thread, so a busy page leaves no gaps in it.

import { Disguise } from './disguise.js';

class Disguiser extends AudioWorkletProcessor {
  constructor() {
    super();
    this.voice = new Disguise(sampleRate);
    this.on = true;
    this.port.onmessage = () => { this.on = false; };
  }

  process([input], [output]) {
    if (!this.on) return false;
    this.voice.process(input[0], output[0]);
    return true;
  }
}

registerProcessor('atonashi-disguise', Disguiser);
