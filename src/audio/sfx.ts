import type { BeastKind } from '../beasts/beastshapes';
import { CRIES, type Cry } from './cries';
import { RATE, TAKES } from './sounds';
import { clamp } from '../core/maths';
import { VOICE_RATE, type CryName } from './voices';

const SOUNDS = { ...TAKES, ...CRIES };
type SoundName = keyof typeof SOUNDS;

/** Where a sound comes from: -1 left to 1 right, and metres away. */
export interface Place { pan: number; far: number }
interface Blow {
  /** What struck: a blade's edge, point or flat, a steel head, or a wooden shaft. */
  by: 'cut' | 'thrust' | 'flat' | 'steel' | 'wood';
  /** What it landed on. */
  on: 'body' | 'padding' | 'mail' | 'plate' | 'helm';
  head: boolean;
  /** It got through to the body. */
  through: boolean;
  /** Something came off. */
  off: boolean;
  /** 0 to 1. */
  power: number;
}

/** All sounds are synthesised with WebAudio: no audio files to ship. */
export class Sfx {
  private readonly takes = new Map<SoundName, { list: AudioBuffer[]; last: number }>();
  /** Blows go past the crowd's compressor, so a hit neither pumps the crowd nor is squashed by it. */
  private hits!: GainNode;

  private readonly cries = new Map<CryName, { list: AudioBuffer[]; last: number }>();

  /** Work out every take of every sound, a few at a time. */
  async prepare(breathe: () => Promise<void>) {
    this.gatherCrowd();
    for (const name of Object.keys(TAKES) as SoundName[]) {
      this.take(name);
      await breathe();
    }
  }

