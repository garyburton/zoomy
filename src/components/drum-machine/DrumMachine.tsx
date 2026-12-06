"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ToneDrumEngine } from "@/lib/audio/tone-engine";
import type {
  SampleFiles,
  SoundSourceId,
  VoiceId,
} from "@/lib/audio/types";
import {
  countUploadedVoices,
  emptyUploadedKits,
  localKitFiles,
  localSampleUrl,
  type LocalKitId,
  type UploadedKits,
} from "@/lib/samples";
import {
  clearUploadedKits,
  entriesFromDataTransfer,
  entriesFromFiles,
  loadUploadedKits,
  processUpload,
  saveUploadedKits,
  type UploadEntry,
} from "@/lib/sample-upload";
import { factoryKitFiles, factoryKitLabel } from "@/lib/factory-kits";
import {
  RT223_KITS,
  RT223_KIT_CATEGORIES,
} from "@/lib/rt223-data";
import {
  PRESETS,
  STEP_COUNT,
  VOICES,
  VOICE_BY_ID,
  clonePattern,
  emptyPattern,
  randomPattern,
  type Preset,
} from "@/lib/patterns";

/** Sequencer-row accent for an active step, per voice. */
const VOICE_ACCENTS: Record<VoiceId, string> = {
  kick: "bg-rose-500",
  snare: "bg-amber-500",
  closedHat: "bg-cyan-400",
  openHat: "bg-cyan-300",
  tom1: "bg-violet-500",
  tom2: "bg-fuchsia-500",
  tom3: "bg-purple-500",
  crash: "bg-yellow-300",
  ride: "bg-sky-400",
  extra1: "bg-emerald-400",
};

/** Hardware pad rows, left → right (see RT-223 top panel photo). */
const PAD_ROWS: VoiceId[][] = [
  ["tom1", "tom2", "tom3", "crash", "ride"],
  ["kick", "snare", "closedHat", "openHat", "extra1"],
];

const KEY_TO_VOICE = new Map<string, VoiceId>(
  VOICES.map((voice) => [voice.padNumber, voice.id]),
);

const BEATS = [0, 1, 2, 3] as const;

/** KIT/PROG ranges printed on the right of the hardware top panel. */
const KIT_PROG_LIST = [
  "00-04  Rock",
  "05-10  R & B",
  "11-15  Voice Percussion",
  "16-22  Funk",
  "23-28  Zoom Classic",
  "29-32  Hip Hop",
  "33-37  Dance Groove",
  "38-42  Jazz",
  "43-48  Pop",
  "49-53  Hard Rock",
  "54-59  Fusion",
  "60-69  World",
  "70-126 User Kit",
  "00-11  Bass Program",
];

function roundButtonClass(active = false): string {
  return `flex h-9 w-9 items-center justify-center rounded-full border shadow-[0_3px_0_rgba(0,0,0,0.5)] transition ${
    active
      ? "border-neutral-300 bg-neutral-100 text-neutral-900"
      : "border-neutral-600 bg-neutral-800 text-neutral-200 hover:border-neutral-400"
  }`;
}

