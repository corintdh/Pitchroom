import { ROOT_NAMES } from '@/lib/pitchroom/model'

export type ChordPreset = {
  symbol: string
  label: string
  intervals: number[]
}

export type ResolvedChord = {
  id: string
  name: string
  fullLabel: string
  rootIndex: number
  intervals: number[]
  bassIndex?: number
}

export const SAVED_CHORDS_KEY = 'pitchroom.savedChords.v1'

export const CHORD_TYPES: ChordPreset[] = [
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

export const ALL_CHORDS: ResolvedChord[] = ROOT_NAMES.flatMap((rootName, rootIndex) =>
  CHORD_TYPES.map(type => ({
    id: `${rootName}${type.symbol}`,
    name: `${rootName}${type.symbol}`,
    fullLabel: `${rootName} ${type.label}`,
    rootIndex,
    intervals: type.intervals,
  })),
)

export function normalizeChordQuery(raw: string) {
  return raw
    .trim()
    .replace(/♯/g, '#')
    .replace(/♭/g, 'b')
    .replace(/\s+/g, '')
    .toLowerCase()
}

export function parseNoteToken(token: string): { rootIndex: number; rest: string } | null {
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

export function searchChordLibrary(
  query: string,
  anchorPitch?: number,
  savedChords: ResolvedChord[] = [],
  limit = 8,
): ResolvedChord[] {
  const clean = normalizeChordQuery(query)

  if (!clean) {
    if (anchorPitch == null) return [...savedChords, ...ALL_CHORDS].slice(0, limit)
    const rootIdx = ((anchorPitch % 12) + 12) % 12
    return ALL_CHORDS.filter(c => c.rootIndex === rootIdx).slice(0, limit)
  }

  if (clean.includes('/')) {
    const [upperPart, bassPart = ''] = clean.split('/')
    const slashResults = buildSlashSuggestions(upperPart, bassPart)
    if (slashResults.length) return slashResults.slice(0, limit)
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

  return scored.slice(0, limit).map(item => item.chord)
}

export function formatChordVoicingLabels(chord: ResolvedChord) {
  const notes = chord.intervals.map(semi => ROOT_NAMES[(chord.rootIndex + semi) % 12])
  if (chord.bassIndex !== undefined) {
    const bassName = ROOT_NAMES[chord.bassIndex]
    return `${bassName} / ${notes.join('·')}`
  }
  return notes.join(' · ')
}
