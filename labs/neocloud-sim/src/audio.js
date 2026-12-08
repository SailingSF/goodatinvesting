// Zero-asset Web Audio API retro synth SFX engine (muted-friendly toggle).

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  ensure() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  tone(freq, dur = 0.08, type = 'square', vol = 0.06, delay = 0, slideTo = null) {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, now + dur);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  click() {
    this.tone(620, 0.035, 'triangle', 0.045);
  }

  placePod() {
    this.tone(220, 0.07, 'square', 0.05, 0, 330);
    this.tone(440, 0.09, 'triangle', 0.06, 0.05, 660);
  }

  cash() {
    this.tone(880, 0.06, 'sine', 0.06, 0);
    this.tone(1174.66, 0.11, 'sine', 0.06, 0.055);
  }

  debt() {
    this.tone(180, 0.12, 'sawtooth', 0.05, 0, 140);
    this.tone(270, 0.1, 'triangle', 0.05, 0.08);
  }

  alert() {
    this.tone(520, 0.09, 'square', 0.055, 0);
    this.tone(390, 0.13, 'square', 0.055, 0.1);
  }

  fault() {
    this.tone(300, 0.08, 'sawtooth', 0.06, 0, 150);
    this.tone(240, 0.10, 'sawtooth', 0.06, 0.09, 110);
  }

  unlock() {
    [392, 493.88, 587.33, 783.99].forEach((f, i) => {
      this.tone(f, 0.11, 'triangle', 0.06, i * 0.06);
    });
  }

  scrap() {
    this.tone(260, 0.12, 'sawtooth', 0.05, 0, 95);
  }

  build() {
    this.placePod();
  }

  warn() {
    this.fault();
  }
}

export const sfx = new SoundEngine();
