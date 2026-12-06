import type {
  DrumEngine,
  Pattern,
  SampleFiles,
  SampleStatus,
  SoundSourceId,
  VoiceId,
} from "./types";
import { VOICE_IDS } from "./types";

type ToneModule = typeof import("tone");
/** Minimal structural type for the step sequence (only dispose is used). */
interface ToneSequence {
  dispose(): unknown;
}

/** Minimal structural type for a Tone Player used for samples. */
interface TonePlayerLike {
  load(url: string): Promise<unknown>;
  start(time?: number): unknown;
  readonly loaded: boolean;
  readonly volume: { value: number };
  dispose(): unknown;
}

interface VoiceTrigger {
  (time: number, velocity: number): void;
}

/**
 * Tone.js implementation of {@link DrumEngine}.
 *
 * Tone is loaded with a dynamic import inside `ensureStarted()` so it
 * never runs during SSR/prerendering of the Client Component, and so
 * the (large) Tone bundle is code-split from the initial payload.
 *
 * Why Tone over raw Web Audio for v1: its Transport gives tempo-synced,
 * sample-accurate scheduling plus swing/humanize for free, and its
 * built-in synths map directly onto drum voices
 * (MembraneSynth = kick/toms, NoiseSynth = snare,
 * MetalSynth = hats/crash). Raw Web Audio would mean hand-rolling a
 * lookahead scheduler and every voice's DSP. The DrumEngine interface
 * keeps the door open to replace voices with samples — see
 * `setSampleSource` and `src/lib/samples.ts`.
 */
export class ToneDrumEngine implements DrumEngine {
  private tone: ToneModule | null = null;
  private startPromise: Promise<void> | null = null;
  private voices = new Map<VoiceId, VoiceTrigger>();
  private synthVoices = new Map<VoiceId, VoiceTrigger>();
  private masterInput: InstanceType<ToneModule["Gain"]> | null = null;
  private players = new Map<string, TonePlayerLike>();
  private sampleSource: SoundSourceId = "rt234-a";
  private pendingSampleFiles: SampleFiles = {};
  private sampleLoadGeneration = 0;
  private loadedSampleVoices: VoiceId[] = [];
  private pendingExtraBlob: Blob | null = null;
  private disposables: Array<{ dispose(): unknown }> = [];
  private sequence: ToneSequence | null = null;
  private patternGetter: (() => Pattern) | null = null;
  private stepCallback: ((step: number) => void) | null = null;
  private bpm = 120;
  private volume = 0.8;
  private toneModulePromise: Promise<ToneModule> | null = null;
  private visibilityHandler: (() => void) | null = null;

  /**
   * Warm up the Tone module (download/parse) ahead of the first
   * user gesture, so a first pad/PLAY tap can call Tone.start()
   * synchronously inside the gesture instead of after a network
   * fetch — mobile browsers are picky about that window.
   */
  preload(): void {
    if (this.tone || this.toneModulePromise) return;
    this.toneModulePromise = import("tone").catch((error) => {
      this.toneModulePromise = null;
      throw error;
    });
    void this.toneModulePromise.catch(() => {});
  }

  /**
   * Resume the context if mobile interruption suspended it, with a
   * timeout: a hung resume() must never block all future audio
   * (that was an intermittent "nothing works until refresh" mode).
   */
  private async resumeContext(): Promise<void> {
    if (!this.tone || this.tone.getContext().state === "running") return;
    try {
      await Promise.race([
        this.tone.start(),
        new Promise<void>((resolve) => setTimeout(resolve, 1500)),
      ]);
    } catch {
      // Resume refused for now; the next gesture retries.
    }
  }

  async ensureStarted(): Promise<void> {
    if (this.tone) {
      // Mobile browsers can interrupt/suspend the context (native
      // select dropdowns, file pickers, notifications, calls). Once
      // suspended, everything schedules silently forever unless we
      // resume — Tone.start() is just context.resume(), so call it
      // again on every entry point.
      await this.resumeContext();
      return;
    }
    if (!this.startPromise) {
      this.startPromise = this.start();
    }
    try {
      await this.startPromise;
    } catch (error) {
      // Allow a later user gesture to retry instead of caching failure.
      this.startPromise = null;
      throw error;
    }
  }