export default function DrumMachine() {
  const [pattern, setPattern] = useState(() =>
    clonePattern(PRESETS[0].pattern),
  );
  const [presetIndex, setPresetIndex] = useState(0);
  const [patternName, setPatternName] = useState(PRESETS[0].name);
  const [bpm, setBpm] = useState(PRESETS[0].bpm);
  const [volume, setVolume] = useState(0.8);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [currentStep, setCurrentStep] = useState(-1);
  const [activeVoice, setActiveVoice] = useState<VoiceId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [soundSource, setSoundSource] = useState<SoundSourceId>("synth");
  const [availableLocalKits, setAvailableLocalKits] = useState<LocalKitId[]>(
    [],
  );
  const [uploadedKits, setUploadedKits] =
    useState<UploadedKits>(emptyUploadedKits);
  const [extraSounds, setExtraSounds] = useState<
    Array<{ name: string; blob: Blob }>
  >([]);
  const [selectedExtraName, setSelectedExtraName] = useState("");
  const [samplePool, setSamplePool] = useState<UploadEntry[]>([]);
  const [sampleStatus, setSampleStatus] = useState<string | null>(null);
  const [archivePassword, setArchivePassword] = useState("");
  const [uploadBusy, setUploadBusy] = useState(false);
  const [uploadMessage, setUploadMessage] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);

  const engineRef = useRef<ToneDrumEngine | null>(null);
  const patternRef = useRef(pattern);
  const flashTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tapTimesRef = useRef<number[]>([]);
  const sampleInitRef = useRef(false);
  const uploadRestoredRef = useRef(false);

  useEffect(() => {
    patternRef.current = pattern;
  }, [pattern]);

  const getEngine = useCallback(() => {
    if (!engineRef.current) {
      engineRef.current = new ToneDrumEngine();
      engineRef.current.setBpm(bpm);
      engineRef.current.setVolume(volume);
      // Download/parse Tone.js now (idle) so the first tap can call
      // Tone.start() immediately inside the gesture handler, per
      // Tone.js docs ("call Tone.start() inside a click listener
      // and await its promise before scheduling").
      engineRef.current.preload();
    }
    return engineRef.current;
  }, [bpm, volume]);

  const filesForSource = useCallback(
    (
      source: SoundSourceId,
      kits: UploadedKits,
    ): SampleFiles => {
      switch (source) {
        case "synth":
          return {};
        case "rt234-a":
          return localKitFiles("rt234-a");
        case "rt234-b":
          return localKitFiles("rt234-b");
        case "upload-a":
          return kits.a;
        case "upload-b":
          return kits.b;
        default:
          // kit-N factory presets are built from the pool instead.
          return {};
      }
    },
    [],
  );

  const refreshSampleStatus = useCallback(() => {
    const status = engineRef.current?.getSampleStatus();
    if (!status) return;
    let text: string;
    const factoryIndex = status.source.startsWith("kit-")
      ? Number(status.source.slice(4))
      : -1;
    const sourceLabel =
      factoryIndex >= 0 ? factoryKitLabel(factoryIndex) : status.source;
    if (status.source === "synth") {
      text = "Synth voices (built-in)";
    } else if (status.loadedVoices.length > 0) {
      text = `${status.loadedVoices.length}/10 voices sampled (${sourceLabel})`;
    } else if (status.source.startsWith("upload-")) {
      text = "Uploaded pack ready — hit PLAY or a pad to load it";
    } else if (factoryIndex >= 0) {
      text = "Factory kit — synth voices (upload a sample pack for sampled kits)";
    } else if (status.source.startsWith("rt234-")) {
      text = "Local samples ready — hit PLAY or a pad to load them";
    } else {
      text = "No local samples found — synth voices in use (see upload below)";
    }
    if (status.contextState !== "not started") {
      text += ` · audio ${status.contextState}`;
    }
    setSampleStatus(text);
  }, []);

  // Probe for locally supplied samples. They only exist when running
  // a local checkout with the (gitignored) samples folder populated;
  // on the public deploy there are none, so the local kits aren't
  // offered in the selector at all and synth is the default.
  useEffect(() => {
    if (sampleInitRef.current) return;
    sampleInitRef.current = true;
    let cancelled = false;
    void (async () => {
      const kits: LocalKitId[] = [];
      for (const kit of ["rt234-a", "rt234-b"] as const) {
        try {
          const res = await fetch(localSampleUrl(kit, "kick"), {
            method: "HEAD",
            cache: "no-store",
          });
          const contentType = res.headers.get("content-type") ?? "";
          if (
            res.ok &&
            (contentType.startsWith("audio") ||
              contentType.includes("octet-stream"))
          ) {
            kits.push(kit);
          }
        } catch {
          // No local samples here — that's fine, synth is the default.
        }
      }
      if (cancelled) return;
      setAvailableLocalKits(kits);
      if (kits.length > 0 && !uploadRestoredRef.current) {
        const first = kits[0];
        setSoundSource(first);
        await getEngine().setSampleSource(first, localKitFiles(first));
        if (!cancelled) refreshSampleStatus();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [getEngine, refreshSampleStatus]);

  // Restore a previously uploaded pack from IndexedDB, if any.
  useEffect(() => {
    let cancelled = false;
    void loadUploadedKits().then(async ({ kits, extras, pool }) => {
      const counts = countUploadedVoices(kits);
      if (cancelled || counts.a + counts.b + extras.length + pool.length === 0)
        return;
      uploadRestoredRef.current = true;
      setUploadedKits(kits);
      setExtraSounds(extras);
      setSamplePool(pool);
      const engine = getEngine();
      let savedSource: string | null = null;
      try {
        savedSource = localStorage.getItem("zoomy-sound-source");
      } catch {
        savedSource = null;
      }
      if (savedSource?.startsWith("kit-") && pool.length > 0) {
        const index = Number(savedSource.slice(4));
        setSoundSource(savedSource as SoundSourceId);
        await engine.setSampleSource(
          savedSource as SoundSourceId,
          factoryKitFiles(pool, index),
        );
      } else if (counts.a + counts.b > 0) {
        const source: SoundSourceId = counts.a > 0 ? "upload-a" : "upload-b";
        setSoundSource(source);
        await engine.setSampleSource(source, filesForSource(source, kits));
      }
      if (extras.length > 0) {
        setSelectedExtraName(extras[0].name);
        await engine.setExtraSample(extras[0].blob);
      }
      if (!cancelled) refreshSampleStatus();
    });
    return () => {
      cancelled = true;
    };
  }, [filesForSource, getEngine, refreshSampleStatus]);

  useEffect(() => {
    const engine = engineRef.current;
    return () => {
      if (flashTimeoutRef.current) clearTimeout(flashTimeoutRef.current);
      engine?.dispose();
      engineRef.current = null;
    };
  }, []);

  const flashVoice = useCallback((voiceId: VoiceId) => {
    setActiveVoice(voiceId);
    if (flashTimeoutRef.current) clearTimeout(flashTimeoutRef.current);
    flashTimeoutRef.current = setTimeout(() => setActiveVoice(null), 150);
  }, []);

  const triggerPad = useCallback(
    async (voiceId: VoiceId) => {
      flashVoice(voiceId);
      try {
        setError(null);
        await getEngine().trigger(voiceId, 0.95);
        refreshSampleStatus();
      } catch (cause) {
        setError(
          cause instanceof Error
            ? `Audio could not start: ${cause.message}`
            : "Audio could not start.",
        );
      }
    },
    [flashVoice, getEngine, refreshSampleStatus],
  );

  // Keyboard pads: digit keys 0–9 match the hardware pad numbers.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
      const voiceId = KEY_TO_VOICE.get(event.key);
      if (voiceId) void triggerPad(voiceId);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [triggerPad]);

  const startPlayback = useCallback(async () => {
    if (isStarting || isPlaying) return;
    setIsStarting(true);
    try {
      setError(null);
      await getEngine().startSequencer(
        () => patternRef.current,
        (step) => setCurrentStep(step),
      );
      setIsPlaying(true);
      refreshSampleStatus();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? `Audio could not start: ${cause.message}`
          : "Audio could not start.",
      );
    } finally {
      setIsStarting(false);
    }
  }, [getEngine, isPlaying, isStarting, refreshSampleStatus]);

  const stopPlayback = useCallback(() => {
    engineRef.current?.stopSequencer();
    setIsPlaying(false);
    setCurrentStep(-1);
  }, []);

  const handleBpmChange = useCallback((nextBpm: number) => {
    const clamped = Math.min(250, Math.max(40, Math.round(nextBpm) || 40));
    setBpm(clamped);
    engineRef.current?.setBpm(clamped);
  }, []);

  const handleVolumeChange = (nextVolume: number) => {
    setVolume(nextVolume);
    engineRef.current?.setVolume(nextVolume);
  };

  const handleSoundSourceChange = useCallback(
    async (source: SoundSourceId) => {
      setSoundSource(source);
      try {
        localStorage.setItem("zoomy-sound-source", source);
      } catch {
        // Storage unavailable — selection just won't persist.
      }
      try {
        const files = source.startsWith("kit-")
          ? factoryKitFiles(samplePool, Number(source.slice(4)))
          : filesForSource(source, uploadedKits);
        await getEngine().setSampleSource(source, files);
        refreshSampleStatus();
      } catch {
        refreshSampleStatus();
      }
    },
    [
      filesForSource,
      getEngine,
      refreshSampleStatus,
      samplePool,
      uploadedKits,
    ],
  );

  const handleUpload = useCallback(
    async (files: File[], entries: ReturnType<typeof entriesFromFiles>) => {
      if (files.length === 0 && entries.length === 0) return;
      setUploadBusy(true);
      setUploadMessage(null);
      try {
        const result = await processUpload(files, entries, archivePassword);
        const counts = countUploadedVoices(result.kits);
        if (counts.a + counts.b === 0 && result.extras.length === 0) {
          throw new Error(
            "No recognizable Kit A / Kit B drum WAVs found in that upload. Drop the sample-pack .rar/.zip, its extracted folder, or loose WAVs named like Kick.wav / Snare.wav / Chh.wav…",
          );
        }
        setUploadedKits(result.kits);
        setExtraSounds(result.extras);
        setSamplePool(result.pool);
        void saveUploadedKits(result.kits, result.extras, result.pool).catch(
          () => {
          // Persistence is best-effort (e.g. private browsing).
        });
        const engine = getEngine();
        if (counts.a + counts.b > 0) {
          const source: SoundSourceId =
            counts.a > 0 ? "upload-a" : "upload-b";
          setSoundSource(source);
          await engine.setSampleSource(
            source,
            filesForSource(source, result.kits),
          );
        }
        if (result.extras.length > 0) {
          setSelectedExtraName(result.extras[0].name);
          await engine.setExtraSample(result.extras[0].blob);
        }
        refreshSampleStatus();
        setUploadMessage({
          kind: "success",
          text: `Sample pack loaded: ${counts.a} voices in Kit A, ${counts.b} in Kit B, ${result.extras.length} extra percussion sounds — kept only in this browser. Hit a pad to hear them.`,
        });
      } catch (cause) {
        setUploadMessage({
          kind: "error",
          text:
            cause instanceof Error
              ? cause.message
              : "That upload could not be processed.",
        });
      } finally {
        setUploadBusy(false);
        setIsDragOver(false);
      }
    },
    [archivePassword, filesForSource, getEngine, refreshSampleStatus],
  );

  const handleRemoveUpload = useCallback(async () => {
    setUploadedKits(emptyUploadedKits());
    setSamplePool([]);
    try {
      localStorage.removeItem("zoomy-sound-source");
    } catch {
      // Ignore storage errors.
    }
    setExtraSounds([]);
    setSelectedExtraName("");
    void clearUploadedKits().catch(() => {});
    setUploadMessage(null);
    await handleSoundSourceChange("synth");
    await getEngine().setExtraSample(null);
    refreshSampleStatus();
  }, [getEngine, handleSoundSourceChange, refreshSampleStatus]);

  /** TEMPO button on the hardware: tap a tempo here. */
  const handleTapTempo = () => {
    const now = performance.now();
    const taps = tapTimesRef.current.filter((t) => now - t < 2000);
    taps.push(now);
    tapTimesRef.current = taps;
    if (taps.length < 2) return;
    const intervals: number[] = [];
    for (let i = 1; i < taps.length; i += 1) intervals.push(taps[i] - taps[i - 1]);
    const average = intervals.reduce((sum, v) => sum + v, 0) / intervals.length;
    handleBpmChange(60000 / average);
  };

  const toggleStep = (voiceId: VoiceId, step: number) => {
    setPatternName("Custom pattern");
    const wasActive = pattern[voiceId][step];
    setPattern((previous) => {
      const next = clonePattern(previous);
      next[voiceId][step] = !next[voiceId][step];
      return next;
    });
    if (!wasActive) void triggerPad(voiceId);
  };

  const loadPreset = useCallback(
    (preset: Preset, index: number) => {
      setPattern(clonePattern(preset.pattern));
      setPatternName(preset.name);
      setPresetIndex(index);
      handleBpmChange(preset.bpm);
    },
    [handleBpmChange],
  );

  const cyclePreset = useCallback(
    (direction: 1 | -1) => {
      const next =
        (presetIndex + direction + PRESETS.length) % PRESETS.length;
      loadPreset(PRESETS[next], next);
    },
    [loadPreset, presetIndex],
  );

  const clearPattern = () => {
    setPattern(emptyPattern());
    setPatternName("Empty pattern");
  };

  const shufflePattern = () => {
    setPattern(randomPattern());
    setPatternName("Random pattern");
  };

  const currentBeat = currentStep >= 0 ? Math.floor(currentStep / 4) + 1 : 0;

  return (
    <main className="min-h-screen touch-manipulation bg-zinc-950 px-3 py-5 text-zinc-100 [overflow-anchor:none] sm:px-6 sm:py-8">
      <div className="mx-auto w-full max-w-6xl">
        <section
          aria-label="Zoomy RhythmTrak RT-223 drum machine"
          className="overflow-hidden rounded-[2rem] border border-neutral-700/70 bg-gradient-to-b from-neutral-800 via-neutral-900 to-black shadow-[0_30px_90px_rgba(0,0,0,0.65)]"
        >
          {/* Rear-panel strip (MIDI IN · FOOT SW · POWER · DC IN · LINE IN · OUTPUT · PHONES · VOLUME) */}
          <div
            aria-hidden="true"
            className="flex items-center justify-between gap-2 border-b border-black/70 bg-black/50 px-5 py-2 text-[9px] font-semibold tracking-[0.2em] text-neutral-500 sm:text-[10px]"
          >
            <span>MIDI IN</span>
            <span className="hidden sm:inline">FOOT SW</span>
            <span className="hidden md:inline">OFF&nbsp;&nbsp;POWER&nbsp;&nbsp;ON</span>
            <span className="hidden sm:inline">DC IN</span>
            <span>LINE IN</span>
            <span className="hidden md:inline">L/MONO&nbsp;&nbsp;R&nbsp;&nbsp;OUTPUT</span>
            <span>PHONES</span>
            <span className="text-neutral-400">VOLUME</span>
          </div>

          <div className="p-4 sm:p-7">
            {/* Brand row */}
            <div className="flex flex-wrap items-end justify-between gap-3">
              <p
                aria-hidden="true"
                className="select-none text-3xl font-black italic tracking-[0.18em] text-black [-webkit-text-stroke:1px_rgba(255,255,255,0.22)] sm:text-4xl"
              >
                ZOOM
              </p>
              <div className="text-right">
                <p className="text-lg font-black italic tracking-tight text-white sm:text-2xl">
                  ZOOM RhythmTrak <span className="text-amber-300">RT-223</span>
                </p>
                <p className="mt-0.5 text-xs text-neutral-400">
                  Web recreation of the Zoom RhythmTrak RT-223 · scaffold
                  build
                </p>
              </div>
            </div>

            {/* Top panel: LCD · cursor pad · TEMPO/EFFECT · KIT/PROG list */}
            <div className="mt-5 flex flex-wrap gap-5">
              {/* LCD */}
              <div className="w-full max-w-sm flex-1 rounded-xl border-4 border-black bg-gradient-to-br from-amber-100 via-amber-300 to-amber-500 px-4 py-3 text-amber-950 shadow-[inset_0_2px_14px_rgba(120,53,15,0.45)]">
                <div className="flex justify-between text-[9px] font-bold tracking-[0.3em]">
                  <span>MEASURE</span>
                  <span className="inline-block min-w-16 text-right">
                    BEAT {currentBeat || "—"}
                  </span>
                </div>
                <div className="mt-1 flex items-baseline justify-between gap-3 font-mono">
                  <span className="text-2xl font-bold tracking-widest text-amber-900/70 sm:text-3xl">
                    RT-223
                  </span>
                  <span
                    className="text-4xl font-black sm:text-5xl"
                    aria-label={`Tempo ${bpm} beats per minute`}
                  >
                    {String(bpm).padStart(3, "0")}
                  </span>
                </div>
                <div className="mt-1 flex items-end justify-between font-mono text-[11px] font-semibold">
                  <span>
                    BANK <span className="bg-amber-950 px-1 text-amber-300">1</span>
                  </span>
                  <span
                    className="min-w-0 max-w-44 truncate text-right"
                    title={patternName}
                  >
                    {patternName}
                  </span>
                </div>
                <div className="mt-2 flex gap-1" aria-hidden="true">
                  {Array.from({ length: STEP_COUNT }, (_, step) => (
                    <span
                      key={step}
                      className={`h-1.5 flex-1 rounded-full ${
                        step === currentStep && isPlaying
                          ? "bg-amber-950"
                          : "bg-amber-800/35"
                      }`}
                    />
                  ))}
                </div>
              </div>

              {/* Cursor / value pad: + / − tempo, ◀ ▶ cycle patterns */}
              <div
                className="grid shrink-0 grid-cols-3 items-center justify-items-center gap-1.5 self-center"
                aria-label="Tempo and pattern cursor"
              >
                <span />
                <button
                  type="button"
                  aria-label="Tempo up"
                  onClick={() => handleBpmChange(bpm + 1)}
                  className={roundButtonClass()}
                >
                  +
                </button>
                <span />
                <button
                  type="button"
                  aria-label="Previous pattern"
                  onClick={() => cyclePreset(-1)}
                  className={roundButtonClass()}
                >
                  ◀
                </button>
                <span aria-hidden="true" className="h-2 w-2 rounded-full bg-neutral-700" />
                <button
                  type="button"
                  aria-label="Next pattern"
                  onClick={() => cyclePreset(1)}
                  className={roundButtonClass()}
                >
                  ▶
                </button>
                <span />
                <button
                  type="button"
                  aria-label="Tempo down"
                  onClick={() => handleBpmChange(bpm - 1)}
                  className={roundButtonClass()}
                >
                  −
                </button>
                <span />
              </div>

              {/* TEMPO + EFFECT */}
              <div className="flex items-start gap-4">
                <button
                  type="button"
                  onClick={handleTapTempo}
                  title="Tap tempo"
                  aria-label="Tap tempo"
                  className="flex h-16 w-16 shrink-0 flex-col items-center justify-center self-center rounded-full border border-neutral-300 bg-neutral-100 text-[10px] font-black tracking-widest text-neutral-900 shadow-[0_4px_0_rgba(0,0,0,0.5)] transition hover:bg-white active:translate-y-0.5"
                >
                  TEMPO
                  <span className="text-[8px] font-semibold text-neutral-500">
                    TAP
                  </span>
                </button>
                <div>
                  <p className="mb-1.5 text-center text-[9px] font-bold tracking-[0.3em] text-neutral-500">
                    EFFECT
                  </p>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      disabled
                      title="DSP effects arrive in a later stage (Tone.FX bus)"
                      className="rounded-full border border-neutral-600 bg-neutral-100 px-3 py-1.5 text-[11px] font-bold text-neutral-500 opacity-60"
                    >
                      COMP EQ
                    </button>
                    <button
                      type="button"
                      disabled
                      title="DSP effects arrive in a later stage (Tone.FX bus)"
                      className="rounded-full border border-neutral-600 bg-neutral-100 px-3 py-1.5 text-[11px] font-bold text-neutral-500 opacity-60"
                    >
                      REVERB
                    </button>
                    <button
                      type="button"
                      disabled
                      title="Pattern editing mode arrives in a later stage"
                      className="rounded-full border border-neutral-700 bg-neutral-800 px-3 py-1.5 text-[11px] font-bold text-neutral-500 opacity-60"
                    >
                      EDIT
                    </button>
                    <button
                      type="button"
                      disabled
                      title="Pattern editing mode arrives in a later stage"
                      className="rounded-full border border-neutral-700 bg-neutral-800 px-3 py-1.5 text-[11px] font-bold text-neutral-500 opacity-60"
                    >
                      EXIT
                    </button>
                  </div>
                </div>
              </div>

              {/* Printed KIT/PROG legend (as on the hardware) */}
              <div
                aria-hidden="true"
                className="ml-auto hidden shrink-0 font-mono text-[10px] leading-[1.35] text-neutral-400 xl:block"
              >
                {KIT_PROG_LIST.map((line, index) => (
                  <p
                    key={line}
                    className={
                      index === 12
                        ? "border-b border-neutral-600 pb-0.5"
                        : undefined
                    }
                  >
                    {line}
                  </p>
                ))}
                <p className="mt-0.5 font-bold text-neutral-300">
                  70 kits · 12 bass sounds
                </p>
              </div>
            </div>

            {/* Middle row: pattern tools + transport (hardware-style small buttons) */}
            <div className="mt-6 flex flex-wrap items-end gap-x-5 gap-y-3 border-t border-neutral-800 pt-4">
              <div className="flex items-end gap-4">
                <div className="text-center">
                  <p className="mb-1 text-[9px] font-bold tracking-[0.2em] text-neutral-500">
                    STOP
                  </p>
                  <button
                    type="button"
                    aria-label="Stop"
                    onClick={(event) => {
                      event.currentTarget.blur();
                      stopPlayback();
                    }}
                    className="flex h-9 w-9 items-center justify-center rounded-full border border-neutral-500 bg-neutral-100 text-[10px] text-neutral-900 shadow-[0_3px_0_rgba(0,0,0,0.5)] transition hover:bg-white active:translate-y-0.5"
                  >
                    ■
                  </button>
                </div>
                <div className="text-center">
                  <p className="mb-1 text-[9px] font-bold tracking-[0.2em] text-neutral-500">
                    PLAY
                  </p>
                  <button
                    type="button"
                    aria-label={isPlaying ? "Playing" : "Play"}
                    aria-pressed={isPlaying}
                    disabled={isStarting}
                    onClick={(event) => {
                      // Avoid focus-driven scroll jumps on mobile.
                      event.currentTarget.blur();
                      void (isPlaying ? stopPlayback() : startPlayback());
                    }}
                    className={`flex h-9 w-9 items-center justify-center rounded-full border text-[10px] shadow-[0_3px_0_rgba(0,0,0,0.5)] transition active:translate-y-0.5 disabled:opacity-60 ${
                      isPlaying
                        ? "border-red-300 bg-red-50 text-red-600 shadow-[0_0_16px_rgba(239,68,68,0.55)]"
                        : "border-neutral-500 bg-neutral-100 text-neutral-900 hover:bg-white"
                    }`}
                  >
                    {isPlaying ? "■" : "▶"}
                    <span className="sr-only">
                      {isStarting
                        ? "Starting audio"
                        : isPlaying
                          ? "Stop"
                          : "Play"}
                    </span>
                  </button>
                </div>
                <div className="text-center">
                  <p className="mb-1 text-[9px] font-bold tracking-[0.2em] text-neutral-500">
                    REAL-TIME REC
                  </p>
                  <button
                    type="button"
                    disabled
                    title="Real-time recording arrives in a later stage"
                    aria-label="Real-time record (coming in a later stage)"
                    className="flex h-9 w-9 items-center justify-center rounded-full border border-neutral-700 bg-neutral-800 opacity-60"
                  >
                    <span className="h-2.5 w-2.5 rounded-full bg-red-500" />
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[10px] font-bold tracking-[0.25em] text-neutral-500">
                  PATTERN
                </span>
                {PRESETS.map((preset, index) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => loadPreset(preset, index)}
                    aria-pressed={index === presetIndex && patternName === preset.name}
                    className={`rounded-full px-3.5 py-1.5 text-sm font-medium transition ${
                      index === presetIndex && patternName === preset.name
                        ? "border border-amber-300 bg-amber-400/15 text-amber-200"
                        : "border border-neutral-700 bg-neutral-800/80 text-neutral-200 hover:border-amber-400/60 hover:text-amber-200"
                    }`}
                  >
                    {preset.name}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={shufflePattern}
                  className="rounded-full border border-neutral-700 bg-neutral-800/80 px-3.5 py-1.5 text-sm font-medium text-neutral-200 transition hover:border-amber-400/60 hover:text-amber-200"
                >
                  🎲 Random
                </button>
                <button
                  type="button"
                  onClick={clearPattern}
                  className="rounded-full border border-neutral-700 bg-neutral-800/80 px-3.5 py-1.5 text-sm font-medium text-neutral-200 transition hover:border-rose-400/60 hover:text-rose-200"
                >
                  Clear
                </button>
              </div>

              <div className="ml-auto flex flex-wrap items-center gap-x-4 gap-y-2">
                <label className="flex items-center gap-2 text-xs text-neutral-300">
                  TEMPO {bpm}
                  <input
                    type="range"
                    min={40}
                    max={250}
                    value={bpm}
                    onChange={(event) =>
                      handleBpmChange(Number(event.target.value))
                    }
                    className="w-28 accent-amber-400 sm:w-36"
                    aria-label="Tempo in BPM"
                  />
                </label>
                <label className="flex items-center gap-2 text-xs text-neutral-300">
                  VOLUME
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={volume}
                    onChange={(event) =>
                      handleVolumeChange(Number(event.target.value))
                    }
                    className="w-24 accent-amber-400 sm:w-28"
                    aria-label="Master volume"
                  />
                </label>
                <label className="flex items-center gap-2 text-xs text-neutral-300">
                  SOUND KIT
                  <select
                    value={soundSource}
                    onChange={(event) =>
                      void handleSoundSourceChange(
                        event.target.value as SoundSourceId,
                      )
                    }
                    className="rounded-md border border-neutral-700 bg-neutral-800 px-2 py-1.5 text-sm text-neutral-100"
                    aria-label="Sound kit"
                  >
                    <option value="synth">Synth (built-in)</option>
                    {availableLocalKits.includes("rt234-a") ? (
                      <option value="rt234-a">
                        RT-234 Kit A (local samples)
                      </option>
                    ) : null}
                    {availableLocalKits.includes("rt234-b") ? (
                      <option value="rt234-b">
                        RT-234 Kit B (local samples)
                      </option>
                    ) : null}
                    {countUploadedVoices(uploadedKits).a > 0 ? (
                      <option value="upload-a">
                        Uploaded Kit A ({countUploadedVoices(uploadedKits).a}/10)
                      </option>
                    ) : null}
                    {countUploadedVoices(uploadedKits).b > 0 ? (
                      <option value="upload-b">
                        Uploaded Kit B ({countUploadedVoices(uploadedKits).b}/10)
                      </option>
                    ) : null}
                    {RT223_KIT_CATEGORIES.map((category) => {
                        const startNo = RT223_KITS.findIndex(
                          (k) => k.category === category.name,
                        );
                        return (
                          <optgroup
                            key={category.name}
                            label={category.name}
                          >
                            {category.kits.map((name, offset) => {
                              const no = startNo + offset;
                              return (
                                <option key={no} value={`kit-${no}`}>
                                  {`${String(no).padStart(2, "0")} ${name}`}
                                </option>
                              );
                            })}
                          </optgroup>
                        );
                      })}
                  </select>
                </label>
              </div>
            </div>

            {error ? (
              <p
                role="alert"
                className="mt-4 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
              >
                {error}
              </p>
            ) : null}

            {/* Sample-pack upload (browser-local only) */}
            <div
              onDragOver={(event) => {
                event.preventDefault();
                setIsDragOver(true);
              }}
              onDragLeave={() => setIsDragOver(false)}
              onDrop={(event) => {
                event.preventDefault();
                setIsDragOver(false);
                void (async () => {
                  const entries = await entriesFromDataTransfer(
                    event.dataTransfer,
                  );
                  if (
                    entries.length === 1 &&
                    /\.(rar|zip)$/i.test(entries[0].path)
                  ) {
                    await handleUpload([entries[0].blob as File], entries);
                  } else {
                    await handleUpload([], entries);
                  }
                })();
              }}
              className={`mt-4 rounded-2xl border border-dashed px-4 py-4 transition ${
                isDragOver
                  ? "border-amber-300 bg-amber-400/10"
                  : "border-neutral-700 bg-neutral-950/50"
              }`}
            >
              <input
                id="zoomy-pack-upload"
                type="file"
                className="sr-only"
                aria-label="Upload a sample pack archive or audio files"
                onChange={(event) => {
                  const files = Array.from(event.target.files ?? []);
                  void handleUpload(files, entriesFromFiles(files));
                  event.target.value = "";
                }}
              />
              <input
                id="zoomy-folder-upload"
                type="file"
                webkitdirectory=""
                multiple
                className="sr-only"
                aria-label="Upload an extracted sample folder"
                onChange={(event) => {
                  const files = Array.from(event.target.files ?? []);
                  void handleUpload(files, entriesFromFiles(files));
                  event.target.value = "";
                }}
              />
              <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
                <div>
                  <p className="text-xs font-black tracking-[0.25em] text-neutral-200">
                    SAMPLE PACK UPLOAD
                  </p>
                  <p className="mt-1 max-w-xl text-xs leading-relaxed text-neutral-400">
                    Drop a Zoom sample pack (.rar/.zip) or its extracted
                    folder here and it maps itself onto the pads. Files
                    stay in this browser only — nothing is sent to a
                    server.
                  </p>
                </div>
                <div className="ml-auto flex flex-wrap items-center gap-2">
                  <input
                    type="password"
                    value={archivePassword}
                    onChange={(event) =>
                      setArchivePassword(event.target.value)
                    }
                    placeholder="Archive password if needed"
                    autoComplete="off"
                    aria-label="Archive password, if the pack has one"
                    className="w-48 rounded-md border border-neutral-700 bg-neutral-800 px-2.5 py-1.5 text-sm text-neutral-100 placeholder:text-neutral-500"
                  />
                  <label
                    htmlFor="zoomy-pack-upload"
                    aria-disabled={uploadBusy}
                    className={`cursor-pointer rounded-full border border-neutral-600 bg-neutral-100 px-4 py-1.5 text-sm font-bold text-neutral-900 transition hover:bg-white ${
                      uploadBusy ? "pointer-events-none opacity-60" : ""
                    }`}
                  >
                    {uploadBusy ? "Working…" : "Upload pack…"}
                  </label>
                  <label
                    htmlFor="zoomy-folder-upload"
                    aria-disabled={uploadBusy}
                    className={`cursor-pointer rounded-full border border-neutral-700 bg-neutral-800 px-4 py-1.5 text-sm font-medium text-neutral-200 transition hover:border-amber-400/60 ${
                      uploadBusy ? "pointer-events-none opacity-60" : ""
                    }`}
                  >
                    Upload folder…
                  </label>
                  {extraSounds.length > 0 ? (
                    <label className="flex items-center gap-2 text-xs text-neutral-300">
                      EXTRA 1 SOUND
                      <select
                        value={selectedExtraName}
                        onChange={(event) => {
                          const name = event.target.value;
                          setSelectedExtraName(name);
                          const entry = extraSounds.find(
                            (s) => s.name === name,
                          );
                          void getEngine()
                            .setExtraSample(entry?.blob ?? null)
                            .then(() => refreshSampleStatus());
                        }}
                        className="max-w-44 rounded-md border border-neutral-700 bg-neutral-800 px-2 py-1.5 text-sm text-neutral-100"
                        aria-label="Extra 1 percussion sound"
                      >
                        {extraSounds.map((sound) => (
                          <option key={sound.name} value={sound.name}>
                            {sound.name.replace(/\.wav$/i, "")}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : null}
                  {countUploadedVoices(uploadedKits).a +
                    countUploadedVoices(uploadedKits).b +
                    extraSounds.length >
                  0 ? (
                    <button
                      type="button"
                      onClick={() => void handleRemoveUpload()}
                      className="rounded-full border border-neutral-700 bg-neutral-800 px-4 py-1.5 text-sm font-medium text-neutral-300 transition hover:border-rose-400/60 hover:text-rose-200"
                    >
                      Remove uploaded pack
                    </button>
                  ) : null}
                </div>
              </div>
              {/* Fixed height: appearing text must not shift layout
                  (that was the first-PLAY "zoom/jump" glitch). */}
              <p
                aria-live="polite"
                className="mt-2 h-4 font-mono text-[11px] text-amber-200/70"
              >
                {sampleStatus ?? " "}
              </p>
              {uploadMessage ? (
                <p
                  role="status"
                  className={`mt-3 rounded-xl border px-4 py-3 text-sm ${
                    uploadMessage.kind === "success"
                      ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                      : "border-rose-500/40 bg-rose-500/10 text-rose-200"
                  }`}
                >
                  {uploadMessage.text}
                </p>
              ) : null}
            </div>

            {/* Pads — hardware two-row layout, BANK … FUNCTION ends, REPEAT/STEP */}
            <div className="mt-6 rounded-3xl border border-black/60 bg-black/40 p-3 shadow-[inset_0_2px_18px_rgba(0,0,0,0.7)] sm:p-5">
              {/* Horizontal scroll on narrow screens so pads keep a
                  usable tap size instead of squeezing (like the
                  sequencer grid below). */}
              <div className="overflow-x-auto pb-1">
              <div className="min-w-[620px] space-y-3">
                {PAD_ROWS.map((row, rowIndex) => (
                  <div key={rowIndex} className="flex items-stretch gap-2 sm:gap-3">
                    {rowIndex === 0 ? (
                      <button
                        type="button"
                        onClick={() => cyclePreset(1)}
                        title="Cycle starter pattern (web adaptation of BANK)"
                        aria-label="Bank: next pattern"
                        className="flex w-14 shrink-0 flex-col items-center justify-center rounded-full border border-neutral-600 bg-neutral-100 text-[10px] font-black tracking-wider text-neutral-900 shadow-[0_4px_0_rgba(0,0,0,0.55)] transition hover:bg-white active:translate-y-0.5 sm:w-16"
                      >
                        BANK
                      </button>
                    ) : null}
                    {row.map((voiceId) => {
                      const voice = VOICE_BY_ID[voiceId];
                      const isActive = activeVoice === voiceId;
                      return (
                        <button
                          key={voiceId}
                          type="button"
                          onPointerDown={(event) => {
                            event.currentTarget.blur();
                            void triggerPad(voiceId);
                          }}
                          aria-label={`Play ${voice.label} pad (key ${voice.padNumber})`}
                          className={`flex flex-1 items-center gap-2 rounded-2xl border px-3 py-3 text-left shadow-[0_5px_0_rgba(0,0,0,0.5),inset_0_1px_0_rgba(255,255,255,0.7)] transition sm:px-4 ${
                            isActive
                              ? "scale-[0.98] border-red-300 bg-red-50 text-neutral-900 shadow-[0_0_24px_rgba(239,68,68,0.55)]"
                              : "border-neutral-400/60 bg-neutral-100 text-neutral-900 hover:bg-white"
                          }`}
                        >
                          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-black font-mono text-[11px] font-bold text-white">
                            {voice.padNumber}
                          </span>
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-black tracking-wide">
                              {voice.label.toUpperCase()}
                            </span>
                            <span className="block text-[10px] font-semibold tracking-wider text-neutral-500">
                              KEY {voice.padNumber}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                    {rowIndex === 0 ? (
                      <button
                        type="button"
                        onClick={shufflePattern}
                        title="Randomize pattern (web adaptation of FUNCTION)"
                        aria-label="Function: randomize pattern"
                        className="flex w-14 shrink-0 flex-col items-center justify-center rounded-full border border-neutral-600 bg-neutral-100 text-[9px] font-black tracking-wider text-neutral-900 shadow-[0_4px_0_rgba(0,0,0,0.55)] transition hover:bg-white active:translate-y-0.5 sm:w-16"
                      >
                        FUNCTION
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
              </div>

              <button
                type="button"
                disabled
                title="Step-repeat / step-record programming arrives in a later stage — use the step sequencer below for now"
                aria-label="Repeat/step (coming in a later stage)"
                className="mx-auto mt-4 block w-full max-w-md rounded-full border border-neutral-400/60 bg-neutral-100 px-6 py-3 text-sm font-black tracking-[0.2em] text-neutral-500 opacity-70 shadow-[0_5px_0_rgba(0,0,0,0.5)] sm:w-2/3"
              >
                REPEAT / STEP
              </button>
            </div>

            {/* Step sequencer (web addition — the hardware programs patterns via its pads) */}
            <div className="mt-6 rounded-3xl border border-neutral-800 bg-black/50 p-3 sm:p-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-xs font-black tracking-[0.3em] text-neutral-300">
                  STEP SEQUENCER
                </h2>
                <p className="text-[11px] text-neutral-500">
                  Click steps to toggle · grouped in beats of 4 · edits
                  are heard on the next pass while playing
                </p>
              </div>
              <div className="mt-4 overflow-x-auto pb-2">
                <div className="min-w-[720px] space-y-1.5">
                  {VOICES.map((voice) => (
                    <div key={voice.id} className="flex items-center gap-2">
                      <span className="w-24 shrink-0 truncate text-right text-[11px] font-bold tracking-wider text-neutral-400">
                        <span className="mr-1.5 inline-flex h-4 w-4 items-center justify-center rounded-full bg-neutral-200 font-mono text-[9px] font-bold text-neutral-900">
                          {voice.padNumber}
                        </span>
                        {voice.label.toUpperCase()}
                      </span>
                      <div className="flex flex-1 gap-3">
                        {BEATS.map((beat) => (
                          <div key={beat} className="flex flex-1 gap-1.5">
                            {Array.from({ length: 4 }, (_, offset) => {
                              const step = beat * 4 + offset;
                              const active = pattern[voice.id][step];
                              const isCurrent =
                                step === currentStep && isPlaying;
                              return (
                                <button
                                  key={step}
                                  type="button"
                                  onClick={() => toggleStep(voice.id, step)}
                                  aria-pressed={active}
                                  aria-label={`${voice.label} step ${step + 1}`}
                                  className={`h-9 flex-1 rounded-md border transition ${
                                    active
                                      ? `${VOICE_ACCENTS[voice.id]} border-white/40 shadow-[0_0_10px_rgba(255,255,255,0.15)]`
                                      : "border-neutral-800 bg-neutral-900 hover:border-neutral-600"
                                  } ${
                                    isCurrent
                                      ? "ring-2 ring-inset ring-white brightness-125"
                                      : ""
                                  } ${
                                    step % 4 === 0 && !active
                                      ? "border-neutral-700"
                                      : ""
                                  }`}
                                />
                              );
                            })}
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <p className="mt-5 text-center text-sm leading-relaxed text-neutral-500">
              Hit the pads (keys 0–9), tap TEMPO or use +/−, click steps to
              build a pattern, then PLAY. Sound kits: built-in Tone.js
              synths, locally supplied RT-234 samples (a close proxy
              kit — not the RT-223 factory sounds), or a pack you
              upload above. BANK cycles patterns and FUNCTION
              randomizes, as web adaptations; on the hardware those
              pads carry the shift-functions printed under each pad
              label.
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
