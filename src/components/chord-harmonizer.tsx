'use client'

import { useEffect, useMemo, useState } from 'react'
import { Bookmark, Layers, Sparkles, Trash2 } from 'lucide-react'
import { clamp, MAX_PITCH, MIN_PITCH, noteName, type VocalNote } from '@/lib/pitchroom/model'
import {
  ALL_CHORDS,
  formatChordVoicingLabels,
  SAVED_CHORDS_KEY,
  searchChordLibrary,
  type ResolvedChord,
} from '@/lib/pitchroom/chord-library'

export type { ResolvedChord }
export type ChordHarmonyDirection = 'above' | 'below' | 'both'

function resolveRootPitch(anchorPitch: number, rootIndex: number): number {
  const baseOctave = Math.floor(anchorPitch / 12)
  let rootPitch = baseOctave * 12 + rootIndex
  if (rootPitch < anchorPitch - 6) rootPitch += 12
  if (rootPitch > anchorPitch + 6) rootPitch -= 12
  return rootPitch
}

function resolveVoicingPitches(
  anchorPitch: number,
  chord: ResolvedChord,
  direction: ChordHarmonyDirection = 'above',
): number[] {
  const rootPitch = resolveRootPitch(anchorPitch, chord.rootIndex)
  const pitches: number[] = []

  if (chord.bassIndex !== undefined) {
    let bassPitch = Math.floor(rootPitch / 12) * 12 + chord.bassIndex
    while (bassPitch >= rootPitch) bassPitch -= 12
    pitches.push(clamp(bassPitch, MIN_PITCH, MAX_PITCH))
  }

  for (const semi of chord.intervals) {
    if (direction === 'above' || direction === 'both') {
      const aboveTarget = clamp(rootPitch + semi, MIN_PITCH, MAX_PITCH)
      if (!pitches.includes(aboveTarget)) pitches.push(aboveTarget)
    }

    if (direction === 'below' || direction === 'both') {
      const belowTarget =
        semi === 0
          ? clamp(rootPitch - 12, MIN_PITCH, MAX_PITCH)
          : clamp(rootPitch - semi, MIN_PITCH, MAX_PITCH)
      if (!pitches.includes(belowTarget)) pitches.push(belowTarget)
    }
  }

  return pitches
}

export function buildChordNotes(
  selectedNotes: VocalNote[],
  chord: ResolvedChord,
  direction: ChordHarmonyDirection = 'above',
): VocalNote[] {
  const created: VocalNote[] = []
  for (const base of selectedNotes) {
    const voicing = resolveVoicingPitches(base.pitch, chord, direction)
    for (const targetPitch of voicing) {
      if (targetPitch === base.pitch) continue
      created.push({
        ...base,
        id: crypto.randomUUID(),
        pitch: targetPitch,
        harmony: true,
        gain: -8,
        tuneCents: base.tuneCents ?? 0,
        slideMs: 0,
      })
    }
  }
  return created
}

