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

export type AutoHarmonizeOptions = {
  vibe: AutoHarmonizeVibe
  density: AutoHarmonizeDensity
  rhythm: AutoHarmonizeRhythm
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

  // Default: pop-clean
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

function voicingOffsetsForDensity(density: AutoHarmonizeDensity, vibe: AutoHarmonizeVibe): number[] {
  if (density === 'subtle') {
    return vibe === 'moody-cinematic' ? [7, -5] : [4, 7]
  }
  if (density === 'huge') {
    return [-12, -5, 4, 7, 12]
  }
  return [4, 7, 12]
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
  const offsets = voicingOffsetsForDensity(options.density, options.vibe)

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

    if (options.rhythm === 'bar-pad') {
      const anchorPitch = barNotes[0].pitch
      for (const offset of offsets) {
        const target = clamp(anchorPitch + offset, MIN_PITCH, MAX_PITCH)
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
        const chordPitchClasses = bestChord.intervals.map(
          iv => (((bestChord.rootIndex + iv) % 12) + 12) % 12,
        )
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
  const samplePitches = harmonyNotes.slice(0, 4).map(n => noteName(n.pitch)).join(', ')
  return `${harmonyNotes.length} harmony notes across ${barCount} bar(s) in ${rootLabel} ${modeLabel} @ ${Math.round(options.bpm)} BPM${samplePitches ? ` (${samplePitches}…)` : ''}.`
}
```[cite: 2, 3]

### 2. Create `src/components/auto-harmonizer-modal.tsx`

```tsx
'use client'

import { useEffect, useState } from 'react'
import { Sparkles } from 'lucide-react'
import {
  ROOT_NAMES,
  SCALE_LABELS,
  type ScaleMode,
  type VocalNote,
} from '@/lib/pitchroom/model'
import {
  describeChordSummary,
  generateAutoHarmonies,
  type AutoHarmonizeDensity,
  type AutoHarmonizeRhythm,
  type AutoHarmonizeVibe,
} from '@/lib/pitchroom/auto-harmonizer'

const VIBE_OPTIONS: { id: AutoHarmonizeVibe; title: string; desc: string }[] = [
  { id: 'pop-clean', title: 'Pop & Clean', desc: 'Bright triads & 7ths that sit right behind a lead.' },
  { id: 'rb-dreamy', title: 'R&B & Dreamy', desc: 'Lush 9ths, sus colors, and gentle glide.' },
  { id: 'anthemic-stack', title: 'Anthemic Stack', desc: 'Wide octaves & fifths for big choruses.' },
  { id: 'moody-cinematic', title: 'Moody & Cinematic', desc: 'Add9 & suspended voicings with low space.' },
]

const DENSITY_OPTIONS: { id: AutoHarmonizeDensity; label: string; hint: string }[] = [
  { id: 'subtle', label: 'Subtle', hint: '2 voices' },
  { id: 'full', label: 'Full', hint: '3 voices' },
  { id: 'huge', label: 'Huge Stack', hint: '5 voices' },
]

const RHYTHM_OPTIONS: { id: AutoHarmonizeRhythm; label: string; hint: string }[] = [
  { id: 'follow-lead', label: 'Follow lead phrasing', hint: 'Matches note timing' },
  { id: 'bar-pad', label: 'Sustained bar pads', hint: 'Smooth per-bar chords' },
]

export function AutoHarmonizerModal({
  open,
  notes,
  defaultRoot,
  defaultMode,
  bpm,
  onClose,
  onApply,
}: {
  open: boolean
  notes: VocalNote[]
  defaultRoot: number
  defaultMode: ScaleMode
  bpm: number
  onClose: () => void
  onApply: (harmonyNotes: VocalNote[], summary: string) => void
}) {
  const [vibe, setVibe] = useState<AutoHarmonizeVibe>('pop-clean')
  const [density, setDensity] = useState<AutoHarmonizeDensity>('full')
  const [rhythm, setRhythm] = useState<AutoHarmonizeRhythm>('follow-lead')
  const [root, setRoot] = useState<number>(defaultRoot)
  const [mode, setMode] = useState<ScaleMode>(
    defaultMode === 'chromatic' ? 'major' : defaultMode,
  )

  useEffect(() => {
    if (open) {
      setRoot(defaultRoot)
      setMode(defaultMode === 'chromatic' ? 'major' : defaultMode)
    }
  }, [open, defaultRoot, defaultMode])

  if (!open) return null

  const options = { vibe, density, rhythm, root, mode, bpm }
  const summary = describeChordSummary(notes, options)

  function handleGenerate() {
    const { harmonyNotes } = generateAutoHarmonies(notes, options)
    onApply(harmonyNotes, summary)
    onClose()
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Auto-Harmonizer"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 85,
        background: 'rgba(20, 17, 29, 0.55)',
        backdropFilter: 'blur(4px)',
        display: 'grid',
        placeItems: 'center',
        padding: 16,
      }}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 500,
          background: '#ffffff',
          borderRadius: 18,
          border: '1px solid rgba(34, 29, 46, 0.12)',
          boxShadow: '0 24px 60px rgba(20, 17, 29, 0.24)',
          padding: '22px 24px',
          color: '#1b152a',
          display: 'grid',
          gap: 14,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <div style={{
              width: 34,
              height: 34,
              borderRadius: 10,
              background: '#f1ebff',
              color: '#6841cf',
              display: 'grid',
              placeItems: 'center',
            }}>
              <Sparkles size={18} aria-hidden="true" />
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>Auto-Harmonizer</h2>
              <p style={{ margin: 0, fontSize: 12, color: '#645c73' }}>
                Detected {Math.round(bpm)} BPM · {notes.filter(n => !n.harmony).length} lead notes
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close auto-harmonizer"
            style={{
              background: '#f3effa',
              border: 'none',
              borderRadius: 8,
              width: 30,
              height: 30,
              cursor: 'pointer',
              fontWeight: 700,
              color: '#4e465e',
            }}
          >
            ✕
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <label style={{ display: 'grid', gap: 4, fontSize: 12, fontWeight: 600 }}>
            <span>Key root</span>
            <select
              value={root}
              onChange={e => setRoot(Number(e.target.value))}
              style={{ height: 34, borderRadius: 8, border: '1px solid #d9d1ea', padding: '0 8px', background: '#fff' }}
            >
              {ROOT_NAMES.map((name, i) => (
                <option key={name} value={i}>{name}</option>
              ))}
            </select>
          </label>
          <label style={{ display: 'grid', gap: 4, fontSize: 12, fontWeight: 600 }}>
            <span>Scale / tonality</span>
            <select
              value={mode}
              onChange={e => setMode(e.target.value as ScaleMode)}
              style={{ height: 34, borderRadius: 8, border: '1px solid #d9d1ea', padding: '0 8px', background: '#fff' }}
            >
              {(Object.keys(SCALE_LABELS) as ScaleMode[]).map(m => (
                <option key={m} value={m}>{SCALE_LABELS[m]}</option>
              ))}
            </select>
          </label>
        </div>

        <div style={{ display: 'grid', gap: 6 }}>
          <span style={{ fontSize: 12, fontWeight: 700 }}>1. What vibe should the harmonies have?</span>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            {VIBE_OPTIONS.map(item => {
              const active = vibe === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setVibe(item.id)}
                  style={{
                    padding: '9px 10px',
                    borderRadius: 10,
                    textAlign: 'left',
                    cursor: 'pointer',
                    border: active ? '1.5px solid #6841cf' : '1px solid #e2dbed',
                    background: active ? '#f4efff' : '#faf8fe',
                  }}
                >
                  <div style={{ fontSize: 12.5, fontWeight: 700, color: '#1e192b' }}>{item.title}</div>
                  <div style={{ fontSize: 11, color: '#645c73', marginTop: 2 }}>{item.desc}</div>
                </button>
              )
            })}
          </div>
        </div>

        <div style={{ display: 'grid', gap: 6 }}>
          <span style={{ fontSize: 12, fontWeight: 700 }}>2. How thick should the stack feel?</span>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
            {DENSITY_OPTIONS.map(item => {
              const active = density === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setDensity(item.id)}
                  style={{
                    padding: '8px',
                    borderRadius: 9,
                    cursor: 'pointer',
                    border: active ? '1.5px solid #6841cf' : '1px solid #e2dbed',
                    background: active ? '#f4efff' : '#fff',
                  }}
                >
                  <div style={{ fontSize: 12, fontWeight: 700 }}>{item.label}</div>
                  <div style={{ fontSize: 10.5, color: '#645c73' }}>{item.hint}</div>
                </button>
              )
            })}
          </div>
        </div>

        <div style={{ display: 'grid', gap: 6 }}>
          <span style={{ fontSize: 12, fontWeight: 700 }}>3. How should they move with the vocal?</span>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            {RHYTHM_OPTIONS.map(item => {
              const active = rhythm === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setRhythm(item.id)}
                  style={{
                    padding: '8px 10px',
                    borderRadius: 9,
                    textAlign: 'left',
                    cursor: 'pointer',
                    border: active ? '1.5px solid #6841cf' : '1px solid #e2dbed',
                    background: active ? '#f4efff' : '#fff',
                  }}
                >
                  <div style={{ fontSize: 12, fontWeight: 700 }}>{item.label}</div>
                  <div style={{ fontSize: 10.5, color: '#645c73' }}>{item.hint}</div>
                </button>
              )
            })}
          </div>
        </div>

        <div style={{
          padding: '9px 11px',
          borderRadius: 9,
          background: '#f8f6fc',
          border: '1px solid #e7e0f4',
          fontSize: 12,
          color: '#4e465e',
        }}>
          {summary}
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="pr-button" onClick={onClose}>Cancel</button>
          <button
            type="button"
            className="pr-button pr-primary"
            disabled={!notes.some(n => !n.harmony)}
            onClick={handleGenerate}
          >
            <Sparkles size={15} aria-hidden="true" />
            <span>Generate harmonies</span>
          </button>
        </div>
      </div>
    </div>
  )
}
