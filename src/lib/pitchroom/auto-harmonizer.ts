import {
  clamp,
  MAX_PITCH,
  MIN_PITCH,
  noteName,
  ROOT_NAMES,
  SCALE_LABELS,
  type ScaleMode,
  type VocalNote,
} from '@/lib/pitchroom/model'
import type { ResolvedChord } from '@/components/chord-harmonizer'

export type AutoHarmonizeVibe = 'pop-clean' | 'rb-dreamy' | 'anthemic-stack' | 'moody-cinematic'
export type AutoHarmonizeDensity = 'subtle' | 'full' | 'huge'
export type AutoHarmonizeRhythm = 'follow-lead' | 'bar-pad'
export type AutoHarmonizeDirection = 'above' | 'below' | 'both'

export type AutoHarmonizeOptions = {
  vibe: AutoHarmonizeVibe
  density: AutoHarmonizeDensity
  rhythm: AutoHarmonizeRhythm
  direction?: AutoHarmonizeDirection
  root: number
  mode: ScaleMode
  bpm: number
}

const SCALE_INTERVALS: Record<ScaleMode, number[]> = {
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10],
  pentatonicMajor: [0, 2, 4, 7, 9],
  pentatonicMinor: [0, 3, 5, 7, 10],
  blues: [0, 3, 5, 6, 7, 10],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  melodicMinor: [0, 2, 3, 5, 7, 9, 11],
}

function intervalsForVibe(vibe: AutoHarmonizeVibe, degreeIndex: number): {
  suffix: string
  label: string
  intervals: number[]
} {
  if (vibe === 'rb-dreamy') {
    if (degreeIndex === 0 || degreeIndex === 3) {
      return { suffix: 'maj9', label: 'Major 9th', intervals: [0, 4, 7, 11, 14] }
    }
    if (degreeIndex === 4) {
      return { suffix: '13sus', label: '13th / Sus', intervals: [0, 5, 7, 10, 16] }
    }
    return { suffix: 'm9', label: 'Minor 9th', intervals: [0, 3, 7, 10, 14] }
  }

  if (vibe === 'moody-cinematic') {
    if (degreeIndex === 0 || degreeIndex === 5) {
      return { suffix: 'madd9', label: 'Minor Add 9', intervals: [0, 3, 7, 14] }
    }
    return { suffix: 'sus2', label: 'Suspended 2nd', intervals: [0, 2, 7, 12] }
  }

  if (vibe === 'anthemic-stack') {
    return { suffix: '5+8', label: 'Power + Octave', intervals: [0, 7, 12, 19] }
  }

  if (degreeIndex === 4) {
    return { suffix: '7', label: 'Dominant 7th', intervals: [0, 4, 7, 10] }
  }
  return { suffix: 'maj', label: 'Triad', intervals: [0, 4, 7] }
}

function buildDiatonicChords(root: number, mode: ScaleMode, vibe: AutoHarmonizeVibe): ResolvedChord[] {
  const scale = SCALE_INTERVALS[mode] ?? SCALE_INTERVALS.major
  const rootName = ROOT_NAMES[((root % 12) + 12) % 12]
  const modeLabel = SCALE_LABELS[mode] ?? 'Scale'

  return scale.map((semiOffset, idx) => {
    const chordRootIndex = (((root + semiOffset) % 12) + 12) % 12
    const chordRootName = ROOT_NAMES[chordRootIndex]
    const spec = intervalsForVibe(vibe, idx)
    const name = `${chordRootName}${spec.suffix === 'maj' ? '' : spec.suffix}`
    return {
      id: `auto-${rootName}-${mode}-${idx}-${vibe}`,
      name,
      fullLabel: `${chordRootName} ${spec.label} (${rootName} ${modeLabel})`,
      rootIndex: chordRootIndex,
      intervals: spec.intervals,
    }
  })
}

function scoreChordForNotes(chord: ResolvedChord, slice: VocalNote[]): number {
  const allowedPitchClasses = new Set(
    chord.intervals.map(iv => (((chord.rootIndex + iv) % 12) + 12) % 12),
  )
  let score = 0
  for (const n of slice) {
    const pc = (((n.pitch % 12) + 12) % 12)
    const dur = Math.max(0.05, n.end - n.start)
    if (allowedPitchClasses.has(pc)) {
      score += dur * 2
    } else if (allowedPitchClasses.has((pc + 1) % 12) || allowedPitchClasses.has((pc + 11) % 12)) {
      score += dur * 0.4
    }
  }
  return score
}

function voicingOffsetsForOptions(
  density: AutoHarmonizeDensity,
  vibe: AutoHarmonizeVibe,
  direction: AutoHarmonizeDirection = 'above',
): number[] {
  const highOffsets =
    density === 'subtle'
      ? vibe === 'moody-cinematic'
        ? [7]
        : [4, 7]
      : [4, 7, 12]

  const lowOffsets =
    density === 'subtle'
      ? vibe === 'moody-cinematic'
        ? [-5]
        : [-4, -5]
      : density === 'huge'
        ? [-12, -7, -5, -4, -3]
        : [-5, -4, -12]

  if (direction === 'below') {
    return lowOffsets
  }
  if (direction === 'both') {
    return [...lowOffsets, ...highOffsets]
  }
  return density === 'huge' ? [-12, -5, ...highOffsets] : highOffsets
}

