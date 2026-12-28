import { clamp, pitchFrequency, type AudioTrack } from './model'
import type { CarrierNote } from './vocoder-notes'

export type VocoderPreset = 'classic-saw' | 'choir-pad' | 'warm-square' | 'talkbox'

export const VOCODER_PRESET_LABELS: Record<VocoderPreset, string> = {
  'classic-saw': 'Classic Saw',
  'choir-pad': 'Choir Pad',
  'warm-square': 'Warm Square',
  talkbox: 'Talkbox',
}

export type VocoderMixSettings = {
  preset: VocoderPreset
  bands: number
  vocalEnabled: boolean
  vocalDb: number
  vocoderEnabled: boolean
  vocoderDb: number
}

function dbToLinear(db: number): number {
  return Math.pow(10, db / 20)
}

function logBandFrequencies(count: number, minHz = 140, maxHz = 6800): number[] {
  const n = Math.max(4, Math.min(12, count))
  const ratio = Math.pow(maxHz / minHz, 1 / (n - 1))
  return Array.from({ length: n }, (_, i) => minHz * Math.pow(ratio, i))
}

function createBandpassFilter(fc: number, q: number, sampleRate: number) {
  const w0 = (2 * Math.PI * fc) / sampleRate
  const cosW0 = Math.cos(w0)
  const sinW0 = Math.sin(w0)
  const alpha = sinW0 / (2 * q)
  const a0 = 1 + alpha
  const b0 = alpha / a0
  const b2 = -alpha / a0
  const a1 = (-2 * cosW0) / a0
  const a2 = (1 - alpha) / a0

  let x1 = 0
  let x2 = 0
  let y1 = 0
  let y2 = 0

  return (x: number) => {
    const y = b0 * x + b2 * x2 - a1 * y1 - a2 * y2
    x2 = x1
    x1 = x
    y2 = y1
    y1 = y
    return y
  }
}

function renderCarrierBuffer(
  notes: CarrierNote[],
  length: number,
  sampleRate: number,
  preset: VocoderPreset,
): Float32Array {
  const out = new Float32Array(length)
  if (!notes.length) return out

  const isSquare = preset === 'warm-square'
  const detuneSemis = preset === 'choir-pad' ? 0.08 : preset === 'classic-saw' ? 0.04 : 0
  const detuneRatio = Math.pow(2, detuneSemis / 12)

  for (const note of notes) {
    const startIdx = Math.max(0, Math.min(length, Math.floor(note.start * sampleRate)))
    const endIdx = Math.max(startIdx + 1, Math.min(length, Math.ceil(note.end * sampleRate)))
    if (endIdx <= startIdx) continue

    const baseFreq = pitchFrequency(note.pitch)
    const voiceAmp = dbToLinear(note.gainDb) * 0.24
    const fadeSamples = Math.max(
      1,
      Math.min(Math.round(sampleRate * 0.01), Math.floor((endIdx - startIdx) / 3)),
    )

    let phase1 = 0
    let phase2 = 0
    const step1 = baseFreq / sampleRate
    const step2 = (baseFreq * detuneRatio) / sampleRate

    for (let i = startIdx; i < endIdx; i += 1) {
      const rel = i - startIdx
      const remaining = endIdx - 1 - i
      const env = Math.min(1, rel / fadeSamples, remaining / fadeSamples)

      const s1 = isSquare ? (phase1 < 0.5 ? 1 : -1) : 2 * phase1 - 1
      phase1 += step1
      if (phase1 >= 1) phase1 -= Math.floor(phase1)

      let sample = s1
      if (detuneSemis > 0) {
        const s2 = 2 * phase2 - 1
        phase2 += step2
        if (phase2 >= 1) phase2 -= Math.floor(phase2)
        sample = (s1 + s2) * 0.55
      }

      out[i] += sample * voiceAmp * env
    }
  }

  return out
}

