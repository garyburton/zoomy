# Zoomy — RhythmTrak RT-223 recreation

A web recreation of the **Zoom RhythmTrak RT-223** drum machine
(discontinued hardware: **213 drum sounds** across **127 kits**
(70 preprogrammed + user kits), **12 bass sounds/programs**,
511 rhythm patterns, 100 songs, 13 velocity pads × 3 banks,
40–250 BPM, MIDI IN, footswitch input, line in, and DSP effects
— comp/EQ, chorus, flanging, delay, reverb).

Hardware references used for the styling and factory data:
- <https://zoomcorp.com/en/gb/digital-instruments/digital-instruments/rt-223/>
- Operation manual (appendices: kit list, bass programs, specs):
  <https://zoomcorp.com/media/documents/RT223_operationManual_english.pdf>

> **Coverage gap (honest status):** the app currently has synth
> approximations plus the RT-234 Kit A/B proxy samples (~17 unique
> core sounds) — i.e. a small subset of the RT-223's 213 sounds and
> none of its 70 factory kits yet. Factory kit/bass names are
> recorded in `src/lib/rt223-data.ts` for the eventual full build.

## Stack (latest versions, scaffolded 2026-12-05)

| Package | Version | Notes |
| --- | --- | --- |
| Next.js | 16.5.0 | App Router, Turbopack (`cacheComponents`, partial prefetching) |
| React / React DOM | 19.3.1 | |
| Tailwind CSS | 4.3.5 | Via `@tailwindcss/turbopack` loader in `next.config.ts`, `@import "tailwindcss"` in `globals.css` |
| Tone.js | 15.1.22 | Audio engine (see below) |
| JSZip / node-unrar-js | 3.10.2 / 2.0.2 | In-browser sample-pack extraction (lazy-loaded on upload) |
| TypeScript | 6.0.3 | **Latest compatible** — see note below |
| ESLint | 10.16.0 | `eslint-config-next` 16.5.0 |

> **TypeScript note:** npm's latest TypeScript is 7.0.2, and the app
> builds fine with it, but `typescript-eslint` (bundled with
> `eslint-config-next`) explicitly does not support TS 7 yet
> (`npm run lint` crashes). So TypeScript is pinned to 6.0.3 — the
> newest release inside typescript-eslint's supported range
> (`>=4.8.4 <6.1.0`). Revisit when typescript-eslint supports TS 7.

Docs were checked against Context7 (`/vercel/next.js`,
`/websites/tailwindcss`, `/tonejs/tonejs.github.io`), and the
installed Next 16 guides in `node_modules/next/dist/docs/`
(see `AGENTS.md`). Policy going forward: **always latest-compatible
versions, docs via Context7 before using a library API.**

## Run

```bash
npm install
npm run dev     # http://localhost:3000
npm run build
npm run lint
```

## Audio: Tone.js (for now)

Voices are synthesized with Tone.js rather than raw Web Audio:

- `Tone` Transport gives tempo-synced, sample-accurate scheduling
  (step sequence, swing) without hand-rolling a lookahead scheduler.
- Built-in synths map cleanly onto drum voices: `MembraneSynth`
  (kick/toms), `NoiseSynth` + bandpass (snare), `MetalSynth`
  (hats/crash/ride).
- Trade-off accepted: larger client bundle and synth voices are
  approximations, not the real RT-223 sounds.

Everything goes through the `DrumEngine` interface
(`src/lib/audio/types.ts`), keyed by the hardware's pad numbers
0–9. Sampled voices (Tone `Player`) layer over the synths behind
that same interface — any voice whose sample is missing or fails
to load keeps its synth fallback.

### Sound kits

The **SOUND KIT** selector chooses where voices come from:

- **Synth (built-in)** — Tone.js synth voices only.
- **RT-234 Kit A / Kit B (local samples)** — KB6's Zoom RT-234 pack
  (a close sibling machine to the RT-223; **not** the RT-223 factory
  sounds). Files live in `public/samples/rt-234/{Kit A,Kit B}/`,
  which is **gitignored**: KB6's licence allows personal,
  non-commercial music-making but forbids distributing the samples
  in software, so they are never committed or deployed. On the
  public Vercel deploy this folder doesn't exist and those voices
  fall back to synth.
- **Uploaded Kit A / Kit B** — a pack you upload in the browser
  (see below).
- **RT-223 factory kits 00–69** — all 70 named preset kits
  assembled from the uploaded pool (RT-234/MRT-3B source kits
  rotated by kit number, category flavour, synth fallback where
  the pool has no equivalent). Proxy sounds, not the original PCM
  recordings, which have never been publicly ripped.

