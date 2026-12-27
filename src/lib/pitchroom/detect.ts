import { MIN_NOTE_SECONDS, newNote, type PitchPoint, type VocalNote } from './model'

const HOP_SECONDS = 0.010
const YIN_THRESHOLD = 0.21

function median(numbers: number[]) {
  const sorted = [...numbers].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

export function detectNotes(input: Float32Array, inputRate: number): VocalNote[] {
  const factor = Math.max(1, Math.floor(inputRate / 16_000))
  const sampleRate = inputRate / factor
  const rawLength = Math.floor(input.length / factor)
  const samples = new Float32Array(rawLength)

  // High-pass filter (~70 Hz) + anti-aliased downsample to remove mic rumble and DC bias
  const rc = 1 / (2 * Math.PI * 70)
  const dt = 1 / sampleRate
  const alpha = rc / (rc + dt)
  let prevRaw = 0
  let prevFiltered = 0
  let peak = 0

  for (let index = 0; index < rawLength; index += 1) {
    let sum = 0
    for (let offset = 0; offset < factor; offset += 1) {
      sum += input[index * factor + offset]
    }
    const avg = sum / factor
    const filtered = index === 0 ? 0 : alpha * (prevFiltered + avg - prevRaw)
    prevRaw = avg
    prevFiltered = filtered
    samples[index] = filtered
    const abs = Math.abs(filtered)
    if (abs > peak) peak = abs
  }

  const quiet = Math.max(0.00025, peak * 0.016)
  const maxLag = Math.ceil(sampleRate / 65)   // ~C2 (65 Hz)
  const minLag = Math.floor(sampleRate / 1150) // ~D6 (1150 Hz)
  const window = Math.round(sampleRate * 0.028)
  const hop = Math.round(sampleRate * HOP_SECONDS)
  const differences = new Float32Array(maxLag + 1)

  type Candidate = { pitch: number; clarity: number }
  const frameCandidates: Array<Candidate[] | null> = []

  for (let anchor = 0; anchor < samples.length; anchor += hop) {
    const start = anchor - Math.round((window + maxLag) / 2)
    let energy = 0
    const halfLag = Math.round(maxLag / 2)
    for (let i = 0; i < window; i += 1) {
      const sample = samples[start + i + halfLag] ?? 0
      energy += sample * sample
    }

    if (energy / window < quiet * quiet) {
      frameCandidates.push(null)
      continue
    }

    let total = 0
    differences[0] = 1
    for (let lag = 1; lag <= maxLag; lag += 1) {
      let sum = 0
      for (let i = 0; i < window; i += 1) {
        const diff = (samples[start + i] ?? 0) - (samples[start + i + lag] ?? 0)
        sum += diff * diff
      }
      total += sum
      differences[lag] = total > 0 ? (sum * lag) / total : 1
    }

    // Collect all local minima across the full vocal lag range so octave harmonics don't cut search short
    const candidates: Candidate[] = []
    for (let lag = Math.max(2, minLag); lag < maxLag; lag += 1) {
      const center = differences[lag]
      if (center <= YIN_THRESHOLD && center <= differences[lag - 1] && center < differences[lag + 1]) {
        const left = differences[lag - 1]
        const right = differences[lag + 1]
        const curvature = left + right - 2 * center
        const refinedLag = lag + (curvature > 0 ? (left - right) / (2 * curvature) : 0)
        const pitch = 69 + 12 * Math.log2(sampleRate / refinedLag / 440)
        candidates.push({ pitch, clarity: 1 - center })
      }
    }

    if (!candidates.length) {
      // Fallback: pick global minimum if reasonably periodic
      let bestLag = -1
      let bestVal = 0.28
      for (let lag = Math.max(2, minLag); lag < maxLag; lag += 1) {
        if (differences[lag] < bestVal && differences[lag] <= differences[lag - 1] && differences[lag] < differences[lag + 1]) {
          bestVal = differences[lag]
          bestLag = lag
        }
      }
      if (bestLag === -1) {
        frameCandidates.push(null)
        continue
      }
      const left = differences[bestLag - 1]
      const center = differences[bestLag]
      const right = differences[bestLag + 1]
      const curvature = left + right - 2 * center
      const refinedLag = bestLag + (curvature > 0 ? (left - right) / (2 * curvature) : 0)
      candidates.push({
        pitch: 69 + 12 * Math.log2(sampleRate / refinedLag / 440),
        clarity: 1 - center,
      })
    }

    frameCandidates.push(candidates)
  }

  // Resolve octave continuity across frames (prevents sudden ±12 semitone jumps on harmonics)
  let prevTrackedPitch: number | null = null
  const frames: Array<number | null> = frameCandidates.map(candidates => {
    if (!candidates || !candidates.length) {
      prevTrackedPitch = null
      return null
    }
    if (candidates.length === 1) {
      prevTrackedPitch = candidates[0].pitch
      return candidates[0].pitch
    }

    let bestChoice = candidates[0]
    let bestScore = -Infinity
    for (const cand of candidates) {
      // Slightly favor lower fundamental lags over upper octave harmonics when clarity is close
      let score = cand.clarity * 1.4 - cand.pitch * 0.004
      if (prevTrackedPitch !== null) {
        const dist = Math.abs(cand.pitch - prevTrackedPitch)
        const octaveDist = Math.abs(dist - 12)
        if (octaveDist < 0.85) score -= 0.45
        else score -= Math.min(dist, 12) * 0.045
      }
      if (score > bestScore) {
        bestScore = score
        bestChoice = cand
      }
    }
    prevTrackedPitch = bestChoice.pitch
    return bestChoice.pitch
  })

  // Bridge tiny 1-2 frame consonant dropouts & apply 5-frame median smoothing
  const bridged = frames.map((pitch, index) => {
    if (pitch !== null) return pitch
    const prev1 = frames[index - 1]
    const next1 = frames[index + 1]
    if (prev1 != null && next1 != null && Math.abs(prev1 - next1) < 0.85) {
      return (prev1 + next1) / 2
    }
    const prev2 = frames[index - 2]
    const next2 = frames[index + 2]
    if (prev1 != null && next2 != null && Math.abs(prev1 - next2) < 0.75) {
      return prev1 + (next2 - prev1) / 3
    }
    if (prev2 != null && next1 != null && Math.abs(prev2 - next1) < 0.75) {
      return prev2 + ((next1 - prev2) * 2) / 3
    }
    return null
  })

  const smoothed = bridged.map((pitch, index) => {
    if (pitch === null) return null
    const neighbors = bridged
      .slice(Math.max(0, index - 2), index + 3)
      .filter((value): value is number => value !== null)
    return neighbors.length >= 3 ? median(neighbors) : pitch
  })

  // Segment into clean musical notes using semitone hysteresis (avoids splitting vibrato)
  const notes: VocalNote[] = []
  const frameTime = hop / sampleRate
  const duration = input.length / inputRate
  let contour: PitchPoint[] = []
  let pendingSplit = 0

  function finish() {
    if (!contour.length) return
    const start = Math.max(0, contour[0].time - frameTime / 2)
    const end = Math.min(duration, contour[contour.length - 1].time + frameTime / 2)
    if (end - start >= MIN_NOTE_SECONDS) {
      const typicalPitch = median(contour.map(point => point.pitch))
      notes.push(newNote('vocal-' + (notes.length + 1), start, end, typicalPitch, contour))
    }
    contour = []
    pendingSplit = 0
  }

  smoothed.forEach((pitch, index) => {
    if (pitch === null) {
      finish()
      return
    }

    if (contour.length >= 4) {
      const currentCenter = median(contour.slice(-8).map(p => p.pitch))
      if (Math.abs(pitch - currentCenter) > 0.82) {
        pendingSplit += 1
        if (pendingSplit >= 3) {
          // Trim the 2 transition frames from the previous note and start the new note cleanly
          const carried = contour.splice(-2)
          finish()
          contour = carried
        }
      } else {
        pendingSplit = 0
      }
    }

    const measured = bridged[index]
    contour.push({
      time: index * frameTime,
      pitch: measured !== null && Math.abs(measured - pitch) < 1.1 ? measured : pitch,
    })
  })
  finish()
  return notes
}
