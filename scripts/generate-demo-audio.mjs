// Genera public/audio/background-demo.wav: loop instrumental de 8 s (4 compases
// a 120 BPM) con vibra post-punk oscura para la música de fondo de la web.
// La demo cubre el hueco hasta añadir public/audio/toska.mp3. Todas las
// frecuencias se redondean a múltiplos de 1/8 Hz para que el bucle no tenga
// costura. Uso: node scripts/generate-demo-audio.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SR = 16000;
const LOOP = 8; // segundos del bucle
const N = SR * LOOP;
const BAR = 2; // compás 4/4 a 120 BPM
const EIGHTH = 0.25;

const NOTES = {
  C2: 36, D2: 38, E2: 40, G2: 43, A2: 45, B2: 47,
  'D#3': 51, E3: 52, 'F#3': 54, G3: 55, A3: 57, B3: 59,
  C4: 60, 'D#4': 63, E4: 64, 'F#4': 66, G4: 67, A4: 69, B4: 71, C5: 72
};

const freq = (midi) => {
  const f = 440 * 2 ** ((midi - 69) / 12);
  return Math.round(f * LOOP) / LOOP;
};

let seed = 20261209;
const rand = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;

const dry = new Float64Array(N);
const wet = new Float64Array(N);
const add = (buf, i, v) => { buf[i % N] += v; };

function tone({ at, dur, note, wave = 'saw', gain = 0.15, attack = 0.01, release = 0.08, detune = 0, send = 0 }) {
  const start = Math.round(at * SR);
  const count = Math.round(dur * SR);
  const f1 = freq(note);
  const f2 = detune ? Math.round(f1 * (1 + detune) * LOOP) / LOOP : 0;
  const waveSample = (ph) => {
    if (wave === 'sine') return Math.sin(ph);
    if (wave === 'square') { let s = 0; for (let k = 1; k <= 7; k += 2) s += Math.sin(k * ph) / k; return s * 0.8; }
    if (wave === 'tri') { let s = 0; let sign = 1; for (let k = 1; k <= 5; k += 2, sign = -sign) s += sign * Math.sin(k * ph) / (k * k); return s * 1.25; }
    let s = 0; for (let k = 1; k <= 8; k++) s += Math.sin(k * ph) / k; return s * 0.55;
  };
  for (let i = 0; i < count; i++) {
    const t = i / SR;
    let env = 1;
    if (t < attack) env = t / attack;
    const left = dur - t;
    if (left < release) env = Math.min(env, Math.max(0, left / release));
    let v = waveSample(2 * Math.PI * f1 * t);
    if (f2) v = (v + waveSample(2 * Math.PI * f2 * t)) * 0.5;
    v *= env * gain;
    add(dry, start + i, v);
    if (send) add(wet, start + i, v * send);
  }
}

function kick(at, gain = 0.55) {
  const start = Math.round(at * SR);
  const count = Math.round(0.2 * SR);
  let ph = 0;
  for (let i = 0; i < count; i++) {
    const t = i / SR;
    const f = 45 + 75 * Math.exp(-14 * t);
    ph += (2 * Math.PI * f) / SR;
    add(dry, start + i, Math.sin(ph) * Math.exp(-15 * t) * gain);
  }
}

function snare(at, gain = 0.3) {
  const start = Math.round(at * SR);
  const count = Math.round(0.18 * SR);
  let ph = 0;
  for (let i = 0; i < count; i++) {
    const t = i / SR;
    ph += (2 * Math.PI * 190) / SR;
    const v = ((rand() * 2 - 1) * 0.75 + Math.sin(ph) * 0.25) * Math.exp(-20 * t) * gain;
    add(dry, start + i, v);
    add(wet, start + i, v * 0.5);
  }
}

function hat(at, gain = 0.1) {
  const start = Math.round(at * SR);
  const count = Math.round(0.035 * SR);
  let prev = 0;
  for (let i = 0; i < count; i++) {
    const n = rand() * 2 - 1;
    const hp = n - prev;
    prev = n;
    const v = hp * Math.exp(-70 * i / SR) * gain;
    add(dry, start + i, v);
    add(wet, start + i, v * 0.35);
  }
}

