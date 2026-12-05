import type { VoiceId } from "./audio/types";

/**
 * Sample-kit definitions and filename matching.
 *
 * The RT-234 pack (used here as a close proxy kit — the app's UI is
 * still RT-223) contains two complete kits:
 *
 *   Kit A: Kick, Snare, Chh, Ohh, Hi/Mid/Low Tom, Crash, Ride,
 *          Cowbell, Rimshot, Cup, Tamburine
 *   Kit B: Kick, Snare, Chh, Ohh, Hi/Mid/Low Tom, Ride, Handclap,
 *          Splash, Cup, Rimshot
 *
 * (Kit C is cymbals/percussion only and is not mapped yet.)
 *
 * These tables are the single source of truth for both the server /
 * local-folder kits (`/samples/rt-234/...`, gitignored — see README)
 * and for matching files from a user-uploaded pack onto pads.
 */

export type LocalKitId = "rt234-a" | "rt234-b";
export type UploadedKitId = "a" | "b";

const KIT_A_FILES: Record<VoiceId, string> = {
  kick: "Kick.wav",
  tom1: "Hi tom.wav",
  snare: "Snare.wav",
  tom2: "Mid Tom.wav",
  closedHat: "Chh.wav",
  tom3: "Low Tom.wav",
  openHat: "Ohh.wav",
  crash: "Crash.wav",
  extra1: "Cowbell.wav",
  ride: "Ride.wav",
};

const KIT_B_FILES: Record<VoiceId, string> = {
  kick: "Kick.wav",
  tom1: "Hi Tom.wav",
  snare: "Snare.wav",
  tom2: "Mid Tom.wav",
  closedHat: "Chh.wav",
  tom3: "Low Tom.wav",
  openHat: "Ohh.wav",
  crash: "Splash.wav",
  extra1: "Handclap.wav",
  ride: "Ride.wav",
};

export interface LocalKitDefinition {
  label: string;
  dir: string;
  files: Record<VoiceId, string>;
}

export const LOCAL_SAMPLE_KITS: Record<LocalKitId, LocalKitDefinition> = {
  "rt234-a": { label: "RT-234 Kit A (local samples)", dir: "Kit A", files: KIT_A_FILES },
  "rt234-b": { label: "RT-234 Kit B (local samples)", dir: "Kit B", files: KIT_B_FILES },
};

const LOCAL_BASE = "/samples/rt-234";

/** Public URL for a locally supplied sample file. */
export function localSampleUrl(kitId: LocalKitId, voiceId: VoiceId): string {
  const kit = LOCAL_SAMPLE_KITS[kitId];
  return `${LOCAL_BASE}/${encodeURIComponent(kit.dir)}/${encodeURIComponent(kit.files[voiceId])}`;
}

/** URLs for every voice in a local kit, for the audio engine. */
export function localKitFiles(
  kitId: LocalKitId,
): Partial<Record<VoiceId, string>> {
  const kit = LOCAL_SAMPLE_KITS[kitId];
  return Object.fromEntries(
    (Object.keys(kit.files) as VoiceId[]).map((voiceId) => [
      voiceId,
      localSampleUrl(kitId, voiceId),
    ]),
  ) as Partial<Record<VoiceId, string>>;
}

export interface UploadedKits {
  a: Partial<Record<VoiceId, Blob>>;
  b: Partial<Record<VoiceId, Blob>>;
}

export const emptyUploadedKits = (): UploadedKits => ({ a: {}, b: {} });

export function countUploadedVoices(kits: UploadedKits): { a: number; b: number } {
  return { a: Object.keys(kits.a).length, b: Object.keys(kits.b).length };
}

const AUDIO_EXTENSIONS = [".wav", ".mp3", ".ogg", ".flac", ".aif", ".aiff"];

function baseName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

function stem(fileName: string): string {
  const lower = fileName.toLowerCase();
  for (const ext of AUDIO_EXTENSIONS) {
    if (lower.endsWith(ext)) return lower.slice(0, -ext.length);
  }
  return lower;
}