export function renderVocoderTrack(
  vocalTrack: AudioTrack,
  carrierNotes: CarrierNote[],
  settings: VocoderMixSettings,
): AudioTrack {
  const sampleRate = vocalTrack.sampleRate || 44100
  const channels = vocalTrack.channels
  const frames = channels[0]?.length ?? 0
  if (frames === 0) {
    return { sampleRate, channels: channels.map(ch => new Float32Array(ch.length)) }
  }

  const vocalGain = settings.vocalEnabled ? dbToLinear(settings.vocalDb) : 0
  const vocoderGain = settings.vocoderEnabled ? dbToLinear(settings.vocoderDb) : 0

  if (vocoderGain === 0 || carrierNotes.length === 0) {
    return {
      sampleRate,
      channels: channels.map(ch => {
        const out = new Float32Array(frames)
        for (let i = 0; i < frames; i += 1) {
          out[i] = clamp(ch[i] * vocalGain, -1, 1)
        }
        return out
      }),
    }
  }

  // Sample every 16th frame first to detect whether vocal audio is silent
  let vocalPeak = 0
  const ch0 = channels[0]
  for (let i = 0; i < frames; i += 16) {
    const abs = Math.abs(ch0[i])
    if (abs > vocalPeak) vocalPeak = abs
  }

  const carrierMono = renderCarrierBuffer(carrierNotes, frames, sampleRate, settings.preset)

  if (settings.preset === 'talkbox') {
    const fc = 920
    const q = 1.7
    const w0 = (2 * Math.PI * fc) / sampleRate
    const alpha = Math.sin(w0) / (2 * q)
    const cosW0 = Math.cos(w0)
    const a0 = 1 + alpha
    const b0 = alpha / a0
    const b2 = -alpha / a0
    const a1 = (-2 * cosW0) / a0
    const a2 = (1 - alpha) / a0
    let x1 = 0
    let x2 = 0
    let y1 = 0
    let y2 = 0
    for (let i = 0; i < frames; i += 1) {
      const x0 = carrierMono[i]
      const y0 = b0 * x0 + b2 * x2 - a1 * y1 - a2 * y2
      x2 = x1
      x1 = x0
      y2 = y1
      y1 = y0
      carrierMono[i] = y0 * 2.2
    }
  }

  let synthOut: Float32Array
  if (vocalPeak < 1e-5) {
    synthOut = carrierMono
  } else {
    const monoVocal = new Float32Array(frames)
    for (let i = 0; i < frames; i += 1) {
      let sum = 0
      for (let c = 0; c < channels.length; c += 1) sum += channels[c][i]
      monoVocal[i] = sum / channels.length
    }

    let prevVocal = 0
    const preEmphasized = new Float32Array(frames)
    for (let i = 0; i < frames; i += 1) {
      const x = monoVocal[i]
      preEmphasized[i] = x + 0.35 * (x - prevVocal)
      prevVocal = x
    }

    const freqs = logBandFrequencies(Math.min(settings.bands, 8))
    const numBands = freqs.length
    const q = Math.max(2.6, numBands * 0.45)
    const modFilters = freqs.map(f => createBandpassFilter(f, q, sampleRate))
    const carFilters = freqs.map(f => createBandpassFilter(f, q, sampleRate))
    const envelopes = new Float32Array(numBands)

    const attack = 1 - Math.exp(-1 / (0.005 * sampleRate))
    const release = 1 - Math.exp(-1 / (0.026 * sampleRate))
    const bandScale = 4.6 / Math.sqrt(numBands)

    synthOut = new Float32Array(frames)
    for (let i = 0; i < frames; i += 1) {
      const m = preEmphasized[i]
      const c = carrierMono[i]
      let acc = 0
      for (let b = 0; b < numBands; b += 1) {
        const mBand = modFilters[b](m)
        const rect = mBand < 0 ? -mBand : mBand
        const coeff = rect > envelopes[b] ? attack : release
        envelopes[b] += coeff * (rect - envelopes[b])
        acc += carFilters[b](c) * envelopes[b] * bandScale
      }
      synthOut[i] = acc
    }
  }

  return {
    sampleRate,
    channels: channels.map(ch => {
      const out = new Float32Array(frames)
      for (let i = 0; i < frames; i += 1) {
        out[i] = clamp(ch[i] * vocalGain + synthOut[i] * vocoderGain, -1, 1)
      }
      return out
    }),
  }
}
