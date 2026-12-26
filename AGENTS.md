# Pitchroom

Pitchroom is a browser-based vocal tuning studio built with React, TanStack Start, Vite, and TypeScript. The home route renders the editor. The app has no audio upload endpoint, account system, or server-side project storage. Users save and reopen projects as files.

## Directories

- `src/routes/` contains the home route and metadata.
- `src/components/studio.tsx` owns the current session, note history, and editor controls.
- `src/components/studio-roll.tsx` draws the keyboard, waveform, ruler, and editable pitch grid.
- `src/components/studio.css` styles the studio.
- `src/lib/pitchroom/` contains the note model, synthesized demo, worker-based pitch detector, audio renderer, transport, and file formats.
- `src/components/ui/` provides the shared UI primitives from the starter.
- `public/` contains the favicon. The root MIT license is linked from the editor.

## Editor conventions

Use seconds for note boundaries, absolute time for pitch-contour points, MIDI note numbers for pitch, and decibels for gain. Keep imported audio immutable. Represent edits in note state and mix them back into the original audio for playback and export. Splitting divides note metadata while preserving the original time ranges. Harmony notes add audio to the mix and retain a relationship to the underlying source time range.

Browser APIs must run from effects or event handlers because TanStack Start renders the initial route on the server. Use the worker for pitch detection. The demo starts with precomputed note data so the initial page can render without Web Audio. Changing the project format requires a compatible reader or a new version of the header in `files.ts`.

Use PascalCase for React components and camelCase for functions and hooks. Keep route files kebab-case and leave generated router types to the TanStack Start Vite plugin.