export function ChordHarmonizer({
  selectedNotes,
  disabled,
  onApplyChord,
}: {
  selectedNotes: VocalNote[]
  disabled?: boolean
  onApplyChord: (chord: ResolvedChord, newNotes: VocalNote[]) => void
}) {
  const [query, setQuery] = useState('')
  const [pickedChord, setPickedChord] = useState<ResolvedChord | null>(null)
  const [savedChords, setSavedChords] = useState<ResolvedChord[]>([])
  const [direction, setDirection] = useState<ChordHarmonyDirection>('above')

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(SAVED_CHORDS_KEY)
      if (!raw) return
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        setSavedChords(parsed)
      }
    } catch {
      // ignore storage read errors
    }
  }, [])

  const anchorPitch = selectedNotes[0]?.pitch
  const matches = useMemo(
    () => searchChordLibrary(query, anchorPitch, savedChords, 12),
    [query, anchorPitch, savedChords],
  )

  const activeChord = pickedChord ?? matches[0] ?? ALL_CHORDS[0] ?? null
  const isSaved = activeChord ? savedChords.some(item => item.id === activeChord.id) : false

  const previewPitches = useMemo(() => {
    if (!activeChord || !selectedNotes.length) return []
    const seen = new Set<number>()
    const result: number[] = []
    for (const base of selectedNotes) {
      for (const pitch of resolveVoicingPitches(base.pitch, activeChord, direction)) {
        if (!seen.has(pitch)) {
          seen.add(pitch)
          result.push(pitch)
        }
      }
    }
    return result
  }, [activeChord, selectedNotes, direction])

  function persistSaved(next: ResolvedChord[]) {
    setSavedChords(next)
    try {
      window.localStorage.setItem(SAVED_CHORDS_KEY, JSON.stringify(next))
    } catch {
      // ignore storage write errors
    }
  }

  function toggleSaveChord(chord: ResolvedChord) {
    if (isSaved) {
      persistSaved(savedChords.filter(item => item.id !== chord.id))
      return
    }
    persistSaved([chord, ...savedChords.filter(item => item.id !== chord.id)])
  }

  function apply(chord: ResolvedChord) {
    if (disabled || !selectedNotes.length) return
    onApplyChord(chord, buildChordNotes(selectedNotes, chord, direction))
  }

  const placeholderRoot =
    anchorPitch !== undefined ? noteName(anchorPitch).replace(/\d+/, '') : 'C'

  return (
    <div className="pr-field" style={{ display: 'grid', gap: 10 }}>
      <div className="pr-field-head">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Layers size={14} style={{ color: 'var(--pr-purple)' }} />
          <span>Chord harmonizer</span>
        </span>
        <output>
          {selectedNotes.length ? `${selectedNotes.length} selected` : 'Select a note'}
        </output>
      </div>

      {selectedNotes.length > 0 && (
        <div
          role="group"
          aria-label="Chord harmony direction"
          style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 4 }}
        >
          {(
            [
              ['above', 'Above'],
              ['below', 'Low'],
              ['both', 'Low + High'],
            ] as const
          ).map(([id, label]) => {
            const active = direction === id
            return (
              <button
                key={id}
                type="button"
                className="pr-button"
                disabled={disabled}
                onClick={() => setDirection(id)}
                style={{
                  height: 28,
                  padding: '0 6px',
                  fontSize: 11.5,
                  justifyContent: 'center',
                  background: active ? 'var(--pr-lavender)' : undefined,
                  color: active ? 'var(--pr-purple-dark)' : undefined,
                }}
              >
                {label}
              </button>
            )
          })}
        </div>
      )}

      <div style={{ display: 'flex', gap: 6 }}>
        <input
          type="text"
          disabled={disabled || !selectedNotes.length}
          value={query}
          placeholder={
            selectedNotes.length
              ? `Search chord (e.g. ${placeholderRoot}maj7, C/G, m9)...`
              : 'Select one or more notes first...'
          }
          onChange={e => {
            setQuery(e.target.value)
            setPickedChord(null)
          }}
          style={{
            flex: 1,
            minWidth: 0,
            boxSizing: 'border-box',
            height: 36,
            padding: '0 10px',
            borderRadius: 8,
            border: '1px solid var(--pr-line)',
            background: selectedNotes.length ? 'var(--pr-paper)' : '#f8f6fc',
            color: 'var(--pr-ink)',
            fontSize: 12.5,
          }}
        />
        {query && (
          <button
            type="button"
            className="pr-button"
            disabled={disabled}
            onClick={() => {
              setQuery('')
              setPickedChord(null)
            }}
            style={{ height: 36, padding: '0 10px', fontSize: 12 }}
          >
            Clear
          </button>
        )}
      </div>

      {savedChords.length > 0 && selectedNotes.length > 0 && (
        <div style={{ display: 'grid', gap: 5 }}>
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              color: 'var(--pr-muted)',
              letterSpacing: '0.03em',
            }}
          >
            SAVED CHORDS
          </span>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
            {savedChords.slice(0, 8).map(sc => {
              const active = activeChord?.id === sc.id
              return (
                <button
                  key={sc.id}
                  type="button"
                  className="pr-button"
                  disabled={disabled}
                  onClick={() => setPickedChord(sc)}
                  style={{
                    height: 26,
                    padding: '0 8px',
                    fontSize: 11.5,
                    background: active ? 'var(--pr-lavender)' : undefined,
                    color: active ? 'var(--pr-purple-dark)' : undefined,
                  }}
                >
                  {sc.name}
                </button>
              )
            })}
          </div>
        </div>
      )}

      {selectedNotes.length > 0 && (
        <div
          role="listbox"
          aria-label="Matching chords"
          style={{
            display: 'grid',
            gap: 4,
            maxHeight: 176,
            overflowY: 'auto',
            border: '1px solid var(--pr-line)',
            borderRadius: 8,
            padding: 4,
            background: '#fff',
          }}
        >
          {matches.length > 0 ? (
            matches.map(chord => {
              const isSelected = activeChord?.id === chord.id
              return (
                <button
                  key={chord.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  disabled={disabled}
                  onClick={() => setPickedChord(chord)}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                    padding: '7px 9px',
                    border: 'none',
                    borderRadius: 6,
                    background: isSelected ? 'var(--pr-lavender)' : 'transparent',
                    color: isSelected ? 'var(--pr-purple-dark)' : 'var(--pr-ink)',
                    fontSize: 12,
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  <span style={{ display: 'grid', gap: 1 }}>
                    <strong>{chord.name}</strong>
                    <span style={{ fontSize: 10.5, color: 'var(--pr-muted)' }}>
                      {chord.fullLabel}
                    </span>
                  </span>
                  <span
                    style={{
                      fontSize: 10.5,
                      fontFamily: 'var(--pr-mono)',
                      color: 'var(--pr-purple)',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {formatChordVoicingLabels(chord)}
                  </span>
                </button>
              )
            })
          ) : (
            <div style={{ padding: '10px 8px', fontSize: 12, color: 'var(--pr-muted)' }}>
              No chords matched &ldquo;{query}&rdquo;.
            </div>
          )}
        </div>
      )}

      {selectedNotes.length > 0 && activeChord && (
        <div
          style={{
            display: 'grid',
            gap: 8,
            padding: 9,
            borderRadius: 8,
            border: '1px solid var(--pr-line)',
            background: '#faf8fe',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 11.5 }}>
            <strong style={{ color: 'var(--pr-ink)' }}>{activeChord.fullLabel}</strong>
            <span style={{ fontFamily: 'var(--pr-mono)', color: 'var(--pr-muted)' }}>
              {previewPitches.length
                ? previewPitches.map(p => noteName(p)).join(' · ')
                : formatChordVoicingLabels(activeChord)}
            </span>
          </div>

          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className="pr-button"
              disabled={disabled}
              onClick={() => apply(activeChord)}
              style={{ flex: 1, height: 34, fontSize: 12 }}
            >
              <Sparkles size={13} style={{ color: 'var(--pr-purple)' }} />
              <span>Harmonize as {activeChord.name}</span>
            </button>

            <button
              type="button"
              className="pr-button"
              disabled={disabled}
              aria-pressed={isSaved}
              title={isSaved ? 'Remove saved chord' : 'Save chord'}
              onClick={() => toggleSaveChord(activeChord)}
              style={{ height: 34, padding: '0 10px' }}
            >
              {isSaved ? (
                <Trash2 size={13} style={{ color: 'var(--pr-purple)' }} />
              ) : (
                <Bookmark size={13} style={{ color: 'var(--pr-muted)' }} />
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