### Uploading a sample pack

The **SAMPLE PACK UPLOAD** panel accepts a `.rar` or `.zip` archive,
an extracted folder, loose WAVs, or a drag-and-drop of any of those.
Optional archive password is held in memory only for extraction.
Extraction runs entirely in the browser (JSZip for ZIP,
node-unrar-js for RAR — the WASM binary is served from
`public/unrar.wasm`, MIT-licensed, see `public/unrar-license.txt`;
refresh it from `node_modules/node-unrar-js/esm/js/unrar.wasm` when
upgrading that package). Files are matched onto pads by kit
folder/filename (`src/lib/samples.ts`) and stored in IndexedDB on
your machine only — nothing is uploaded to a server. Encrypted ZIPs
aren't supported by JSZip; extract those first and drop the folder.
Percussion one-shots that don't belong to a core kit (e.g. the
RT-123 extra sounds) appear in the **EXTRA 1 SOUND** picker and
play on the Extra 1 pad/row.

## How the UI maps to the hardware

- Smoked-translucent chassis, rear-panel strip (MIDI IN · FOOT SW ·
  POWER · DC IN · LINE IN · OUTPUT · PHONES · VOLUME), embossed
  ZOOM logo, italic `ZOOM RhythmTrak RT-223` branding.
- Amber LCD with MEASURE/BEAT labels, bank indicator and pattern
  name; `+/−`/`◀ ▶` cursor pad (tempo ↑/↓, pattern prev/next);
  round TEMPO button = tap tempo; printed KIT/PROG category list
  (00-04 Rock … 70-126 User Kit, 00-11 Bass Program).
- Sample-pack upload panel (browser-local extraction + IndexedDB)
  and a SOUND KIT selector (synth / local RT-234 kits / uploads).
- Pads in the hardware's two-row layout, numbered 0–9:
  top `1 Tom 1 · 3 Tom 2 · 5 Tom 3 · 7 Crash · 9 Ride`,
  bottom `0 Kick · 2 Snare · 4 Closed Hat · 6 Open Hat · 8 Extra 1`,
  flanked by BANK (cycles patterns — web adaptation) and FUNCTION
  (randomizes — web adaptation), with the wide REPEAT/STEP pad.
  Keyboard keys **0–9** trigger the pads.
- PLAY/STOP round buttons; REC and EFFECT (COMP EQ / REVERB) are
  present but disabled until their stages land — no fake controls.
- The 16-step sequencer grid is a web addition (the hardware
  programs via its pads) and is labelled as such.

## Project layout

```
src/
  app/            layout (fonts/metadata), page, globals.css (Tailwind v4)
  components/
    drum-machine/ DrumMachine.tsx — hardware-style UI (Client Component)
  lib/
    patterns.ts   voices (hardware pad numbers), starter presets, randomize
    samples.ts    kit definitions + uploaded-file → pad matching
    sample-upload.ts  ZIP/RAR/folder ingestion + IndexedDB storage
    audio/
      types.ts    DrumEngine interface + VoiceId (pad-numbered)
      tone-engine.ts  Tone.js synths + sampled voices (dynamic import, no SSR)
public/
  unrar.wasm      node-unrar-js WASM binary (MIT, see unrar-license.txt)
  samples/        LOCAL ONLY (gitignored): your own sample packs go here
```

## Status / next steps

- [x] Scaffold: latest Next/Tailwind/TypeScript, Tone engine, playable
      pads + step sequencer + starter patterns, hardware-based styling
- [x] Sampled kits: RT-234 Kit A/B locally (gitignored folder) and
      browser uploads (.rar/.zip/folder → IndexedDB), synth fallback
- [ ] Genuine RT-223 samples if a licence-clean source turns up:
      the full set is 213 drum sounds over 70 factory kits +
      12 bass programs (kit/bass names in `src/lib/rt223-data.ts`,
      from the manual appendix) — we currently cover only a small
      subset via synths + RT-234 proxy kits
- [ ] Kits by KIT/PROG category (Rock, R&B, Funk, Hip Hop, …) and the
      12 bass sounds / Bass Program
- [ ] DSP stage: COMP EQ + REVERB effect buttons (Tone FX bus),
      plus chorus/flange/delay from the hardware spec
- [ ] REPEAT/STEP + REAL-TIME REC programming modes, EDIT mode
- [ ] Pattern save/share (localStorage / export), MIDI in/out