  /** An animal's voice takes a moment to work out: do it while nobody is waiting. */
  async prepareVoice(kind: BeastKind) {
    for (const name of Object.keys(CRIES) as SoundName[]) if (name.startsWith(kind)) {
      this.take(name);
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  /** The crowd's voices arrive one by one from a worker; until then there is only the noise of them. */
  private gatherCrowd() {
    const worker = new Worker(new URL('./voices.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }: MessageEvent<{ name: CryName; takes: Float32Array<ArrayBuffer>[][] }>) => {
      const list = data.takes.map((take) => {
        const b = new AudioBuffer({ length: take[0].length, sampleRate: VOICE_RATE, numberOfChannels: 2 });
        take.forEach((ch, c) => b.copyToChannel(ch, c));
        return b;
      });
      this.cries.set(data.name, { list, last: -1 });
      this.startMurmur();
    };
  }

  private take(name: SoundName) {
    let t = this.takes.get(name);
    if (!t) {
      const [build, count] = SOUNDS[name];
      const list = Array.from({ length: count }, () => {
        const wave = build(), b = new AudioBuffer({ length: wave.length, sampleRate: RATE });
        b.getChannelData(0).set(wave);
        return b;
      });
      this.takes.set(name, (t = { list, last: -1 }));
    }
    // Never the same take twice running.
    t.last = (t.last + 1 + Math.floor(Math.random() * Math.max(1, t.list.length - 1))) % t.list.length;
    return t.list[t.last];
  }

  /** `power` (0 to 1) makes it louder and brighter; `rate` shifts its pitch. */
  private play(name: SoundName, place: Place, gain: number, power = 1, rate = 1, delay = 0) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const src = ctx.createBufferSource(), tone = ctx.createBiquadFilter(), g = ctx.createGain(), pan = ctx.createStereoPanner();
    const near = 1 / (1 + Math.max(0, place.far - 2.5) * 0.16);
    src.buffer = this.take(name);
    src.playbackRate.value = rate * (0.94 + Math.random() * 0.12);
    tone.type = 'lowpass';
    tone.Q.value = 0.3;
    tone.frequency.value = (2600 + 15000 * power) * (0.45 + 0.55 * near);
    g.gain.value = gain * near;
    pan.pan.value = clamp(place.pan, -1, 1) * 0.6;
    src.connect(tone).connect(g).connect(pan).connect(this.hits);
    src.start(ctx.currentTime + delay);
    return { src, g };
  }

  /** A weapon landing on somebody: what it is made of, what they wear there, and whether it got through. */
  blow(b: Blow, at: Place) {
    const p = clamp(b.power, 0.08, 1), loud = 0.3 + 0.7 * Math.sqrt(p);
    if (b.on === 'plate' || b.on === 'helm') {
      this.play(b.on, at, 0.85 * loud, p, b.by === 'steel' ? 0.86 : b.by === 'wood' ? 1.06 : 1);
      if (b.by !== 'wood' && b.by !== 'steel') this.play(b.through ? 'scrape' : 'clash', at, (b.through ? 0.35 : 0.5) * loud, p * 0.8, 1.1); // the blade rings too
      if (b.by === 'steel') this.play('padded', at, 0.6 * loud, p);
    } else if (b.on === 'mail') this.play('mail', at, 0.85 * loud, p);
    else if (b.on === 'padding' && !(b.through && b.by !== 'steel')) this.play('padded', at, 0.8 * loud, p);
    if (b.by === 'wood') this.play('wood', at, 0.55 * loud, p, b.head ? 1.15 : 1);

    if ((b.through || b.off) && b.by === 'cut') {
      this.play(p > 0.45 || b.off ? 'gash' : 'slice', at, 0.95 * loud, 0.4 + 0.6 * p);
      if (b.on === 'padding') this.play('padded', at, 0.35 * loud, p);
    } else if (b.through && b.by === 'thrust') this.play('stab', at, 0.95 * loud, 0.4 + 0.6 * p);
    else if (b.by === 'flat' && b.on === 'body') this.play('slap', at, 0.8 * loud, p);
    else if (b.on === 'body') this.play('thud', at, 0.95 * loud, p, b.head ? 1.25 : 1);
    if (b.off || (p > 0.55 && (b.by === 'steel' || b.head) && b.on !== 'plate' && b.on !== 'helm')) this.play('crack', at, b.off ? 0.8 : 0.5, 1, 1, 0.012);
  }

  private throat: { g: GainNode; until: number; big: boolean } | null = null;
  /** An animal's voice. It has one throat: a new cry cuts off the last, but nothing small interrupts a roar. */
  cry(kind: BeastKind, cry: Cry, power: number, at: Place) {
    const now = this.ctx?.currentTime ?? 0, busy = !!this.throat && now < this.throat.until;
    const big = cry === 'roar' || cry === 'lunge', cutsIn = big || cry === 'yelp' || cry === 'dying';
    if (busy && (cry === 'breath' || (this.throat!.big && !cutsIn && this.throat!.until - now > 0.35))) return;
    if (busy) this.throat!.g.gain.setTargetAtTime(0, now, 0.03);
    // A roar carries: it is hardly fainter across the ring.
    const made = this.play(`${kind}-${cry}`, big ? { ...at, far: at.far * 0.4 } : at, (0.55 + 0.55 * power) * (big ? 1.45 : 1), 0.5 + 0.5 * power);
    this.throat = made ? { g: made.g, until: now + made.src.buffer!.duration, big } : null;
  }

  /** Two weapons meeting. */
  clash(a: 'steel' | 'wood', b: 'steel' | 'wood', power: number, at: Place) {
    const p = clamp(power, 0.05, 1), loud = 0.25 + 0.75 * Math.sqrt(p), woods = +(a === 'wood') + +(b === 'wood');
    if (woods) this.play('wood', at, 0.85 * loud, p, woods === 2 ? 0.92 : 1);
    if (woods < 2) this.play('clash', at, (woods ? 0.35 : 1.2) * loud, woods ? p * 0.5 : p, woods ? 0.9 : 1);
  }

  /** Weapons sliding along one another. */
  scrape(power: number, at: Place) {
    this.play('scrape', at, 0.12 + 0.25 * power, 0.5 + 0.5 * power);
  }

  /** A body coming down, with whatever it wears. */
  fall(armour: number, at: Place) {
    this.play('padded', at, 0.85, 0.5, 0.8);
    if (armour === 3) {
      this.play('plate', at, 0.5, 0.45, 0.85, 0.02);
      this.play('plate', at, 0.22, 0.6, 1.2, 0.13);
    } else if (armour === 2) this.play('mail', at, 0.45, 0.6, 0.95, 0.015);
  }

  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  private whooshGain: GainNode | null = null;
  private whooshFilter: BiquadFilterNode | null = null;
  private crowdGain: GainNode | null = null;
  private crowdWall: BiquadFilterNode | null = null;
  private murmur: GainNode | null = null;

  /** Must be called from a user gesture before anything is audible. */
  ensure() {
    if (!this.ctx) {
      const ctx = new AudioContext();
      this.ctx = ctx;
      const comp = ctx.createDynamicsCompressor();
      comp.connect(ctx.destination);
      this.master = ctx.createGain();
      this.master.gain.value = 0.55;
      this.master.connect(comp);
      const limit = ctx.createDynamicsCompressor(), air = ctx.createConvolver(), wet = ctx.createGain();
      limit.threshold.value = -7;
      limit.knee.value = 5;
      limit.ratio.value = 9;
      limit.attack.value = 0.001;
      limit.release.value = 0.09;
      this.hits = ctx.createGain();
      this.hits.gain.value = 0.75;
      this.hits.connect(limit).connect(ctx.destination);
      // The yard answers faintly: palisade first, then the houses.
      const echo = ctx.createBuffer(2, Math.floor(ctx.sampleRate * 0.7), ctx.sampleRate);
      for (let c = 0; c < 2; c++) {
        const d = echo.getChannelData(c);
        for (let i = 0, low = 0; i < d.length; i++) {
          const s = i / ctx.sampleRate;
          low += ((Math.random() * 2 - 1) * (s < 0.018 ? 0 : Math.exp(-s * 8)) - low) * (0.5 - 0.4 * Math.min(1, s / 0.5));
          d[i] = low;
        }
      }
      air.buffer = echo;
      wet.gain.value = 0.22;
      this.hits.connect(air).connect(wet).connect(limit);
      const len = ctx.sampleRate * 2;
      this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      this.whooshFilter = ctx.createBiquadFilter();
      this.whooshFilter.type = 'bandpass';
      this.whooshFilter.Q.value = 1.4;
      this.whooshGain = ctx.createGain();
      this.whooshGain.gain.value = 0;
      src.connect(this.whooshFilter).connect(this.whooshGain).connect(this.master);
      src.start();

      // A crowd: noise shaped like many open mouths, each band swelling at its own pace.
      this.crowdGain = ctx.createGain();
      this.crowdGain.gain.value = 0;
      this.crowdWall = ctx.createBiquadFilter();
      this.crowdWall.type = 'lowpass';
      this.crowdWall.frequency.value = 400;
      this.crowdGain.connect(this.crowdWall).connect(this.master);
      this.startMurmur();
      for (const [freq, q, level, pace] of [[260, 2.5, 0.9, 0.37], [540, 3, 1, 0.61], [820, 4, 0.6, 0.83], [1250, 4, 0.35, 1.3], [2600, 2, 0.1, 0.5]]) {
        const s = ctx.createBufferSource(), band = ctx.createBiquadFilter(), g = ctx.createGain(), swell = ctx.createOscillator(), depth = ctx.createGain();
        s.buffer = this.noise;
        s.loop = true;
        s.playbackRate.value = 0.7 + Math.random() * 0.5;
        band.type = 'bandpass';
        band.frequency.value = freq;
        band.Q.value = q;
        g.gain.value = level;
        swell.frequency.value = pace;
        depth.gain.value = level * 0.4;
        swell.connect(depth).connect(g.gain);
        s.connect(band).connect(g).connect(this.crowdGain);
        s.start(0, Math.random());
        swell.start();
      }
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  private env(g: GainNode, t: number, peak: number, decay: number) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
  }

  private burst(t: number, dur: number, freq: number, type: BiquadFilterType, gain: number, q = 0.8) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    this.env(g, t, gain, dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random() * 1.5);
    src.stop(t + dur + 0.05);
  }

  private tone(t: number, f0: number, f1: number, dur: number, gain: number, type: OscillatorType = 'sine') {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = ctx.createGain();
    this.env(g, t, gain, dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  thud(intensity: number) {
    if (!this.ctx) return;
    const i = clamp(intensity, 0.05, 1);
    const t = this.ctx.currentTime;
    this.tone(t, 95, 42, 0.25, 0.75 * i);
    this.burst(t, 0.09, 500, 'lowpass', 0.5 * i);
  }

  /** The crowd's noise: how worked up they are, and how much of a wall (0 to 1) is between you and them. */
  crowd(energy: number, walled: number) {
    if (!this.ctx || !this.crowdGain || !this.crowdWall) return;
    const t = this.ctx.currentTime;
    // At rest it is talk; worked up, it runs together into a roar.
    const e = Math.min(1.3, energy);
    this.crowdGain.gain.setTargetAtTime((0.02 + 0.15 * e * e) * (1 - 0.35 * walled), t, 0.3);
    this.murmur?.gain.setTargetAtTime((0.2 + 0.12 * Math.min(1, e)) * (1 - 0.35 * walled), t, 0.4);
    this.crowdWall.frequency.setTargetAtTime(5200 - 4850 * walled, t, 0.2);
  }

  hush() {
    if (!this.ctx) return;
    for (const g of [this.crowdGain, this.murmur]) g?.gain.setTargetAtTime(0, this.ctx.currentTime, 0.1);
  }

  private startMurmur() {
    const ctx = this.ctx, talk = this.cries.get('murmur');
    if (!ctx || !talk || this.murmur || !this.crowdWall) return;
    const s = ctx.createBufferSource();
    this.murmur = ctx.createGain();
    this.murmur.gain.value = 0;
    s.buffer = talk.list[0];
    s.loop = true;
    s.connect(this.murmur).connect(this.crowdWall);
    s.start();
  }

  /** Many of the crowd crying out at once. */
  voice(name: CryName, power: number) {
    const ctx = this.ctx, c = this.cries.get(name);
    if (!ctx || !c || !this.crowdWall || ctx.state !== 'running') return;
    c.last = (c.last + 1 + Math.floor(Math.random() * Math.max(0, c.list.length - 1))) % c.list.length;
    const s = ctx.createBufferSource(), g = ctx.createGain(), soft = ctx.createBiquadFilter(), p = clamp(power, 0, 1);
    s.buffer = c.list[c.last];
    s.playbackRate.value = 0.95 + Math.random() * 0.1;
    // Louder is also brighter.
    soft.type = 'lowpass';
    soft.frequency.value = 1500 + 3500 * p;
    g.gain.value = 0.08 + 0.24 * p;
    s.connect(soft).connect(g).connect(this.crowdWall);
    s.start(ctx.currentTime + (name === 'beat' ? 0 : 0.12));
  }

  /** A foot coming down in boots and harness. */
  step(force: number) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.burst(t, 0.1, 170 + Math.random() * 60, 'lowpass', 0.5 * force);
    this.burst(t + 0.02, 0.05, 4200, 'bandpass', 0.035 * force, 3);
  }

  /** A heavy gate hauled up: ratchet, chain and groaning wood. */
  winch(seconds: number) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    for (let s = 0; s < seconds; s += 0.115 + Math.random() * 0.02) {
      this.burst(t + s, 0.035, 1700 + Math.random() * 900, 'bandpass', 0.16, 5);
      this.burst(t + s + 0.02, 0.05, 330, 'bandpass', 0.22, 3);
      if (Math.random() < 0.35) this.tone(t + s, 70 + Math.random() * 26, 58 + Math.random() * 40, 0.24, 0.05, 'sawtooth');
    }
  }

  /** One long, rough note on a war horn. */
  horn() {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime, out = ctx.createGain(), mouth = ctx.createBiquadFilter();
    mouth.type = 'lowpass';
    mouth.Q.value = 1.5;
    mouth.frequency.setValueAtTime(180, t);
    mouth.frequency.linearRampToValueAtTime(720, t + 0.5);
    mouth.frequency.linearRampToValueAtTime(260, t + 2.3);
    out.gain.setValueAtTime(0.0001, t);
    out.gain.linearRampToValueAtTime(0.13, t + 0.35);
    out.gain.setValueAtTime(0.13, t + 1.5);
    out.gain.exponentialRampToValueAtTime(0.0001, t + 2.5);
    mouth.connect(out).connect(this.master);
    for (const [f, d] of [[98, 0], [98, 9], [147, -6]]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(f * 0.94, t);
      o.frequency.linearRampToValueAtTime(f, t + 0.3);
      o.detune.value = d;
      o.connect(mouth);
      o.start(t);
      o.stop(t + 2.6);
    }
  }

  /** Continuous air noise from the player's blade speed. */
  whoosh(speed: number) {
    if (!this.ctx || !this.whooshGain || !this.whooshFilter) return;
    const t = this.ctx.currentTime;
    const v = clamp((speed - 5) / 16, 0, 1);
    this.whooshGain.gain.setTargetAtTime(v * v * 0.32, t, 0.04);
    this.whooshFilter.frequency.setTargetAtTime(300 + speed * 70, t, 0.05);
  }
}
