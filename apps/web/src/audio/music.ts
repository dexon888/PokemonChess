import { audioSettings, onAudioSettingsChange } from "./settings";
import { loadLocalAudio, onAudioUnlocked, sharedAudio } from "./sfx";

/**
 * King-threat music (R16, PRD 7.2): an urgent loop while your king can be captured. Purely an
 * audio cue: the board never restricts moves because of it.
 *
 * A local `public/sfx/king-threat.(mp3|ogg|wav)` (D9) loops if present; otherwise a synthesized
 * tension loop plays. It runs only while a threat is reported, music is on, the volume is above
 * zero and audio has been unlocked by a first tap or key press, and it fades in and out.
 */

const LOCAL_FILE = "king-threat";
const FADE_IN_S = 0.4;
const FADE_OUT_S = 0.6;
/** The synthesized loop's level relative to the master volume: it plays continuously. */
const LEVEL = 0.5;

let wanted = false;
let local: AudioBuffer | null = null;
let player: { stop: () => void } | null = null;

/** Turn the threat cue on or off. Call it whenever the threat changes; repeats are harmless. */
export function setThreatMusic(threatened: boolean) {
  wanted = threatened;
  apply();
}

/** Whether the cue is sounding right now (for tests and debugging). */
export function threatMusicPlaying(): boolean {
  return player !== null;
}

function apply() {
  const audio = sharedAudio();
  const s = audioSettings();
  if (audio) audio.master.gain.value = s.volume;
  const should = wanted && s.music && s.volume > 0 && audio !== null;
  if (should && !player && audio) player = start(audio.ctx, audio.master);
  else if (!should && player) {
    player.stop();
    player = null;
  }
}

onAudioUnlocked(() => {
  const audio = sharedAudio();
  if (!audio) return;
  void loadLocalAudio(audio.ctx, LOCAL_FILE).then((buffer) => {
    local = buffer;
  });
  apply();
});
onAudioSettingsChange(apply);

function start(ctx: AudioContext, out: AudioNode): { stop: () => void } {
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, ctx.currentTime);
  gain.gain.linearRampToValueAtTime(local ? 1 : LEVEL, ctx.currentTime + FADE_IN_S);
  gain.connect(out);

  const fadeOutAndClose = (after: () => void) => {
    const now = ctx.currentTime;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(gain.gain.value, now);
    gain.gain.linearRampToValueAtTime(0, now + FADE_OUT_S);
    window.setTimeout(
      () => {
        after();
        gain.disconnect();
      },
      FADE_OUT_S * 1000 + 50,
    );
  };

  if (local) {
    const src = ctx.createBufferSource();
    src.buffer = local;
    src.loop = true;
    src.connect(gain);
    src.start();
    return { stop: () => fadeOutAndClose(() => src.stop()) };
  }

  // Synthesized loop, scheduled a little ahead so timers never cause gaps.
  const step = 60 / 150 / 2; // eighth notes at 150 bpm
  let next = ctx.currentTime + 0.05;
  let i = 0;
  const timer = window.setInterval(() => {
    while (next < ctx.currentTime + 0.25) {
      beat(ctx, gain, i, next);
      next += step;
      i += 1;
    }
  }, 50);
  return { stop: () => fadeOutAndClose(() => window.clearInterval(timer)) };
}

/** One eighth note of the loop: a driving bass a semitone apart, and a high two-note alarm. */
function beat(ctx: AudioContext, out: AudioNode, i: number, t: number) {
  const bar = i % 16;
  // Bass: E2 E2 E2 F2, repeated: restless, never resolving.
  note(ctx, out, t, bar % 4 === 3 ? 87.31 : 82.41, "triangle", 0.16, 0.5);
  // Alarm: B4 then C5 on alternate quarter notes.
  if (bar % 2 === 0) note(ctx, out, t, bar % 4 === 0 ? 493.88 : 523.25, "square", 0.09, 0.07);
  // Accent at the top of every bar.
  if (bar === 0 || bar === 8) note(ctx, out, t, 164.81, "sawtooth", 0.12, 0.12);
}

function note(
  ctx: AudioContext,
  out: AudioNode,
  t: number,
  freq: number,
  type: OscillatorType,
  dur: number,
  level: number,
) {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(level, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(out);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}
