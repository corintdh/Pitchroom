export type PitchPoint = { time: number; pitch: number }

export type VocalNote = {
  id: string
  start: number
  end: number
  pitch: number
  originalPitch: number
  contour: PitchPoint[]
  vibrato: number
  gain: number
  harmony: boolean
  tuneCents?: number
  slideMs?: number
}

export type AudioTrack = { sampleRate: number; channels: Float32Array[] }

export type ScaleMode =
  | 'chromatic'
  | 'major'
  | 'minor'
  | 'harmonicMinor'
  | 'melodicMinor'
  | 'majorPentatonic'
  | 'minorPentatonic'
  | 'dorian'
  | 'mixolydian'

export const ROOT_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'] as const

export const SCALE_LABELS: Record<ScaleMode, string> = {
  chromatic: 'Chromatic (Off)',
  major: 'Major',
  minor: 'Natural Minor',
  harmonicMinor: 'Harmonic Minor',
  melodicMinor: 'Melodic Minor',
  majorPentatonic: 'Major Pentatonic',
  minorPentatonic: 'Minor Pentatonic',
  dorian: 'Dorian',
  mixolydian: 'Mixolydian',
}

const SCALE_INTERVALS: Record<ScaleMode, number[]> = {
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  melodicMinor: [0, 2, 3, 5, 7, 9, 11],
  majorPentatonic: [0, 2, 4, 7, 9],
  minorPentatonic: [0, 3, 5, 7, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
}

export const MIN_PITCH = 24
export const MAX_PITCH = 96
export const MAX_SECONDS = 86_400
export const MIN_NOTE_SECONDS = 0.065

export function noteName(pitch: number) {
  return ROOT_NAMES[((pitch % 12) + 12) % 12] + (Math.floor(pitch / 12) - 1)
}

export function pitchFrequency(pitch: number) {
  return 440 * 2 ** ((pitch - 69) / 12)
}

export function trackDuration(track: AudioTrack) {
  return track.channels[0].length / track.sampleRate
}

export function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

export function snapPitchToScale(pitch: number, root: number, mode: ScaleMode): number {
  if (mode === 'chromatic') return clamp(Math.round(pitch), MIN_PITCH, MAX_PITCH)
  const intervals = SCALE_INTERVALS[mode]
  let best = clamp(Math.round(pitch), MIN_PITCH, MAX_PITCH)
  let bestDist = Infinity
  for (let candidate = MIN_PITCH; candidate <= MAX_PITCH; candidate += 1) {
    const semitone = (((candidate - root) % 12) + 12) % 12
    if (!intervals.includes(semitone)) continue
    const dist = Math.abs(candidate - pitch)
    if (dist < bestDist) {
      bestDist = dist
      best = candidate
    }
  }
  return best
}

const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]

function pearsonCorrelation(xs: number[], ys: number[]): number {
  const n = xs.length
  const meanX = xs.reduce((a, b) => a + b, 0) / n
  const meanY = ys.reduce((a, b) => a + b, 0) / n
  let num = 0
  let denX = 0
  let denY = 0
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i] - meanX
    const dy = ys[i] - meanY
    num += dx * dy
    denX += dx * dx
    denY += dy * dy
  }
  const den = Math.sqrt(denX * denY)
  return den > 0 ? num / den : -1
}

