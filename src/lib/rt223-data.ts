/**
 * RT-223 factory data, transcribed from the official operation
 * manual appendix (Drum Kit List p.77, Bass Program List p.78,
 * Product Specifications).
 *
 * Spec summary: 213 drum sounds, 12 bass sounds/programs, 127 drum
 * kits (70 preprogrammed + user kits 70–126), 511 rhythm patterns,
 * 100 songs, 18-voice polyphony, 13 velocity-sensitive pads
 * (x3 banks), tempo 40–250 BPM, 96 PPQN.
 *
 * Current app coverage is a small subset of this: synthesized
 * approximations plus the RT-234 Kit A/B proxy samples (~17 unique
 * core sounds). The full 213-sound set is the long-term gap.
 */

export const RT223_SPEC = {
  drumSounds: 213,
  bassSounds: 12,
  presetKits: 70,
  totalKits: 127,
  rhythmPatterns: 511,
  songs: 100,
  polyphony: 18,
  pads: 13,
  padBanks: 3,
  tempoMin: 40,
  tempoMax: 250,
} as const;

export interface KitCategory {
  name: string;
  kits: string[];
}

/** The 70 preprogrammed kits (numbers 00–69), by printed category. */
export const RT223_KIT_CATEGORIES: KitCategory[] = [
  { name: "Rock", kits: ["BASIC", "REZROCK", "LIVE", "MODERN", "ROCKET"] },
  {
    name: "R&B",
    kits: ["SNAPPY", "ROOM", "ACUSTIK", "STUDIO", "PUNCH", "AMBIENT"],
  },
  {
    name: "Voice Percussion",
    kits: ["BEATBX1", "BEATBX2", "BEATBX3", "BEATBX4", "BEATBX5"],
  },
  {
    name: "Funk",
    kits: [
      "SUPRFLY",
      "FUNKY",
      "DRYFUNK",
      "FUNKSTR",
      "FUNKIFY",
      "BIGFUNK",
      "CRACKER",
    ],
  },
  {
    name: "Zoom Classic",
    kits: ["LIVE ZM", "EPIC ZM", "REAL ZM", "SNAP ZM", "MOD ZM", "FUNK ZM"],
  },
  { name: "Hip Hop", kits: ["HIPHOP", "STREET", "HOMIE", "RAPPER"] },
  {
    name: "Dance Groove",
    kits: ["SYNTECH", "POWER", "ELECTRO", "KICKER", "REZNANZ"],
  },
  { name: "Jazz", kits: ["BRUSH1", "BRUSH2", "BRUSH3", "BRUSH4", "BRUSH5"] },
  {
    name: "Pop",
    kits: ["POPROCK", "LITEPOP", "DRY POP", "HIT POP", "AMBIPOP", "SUPRPOP"],
  },
  {
    name: "Hard Rock",
    kits: ["HARDROK", "RESOROK", "BIGBEAT", "HARD RM", "HEAVY"],
  },
  {
    name: "Fusion",
    kits: ["B-FUSON", "L-FUSON", "X-FUSON", "S-FUSON", "T-FUSON", "D-FUSON"],
  },
  {
    name: "World",
    kits: [
      "LATIN 1",
      "LATIN 2",
      "METAL",
      "REGGAE",
      "AFRICAN",
      "TURKISH",
      "INIDAN",
      "ASIAN",
      "SFX 1",
      "SFX 2",
    ],
  },
];

export interface Rt223Kit {
  /** Kit number 00–69. */
  no: number;
  name: string;
  category: string;
}

export const RT223_KITS: Rt223Kit[] = RT223_KIT_CATEGORIES.flatMap(
  (category) => category.kits.map((name) => ({ name, category: category.name, no: -1 })),
).map((kit, index) => ({ ...kit, no: index }));

/** Bass programs 00–11 (manual appendix, Bass Program List). */
export const RT223_BASS_PROGRAMS: string[] = [
  "FINGER",
  "BRIGHT",
  "SLAP",
  "ACUSTIK",
  "MUTE",
  "DARK",
  "SYNTH1",
  "SYNTH2",
  "HARMONX",
  "LO-SINE",
  "SQUARE",
  "SAW",
];
