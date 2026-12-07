/**
 * Sound effects generated with the Web Audio API, plus one recorded
 * recordings: src/assets/home.m4a loops on the home page, and
 * src/assets/intro.m4a plays once when a game starts.
 * The AudioContext is created lazily on first use (browsers require a user
 * gesture before audio can play).
 */
import homeUrl from '../assets/home.m4a';
import introUrl from '../assets/intro.m4a';

const MUTE_KEY = 'dagash.muted';

/** Background recording, played once when a game starts. */
let intro: HTMLAudioElement | null = null;

/** Home page background recording (looped while the home page is open). */
let home: HTMLAudioElement | null = null;
/** True while the home page is showing (so unmuting can restart its music). */
let homeWanted = false;
/** Waiting for the first tap/key because the browser blocked autoplay. */
let unlockPending = false;

let ctx: AudioContext | null = null;
let muted = localStorage.getItem(MUTE_KEY) === '1';

export type SoundName = 'deal' | 'flip' | 'chip' | 'win' | 'lose' | 'turn' | 'tick' | 'click' | 'dagash' | 'pop' | 'funny';

function audio(): AudioContext | null {
  if (muted) return null;
  try {
    if (!ctx) ctx = new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function tone(freq: number, start: number, duration: number, type: OscillatorType = 'sine', volume = 0.15, slideTo?: number) {
  const a = audio();
  if (!a) return;
  const t0 = a.currentTime + start;
  const osc = a.createOscillator();
  const gain = a.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + duration);
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(volume, t0 + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  osc.connect(gain).connect(a.destination);
  osc.start(t0);
  osc.stop(t0 + duration + 0.02);
}

function noise(start: number, duration: number, volume = 0.12, highpass = 2000) {
  const a = audio();
  if (!a) return;
  const t0 = a.currentTime + start;
  const buffer = a.createBuffer(1, Math.ceil(a.sampleRate * duration), a.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
  const src = a.createBufferSource();
  src.buffer = buffer;
  const filter = a.createBiquadFilter();
  filter.type = 'highpass';
  filter.frequency.value = highpass;
  const gain = a.createGain();
  gain.gain.value = volume;
  src.connect(filter).connect(gain).connect(a.destination);
  src.start(t0);
}

export function playSound(name: SoundName): void {
  if (muted) return;
  switch (name) {
    case 'deal':
      noise(0, 0.08, 0.15, 3000);
      break;
    case 'flip':
      noise(0, 0.05, 0.12, 1500);
      tone(600, 0.02, 0.08, 'triangle', 0.08, 900);
      break;
    case 'chip':
      tone(2200, 0, 0.05, 'square', 0.04);
      tone(2600, 0.05, 0.05, 'square', 0.04);
      tone(2400, 0.1, 0.06, 'square', 0.03);
      break;
    case 'win':
      [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.09, 0.22, 'triangle', 0.12));
      break;
    case 'lose':
      [392, 330, 262].forEach((f, i) => tone(f, i * 0.12, 0.25, 'sawtooth', 0.05));
      break;
    case 'turn':
      tone(880, 0, 0.12, 'sine', 0.15);
      tone(1320, 0.13, 0.18, 'sine', 0.15);
      break;
    case 'tick':
      tone(1200, 0, 0.03, 'square', 0.04);
      break;
    case 'click':
      tone(700, 0, 0.04, 'triangle', 0.08);
      break;
    case 'dagash':
      tone(180, 0, 0.25, 'sawtooth', 0.12, 90);
      noise(0, 0.15, 0.08, 400);
      break;
    case 'pop':
      tone(500, 0, 0.1, 'sine', 0.12, 1000);
      break;
    case 'funny':
      // Cartoon "wah-wah-wah-waaah" (sad trombone) with a wobble on the last note.
      [[392, 370], [370, 349], [349, 330]].forEach(([from, to], i) => tone(from, i * 0.32, 0.3, 'sawtooth', 0.07, to));
      wobble(330, 0.96, 0.9);
      break;
  }
}

/** A falling note that wobbles up and down (the last "waaah" of the sad trombone). */
function wobble(freq: number, start: number, duration: number) {
  const a = audio();
  if (!a) return;
  const t0 = a.currentTime + start;
  const osc = a.createOscillator();
  const lfo = a.createOscillator();
  const lfoGain = a.createGain();
  const gain = a.createGain();
  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(freq, t0);
  osc.frequency.exponentialRampToValueAtTime(freq * 0.8, t0 + duration);
  lfo.frequency.value = 7;
  lfoGain.gain.value = 12;
  lfo.connect(lfoGain).connect(osc.frequency);
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(0.08, t0 + 0.03);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  osc.connect(gain).connect(a.destination);
  osc.start(t0);
  lfo.start(t0);
  osc.stop(t0 + duration + 0.05);
  lfo.stop(t0 + duration + 0.05);
}

/** Play the background recording once (not looped). Does nothing when muted. */
export function playIntroOnce(): void {
  if (muted) return;
  stopIntro();
  intro = new Audio(introUrl);
  intro.volume = 0.6;
  // Browsers may block audio before the first tap; then it simply stays silent.
  void intro.play().catch(() => undefined);
}

export function stopIntro(): void {
  if (!intro) return;
  intro.pause();
  intro = null;
}

/** Start the home page music (loops). If the browser blocks autoplay, it starts on the first tap or key press. */
export function startHomeMusic(): void {
  homeWanted = true;
  if (muted) return;
  if (!home) {
    home = new Audio(homeUrl);
    home.loop = true;
    home.volume = 0.5;
  }
  home.play().catch(() => {
    if (unlockPending) return;
    unlockPending = true;
    const unlock = () => {
      unlockPending = false;
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      if (homeWanted && !muted) void home?.play().catch(() => undefined);
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
  });
}

/** Stop the home page music (leaving the home page). */
export function stopHomeMusic(): void {
  homeWanted = false;
  if (!home) return;
  home.pause();
  home.currentTime = 0;
}

export function isMuted(): boolean {
  return muted;
}

export function setMuted(value: boolean): void {
  muted = value;
  if (value) {
    stopIntro();
    home?.pause();
  } else if (homeWanted) {
    startHomeMusic();
  }
  localStorage.setItem(MUTE_KEY, value ? '1' : '0');
}
