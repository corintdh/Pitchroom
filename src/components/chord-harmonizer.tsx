'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Bookmark, Layers, Sparkles, Trash2 } from 'lucide-react'
import { clamp, MAX_PITCH, MIN_PITCH, noteName, pitchFrequency, ROOT_NAMES, type VocalNote } from '@/lib/pitchroom/model'

type ChordPreset = {
  symbol: string
  label: string
  intervals: number[]
}

const CHORD_TYPES: ChordPreset[] = [
  { symbol: '', label: 'Major', intervals: [0, 4, 7] },
  { symbol: 'm', label: 'Minor', intervals: [0, 3, 7] },
  { symbol: '5', label: 'Power (5)', intervals: [0, 7, 12] },
  { symbol: 'sus2', label: 'Suspended 2', intervals: [0, 2, 7] },
  { symbol: 'sus4', label: 'Suspended 4', intervals: [0, 5, 7] },
  { symbol: 'dim', label: 'Diminished', intervals: [0, 3, 6] },
  { symbol: 'aug', label: 'Augmented', intervals: [0, 4, 8] },
  { symbol: '6', label: 'Major 6th', intervals: [0, 4, 7, 9] },
  { symbol: 'm6', label: 'Minor 6th', intervals: [0, 3, 7, 9] },
  { symbol: '7', label: 'Dominant 7th', intervals: [0, 4, 7, 10] },
  { symbol: 'maj7', label: 'Major 7th', intervals: [0, 4, 7, 11] },
  { symbol: 'm7', label: 'Minor 7th', intervals: [0, 3, 7, 10] },
  { symbol: 'mMaj7', label: 'Minor Major 7th', intervals: [0, 3, 7, 11] },
  { symbol: 'dim7', label: 'Diminished 7th', intervals: [0, 3, 6, 9] },
  { symbol: 'm7b5', label: 'Half-Diminished (m7b5)', intervals: [0, 3, 6, 10] },
  { symbol: '7sus4', label: '7th Suspended 4', intervals: [0, 5, 7, 10] },
  { symbol: 'add9', label: 'Add 9', intervals: [0, 4, 7, 14] },
  { symbol: 'madd9', label: 'Minor Add 9', intervals: [0, 3, 7, 14] },
  { symbol: '9', label: 'Dominant 9th', intervals: [0, 4, 7, 10, 14] },
  { symbol: 'maj9', label: 'Major 9th', intervals: [0, 4, 7, 11, 14] },
  { symbol: 'm9', label: 'Minor 9th', intervals: [0, 3, 7, 10, 14] },
  { symbol: '11', label: 'Dominant 11th', intervals: [0, 4, 7, 10, 14, 17] },
  { symbol: 'm11', label: 'Minor 11th', intervals: [0, 3, 7, 10, 14, 17] },
  { symbol: '13', label: 'Dominant 13th', intervals: [0, 4, 7, 10, 14, 21] },
]

const ROOT_ALIASES: Record<string, number> = {
  c: 0,
  'b#': 0,
  'c#': 1,
  db: 1,
  d: 2,
  'd#': 3,
  eb: 3,
  e: 4,
  fb: 4,
  f: 5,
  'e#': 5,
  'f#': 6,
  gb: 6,
  g: 7,
  'g#': 8,
  ab: 8,
  a: 9,
  'a#': 10,
  bb: 10,
  b: 11,
  cb: 11,
}

export type ResolvedChord = {
  id: string
  name: string
  fullLabel: string
  rootIndex: number
  intervals: number[]
  bassIndex?: number
}

const SAVED_CHORDS_KEY = 'pitchroom.savedChords.v1'

const ALL_CHORDS: ResolvedChord[] = ROOT_NAMES.flatMap((rootName, rootIndex) =>
  CHORD_TYPES.map(type => ({
    id: `${rootName}${type.symbol}`,
    name: `${rootName}${type.symbol}`,
    fullLabel: `${rootName} ${type.label}`,
    rootIndex,
    intervals: type.intervals,
  })),
)