  private async start(): Promise<void> {
    if (!this.toneModulePromise) this.toneModulePromise = import("tone");
    const Tone = await this.toneModulePromise;
    // Browsers require a user gesture before audio can run; callers
    // invoke ensureStarted() from click/pointer handlers. Race the
    // resume with a timeout and never let it reject the whole
    // start: voices created on a suspended context still play once
    // a later gesture resumes it.
    try {
      await Promise.race([
        Tone.start(),
        new Promise<void>((resolve) => setTimeout(resolve, 1500)),
      ]);
    } catch {
      // Not allowed to start this time; next gesture retries via
      // resumeContext() in ensureStarted().
    }
    this.tone = Tone;
    this.visibilityHandler = () => {
      if (
        document.visibilityState === "visible" &&
        this.tone?.getContext().state !== "running"
      ) {
        void this.resumeContext();
      }
    };
    document.addEventListener("visibilitychange", this.visibilityHandler);
    // Master gain only — per-voice headroom (see createVoices) does
    // the anti-clipping work. (A compressor stage was tried and
    // removed: keep the signal path as short and boring as possible,
    // especially on mobile browsers.)
    const masterGain = new Tone.Gain(0.9);
    masterGain.toDestination();
    this.masterInput = masterGain;
    this.disposables.push(masterGain);
    this.createVoices(Tone);
    this.activateSynthVoices();
    Tone.getTransport().bpm.value = this.bpm;
    this.applyVolume(Tone);
    if (this.sampleSource !== "synth") {
      // Load samples in the background: awaiting ten decodes here
      // froze the UI on the first PLAY/pad tap (especially on
      // phones). Synth voices play immediately and are replaced
      // per-voice as each sample finishes loading.
      void this.applySampleFiles(this.sampleSource, this.pendingSampleFiles)
        .then(() => this.applyExtraSample())
        .catch(() => {
          this.activateSynthVoices();
        });
    }
  }

  private createVoices(Tone: ToneModule): void {
    const out = this.masterInput ?? Tone.getDestination();
    const kick = new Tone.MembraneSynth({
      pitchDecay: 0.03,
      octaves: 6,
      oscillator: { type: "sine" },
      envelope: { attack: 0.001, decay: 0.38, sustain: 0.01, release: 0.4 },
      volume: -5,
    }).connect(out);
    this.disposables.push(kick);
    this.synthVoices.set("kick", (time, velocity) => {
      kick.triggerAttackRelease("C1", "8n", time, velocity);
    });

    const snareFilter = new Tone.Filter(1800, "bandpass").connect(out);
    const snare = new Tone.NoiseSynth({
      noise: { type: "white" },
      envelope: { attack: 0.001, decay: 0.17, sustain: 0, release: 0.08 },
      volume: -7,
    }).connect(snareFilter);
    this.disposables.push(snareFilter, snare);
    this.synthVoices.set("snare", (time, velocity) => {
      snare.triggerAttackRelease("16n", time, velocity);
    });

    // Hats via filtered noise instead of MetalSynth: a MetalSynth is
    // six always-rendering FM oscillators, and four of them made
    // phones crackle even though the pattern is tiny.
    const closedHatFilter = new Tone.Filter(7500, "highpass").connect(out);
    const closedHat = new Tone.NoiseSynth({
      noise: { type: "white" },
      envelope: { attack: 0.001, decay: 0.05, sustain: 0, release: 0.02 },
      volume: -12,
    }).connect(closedHatFilter);
    this.disposables.push(closedHatFilter, closedHat);
    this.synthVoices.set("closedHat", (time, velocity) => {
      closedHat.triggerAttackRelease("32n", time, velocity);
    });

    const openHatFilter = new Tone.Filter(7500, "highpass").connect(out);
    const openHat = new Tone.NoiseSynth({
      noise: { type: "white" },
      envelope: { attack: 0.001, decay: 0.3, sustain: 0, release: 0.2 },
      volume: -13,
    }).connect(openHatFilter);
    this.disposables.push(openHatFilter, openHat);
    this.synthVoices.set("openHat", (time, velocity) => {
      openHat.triggerAttackRelease("8n", time, velocity);
    });

    const tom1 = new Tone.MembraneSynth({
      pitchDecay: 0.015,
      octaves: 3,
      oscillator: { type: "sine" },
      envelope: { attack: 0.001, decay: 0.32, sustain: 0.01, release: 0.35 },
      volume: -6,
    }).connect(out);
    this.disposables.push(tom1);
    this.synthVoices.set("tom1", (time, velocity) => {
      tom1.triggerAttackRelease("D2", "8n", time, velocity);
    });

    const tom2 = new Tone.MembraneSynth({
      pitchDecay: 0.018,
      octaves: 3.5,
      oscillator: { type: "sine" },
      envelope: { attack: 0.001, decay: 0.36, sustain: 0.01, release: 0.38 },
      volume: -6,
    }).connect(out);
    this.disposables.push(tom2);
    this.synthVoices.set("tom2", (time, velocity) => {
      tom2.triggerAttackRelease("B1", "8n", time, velocity);
    });

    const tom3 = new Tone.MembraneSynth({
      pitchDecay: 0.02,
      octaves: 4,
      oscillator: { type: "sine" },
      envelope: { attack: 0.001, decay: 0.4, sustain: 0.01, release: 0.4 },
      volume: -6,
    }).connect(out);
    this.disposables.push(tom3);
    this.synthVoices.set("tom3", (time, velocity) => {
      tom3.triggerAttackRelease("G1", "8n", time, velocity);
    });

    // Crash is the one voice that earns a MetalSynth (it only rings
    // when actually hit, and it's the sound it's best at).
    const crash = new Tone.MetalSynth({
      harmonicity: 5.1,
      resonance: 5000,
      modulationIndex: 32,
      envelope: { attack: 0.001, decay: 1.1, release: 0.8 },
      volume: -18,
    }).connect(out);
    this.disposables.push(crash);
    this.synthVoices.set("crash", (time, velocity) => {
      crash.triggerAttackRelease("G5", "4n", time, velocity);
    });

    // Ride as a two-oscillator FM bell instead of a second
    // six-oscillator MetalSynth.
    const ride = new Tone.FMSynth({
      harmonicity: 8,
      modulationIndex: 12,
      oscillator: { type: "sine" },
      modulation: { type: "triangle" },
      envelope: { attack: 0.001, decay: 0.6, sustain: 0, release: 0.3 },
      modulationEnvelope: { attack: 0.001, decay: 0.2, sustain: 0, release: 0.4 },
      volume: -16,
    }).connect(out);
    this.disposables.push(ride);
    this.synthVoices.set("ride", (time, velocity) => {
      ride.triggerAttackRelease("G5", "8n", time, velocity);
    });

    // Placeholder for the hardware's Extra 1 pad (synthesized square
    // blip for now); replace with the sampled RT-223 sound it
    // actually is when the sample pack lands.
    const extra1 = new Tone.Synth({
      oscillator: { type: "square" },
      envelope: { attack: 0.001, decay: 0.12, sustain: 0, release: 0.08 },
      volume: -16,
    }).connect(out);
    this.disposables.push(extra1);
    this.synthVoices.set("extra1", (time, velocity) => {
      extra1.triggerAttackRelease("A5", "16n", time, velocity);
    });
  }

