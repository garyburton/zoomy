/**
 * Audio engine abstraction.
 *
 * The UI and sequencer only ever talk to this interface, keyed by
 * {@link VoiceId}. Voice IDs follow the RT-223's numbered pads
 * (0 = Kick, 1 = Tom 1, 2 = Snare, … 9 = Ride) so that when the
 * onboard RT-223 sample pack arrives, samples map 1:1 onto voices.
 *
 * The current implementation synthesizes voices with Tone.js
 * (`src/lib/audio/tone-engine.ts`); sampled playback (Tone.Sampler /
 * Tone.Player) can replace individual voices behind this same
 * interface without touching the UI.
 */

export const VOICE_IDS = [
  "kick",
  "tom1",
  "snare",
  "tom2",
  "closedHat",
  "tom3",
  "openHat",
  "crash",
  "extra1",
  "ride",
] as const;

export type VoiceId = (typeof VOICE_IDS)[number];

export type Pattern = Record<VoiceId, boolean[]>;

/**
 * Where the current voices come from:
 * - "synth": built-in synthesized voices only
 * - "rt234-a" / "rt234-b": a locally supplied RT-234 kit served from
 *   `/samples/rt-234/...` (gitignored; absent on the public deploy,
 *   where those voices fall back to synth)
 * - "upload-a" / "upload-b": a pack the user uploaded in their
 *   browser (kept in IndexedDB on their machine, never sent anywhere)
 */
export type SoundSourceId =
  | "synth"
  | "rt234-a"
  | "rt234-b"
  | "upload-a"
  | "upload-b"
  /** A factory kit preset (00–69) assembled from pooled samples. */
  | `kit-${number}`;

export type SampleFiles = Partial<Record<VoiceId, string | Blob>>;

export interface SampleStatus {
  source: SoundSourceId;
  loadedVoices: VoiceId[];
  /** AudioContext state ("running" when healthy), for diagnostics. */
  contextState: string;
}

export interface DrumEngine {
  /**
   * Start/resume the underlying AudioContext. Must be called from a
   * user gesture (click / keydown) on first use — browsers block audio
   * until then. Safe to call repeatedly; concurrent calls are deduped.
   */
  ensureStarted(): Promise<void>;

  /** Trigger a one-shot voice immediately (pad hits). */
  trigger(voiceId: VoiceId, velocity?: number): Promise<void>;

  /** Trigger a voice at an absolute time on the audio clock (seconds). */
  triggerAt(voiceId: VoiceId, time: number, velocity?: number): void;

  setBpm(bpm: number): void;

  /** Master volume, normalized 0..1 (0 = silent). */
  setVolume(normalized: number): void;

  /**
   * Load sampled voices for `sourceId` (URLs and/or Blobs keyed by
   * voice). Voices that fail to load keep their synth fallback, so
   * this is always safe to call — e.g. on a deploy where the local
   * sample folder doesn't exist. Before the audio context starts,
   * the files are remembered and loaded on `ensureStarted()`.
   */
  setSampleSource(
    sourceId: SoundSourceId,
    files: SampleFiles,
  ): Promise<void>;

  getSampleStatus(): SampleStatus;

  /**
   * Override the Extra 1 voice with a user-selected percussion
   * sample (e.g. from an uploaded RT-123 extras folder). Pass null
   * to clear the override and return to the kit/synth Extra 1.
   */
  setExtraSample(blob: Blob | null): Promise<void>;

  /**
   * Start the 16-step sequencer loop. `getPattern` is read on every
   * step so pattern edits are heard on the next pass without
   * restarting the transport. `onStep` fires via the audio clock's
   * draw sync so the highlighted step matches the audible step.
   */
  startSequencer(
    getPattern: () => Pattern,
    onStep: (step: number) => void,
  ): Promise<void>;

  stopSequencer(): void;

  dispose(): void;
}