function normalizeQuery(raw: string) {
  return raw
    .trim()
    .replace(/♯/g, '#')
    .replace(/♭/g, 'b')
    .replace(/\s+/g, '')
    .toLowerCase()
}

function parseNoteToken(token: string): { rootIndex: number; rest: string } | null {
  if (!token) return null
  if (token.length >= 2 && (token[1] === 'b' || token[1] === '#')) {
    const two = token.slice(0, 2)
    if (two in ROOT_ALIASES) {
      return { rootIndex: ROOT_ALIASES[two], rest: token.slice(2) }
    }
  }
  if (token[0] in ROOT_ALIASES) {
    return { rootIndex: ROOT_ALIASES[token[0]], rest: token.slice(1) }
  }
  return null
}

function buildSlashSuggestions(upperPart: string, bassPart: string): ResolvedChord[] {
  const parsedUpper = parseNoteToken(upperPart)
  if (!parsedUpper) return []

  const matchingTypes = CHORD_TYPES.filter(t =>
    t.symbol.toLowerCase().startsWith(parsedUpper.rest),
  ).slice(0, 4)

  const matchingBasses: number[] = []
  if (!bassPart) {
    // Suggest natural chord tones first as bass notes (5th, 3rd, 7th, etc.)
    const baseType = matchingTypes[0] ?? CHORD_TYPES[0]
    for (const semi of baseType.intervals) {
      const idx = (parsedUpper.rootIndex + semi) % 12
      if (idx !== parsedUpper.rootIndex && !matchingBasses.includes(idx)) {
        matchingBasses.push(idx)
      }
    }
    for (let i = 0; i < 12 && matchingBasses.length < 6; i += 1) {
      if (i !== parsedUpper.rootIndex && !matchingBasses.includes(i)) matchingBasses.push(i)
    }
  } else {
    const parsedBass = parseNoteToken(bassPart)
    if (parsedBass && parsedBass.rest === '') {
      matchingBasses.push(parsedBass.rootIndex)
    } else {
      ROOT_NAMES.forEach((rn, idx) => {
        if (rn.toLowerCase().startsWith(bassPart)) matchingBasses.push(idx)
      })
    }
  }

  const rootName = ROOT_NAMES[parsedUpper.rootIndex]
  const results: ResolvedChord[] = []
  for (const type of matchingTypes) {
    for (const bassIndex of matchingBasses) {
      const bassName = ROOT_NAMES[bassIndex]
      results.push({
        id: `${rootName}${type.symbol}/${bassName}`,
        name: `${rootName}${type.symbol}/${bassName}`,
        fullLabel: `${rootName} ${type.label} over ${bassName} bass`,
        rootIndex: parsedUpper.rootIndex,
        intervals: type.intervals,
        bassIndex,
      })
      if (results.length >= 8) return results
    }
  }
  return results
}

function searchChords(query: string, anchorPitch?: number, savedChords: ResolvedChord[] = []): ResolvedChord[] {
  const clean = normalizeQuery(query)

  if (!clean) {
    if (anchorPitch == null) return [...savedChords, ...ALL_CHORDS].slice(0, 8)
    const rootIdx = ((anchorPitch % 12) + 12) % 12
    const rootMatches = ALL_CHORDS.filter(c => c.rootIndex === rootIdx).slice(0, 8)
    return rootMatches
  }

  if (clean.includes('/')) {
    const [upperPart, bassPart = ''] = clean.split('/')
    const slashResults = buildSlashSuggestions(upperPart, bassPart)
    if (slashResults.length) return slashResults
  }

  const parsed = parseNoteToken(clean)
  const normalizedSearch = parsed ? ROOT_NAMES[parsed.rootIndex].toLowerCase() + parsed.rest : clean

  const pool = [...savedChords, ...ALL_CHORDS]
  const seen = new Set<string>()
  const uniquePool = pool.filter(c => {
    if (seen.has(c.id)) return false
    seen.add(c.id)
    return true
  })

  const scored = uniquePool
    .map(chord => {
      const nameLow = chord.name.toLowerCase()
      const labelLow = chord.fullLabel.toLowerCase().replace(/\s+/g, '')
      let score = 0
      if (nameLow === normalizedSearch || labelLow === normalizedSearch) score = 100
      else if (nameLow.startsWith(normalizedSearch)) score = 80 - (nameLow.length - normalizedSearch.length)
      else if (labelLow.startsWith(normalizedSearch)) score = 65
      else if (nameLow.includes(normalizedSearch) || labelLow.includes(normalizedSearch)) score = 40
      return { chord, score }
    })
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score || a.chord.name.length - b.chord.name.length)

  return scored.slice(0, 8).map(item => item.chord)
}