  async trigger(voiceId: VoiceId, velocity = 0.9): Promise<void> {
    await this.ensureStarted();
    if (!this.tone) return;
    this.triggerAt(voiceId, this.tone.now(), velocity);
  }

  triggerAt(voiceId: VoiceId, time: number, velocity = 0.9): void {
    try {
      this.voices.get(voiceId)?.(time, velocity);
    } catch {
      // A voice throwing (e.g. Tone timing assertions on a frozen
      // mobile audio clock) must never kill the sequencer callback
      // or the pad handler — skip this hit instead.
    }
  }

  private activateSynthVoices(): void {
    this.voices.clear();
    for (const [voiceId, trigger] of this.synthVoices) {
      this.voices.set(voiceId, trigger);
    }
    this.loadedSampleVoices = [];
  }

  async setSampleSource(
    sourceId: SoundSourceId,
    files: SampleFiles,
  ): Promise<void> {
    this.sampleSource = sourceId;
    this.pendingSampleFiles = files;
    if (!this.tone) return;
    await this.resumeContext();
    if (sourceId === "synth") {
      this.sampleLoadGeneration += 1;
      this.activateSynthVoices();
      return;
    }
    await this.applySampleFiles(sourceId, files);
    await this.applyExtraSample();
  }

  async setExtraSample(blob: Blob | null): Promise<void> {
    this.pendingExtraBlob = blob;
    if (!this.tone) return;
    if (!blob) {
      if (this.sampleSource === "synth") {
        this.activateSynthVoices();
      } else {
        await this.applySampleFiles(this.sampleSource, this.pendingSampleFiles);
      }
      return;
    }
    await this.resumeContext();
    await this.applyExtraSample();
  }

