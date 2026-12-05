import type { Pattern, VoiceId } from "./audio/types";
import { VOICE_IDS } from "./audio/types";

export const STEP_COUNT = 16;

export interface VoiceDefinition {
  id: VoiceId;
  label: string;
  /** RT-223 pad number ("0"…"9"); also the keyboard key for the pad. */
  padNumber: string;
}

/**
 * Voices in sequencer-row (musical grouping) order. `padNumber`
 * follows the hardware's pad layout, which interleaves two rows:
 * top row (from BANK): 1 Tom 1, 3 Tom 2, 5 Tom 3, 7 Crash, 9 Ride;
 * bottom row: 0 Kick, 2 Snare, 4 Closed Hat, 6 Open Hat, 8 Extra 1.
 */
export const VOICES: VoiceDefinition[] = [
  { id: "kick", label: "Kick", padNumber: "0" },
  { id: "snare", label: "Snare", padNumber: "2" },
  { id: "closedHat", label: "Closed Hat", padNumber: "4" },
  { id: "openHat", label: "Open Hat", padNumber: "6" },
  { id: "tom1", label: "Tom 1", padNumber: "1" },
  { id: "tom2", label: "Tom 2", padNumber: "3" },
  { id: "tom3", label: "Tom 3", padNumber: "5" },
  { id: "crash", label: "Crash", padNumber: "7" },
  { id: "ride", label: "Ride", padNumber: "9" },
  { id: "extra1", label: "Extra 1", padNumber: "8" },
];

export const VOICE_BY_ID: Record<VoiceId, VoiceDefinition> = Object.fromEntries(
  VOICES.map((voice) => [voice.id, voice]),
) as Record<VoiceId, VoiceDefinition>;

export function emptyPattern(): Pattern {
  return Object.fromEntries(
    VOICE_IDS.map((voiceId) => [voiceId, Array(STEP_COUNT).fill(false) as boolean[]]),
  ) as Pattern;
}

export function clonePattern(pattern: Pattern): Pattern {
  return Object.fromEntries(
    VOICE_IDS.map((voiceId) => [voiceId, [...pattern[voiceId]]]),
  ) as Pattern;
}

function patternFromStrings(rows: Record<VoiceId, string>): Pattern {
  const pattern = emptyPattern();
  for (const voiceId of VOICE_IDS) {
    const row = rows[voiceId];
    if (row.length !== STEP_COUNT) {
      throw new Error(
        `Pattern row "${voiceId}" must be ${STEP_COUNT} steps, got ${row.length}: ${row}`,
      );
    }
    pattern[voiceId] = [...row].map((char) => char === "x");
  }
  return pattern;
}

export interface Preset {
  id: string;
  name: string;
  bpm: number;
  pattern: Pattern;
}

/**
 * Starter patterns for the scaffold. These are original, generic
 * groove sketches — not transcriptions of RT-223 factory patterns.
 * The category names echo the KIT/PROG ranges printed on the
 * hardware (00-04 Rock, 16-22 Funk, 33-37 Dance Groove); factory
 * patterns can be added later from the manual / sample pack.
 */
export const PRESETS: Preset[] = [
  {
    id: "rock",
    name: "Rock starter",
    bpm: 112,
    pattern: patternFromStrings({
      kick: "x.......x..x....",
      tom1: "................",
      snare: "....x.......x...",
      tom2: "................",
      closedHat: "x.x.x.x.x.x.x.x.",
      tom3: "................",
      openHat: "................",
      crash: "x...............",
      extra1: "................",
      ride: "................",
    }),
  },
  {
    id: "funk",
    name: "Funk starter",
    bpm: 98,
    pattern: patternFromStrings({
      kick: "x..x..x.x..x....",
      tom1: "................",
      snare: "....x...x.......",
      tom2: "................",
      closedHat: "x.x.x.x.x.x.x.x.",
      tom3: "................",
      openHat: "..............x.",
      crash: "x...............",
      extra1: "..x...x...x.....",
      ride: "................",
    }),
  },
  {
    id: "electro",
    name: "Electro starter",
    bpm: 126,
    pattern: patternFromStrings({
      kick: "x...x...x...x...",
      tom1: "................",
      snare: "....x.......x...",
      tom2: "................",
      closedHat: "x.x.x.x.x.x.x.x.",
      tom3: "........x.......",
      openHat: "..............xx",
      crash: "x...............",
      extra1: "..x...x...x...x.",
      ride: "................",
    }),
  },
];

/**
 * A musical randomize: snare anchors beats 2 & 4, the kick is kept
 * sparse, hats run on 8ths with some ghost hits, toms fill the last
 * beat. Pure and injectable (pass a seeded `random` in tests).
 */
export function randomPattern(random: () => number = Math.random): Pattern {
  const pattern = emptyPattern();
  const hit = (voiceId: VoiceId, step: number, probability: number) => {
    if (random() < probability) pattern[voiceId][step] = true;
  };

  for (let step = 0; step < STEP_COUNT; step += 1) {
    const isBeat = step % 4 === 0;
    const isSnareAnchor = step === 4 || step === 12;
    const isEighth = step % 2 === 0;

    hit("kick", step, step === 0 ? 0.95 : isBeat ? 0.4 : 0.18);
    if (isSnareAnchor) pattern.snare[step] = true;
    else hit("snare", step, 0.06);
    hit("closedHat", step, isBeat ? 0.9 : isEighth ? 0.55 : 0.18);
    hit("openHat", step, step === 14 ? 0.5 : 0.04);
    hit("tom1", step, step >= 12 ? 0.14 : 0.02);
    hit("tom2", step, step >= 12 ? 0.16 : 0.03);
    hit("tom3", step, step >= 12 ? 0.16 : 0.03);
    hit("ride", step, isBeat ? 0.18 : 0.03);
    hit("extra1", step, isEighth ? 0.22 : 0.05);
  }
  pattern.crash[0] = true;
  return pattern;
}