function resolveRootPitch(anchorPitch: number, rootIndex: number): number {
  const baseOctave = Math.floor(anchorPitch / 12)
  let rootPitch = baseOctave * 12 + rootIndex
  if (rootPitch < anchorPitch - 6) rootPitch += 12
  if (rootPitch > anchorPitch + 6) rootPitch -= 12
  return rootPitch
}

function resolveVoicingPitches(anchorPitch: number, chord: ResolvedChord): number[] {
  const rootPitch = resolveRootPitch(anchorPitch, chord.rootIndex)
  const pitches: number[] = []

  if (chord.bassIndex !== undefined) {
    let bassPitch = Math.floor(rootPitch / 12) * 12 + chord.bassIndex
    while (bassPitch >= rootPitch) bassPitch -= 12
    pitches.push(clamp(bassPitch, MIN_PITCH, MAX_PITCH))
  }

  for (const semi of chord.intervals) {
    const target = clamp(rootPitch + semi, MIN_PITCH, MAX_PITCH)
    if (!pitches.includes(target)) pitches.push(target)
  }
  return pitches
}

export function buildChordNotes(selectedNotes: VocalNote[], chord: ResolvedChord): VocalNote[] {
  const created: VocalNote[] = []
  for (const base of selectedNotes) {
    const voicing = resolveVoicingPitches(base.pitch, chord)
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
  const [focused, setFocused] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const [savedChords, setSavedChords] = useState<ResolvedChord[]>([])
  const audioCtxRef = useRef<AudioContext | null>(null)
  const lastPreviewRef = useRef<string | null>(null)

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(SAVED_CHORDS_KEY)
      if (raw) {
        const parsed = JSON.parse(raw)
        if (Array.isArray(parsed)) setSavedChords(parsed)
      }
    } catch {
      // ignore storage errors
    }
  }, [])

  function persistSavedChords(next: ResolvedChord[]) {
    setSavedChords(next)
    try {
      window.localStorage.setItem(SAVED_CHORDS_KEY, JSON.stringify(next))
    } catch {
      // ignore storage errors
    }
  }

  function toggleSaveChord(chord: ResolvedChord) {
    const exists = savedChords.some(c => c.id === chord.id)
    if (exists) {
      persistSavedChords(savedChords.filter(c => c.id !== chord.id))
    } else {
      persistSavedChords([chord, ...savedChords].slice(0, 24))
    }
  }

  const anchorPitch = selectedNotes[0]?.pitch
  const matches = useMemo(
    () => searchChords(query, anchorPitch, savedChords),
    [query, anchorPitch, savedChords],
  )
  const topChord = matches[activeIndex] ?? matches[0]
  const isTopSaved = !!topChord && savedChords.some(c => c.id === topChord.id)

  function playChordPreview(chord: ResolvedChord) {
    if (disabled || anchorPitch == null) return
    if (lastPreviewRef.current === chord.id) return
    lastPreviewRef.current = chord.id

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      if (!AudioCtx) return
      audioCtxRef.current ??= new AudioCtx()
      const ctx = audioCtxRef.current
      if (ctx.state === 'suspended') void ctx.resume()

      const voicing = resolveVoicingPitches(anchorPitch, chord)
      const now = ctx.currentTime
      const perVoiceGain = Math.min(0.08, 0.26 / Math.max(1, voicing.length))

      voicing.forEach((pitch, idx) => {
        const freq = pitchFrequency(pitch)
        const start = now + idx * 0.035

        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'triangle'
        osc.frequency.setValueAtTime(freq, start)

        gain.gain.setValueAtTime(0.0001, start)
        gain.gain.linearRampToValueAtTime(perVoiceGain, start + 0.025)
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.65)

        osc.connect(gain)
        gain.connect(ctx.destination)
        osc.start(start)
        osc.stop(start + 0.68)
      })
    } catch {
      // ignore autoplay restrictions
    }
  }

  function apply(chord: ResolvedChord) {
    if (disabled || !selectedNotes.length) return
    const generated = buildChordNotes(selectedNotes, chord)
    onApplyChord(chord, generated)
    setQuery(chord.name)
    setFocused(false)
    lastPreviewRef.current = null
  }

  function formatVoicingLabels(chord: ResolvedChord) {
    const notes = chord.intervals.map(semi => ROOT_NAMES[(chord.rootIndex + semi) % 12])
    if (chord.bassIndex !== undefined) {
      const bassName = ROOT_NAMES[chord.bassIndex]
      return `${bassName} / ${notes.join('·')}`
    }
    return notes.join(' · ')
  }

  return (
    <div className="pr-field" style={{ position: 'relative' }}>
      <div className="pr-field-head">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <Layers size={13} style={{ color: 'var(--pr-purple)' }} />
          <span>Chord harmonizer</span>
        </span>
        <output>
          {selectedNotes.length ? `${selectedNotes.length} selected` : 'Select a note'}
        </output>
      </div>

      {savedChords.length > 0 && selectedNotes.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginBottom: 6 }}>
          {savedChords.map(saved => (
            <span
              key={saved.id}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                borderRadius: 999,
                background: 'var(--pr-lavender)',
                border: '1px solid #dfd3f7',
                overflow: 'hidden',
              }}
            >
              <button
                type="button"
                disabled={disabled}
                onMouseEnter={() => playChordPreview(saved)}
                onMouseLeave={() => {
                  lastPreviewRef.current = null
                }}
                onClick={() => apply(saved)}
                style={{
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--pr-purple-dark)',
                  fontSize: 11,
                  fontWeight: 700,
                  padding: '3px 7px 3px 9px',
                  cursor: 'pointer',
                }}
                title={`Apply saved chord ${saved.name}`}
              >
                {saved.name}
              </button>
              <button
                type="button"
                disabled={disabled}
                onClick={() => toggleSaveChord(saved)}
                aria-label={`Remove saved chord ${saved.name}`}
                title="Remove saved chord"
                style={{
                  border: 'none',
                  background: 'transparent',
                  color: '#887ba3',
                  padding: '3px 7px 3px 2px',
                  cursor: 'pointer',
                  display: 'grid',
                  placeItems: 'center',
                }}
              >
                <Trash2 size={10} />
              </button>
            </span>
          ))}
        </div>
      )}

      <div style={{ position: 'relative' }}>
        <input
          type="text"
          disabled={disabled || !selectedNotes.length}
          value={query}
          placeholder={
            selectedNotes.length
              ? `Type chord (e.g. ${noteName(anchorPitch ?? 60).replace(/\d+/, '')}maj7, C/G, Am9)...`
              : 'Select a note first...'
          }
          onFocus={() => {
            setFocused(true)
            setActiveIndex(0)
            lastPreviewRef.current = null
          }}
          onBlur={() => {
            window.setTimeout(() => {
              setFocused(false)
              lastPreviewRef.current = null
            }, 150)
          }}
          onChange={e => {
            setQuery(e.target.value)
            setFocused(true)
            setActiveIndex(0)
            lastPreviewRef.current = null
          }}
          onKeyDown={e => {
            if (!matches.length) return
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              const nextIdx = (activeIndex + 1) % matches.length
              setActiveIndex(nextIdx)
              playChordPreview(matches[nextIdx])
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              const prevIdx = (activeIndex - 1 + matches.length) % matches.length
              setActiveIndex(prevIdx)
              playChordPreview(matches[prevIdx])
            } else if (e.key === 'Enter') {
              e.preventDefault()
              apply(matches[activeIndex] ?? matches[0])
            } else if (e.key === 'Escape') {
              setFocused(false)
            }
          }}
          style={{
            width: '100%',
            boxSizing: 'border-box',
            height: 34,
            padding: '0 10px',
            borderRadius: 8,
            border: '1px solid var(--pr-line)',
            background: selectedNotes.length ? 'var(--pr-paper)' : '#f8f6fc',
            color: 'var(--pr-ink)',
            fontSize: 12.5,
            fontWeight: 600,
          }}
        />

        {focused && selectedNotes.length > 0 && matches.length > 0 && (
          <div
            role="listbox"
            aria-label="Predicted chords"
            onMouseLeave={() => {
              lastPreviewRef.current = null
            }}
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              top: 'calc(100% + 5px)',
              zIndex: 30,
              background: '#ffffff',
              border: '1px solid #dfd6f2',
              borderRadius: 10,
              boxShadow: '0 12px 28px rgba(30, 22, 54, 0.14)',
              maxHeight: 220,
              overflowY: 'auto',
              padding: 4,
            }}
          >
            {matches.map((chord, idx) => {
              const isHighlighted = idx === activeIndex
              return (
                <button
                  key={chord.id}
                  type="button"
                  role="option"
                  aria-selected={isHighlighted}
                  onMouseDown={e => {
                    e.preventDefault()
                    apply(chord)
                  }}
                  onMouseEnter={() => {
                    setActiveIndex(idx)
                    playChordPreview(chord)
                  }}
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    padding: '7px 9px',
                    border: 'none',
                    borderRadius: 7,
                    background: isHighlighted ? 'var(--pr-lavender)' : 'transparent',
                    color: isHighlighted ? 'var(--pr-purple-dark)' : 'var(--pr-ink)',
                    textAlign: 'left',
                    cursor: 'pointer',
                  }}
                >
                  <span style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                    <strong style={{ fontSize: 12.5, fontWeight: 700 }}>{chord.name}</strong>
                    <span style={{ fontSize: 10.5, color: 'var(--pr-muted)' }}>{chord.fullLabel}</span>
                  </span>
                  <span style={{ fontSize: 10.5, fontFamily: 'var(--pr-mono)', color: 'var(--pr-purple)' }}>
                    {formatVoicingLabels(chord)}
                  </span>
                </button>
              )
            })}
          </div>
        )}
      </div>

      {selectedNotes.length > 0 && topChord && (
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            className="pr-button"
            disabled={disabled}
            onMouseEnter={() => playChordPreview(topChord)}
            onMouseLeave={() => {
              lastPreviewRef.current = null
            }}
            onClick={() => apply(topChord)}
            style={{ flex: 1, height: 32, fontSize: 12 }}
          >
            <Sparkles size={13} style={{ color: 'var(--pr-purple)' }} />
            <span>Harmonize as {topChord.name}</span>
          </button>
          <button
            type="button"
            className="pr-button"
            disabled={disabled}
            onClick={() => toggleSaveChord(topChord)}
            title={isTopSaved ? 'Remove from saved chords' : 'Save chord for quick reuse'}
            aria-label={isTopSaved ? 'Remove from saved chords' : 'Save chord'}
            style={{
              height: 32,
              padding: '0 10px',
              background: isTopSaved ? 'var(--pr-lavender)' : undefined,
              color: isTopSaved ? 'var(--pr-purple-dark)' : undefined,
              borderColor: isTopSaved ? '#d7c6f7' : undefined,
            }}
          >
            <Bookmark size={13} fill={isTopSaved ? 'currentColor' : 'none'} />
          </button>
        </div>
      )}
    </div>
  )
}