// Progresión menor oscura: Em – C – Am – B.
const CHORDS = [
  { bass: 'E2', triad: ['E3', 'G3', 'B3'], arp: ['E4', 'G4', 'B4', 'G4'] },
  { bass: 'C2', triad: ['E3', 'G3', 'C4'], arp: ['E4', 'G4', 'C5', 'G4'] },
  { bass: 'A2', triad: ['E3', 'A3', 'C4'], arp: ['E4', 'A4', 'C5', 'A4'] },
  { bass: 'B2', triad: ['D#3', 'F#3', 'B3'], arp: ['D#4', 'F#4', 'B4', 'F#4'] }
];
const BASS_STEPS = [0, 0, 12, 0, 0, 0, 12, 0];

for (let bar = 0; bar < 4; bar++) {
  const t0 = bar * BAR;
  const chord = CHORDS[bar];
  // Bajo en corcheas con salto de octava, al estilo post-punk.
  for (let i = 0; i < 8; i++) {
    tone({ at: t0 + i * EIGHTH, dur: 0.22, note: NOTES[chord.bass] + BASS_STEPS[i], wave: 'square', gain: 0.17, attack: 0.004, release: 0.06 });
  }
  // Pad de sierras desafinadas.
  for (const name of chord.triad) {
    tone({ at: t0, dur: 1.85, note: NOTES[name], wave: 'saw', gain: 0.05, attack: 0.32, release: 0.45, detune: 0.005 });
  }
  // Arpegio suave a través del delay.
  for (let i = 0; i < 8; i++) {
    tone({ at: t0 + i * EIGHTH, dur: 0.24, note: NOTES[chord.arp[i % 4]], wave: 'tri', gain: 0.11, attack: 0.003, release: 0.14, send: 0.6 });
  }
  // Batería: bombo en 1 y 3, caja en 2 y 4, hi-hat en corcheas.
  kick(t0);
  kick(t0 + 1);
  snare(t0 + 0.5);
  snare(t0 + 1.5);
  for (let i = 0; i < 8; i++) hat(t0 + i * EIGHTH, i % 2 ? 0.06 : 0.1);
}

// Delay circular (corchea con puntillo) sin costura al dar la vuelta al bucle.
const out = Float64Array.from(dry);
const offset = Math.round(0.375 * SR);
const feedback = 0.34;
let tap = wet;
for (let k = 0; k < 5; k++) {
  for (let i = 0; i < N; i++) out[i] += tap[i] * 0.5;
  const shifted = new Float64Array(N);
  for (let i = 0; i < N; i++) shifted[(i + offset) % N] = tap[i] * feedback;
  tap = shifted;
}

// Saturación suave y normalización.
let peak = 0;
for (let i = 0; i < N; i++) {
  out[i] = Math.tanh(out[i] * 1.4) / 1.4;
  peak = Math.max(peak, Math.abs(out[i]));
}
const scale = peak > 0 ? 0.72 / peak : 1;
const pcm = new Int16Array(N);
for (let i = 0; i < N; i++) pcm[i] = Math.round(Math.max(-1, Math.min(1, out[i] * scale)) * 32767);

// Contenedor WAV PCM 16 bits mono.
const wav = Buffer.alloc(44 + pcm.length * 2);
wav.write('RIFF', 0);
wav.writeUInt32LE(36 + pcm.length * 2, 4);
wav.write('WAVE', 8);
wav.write('fmt ', 12);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(SR, 24);
wav.writeUInt32LE(SR * 2, 28);
wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34);
wav.write('data', 36);
wav.writeUInt32LE(pcm.length * 2, 40);
for (let i = 0; i < pcm.length; i++) wav.writeInt16LE(pcm[i], 44 + i * 2);

const outPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'audio', 'background-demo.wav');
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, wav);
console.log(`Demo generada: ${outPath} (${Math.round(wav.length / 1024)} KiB, ${LOOP} s)`);
