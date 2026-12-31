/**
 * All sound is synthesised in the browser with the Web Audio API — no audio
 * files to download. A gentle music-box take on a public-domain carol plays
 * through a generated convolution reverb, while taps, wishes and fireworks
 * layer crystalline bell chimes on top.
 */

type BusName = 'music' | 'sfx';

interface NoteOptions {
  gain: number;
  bus: BusName;
  duration?: number;
  brightness?: number;
  pan?: number;
  wet?: number;
}

interface MelodyNote {
  step: number;
  midi: number;
  length: number;
  gain: number;
}

const PENTATONIC = [72, 74, 76, 79, 81, 84, 86, 88]; // C major pentatonic

// 8 bars in 4/4, eighth-note grid (64 steps). Traditional "Jingle Bells" melody.
const MELODY: MelodyNote[] = [
  // bar 1
  { step: 0, midi: 76, length: 1.7, gain: 1 },
  { step: 2, midi: 76, length: 1.7, gain: 0.94 },
  { step: 4, midi: 76, length: 1.9, gain: 1 },
  // bar 2
  { step: 8, midi: 76, length: 1.7, gain: 0.94 },
  { step: 10, midi: 76, length: 1.7, gain: 0.96 },
  { step: 12, midi: 76, length: 1.9, gain: 1 },
  // bar 3
  { step: 16, midi: 76, length: 1.8, gain: 0.96 },
  { step: 18, midi: 79, length: 1.8, gain: 1 },
  { step: 20, midi: 72, length: 1.8, gain: 0.94 },
  { step: 22, midi: 74, length: 1.8, gain: 0.98 },
  // bar 4
  { step: 24, midi: 76, length: 4.4, gain: 1 },
  // bar 5
  { step: 32, midi: 77, length: 1.7, gain: 0.98 },
  { step: 34, midi: 77, length: 1.7, gain: 0.92 },
  { step: 36, midi: 77, length: 1.7, gain: 0.96 },
  { step: 38, midi: 77, length: 1.7, gain: 0.98 },
  // bar 6
  { step: 40, midi: 77, length: 1.8, gain: 1 },
  { step: 42, midi: 76, length: 1.8, gain: 0.94 },
  { step: 44, midi: 76, length: 1.8, gain: 0.92 },
  { step: 46, midi: 76, length: 1.8, gain: 0.94 },
  // bar 7
  { step: 48, midi: 76, length: 1.8, gain: 0.96 },
  { step: 50, midi: 74, length: 1.8, gain: 0.92 },
  { step: 52, midi: 74, length: 1.8, gain: 0.9 },
  { step: 54, midi: 76, length: 1.8, gain: 0.94 },
  // bar 8
  { step: 56, midi: 74, length: 3.6, gain: 0.94 },
  { step: 60, midi: 79, length: 3.8, gain: 0.98 },
];

const BARS: number[][] = [
  [48, 55, 60, 64, 67, 64, 60, 55], // C
  [48, 55, 60, 64, 67, 64, 60, 55], // C
  [48, 55, 60, 64, 67, 64, 60, 55], // C
  [48, 55, 60, 64, 67, 64, 60, 55], // C
  [53, 60, 65, 69, 72, 69, 65, 60], // F
  [48, 55, 60, 64, 67, 64, 60, 55], // C
  [55, 62, 67, 71, 74, 71, 67, 62], // G
  [55, 62, 67, 71, 74, 71, 67, 62], // G
];

const PADS: number[][] = [
  [48, 55, 64],
  [48, 55, 64],
  [48, 55, 64],
  [48, 55, 64],
  [41, 53, 57, 60],
  [48, 55, 64],
  [43, 50, 59, 62],
  [43, 50, 59, 62],
];

