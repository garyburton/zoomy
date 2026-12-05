# Zoomy — RhythmTrak RT-223 recreation

A web recreation of the **Zoom RhythmTrak RT-223** drum machine
(discontinued hardware: 70 drum kits, 12 bass sounds, MIDI IN,
footswitch input, line in, and DSP effects — comp/EQ, chorus,
flanging, delay, reverb).

Hardware reference used for the styling:
<https://zoomcorp.com/en/gb/digital-instruments/digital-instruments/rt-223/>

## Stack (latest versions, scaffolded 2026-12-05)

| Package | Version | Notes |
| --- | --- | --- |
| Next.js | 16.5.0 | App Router, Turbopack (`cacheComponents`, partial prefetching) |
| React / React DOM | 19.3.1 | |
| Tailwind CSS | 4.3.5 | Via `@tailwindcss/turbopack` loader in `next.config.ts`, `@import "tailwindcss"` in `globals.css` |
| Tone.js | 15.1.22 | Audio engine (see below) |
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
0–9. **When the RT-223 onboard sample pack is available, sampled
voices (Tone `Sampler`/`Player`) replace the synths behind that
same interface** — UI and sequencer unchanged.

## How the UI maps to the hardware

- Smoked-translucent chassis, rear-panel strip (MIDI IN · FOOT SW ·
  POWER · DC IN · LINE IN · OUTPUT · PHONES · VOLUME), embossed
  ZOOM logo, italic `ZOOM RhythmTrak RT-223` branding.
- Amber LCD with MEASURE/BEAT labels, bank indicator and pattern
  name; `+/−`/`◀ ▶` cursor pad (tempo ↑/↓, pattern prev/next);
  round TEMPO button = tap tempo; printed KIT/PROG category list
  (00-04 Rock … 70-126 User Kit, 00-11 Bass Program).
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
    audio/
      types.ts    DrumEngine interface + VoiceId (pad-numbered)
      tone-engine.ts  Tone.js implementation (dynamic import, no SSR)
```

## Status / next steps

- [x] Scaffold: latest Next/Tailwind/TypeScript, Tone engine, playable
      pads + step sequencer + starter patterns, hardware-based styling
- [ ] Drop in the RT-223 sample pack: map samples to pads 0–9
      (and the remaining Extra pads) via Tone `Sampler`
- [ ] Kits by KIT/PROG category (Rock, R&B, Funk, Hip Hop, …) and the
      12 bass sounds / Bass Program
- [ ] DSP stage: COMP EQ + REVERB effect buttons (Tone FX bus),
      plus chorus/flange/delay from the hardware spec
- [ ] REPEAT/STEP + REAL-TIME REC programming modes, EDIT mode
- [ ] Pattern save/share (localStorage / export), MIDI in/out
