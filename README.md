# Pitchroom

Pitchroom is a free, MIT-licensed vocal tuning studio. Open the demo or import a solo vocal, move individual notes on the piano roll, and hear the changed pitch as you drag. Split notes, adjust vibrato and volume, and layer quieter harmony copies.

All audio processing takes place in the browser. **Save project** downloads a self-contained `.pitchroom` file with the original audio and note edits. Use **Open project** to resume editing and **Export WAV** to download the finished mix. Save a project before replacing a recording or closing the page.

## Run locally

Use Node.js 24 and pnpm.

```sh
pnpm install
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000). The app uses React, TanStack Start, Vite, TypeScript, and the Web Audio API. It is configured to deploy on Netlify.

## Audio inputs

Use one clear vocal melody at a time. Pitch detection estimates one fundamental frequency per frame, so a mix with instruments, simultaneous singers, or strong background noise can lead to missed or incorrect notes. Imported recordings can be up to five minutes and 150 MB. File decoding depends on browser support. WAV and MP3 are good starting formats.

Pitch edits keep the original note timing and duration. The pitch-synchronous resampling reuses short sections of the source vocal to retain the character of the voice. The result depends on the recording and the size of the pitch move. The demo is synthesized by the application.