const TOTAL_STEPS = 64;
const STEP_DURATION = 0.288; // eighth note @ ~104 BPM

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private musicBus: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private reverbIn: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private musicTimer: number | null = null;
  private musicOn = false;
  private nextStepTime = 0;
  private loopStep = 0;
  private chimeCursor = 0;
  private pulseCursor = 0;

  private readonly targetMusicGain = 0.62;

  get supported(): boolean {
    return typeof window !== 'undefined' && Boolean(window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
  }

  get isMusicOn(): boolean {
    return this.musicOn;
  }

  /** Must be called from within a user gesture at least once. */
  private ensure(): AudioContext | null {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return this.ctx;
    }
    if (!this.supported) return null;

    try {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctor({ latencyHint: 'interactive' });
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = 0.82;
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -16;
      compressor.knee.value = 20;
      compressor.ratio.value = 3;
      compressor.attack.value = 0.005;
      compressor.release.value = 0.24;
      master.connect(compressor);
      compressor.connect(ctx.destination);

      const musicBus = ctx.createGain();
      musicBus.gain.value = 0.0001;
      musicBus.connect(master);
      this.musicBus = musicBus;

      const sfxBus = ctx.createGain();
      sfxBus.gain.value = 0.85;
      sfxBus.connect(master);
      this.sfxBus = sfxBus;

      // Generated plate-ish reverb.
      const reverb = ctx.createConvolver();
      reverb.buffer = this.createImpulse(ctx, 2.9, 2.5);
      const reverbOut = ctx.createGain();
      reverbOut.gain.value = 0.62;
      reverb.connect(reverbOut);
      reverbOut.connect(master);

      const reverbIn = ctx.createGain();
      reverbIn.gain.value = 1;
      reverbIn.connect(reverb);
      this.reverbIn = reverbIn;

      // 2 seconds of white noise used for sleigh-bell ticks and sparkles.
      const len = Math.floor(ctx.sampleRate * 2);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuffer = buf;

      return ctx;
    } catch {
      this.ctx = null;
      return null;
    }
  }

  private createImpulse(ctx: AudioContext, seconds: number, decay: number): AudioBuffer {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let smooth = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const white = Math.random() * 2 - 1;
        smooth = smooth * 0.52 + white * 0.48;
        const attack = Math.min(1, i / (ctx.sampleRate * 0.012));
        data[i] = smooth * Math.pow(1 - t, decay) * attack * 0.9;
      }
    }
    return buffer;
  }

  private routeOut(
    source: AudioNode,
    bus: BusName,
    wet: number,
    pan: number,
  ): void {
    const ctx = this.ctx!;
    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    source.connect(panner);
    const busNode = bus === 'music' ? this.musicBus : this.sfxBus;
    if (busNode) panner.connect(busNode);
    if (wet > 0 && this.reverbIn) {
      const send = ctx.createGain();
      send.gain.value = wet;
      panner.connect(send);
      send.connect(this.reverbIn);
    }
  }

  private bell(midi: number, time: number, opts: NoteOptions): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const {
      gain,
      bus,
      duration = 2.2,
      brightness = 1,
      pan = 0,
      wet = 0.45,
    } = opts;
    const f = midiToFreq(midi);

    const voice = ctx.createGain();
    voice.gain.value = gain;
    this.routeOut(voice, bus, wet, pan);

    const partials: Array<[number, number, number]> = [
      [1, 1, 1],
      [2.001, 0.34 * brightness, 0.62],
      [3.012, 0.17 * brightness, 0.44],
      [4.21, 0.085 * brightness, 0.32],
      [5.43, 0.04 * brightness, 0.24],
    ];

    for (const [ratio, amp, lifeRatio] of partials) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = f * ratio;
      const g = ctx.createGain();
      const peak = Math.max(0.0002, amp);
      const decay = Math.max(0.08, duration * lifeRatio);
      g.gain.setValueAtTime(0.0001, time);
      g.gain.linearRampToValueAtTime(peak, time + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, time + decay);
      osc.connect(g);
      g.connect(voice);
      osc.start(time);
      osc.stop(time + decay + 0.08);
    }
    // Gentle attack click for definition.
    const attack = ctx.createOscillator();
    attack.type = 'triangle';
    attack.frequency.setValueAtTime(f * 2.01, time);
    const ag = ctx.createGain();
    ag.gain.setValueAtTime(0.0001, time);
    ag.gain.linearRampToValueAtTime(0.09 * brightness, time + 0.004);
    ag.gain.exponentialRampToValueAtTime(0.0001, time + 0.09);
    attack.connect(ag);
    ag.connect(voice);
    attack.start(time);
    attack.stop(time + 0.12);
  }

  private pad(midi: number, time: number, duration: number, gain: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const f = midiToFreq(midi);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 720;
    filter.Q.value = 0.4;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(gain, time + 0.85);
    env.gain.setValueAtTime(gain, time + Math.max(0.9, duration - 0.3));
    env.gain.linearRampToValueAtTime(0.0001, time + duration + 1.0);

    filter.connect(env);
    this.routeOut(env, 'music', 0.35, 0);

    const shapes: Array<[OscillatorType, number, number]> = [
      ['triangle', -5, 1],
      ['sine', 6, 0.7],
    ];
    for (const [type, detune, level] of shapes) {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = f;
      osc.detune.value = detune;
      const g = ctx.createGain();
      g.gain.value = level;
      osc.connect(g);
      g.connect(filter);
      osc.start(time);
      osc.stop(time + duration + 1.15);
    }
  }

  private noiseTick(time: number, gain: number, highpass = 4800, dur = 0.16, pan = 0, bus: BusName = 'music'): void {
    const ctx = this.ctx;
    if (!ctx || !this.noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = highpass;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(gain, time + 0.006);
    env.gain.exponentialRampToValueAtTime(0.0001, time + dur);
    src.connect(filter);
    filter.connect(env);
    this.routeOut(env, bus, 0.4, pan);
    src.start(time, Math.random() * 1.5, dur + 0.02);
  }

  // ─────────────────────────────────────────────────────────── music ──

  async setMusic(on: boolean): Promise<boolean> {
    const ctx = this.ensure();
    if (!ctx) return false;
    if (on) {
      this.startMusic();
    } else {
      this.stopMusic();
    }
    return this.musicOn;
  }

  private startMusic(): void {
    const ctx = this.ctx;
    if (!ctx || !this.musicBus) return;
    if (this.musicOn) return;
    this.musicOn = true;

    const now = ctx.currentTime;
    this.musicBus.gain.cancelScheduledValues(now);
    this.musicBus.gain.setValueAtTime(Math.max(0.0001, this.musicBus.gain.value), now);
    this.musicBus.gain.linearRampToValueAtTime(this.targetMusicGain, now + 0.8);

    this.loopStep = 0;
    this.nextStepTime = now + 0.14;

    if (this.musicTimer !== null) window.clearInterval(this.musicTimer);
    this.musicTimer = window.setInterval(() => this.scheduleMusic(), 90);
    this.scheduleMusic();
  }

  private stopMusic(): void {
    if (!this.musicOn) return;
    this.musicOn = false;
    if (this.musicTimer !== null) {
      window.clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
    const ctx = this.ctx;
    if (ctx && this.musicBus) {
      const now = ctx.currentTime;
      this.musicBus.gain.cancelScheduledValues(now);
      this.musicBus.gain.setValueAtTime(Math.max(0.0001, this.musicBus.gain.value), now);
      this.musicBus.gain.linearRampToValueAtTime(0.0001, now + 0.45);
    }
  }

  private scheduleMusic(): void {
    const ctx = this.ctx;
    if (!ctx || !this.musicOn) return;

    if (this.nextStepTime < ctx.currentTime - 0.08) {
      // The tab was suspended / throttled — skip ahead instead of bursting old notes.
      this.nextStepTime = ctx.currentTime + 0.08;
    }

    while (this.nextStepTime < ctx.currentTime + 0.32) {
      this.scheduleStep(this.loopStep, this.nextStepTime);
      this.loopStep = (this.loopStep + 1) % TOTAL_STEPS;
      this.nextStepTime += STEP_DURATION;
    }
  }

  private scheduleStep(step: number, time: number): void {
    const bar = Math.floor(step / 8);
    const inBar = step % 8;

    // accompaniment: broken chord in gentle music-box plinks
    if (this.ctx) {
      const chord = BARS[bar];
      const note = chord[inBar];
      this.bell(note, time, {
        gain: 0.026 + (inBar === 0 ? 0.008 : 0),
        bus: 'music',
        duration: 1.1,
        brightness: 0.45,
        pan: inBar % 2 === 0 ? -0.28 : 0.28,
        wet: 0.5,
      });
    }

    // melody
    for (const n of MELODY) {
      if (n.step === step) {
        this.bell(n.midi, time, {
          gain: 0.105 * n.gain,
          bus: 'music',
          duration: Math.max(1.15, n.length * 0.55 + 0.6),
          brightness: 0.9,
          pan: -0.08,
          wet: 0.62,
        });
        // A quiet octave shimmer, slightly late, makes it feel like a music box.
        if (n.length > 1.5) {
          this.bell(n.midi + 12, time + 0.035, {
            gain: 0.028 * n.gain,
            bus: 'music',
            duration: 1.3,
            brightness: 0.6,
            pan: 0.22,
            wet: 0.68,
          });
        }
      }
    }

    // warm pad chord at the start of each bar
    if (inBar === 0) {
      const barDur = STEP_DURATION * 8;
      const chord = PADS[bar];
      for (const midi of chord) {
        this.pad(midi, time, barDur, 0.02);
      }
    }

    // sleigh-bell ticks on the off-beats
    if (inBar % 2 === 1) {
      this.noiseTick(time, 0.011 + Math.random() * 0.006, 5400, 0.13, -0.25);
    } else if (inBar === 4) {
      this.noiseTick(time, 0.009, 4200, 0.12, 0.25);
    }
  }

  // ───────────────────────────────────────────────────────────── sfx ──

  playChime(noteIndex: number): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const note = PENTATONIC[((noteIndex % PENTATONIC.length) + PENTATONIC.length) % PENTATONIC.length];
    // Slight rotation so repeated taps on the same bauble still feel alive.
    const lift = this.chimeCursor % 3 === 2 ? 12 : 0;
    this.chimeCursor++;
    const t = ctx.currentTime + 0.015;
    const pan = (Math.random() - 0.5) * 0.5;
    this.bell(note + lift, t, { gain: 0.14, bus: 'sfx', duration: 2.1, brightness: 1, pan, wet: 0.55 });
    this.bell(note + lift + 12, t + 0.075, {
      gain: 0.035,
      bus: 'sfx',
      duration: 1.2,
      brightness: 0.7,
      pan: -pan,
      wet: 0.65,
    });
    this.noiseTick(t, 0.016, 6200, 0.1, pan, 'sfx');
  }

  playTreePulse(): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const t = ctx.currentTime + 0.01;
    const order = [0, 2, 4, 3, 1, 5, 2, 6];
    const note = PENTATONIC[order[this.pulseCursor % order.length]] - 12;
    this.pulseCursor++;
    this.bell(note, t, { gain: 0.075, bus: 'sfx', duration: 2.0, brightness: 0.7, pan: 0, wet: 0.65 });

    // Soft magical whoosh.
    const src = ctx.createBufferSource();
    if (this.noiseBuffer) src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 1.1;
    filter.frequency.setValueAtTime(700, t);
    filter.frequency.exponentialRampToValueAtTime(3200, t + 0.34);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(0.035, t + 0.06);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 0.55);
    src.connect(filter);
    filter.connect(env);
    this.routeOut(env, 'sfx', 0.5, 0);
    src.start(t, Math.random(), 0.6);
  }

  playWish(): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const t = ctx.currentTime + 0.03;
    const notes = [72, 76, 79, 84, 88];
    notes.forEach((midi, i) => {
      this.bell(midi, t + i * 0.085, {
        gain: 0.1 - i * 0.008,
        bus: 'sfx',
        duration: 2.1,
        brightness: 0.95,
        pan: -0.3 + i * 0.15,
        wet: 0.65,
      });
    });
    this.bell(91, t + 0.52, { gain: 0.035, bus: 'sfx', duration: 1.8, brightness: 0.8, pan: 0.3, wet: 0.7 });
    this.noiseTick(t + 0.36, 0.018, 6000, 0.4, 0, 'sfx');
    this.noiseTick(t + 0.55, 0.014, 7200, 0.35, 0.3, 'sfx');
  }

  playFinale(): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const t = ctx.currentTime + 0.02;
    const run = [67, 72, 76, 79, 84, 88, 91, 96];
    run.forEach((midi, i) => {
      this.bell(midi, t + i * 0.062, {
        gain: 0.085 - Math.min(0.03, i * 0.003),
        bus: 'sfx',
        duration: 1.9,
        brightness: 1,
        pan: -0.35 + i * 0.1,
        wet: 0.62,
      });
    });
    const chord = [72, 76, 79, 84];
    chord.forEach((midi, i) => {
      this.bell(midi, t + 0.52 + i * 0.025, {
        gain: 0.055,
        bus: 'sfx',
        duration: 2.8,
        brightness: 0.8,
        pan: 0.2 - i * 0.13,
        wet: 0.7,
      });
    });
    // sparkle crackles that follow the firework bursts
    for (let i = 0; i < 7; i++) {
      this.noiseTick(t + 0.2 + i * 0.16 + Math.random() * 0.04, 0.02 + Math.random() * 0.016, 4600 + Math.random() * 2600, 0.32, Math.random() * 1.2 - 0.6, 'sfx');
    }
    this.noiseTick(t + 0.7, 0.022, 3600, 0.9, 0, 'sfx');
  }

  dispose(): void {
    if (this.musicTimer !== null) window.clearInterval(this.musicTimer);
    this.musicTimer = null;
    this.musicOn = false;
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
  }
}
