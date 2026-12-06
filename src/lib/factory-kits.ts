import type { SampleFiles, VoiceId } from "./audio/types";
import { RT223_KITS } from "./rt223-data";
import type { UploadEntry } from "./sample-upload";

/**
 * Proxy construction of the RT-223's 70 factory kits.
 *
 * A factory kit is just an assignment of sounds to the 13 pads
 * (x3 banks on hardware; we use the 10 web voices/pads 0-9). We
 * don't have the original 213 PCM sounds, so each factory kit is
 * assembled from the closest available recordings in an uploaded
 * pool (the Frankenstein archive: RT-234 kits, MRT-3B kits 1-20,
 * RT-123 extras):
 *
 * - a source kit is rotated deterministically by factory kit
 *   number, so neighbouring kits sound different where the pool
 *   allows;
 * - category flavour overrides: Jazz kits drop snare/hats back to
 *   synth (brush approximation), Voice Percussion kits substitute
 *   clap/rim-like sounds for the snare where available;
 * - any voice with no suitable pool sound falls back to synth.
 */

export interface SourceKit {
  id: string;
  label: string;
  /** pool path per voice */
  voices: Partial<Record<VoiceId, string>>;
}

function segments(path: string): string[] {
  return path
    .split(/[\\/]/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

function baseName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

function stem(path: string): string {
  return baseName(path)
    .toLowerCase()
    .replace(/\.(wav|mp3|ogg|flac|aif|aiff)$/, "");
}

const RT234_KIT_FILES: Record<string, Partial<Record<VoiceId, string>>> = {
  "kit a": {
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
  },
  "kit b": {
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
  },
};

/** Voice detection from an MRT-3B-style filename (loose, lowercase). */
function mrtVoiceFromName(name: string): VoiceId | null {
  const n = stem(name);
  if (n.includes("open")) return "openHat";
  if (n.includes("closed") || n === "hihat" || n.includes("hihat")) return "closedHat";
  if (n.includes("kick")) return "kick";
  if (n.includes("snare")) return "snare";
  if (n.includes("tom")) {
    if (/3/.test(n)) return "tom3";
    if (/2/.test(n)) return "tom2";
    return "tom1";
  }
  if (n.includes("crash")) return "crash";
  if (n.includes("ride")) return "ride";
  if (
    n.includes("cowbell") ||
    n.includes("clap") ||
    n.includes("rim") ||
    n.includes("bell") ||
    n.includes("shaker") ||
    n.includes("tambourine") ||
    n.includes("fx") ||
    n.includes("cup")
  ) {
    return "extra1";
  }
  return null;
}

/**
 * Discover source kits in an uploaded pool: RT-234 Kit A/B (exact
 * filenames) and MRT-3B Kit1..Kit20 (loose filenames).
 */
export function buildSourceKits(pool: UploadEntry[]): SourceKit[] {
  const byPath = new Map(pool.map((e) => [e.path, e.blob]));
  const sources: SourceKit[] = [];

  for (const [dirName, files] of Object.entries(RT234_KIT_FILES)) {
    const voices: Partial<Record<VoiceId, string>> = {};
    for (const entry of pool) {
      const segs = segments(entry.path);
      if (!segs.includes(dirName)) continue;
      const file = baseName(entry.path);
      const voice = (Object.entries(files) as Array<[VoiceId, string]>).find(
        ([, f]) => f.toLowerCase() === file.toLowerCase(),
      )?.[0];
      if (voice && !(voice in voices)) voices[voice] = entry.path;
    }
    if (Object.keys(voices).length >= 5) {
      sources.push({ id: dirName, label: `RT-234 ${dirName}`, voices });
    }
  }

  const mrtKitPaths = new Map<string, string[]>();
  for (const entry of pool) {
    const segs = segments(entry.path);
    const kitSeg = segs.find((s) => /^kit\d+$/.test(s));
    if (!kitSeg) continue;
    const list = mrtKitPaths.get(kitSeg) ?? [];
    list.push(entry.path);
    mrtKitPaths.set(kitSeg, list);
  }
  const sortedKitSegs = [...mrtKitPaths.keys()].sort(
    (a, b) => Number(a.replace("kit", "")) - Number(b.replace("kit", "")),
  );
  for (const kitSeg of sortedKitSegs) {
    const voices: Partial<Record<VoiceId, string>> = {};
    for (const path of mrtKitPaths.get(kitSeg) ?? []) {
      const voice = mrtVoiceFromName(baseName(path));
      if (voice && !(voice in voices) && byPath.has(path)) {
        voices[voice] = path;
      }
    }
    if (Object.keys(voices).length >= 4) {
      sources.push({
        id: `mrt3b-${kitSeg}`,
        label: `MRT-3B ${kitSeg}`,
        voices,
      });
    }
  }

  return sources;
}

/** Voices a category prefers to leave to synth. */
function synthOnlyVoices(category: string): VoiceId[] {
  switch (category) {
    case "Jazz":
      // Brushes: nothing in the pool is brushed; synth noise hats
      // and snare are closer than sampled sticks.
      return ["snare", "closedHat", "openHat"];
    case "Voice Percussion":
      return ["snare"];
    default:
      return [];
  }
}

/**
 * Build the voice->Blob map for factory kit `factoryIndex` (0-69)
 * from the uploaded pool. Returns {} when the pool has no usable
 * source kits (caller then falls back to synth voices).
 */
export function factoryKitFiles(
  pool: UploadEntry[],
  factoryIndex: number,
): SampleFiles {
  const kit = RT223_KITS[factoryIndex];
  if (!kit || pool.length === 0) return {};
  const sources = buildSourceKits(pool);
  if (sources.length === 0) return {};

  const source = sources[factoryIndex % sources.length];
  const byPath = new Map(pool.map((e) => [e.path, e.blob]));
  const skip = new Set(synthOnlyVoices(kit.category));
  const files: SampleFiles = {};

  for (const voice of Object.keys(source.voices) as VoiceId[]) {
    if (skip.has(voice)) continue;
    const path = source.voices[voice];
    const blob = path ? byPath.get(path) : undefined;
    if (blob) files[voice] = blob;
  }

  // Voice Percussion: a clap/rim-style sound makes a better snare
  // substitute than nothing when the source kit has spare hits.
  if (kit.category === "Voice Percussion" && !files.snare) {
    const clapPath = pool.find((e) =>
      /(clap|rim|beatbox|voice)/i.test(baseName(e.path)),
    );
    if (clapPath) files.snare = clapPath.blob;
  }

  return files;
}

export function factoryKitLabel(factoryIndex: number): string {
  const kit = RT223_KITS[factoryIndex];
  return kit ? `${String(kit.no).padStart(2, "0")} ${kit.name}` : "";
}