  private async applyExtraSample(): Promise<void> {
    if (!this.tone || !this.pendingExtraBlob) return;
    const Tone = this.tone;
    const url = URL.createObjectURL(this.pendingExtraBlob);
    try {
      const player = this.getOrCreatePlayer(Tone, "extra:custom");
      await player.load(url);
      if (!player.loaded) return;
      this.voices.set("extra1", (time) => {
        try {
          player.start(time);
        } catch {
          try {
            player.start(time + 0.01);
          } catch {
            // Skip this hit; playback continues.
          }
        }
      });
      this.loadedSampleVoices = VOICE_IDS.filter(
        (voiceId) =>
          voiceId === "extra1" || this.loadedSampleVoices.includes(voiceId),
      );
    } catch {
      // Keep whatever Extra 1 the kit/synth provided.
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  getSampleStatus(): SampleStatus {
    return {
      source: this.sampleSource,
      loadedVoices: [...this.loadedSampleVoices],
      contextState: this.tone
        ? this.tone.getContext().state
        : "not started",
    };
  }

  private async applySampleFiles(
    sourceId: SoundSourceId,
    files: SampleFiles,
  ): Promise<void> {
    if (!this.tone) return;
    // Guard against overlapping kit switches on slow devices: only
    // the most recent apply may install voices / report status.
    const generation = ++this.sampleLoadGeneration;
    // Start from synths, then override each voice whose sample loads.
    this.activateSynthVoices();
    const Tone = this.tone;
    const results = await Promise.all(
      VOICE_IDS.map(async (voiceId) => {
        const source = files[voiceId];
        if (!source) return false;
        // A user-chosen Extra 1 sample wins over the kit's Extra 1.
        if (voiceId === "extra1" && this.pendingExtraBlob) return false;
        let url = "";
        try {
          url = typeof source === "string" ? source : URL.createObjectURL(source);
          const player = this.getOrCreatePlayer(Tone, `${sourceId}:${voiceId}`);
          await player.load(url);
          if (generation !== this.sampleLoadGeneration) return false;
          if (!player.loaded) return false;
          this.voices.set(voiceId, (time) => {
            // NB: Player.start(), not restart() — restart is a no-op
            // unless the player is already in "started" state, so
            // one-shot hits from stopped would silently do nothing.
            // start() also handles retriggering correctly.
            try {
              player.start(time);
            } catch {
              // Retrigger at the same audio-clock instant (e.g. a
              // frozen/interrupted context) trips Tone's strictly-
              // greater start-time assertion — nudge 10ms later
              // instead of letting the exception kill the sequencer.
              try {
                player.start(time + 0.01);
              } catch {
                // Voice stays silent this hit; playback continues.
              }
            }
          });
          return true;
        } catch {
          return false;
        } finally {
          if (url && typeof source !== "string") URL.revokeObjectURL(url);
        }
      }),
    );
    if (generation !== this.sampleLoadGeneration) return;
    this.loadedSampleVoices = VOICE_IDS.filter(
      (voiceId, index) => results[index],
    );
  }

  private getOrCreatePlayer(
    Tone: ToneModule,
    cacheKey: string,
  ): TonePlayerLike {
    const existing = this.players.get(cacheKey);
    if (existing) return existing;
    const player = new Tone.Player().connect(
      this.masterInput ?? Tone.getDestination(),
    ) as TonePlayerLike;
    player.volume.value = -8;
    this.players.set(cacheKey, player);
    this.disposables.push(player);
    return player;
  }

  setBpm(bpm: number): void {
    this.bpm = bpm;
    if (this.tone) {
      this.tone.getTransport().bpm.value = bpm;
    }
  }

  setVolume(normalized: number): void {
    this.volume = Math.min(1, Math.max(0, normalized));
    if (this.tone) this.applyVolume(this.tone);
  }

  private applyVolume(Tone: ToneModule): void {
    // Map 0..1 (with a floor so 0 is truly silent) onto destination dB.
    const db = this.volume <= 0.001 ? -60 : -30 + this.volume * 30;
    Tone.getDestination().volume.value = db;
  }

  async startSequencer(
    getPattern: () => Pattern,
    onStep: (step: number) => void,
  ): Promise<void> {
    await this.ensureStarted();
    if (!this.tone) return;
    const Tone = this.tone;
    this.patternGetter = getPattern;
    this.stepCallback = onStep;

    if (!this.sequence) {
      this.sequence = new Tone.Sequence<number>(
        (time, step) => {
          const pattern = this.patternGetter?.();
          if (pattern) {
            for (const voiceId of VOICE_IDS) {
              if (pattern[voiceId]?.[step]) {
                this.triggerAt(voiceId, time, 0.9);
              }
            }
          }
          Tone.getDraw().schedule(() => {
            this.stepCallback?.(step);
          }, time);
        },
        Array.from({ length: 16 }, (_, index) => index),
        "16n",
      ).start(0);
    }

    const transport = Tone.getTransport();
    transport.bpm.value = this.bpm;
    transport.start();
  }

  stopSequencer(): void {
    this.tone?.getTransport().stop();
  }

  dispose(): void {
    if (this.visibilityHandler) {
      document.removeEventListener("visibilitychange", this.visibilityHandler);
      this.visibilityHandler = null;
    }
    this.tone?.getTransport().stop();
    this.sequence?.dispose();
    this.sequence = null;
    for (const disposable of this.disposables) disposable.dispose();
    this.disposables = [];
    this.voices.clear();
    this.synthVoices.clear();
    this.players.clear();
    this.pendingExtraBlob = null;
    this.loadedSampleVoices = [];
    this.patternGetter = null;
    this.stepCallback = null;
  }
}