export function detectKey(notes: VocalNote[]): { root: number; mode: 'major' | 'minor'; label: string } | null {
  const lead = notes.filter(n => !n.harmony && n.end - n.start >= 0.06).sort((a, b) => a.start - b.start)
  if (!lead.length) return null

  const weights = Array.from({ length: 12 }, () => 0)
  let totalWeight = 0

  for (let i = 0; i < lead.length; i += 1) {
    const note = lead[i]
    const pc = (((note.pitch % 12) + 12) % 12)
    const dur = Math.max(0.06, note.end - note.start)
    const isFirst = i === 0
    const isLast = i === lead.length - 1
    const edgeBonus = isLast ? 1.45 : isFirst ? 1.25 : 1.0
    const w = (dur ** 1.5) * edgeBonus
    weights[pc] += w
    totalWeight += w
  }

  if (totalWeight <= 0) return null

  let bestRoot = 0
  let bestMode: 'major' | 'minor' = 'major'
  let bestScore = -Infinity

  const candidateModes: Array<{ mode: 'major' | 'minor'; intervals: number[]; profile: number[] }> = [
    { mode: 'major', intervals: SCALE_INTERVALS.major, profile: MAJOR_PROFILE },
    { mode: 'minor', intervals: SCALE_INTERVALS.minor, profile: MINOR_PROFILE },
  ]

  for (let root = 0; root < 12; root += 1) {
    const rotated = Array.from({ length: 12 }, (_, step) => weights[(root + step) % 12])

    for (const { mode, intervals, profile } of candidateModes) {
      const scaleSet = new Set(intervals)
      let inScaleWeight = 0
      let outScaleWeight = 0
      for (let step = 0; step < 12; step += 1) {
        if (scaleSet.has(step)) inScaleWeight += rotated[step]
        else outScaleWeight += rotated[step]
      }

      const corr = pearsonCorrelation(rotated, profile)
      const inScaleRatio = inScaleWeight / totalWeight
      const outScalePenalty = (outScaleWeight / totalWeight) * 0.45

      const tonicRatio = rotated[0] / totalWeight
      const fifthRatio = rotated[7] / totalWeight
      const tonicBonus = tonicRatio * 0.65 + fifthRatio * 0.25 + (rotated[0] === 0 ? -0.35 : 0)

      const combined = corr * 0.55 + inScaleRatio * 0.3 + tonicBonus - outScalePenalty
      if (combined > bestScore) {
        bestScore = combined
        bestRoot = root
        bestMode = mode
      }
    }
  }

  return {
    root: bestRoot,
    mode: bestMode,
    label: `${ROOT_NAMES[bestRoot]} ${bestMode === 'major' ? 'Major' : 'Minor'}`,
  }
}

export function detectRhythm(notes: VocalNote[]): { bpm: number; timeSignature: string } {
  const lead = notes.filter(n => !n.harmony).sort((a, b) => a.start - b.start)
  if (lead.length < 2) return { bpm: 120, timeSignature: '4/4' }

  const iois: number[] = []
  for (let i = 1; i < lead.length; i += 1) {
    const dt = lead[i].start - lead[i - 1].start
    if (dt >= 0.18 && dt <= 2.0) iois.push(dt)
  }
  if (!iois.length) return { bpm: 120, timeSignature: '4/4' }

  let bestBpm = 120
  let bestScore = -Infinity
  for (let bpm = 65; bpm <= 175; bpm += 1) {
    const beat = 60 / bpm
    let score = 0
    for (const ioi of iois) {
      const ratio = ioi / beat
      const nearestSub = Math.round(ratio * 2) / 2
      if (nearestSub > 0) {
        const error = Math.abs(ratio - nearestSub) / nearestSub
        if (error < 0.12) score += 1 - error * 4
      }
    }
    if (score > bestScore) {
      bestScore = score
      bestBpm = bpm
    }
  }

  const beat = 60 / bestBpm
  let score3 = 0
  let score4 = 0
  for (const note of lead) {
    const beatPos = note.start / beat
    const mod3 = Math.min(beatPos % 3, 3 - (beatPos % 3))
    const mod4 = Math.min(beatPos % 4, 4 - (beatPos % 4))
    if (mod3 < 0.15) score3 += 1
    if (mod4 < 0.15) score4 += 1
  }

  const timeSignature = score3 > score4 * 1.18 ? '3/4' : '4/4'
  return { bpm: bestBpm, timeSignature }
}

export function newNote(id: string, start: number, end: number, originalPitch: number, contour: PitchPoint[]): VocalNote {
  return {
    id,
    start,
    end,
    originalPitch,
    contour,
    pitch: clamp(Math.round(originalPitch), MIN_PITCH, MAX_PITCH),
    gain: 0,
    vibrato: 0,
    harmony: false,
    tuneCents: 0,
    slideMs: 0,
  }
}

export function splitNote(note: VocalNote, time: number): [VocalNote, VocalNote] | undefined {
  if (time - note.start < MIN_NOTE_SECONDS || note.end - time < MIN_NOTE_SECONDS) return
  const next = note.contour.findIndex(point => point.time >= time)
  const before = next === -1 ? note.contour.at(-1) : note.contour[next - 1]
  const after = next === -1 ? undefined : note.contour[next]
  const pitch = before && after
    ? before.pitch + (after.pitch - before.pitch) * (time - before.time) / (after.time - before.time)
    : before?.pitch ?? after?.pitch ?? note.originalPitch
  const boundary = { time, pitch }

  return [
    { ...note, end: time, contour: [...note.contour.filter(point => point.time < time), boundary] },
    { ...note, id: crypto.randomUUID(), start: time, contour: [boundary, ...note.contour.filter(point => point.time > time)] },
  ]
}
