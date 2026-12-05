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