export function generateAutoHarmonies(
  notes: VocalNote[],
  options: AutoHarmonizeOptions,
): { harmonyNotes: VocalNote[]; barCount: number } {
  const leadNotes = notes.filter(n => !n.harmony)
  if (!leadNotes.length) return { harmonyNotes: [], barCount: 0 }

  const safeBpm = Math.max(40, Math.min(240, options.bpm || 120))
  const secondsPerBeat = 60 / safeBpm
  const secondsPerBar = secondsPerBeat * 4

  const maxEnd = Math.max(...leadNotes.map(n => n.end))
  const barCount = Math.max(1, Math.ceil(maxEnd / secondsPerBar))
  const chords = buildDiatonicChords(options.root, options.mode, options.vibe)
  const direction = options.direction ?? 'above'
  const offsets = voicingOffsetsForOptions(options.density, options.vibe, direction)

  const gainByDensity: Record<AutoHarmonizeDensity, number> = {
    subtle: -11,
    full: -9,
    huge: -10,
  }
  const baseGain = gainByDensity[options.density]
  const created: VocalNote[] = []

  for (let bar = 0; bar < barCount; bar++) {
    const barStart = bar * secondsPerBar
    const barEnd = (bar + 1) * secondsPerBar
    const barNotes = leadNotes.filter(n => n.end > barStart && n.start < barEnd)
    if (!barNotes.length) continue

    let bestChord = chords[0]
    let bestScore = -Infinity
    for (const c of chords) {
      const s = scoreChordForNotes(c, barNotes)
      if (s > bestScore) {
        bestScore = s
        bestChord = c
      }
    }

    const chordPitchClasses = bestChord.intervals.map(
      iv => (((bestChord.rootIndex + iv) % 12) + 12) % 12,
    )

    if (options.rhythm === 'bar-pad') {
      const anchorPitch = barNotes[0].pitch
      for (const offset of offsets) {
        let target = clamp(anchorPitch + offset, MIN_PITCH, MAX_PITCH)
        const targetPc = (((target % 12) + 12) % 12)
        if (!chordPitchClasses.includes(targetPc)) {
          const snappedUp = clamp(target + 1, MIN_PITCH, MAX_PITCH)
          const snappedDown = clamp(target - 1, MIN_PITCH, MAX_PITCH)
          if (chordPitchClasses.includes((((snappedUp % 12) + 12) % 12))) {
            target = snappedUp
          } else if (chordPitchClasses.includes((((snappedDown % 12) + 12) % 12))) {
            target = snappedDown
          }
        }
        if (target === anchorPitch) continue
        created.push({
          ...barNotes[0],
          id: crypto.randomUUID(),
          start: barStart,
          end: Math.max(barStart + 0.2, Math.min(barEnd, maxEnd)),
          pitch: target,
          harmony: true,
          gain: baseGain - 1,
          tuneCents: barNotes[0].tuneCents ?? 0,
          slideMs: options.vibe === 'rb-dreamy' ? 90 : 30,
        })
      }
    } else {
      for (const base of barNotes) {
        for (const offset of offsets) {
          let target = clamp(base.pitch + offset, MIN_PITCH, MAX_PITCH)
          const targetPc = (((target % 12) + 12) % 12)
          if (!chordPitchClasses.includes(targetPc)) {
            const snappedUp = clamp(target + 1, MIN_PITCH, MAX_PITCH)
            const snappedDown = clamp(target - 1, MIN_PITCH, MAX_PITCH)
            if (chordPitchClasses.includes((((snappedUp % 12) + 12) % 12))) {
              target = snappedUp
            } else if (chordPitchClasses.includes((((snappedDown % 12) + 12) % 12))) {
              target = snappedDown
            }
          }
          if (target === base.pitch) continue
          created.push({
            ...base,
            id: crypto.randomUUID(),
            pitch: target,
            harmony: true,
            gain: baseGain,
            tuneCents: base.tuneCents ?? 0,
            slideMs: options.vibe === 'rb-dreamy' ? 60 : 0,
          })
        }
      }
    }
  }

  return { harmonyNotes: created, barCount }
}

export function describeChordSummary(notes: VocalNote[], options: AutoHarmonizeOptions): string {
  const { harmonyNotes, barCount } = generateAutoHarmonies(notes, options)
  const rootLabel = ROOT_NAMES[((options.root % 12) + 12) % 12]
  const modeLabel = SCALE_LABELS[options.mode] ?? 'Scale'
  const directionLabel =
    options.direction === 'below'
      ? 'below lead'
      : options.direction === 'both'
        ? 'low & high'
        : 'above lead'
  const samplePitches = harmonyNotes.slice(0, 4).map(n => noteName(n.pitch)).join(', ')
  return `${harmonyNotes.length} harmony notes (${directionLabel}) across ${barCount} bar(s) in ${rootLabel} ${modeLabel} @ ${Math.round(options.bpm)} BPM${samplePitches ? ` (${samplePitches}…)` : ''}.`
}
