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
  type AutoHarmonizeDirection,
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

const DIRECTION_OPTIONS: { id: AutoHarmonizeDirection; label: string; hint: string }[] = [
  { id: 'above', label: 'Above lead', hint: 'Higher voices' },
  { id: 'below', label: 'Below lead', hint: 'Low harmonies' },
  { id: 'both', label: 'Low + High', hint: 'Under & over' },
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
  const [direction, setDirection] = useState<AutoHarmonizeDirection>('above')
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

  const options = { vibe, density, direction, rhythm, root, mode, bpm }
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
          <span style={{ fontSize: 12, fontWeight: 700 }}>2. Where should the harmonies sit?</span>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
            {DIRECTION_OPTIONS.map(item => {
              const active = direction === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setDirection(item.id)}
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
          <span style={{ fontSize: 12, fontWeight: 700 }}>3. How thick should the stack feel?</span>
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
          <span style={{ fontSize: 12, fontWeight: 700 }}>4. How should they move with the vocal?</span>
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
