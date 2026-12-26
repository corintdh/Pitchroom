import { MIN_NOTE_SECONDS, newNote, type PitchPoint, type VocalNote } from './model'

const HOP_SECONDS = 0.016
const YIN_THRESHOLD = 0.19

function median(numbers: number[]) {
  const sorted = [...numbers].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

// YIN estimates the period from a normalized difference between delayed frames.
export function detectNotes(input: Float32Array, inputRate: number): VocalNote[] {
  const factor = Math.max(1, Math.floor(inputRate / 12_000))
  const sampleRate = inputRate / factor
  const samples = new Float32Array(Math.floor(input.length / factor))
  let peak = 0
  for (let index = 0; index < samples.length; index += 1) {
    let sum = 0
    for (let offset = 0; offset < factor; offset += 1) {
      sum += input[index * factor + offset]
    }
    samples[index] = sum / factor
    peak = Math.max(peak, Math.abs(samples[index]))
  }

  const quiet = Math.max(0.00024, peak * 0.013)
  const maxLag = Math.ceil(sampleRate / 64)
  const minLag = Math.floor(sampleRate / 1100)
  const window = Math.round(sampleRate * 0.023)
  const hop = Math.round(sampleRate * HOP_SECONDS)
  const differences = new Float32Array(maxLag + 1)
  const frames: Array<number | null> = []

  for (let anchor = 0; anchor < samples.length; anchor += hop) {
    const start = anchor - Math.round((window + maxLag) / 2)
    let energy = 0
    for (let i = 0; i < window; i += 1) {
      const sample = samples[start + i + Math.round(maxLag / 2)] ?? 0
      energy += sample * sample
    }

    if (energy / window < quiet * quiet) {
      frames.push(null)
      continue
    }

    let total = 0
    let trough = -1
    for (let lag = 1; lag <= maxLag; lag += 1) {
      let sum = 0
      for (let i = 0; i < window; i += 1) {
        const difference = (samples[start + i] ?? 0) - (samples[start + i + lag] ?? 0)
        sum += difference * difference
      }
      total += sum
      differences[lag] = total > 0 ? (sum * lag) / total : 1
      if (lag > minLag && differences[lag - 1] <= YIN_THRESHOLD && differences[lag] > differences[lag - 1]) {
        trough = lag - 1
        break
      }
    }
    if (trough === -1) {
      frames.push(null)
      continue
    }
    const left = differences[trough - 1]
    const center = differences[trough]
    const right = differences[trough + 1]
    const curvature = left + right - 2 * center
    const period = trough + (curvature > 0 ? (left - right) / (2 * curvature) : 0)
    frames.push(69 + 12 * Math.log2(sampleRate / period / 440))
  }

  const notes: VocalNote[] = []
  const frameTime = hop / sampleRate
  const duration = input.length / inputRate
  const smoothed = frames.map((pitch, index) => {
    const neighbors = frames.slice(Math.max(0, index - 2), index + 3)
      .filter((value): value is number => value !== null)
    const previous = frames[index - 1]
    const next = frames[index + 1]
    if (pitch === null) {
      if (previous != null && next != null && Math.abs(previous - next) < 0.7) return (previous + next) / 2
      return null
    }
    return neighbors.length >= 3 ? median(neighbors) : pitch
  })

  let contour: PitchPoint[] = []
  let recent: number[] = []
  function finish() {
    if (!contour.length) return
    const start = Math.max(0, contour[0].time - frameTime / 2)
    const end = Math.min(duration, contour[contour.length - 1].time + frameTime / 2)
    if (end - start >= MIN_NOTE_SECONDS) {
      const typicalPitch = median(contour.map(point => point.pitch))
      notes.push(newNote('vocal-' + (notes.length + 1), start, end, typicalPitch, contour))
    }
    contour = []
    recent = []
  }

  smoothed.forEach((pitch, index) => {
    if (pitch === null) {
      finish()
      return
    }
    if (recent.length && Math.abs(pitch - median(recent)) > 0.95) finish()
    recent = [...recent.slice(-6), pitch]
    const measured = frames[index]
    contour.push({
      time: index * frameTime,
      pitch: measured !== null && Math.abs(measured - pitch) < 1.2 ? measured : pitch,
    })
  })
  finish()
  return notes
}
