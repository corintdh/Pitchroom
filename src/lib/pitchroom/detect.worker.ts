import { detectNotes } from './detect'

self.onmessage = (event: MessageEvent<{ samples: Float32Array; sampleRate: number }>) => {
  const { samples, sampleRate } = event.data
  self.postMessage(detectNotes(samples, sampleRate))
}