function isAudioFile(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return AUDIO_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

/** Preferred (exact pack) filename → voice, per kit. */
const EXACT_FILE_TO_VOICE: Record<UploadedKitId, Map<string, VoiceId>> = {
  a: new Map(
    Object.entries(KIT_A_FILES).map(([voice, file]) => [
      stem(file),
      voice as VoiceId,
    ]),
  ),
  b: new Map(
    Object.entries(KIT_B_FILES).map(([voice, file]) => [
      stem(file),
      voice as VoiceId,
    ]),
  ),
};

/** Friendly/generic aliases accepted for loose or renamed files. */
const ALIAS_TO_VOICE: Record<string, VoiceId> = {
  kick: "kick",
  bassdrum: "kick",
  "bass drum": "kick",
  snare: "snare",
  snaredrum: "snare",
  "snare drum": "snare",
  chh: "closedHat",
  "closed hat": "closedHat",
  closedhat: "closedHat",
  "closed hihat": "closedHat",
  "closed hi-hat": "closedHat",
  hihat: "closedHat",
  hat: "closedHat",
  ohh: "openHat",
  "open hat": "openHat",
  openhat: "openHat",
  "open hihat": "openHat",
  "open hi-hat": "openHat",
  "hi tom": "tom1",
  "high tom": "tom1",
  tom1: "tom1",
  "tom 1": "tom1",
  "mid tom": "tom2",
  "middle tom": "tom2",
  tom2: "tom2",
  "tom 2": "tom2",
  "low tom": "tom3",
  tom3: "tom3",
  "tom 3": "tom3",
  crash: "crash",
  "crash 2": "crash",
  splash: "crash",
  ride: "ride",
  cup: "ride",
  cowbell: "extra1",
  handclap: "extra1",
  clap: "extra1",
  rimshot: "extra1",
  tambourine: "extra1",
  shaker: "extra1",
};

/** Kit folders in the pack, e.g. "Kit A/Kick.wav" → "a". */
function kitFromPath(path: string): UploadedKitId | null {
  const segments = path.split(/[\\/]/).map((s) => s.trim().toLowerCase());
  for (const segment of segments) {
    if (segment === "kit a" || segment === "kita") return "a";
    if (segment === "kit b" || segment === "kitb") return "b";
  }
  return null;
}

/**
 * Match uploaded entries (archive contents, dropped folder trees, or
 * loose files) onto pads. Exact pack filenames win; generic aliases
 * fill any remaining empty slots. Entries that match nothing are
 * returned as `unmatched` paths for reporting.
 */
export function matchSampleEntries(
  entries: Array<{ path: string; blob: Blob }>,
): { kits: UploadedKits; unmatched: string[] } {
  const kits = emptyUploadedKits();
  const unmatched: string[] = [];
  const deferred: Array<{ path: string; blob: Blob }> = [];

  // Pass 1: exact pack filenames inside their kit folder (or loose).
  for (const entry of entries) {
    if (!isAudioFile(entry.path)) continue;
    const kit = kitFromPath(entry.path);
    const name = stem(baseName(entry.path));
    let matched = false;
    const candidateKits: UploadedKitId[] = kit ? [kit] : ["a", "b"];
    for (const candidate of candidateKits) {
      const voice = EXACT_FILE_TO_VOICE[candidate].get(name);
      if (voice && !(voice in kits[candidate])) {
        kits[candidate][voice] = entry.blob;
        matched = true;
        break;
      }
    }
    if (!matched) deferred.push(entry);
  }

  // Pass 2: generic aliases into whichever kit still has the slot free.
  for (const entry of deferred) {
    const kit = kitFromPath(entry.path);
    const voice = ALIAS_TO_VOICE[stem(baseName(entry.path))];
    let matched = false;
    if (voice) {
      const candidateKits: UploadedKitId[] = kit ? [kit] : ["a", "b"];
      for (const candidate of candidateKits) {
        if (!(voice in kits[candidate])) {
          kits[candidate][voice] = entry.blob;
          matched = true;
          break;
        }
      }
    }
    if (!matched) unmatched.push(entry.path);
  }

  return { kits, unmatched };
}
