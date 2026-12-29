import { MIN_NOTE_SECONDS, newNote, type PitchPoint, type VocalNote } from './model'

const HOP_SECONDS = 0.01
const YIN_THRESHOLD = 0.18
const MIN_STABLE_NOTE_SECONDS = Math.max(MIN_NOTE_SECONDS, 0.08)

function median(numbers: number[]) {
  if (!numbers.length) return 0
  const sorted = [...numbers].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
}

function parabolicLag(cmndf: Float32Array, lag: number): number {
  const left = cmndf[lag - 1]
  const center = cmndf[lag]
  const right = cmndf[lag + 1]
  const denom = left + right - 2 * center
  if (denom <= 1e-9) return lag
  const delta = Math.max(-0.5, Math.min(0.5, (left - right) / (2 * denom)))
  return lag + delta
}

function lagToMidi(lag: number, sampleRate: number): number {
  const freq = sampleRate / Math.max(1, lag)
  return 69 + 12 * Math.log2(freq / 440)
}

export function detectNotes(input: Float32Array, inputRate: number): VocalNote[] {
  if (!input.length || inputRate <= 0) return []

  const factor = Math.max(1, Math.floor(inputRate / 16_000))
  const sampleRate = inputRate / factor
  const rawLength = Math.floor(input.length / factor)
  if (rawLength < 64) return []

  const samples = new Float32Array(rawLength)

  // 75 Hz high-pass filter + decimation to strip rumble/DC while keeping vocal fundamentals
  const rc = 1 / (2 * Math.PI * 75)
  const dt = 1 / sampleRate
  const alpha = rc / (rc + dt)
  let prevRaw = 0
  let prevFiltered = 0
  let sumSq = 0

  for (let i = 0; i < rawLength; i += 1) {
    let acc = 0
    for (let k = 0; k < factor; k += 1) {
      acc += input[i * factor + k]
    }
    const avg = acc / factor
    const y = i === 0 ? 0 : alpha * (prevFiltered + avg - prevRaw)
    prevRaw = avg
    prevFiltered = y
    samples[i] = y
    sumSq += y * y
  }

  const rmsGlobal = Math.sqrt(sumSq / rawLength)
  const quietRms = Math.max(0.0012, rmsGlobal * 0.08)

  const minLag = Math.max(2, Math.floor(sampleRate / 1050)) // ~C6
  const maxLag = Math.min(rawLength - 2, Math.ceil(sampleRate / 70)) // ~C#2
  const windowSize = Math.min(rawLength - maxLag - 1, Math.round(sampleRate * 0.032))
  const hop = Math.max(1, Math.round(sampleRate * HOP_SECONDS))

  if (windowSize < 16 || maxLag <= minLag) return []

  const cmndf = new Float32Array(maxLag + 1)
  type PitchCandidate = { midi: number; lag: number; score: number }
  const frameCandidates: Array<PitchCandidate[] | null> = []

  for (let anchor = 0; anchor < rawLength; anchor += hop) {
    const start = anchor - Math.floor(windowSize / 2)
    if (start < 0 || start + windowSize + maxLag >= rawLength) {
      frameCandidates.push(null)
      continue
    }

    let frameEnergy = 0
    for (let i = 0; i < windowSize; i += 1) {
      const s = samples[start + i]
      frameEnergy += s * s
    }
    const frameRms = Math.sqrt(frameEnergy / windowSize)
    if (frameRms < quietRms) {
      frameCandidates.push(null)
      continue
    }

    let runningSum = 0
    cmndf[0] = 1
    for (let lag = 1; lag <= maxLag; lag += 1) {
      let diffSum = 0
      for (let i = 0; i < windowSize; i += 1) {
        const d = samples[start + i] - samples[start + i + lag]
        diffSum += d * d
      }
      runningSum += diffSum
      cmndf[lag] = runningSum > 0 ? (diffSum * lag) / runningSum : 1
    }

    const candidates: PitchCandidate[] = []
    for (let lag = minLag + 1; lag < maxLag; lag += 1) {
      const val = cmndf[lag]
      if (val <= YIN_THRESHOLD && val <= cmndf[lag - 1] && val <= cmndf[lag + 1]) {
        const refined = parabolicLag(cmndf, lag)
        const midi = lagToMidi(refined, sampleRate)
        if (Number.isFinite(midi) && midi >= 36 && midi <= 96) {
          // Prefer lower fundamental lags when multiple dips are valid
          const clarity = 1 - val
          const fundamentalBias = (lag / maxLag) * 0.14
          candidates.push({ midi, lag: refined, score: clarity + fundamentalBias })
        }
      }
    }

    if (!candidates.length) {
      let bestLag = -1
      let bestVal = 0.24
      for (let lag = minLag + 1; lag < maxLag; lag += 1) {
        if (cmndf[lag] < bestVal && cmndf[lag] <= cmndf[lag - 1] && cmndf[lag] <= cmndf[lag + 1]) {
          bestVal = cmndf[lag]
          bestLag = lag
        }
      }
      if (bestLag === -1) {
        frameCandidates.push(null)
        continue
      }
      const refined = parabolicLag(cmndf, bestLag)
      const midi = lagToMidi(refined, sampleRate)
      if (!Number.isFinite(midi) || midi < 36 || midi > 96) {
        frameCandidates.push(null)
        continue
      }
      candidates.push({ midi, lag: refined, score: 1 - bestVal })
    }

    frameCandidates.push(candidates)
  }

  // Track fundamental with octave-lock protection against 2nd/3rd harmonic jumps
  let prevMidi: number | null = null
  const tracked: Array<number | null> = frameCandidates.map(cands => {
    if (!cands || !cands.length) {
      prevMidi = null
      return null
    }

    const expanded: PitchCandidate[] = [...cands]
    if (prevMidi !== null) {
      for (const c of cands) {
        // If candidate is ~1 octave above previous tracked pitch, test octave-down fundamental
        if (c.midi - prevMidi > 9.5 && c.midi - 12 >= 36) {
          expanded.push({ midi: c.midi - 12, lag: c.lag * 2, score: c.score * 0.96 })
        }
      }
    }

    let best = expanded[0]
    let bestTotal = -Infinity
    for (const c of expanded) {
      let total = c.score
      if (prevMidi !== null) {
        const diff = c.midi - prevMidi
        const absDiff = Math.abs(diff)
        if (absDiff <= 1.25) {
          total += 0.75
        } else if (Math.abs(absDiff - 12) < 1.1) {
          // Heavily penalize jumping up an octave onto a harmonic
          total -= diff > 0 ? 1.45 : 0.65
        } else {
          total -= Math.min(absDiff, 12) * 0.06
        }
      }
      if (total > bestTotal) {
        bestTotal = total
        best = c
      }
    }

    prevMidi = best.midi
    return best.midi
  })

  // Bridge brief 1-2 frame consonant dropouts on steady pitch
  const bridged = tracked.map((pitch, idx) => {
    if (pitch !== null) return pitch
    const prev = tracked[idx - 1]
    const next = tracked[idx + 1]
    if (prev != null && next != null && Math.abs(prev - next) <= 0.8) {
      return (prev + next) / 2
    }
    return null
  })

  // Smooth contour with a 5-frame median filter
  const smoothed = bridged.map((pitch, idx) => {
    if (pitch === null) return null
    const win: number[] = []
    for (let j = Math.max(0, idx - 2); j <= Math.min(bridged.length - 1, idx + 2); j += 1) {
      const v = bridged[j]
      if (v !== null) win.push(v)
    }
    return win.length >= 3 ? median(win) : pitch
  })

  // Segment into notes using semitone hysteresis so vibrato doesn't chop notes into pieces
  const notes: VocalNote[] = []
  const frameTime = hop / sampleRate
  const totalDuration = input.length / inputRate
  let contour: PitchPoint[] = []
  let splitCount = 0

  const flush = () => {
    if (!contour.length) return
    const start = Math.max(0, contour[0].time - frameTime * 0.5)
    const end = Math.min(totalDuration, contour[contour.length - 1].time + frameTime * 0.5)
    if (end - start >= MIN_STABLE_NOTE_SECONDS) {
      const centerPitch = median(contour.map(p => p.pitch))
      notes.push(newNote(`vocal-${notes.length + 1}`, start, end, centerPitch, contour))
    }
    contour = []
    splitCount = 0
  }

  smoothed.forEach((pitch, idx) => {
    if (pitch === null) {
      flush()
      return
    }

    if (contour.length >= 4) {
      const recentCenter = median(contour.slice(-8).map(p => p.pitch))
      if (Math.abs(pitch - recentCenter) > 0.85) {
        splitCount += 1
        if (splitCount >= 3) {
          const carry = contour.splice(-2)
          flush()
          contour = carry
        }
      } else {
        splitCount = 0
      }
    }

    const raw = bridged[idx]
    const pointPitch = raw !== null && Math.abs(raw - pitch) <= 1.0 ? raw : pitch
    contour.push({ time: idx * frameTime, pitch: pointPitch })
  })

  flush()
  return notes
}
