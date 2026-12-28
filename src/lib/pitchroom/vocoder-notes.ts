import { clamp, MAX_PITCH, MIN_PITCH, pitchFrequency, ROOT_NAMES } from './model'

export type CarrierNote = {
  id: string
  pitch: number
  start: number
  end: number
  gainDb: number
}

export type GridSubdivision = '1/4' | '1/8' | '1/16'

export type CarrierChordInput = {
  name: string
  rootIndex: number
  intervals: number[]
  bassIndex?: number
}

export function gridStepSeconds(bpm: number, division: GridSubdivision): number {
  const safeBpm = bpm > 20 && bpm < 300 ? bpm : 120
  const beatSec = 60 / safeBpm
  const factor = division === '1/4' ? 1 : division === '1/8' ? 0.5 : 0.25
  return beatSec * factor
}

export function snapSeconds(seconds: number, step: number, freeMove: boolean, maxSec = Infinity): number {
  const clamped = Math.max(0, Math.min(maxSec, seconds))
  if (freeMove || step <= 0) return clamped
  return Math.max(0, Math.min(maxSec, Math.round(clamped / step) * step))
}

export function snapDurationSeconds(
  duration: number,
  step: number,
  freeMove: boolean,
  minSec = 0.06,
): number {
  if (freeMove || step <= 0) return Math.max(minSec, duration)
  return Math.max(step, Math.round(duration / step) * step)
}

export function buildCarrierChordNotes(
  chord: CarrierChordInput,
  startTime: number,
  durationSec: number,
  anchorPitch = 60,
): CarrierNote[] {
  const baseOctave = Math.floor(anchorPitch / 12)
  let rootPitch = baseOctave * 12 + chord.rootIndex
  if (rootPitch < anchorPitch - 6) rootPitch += 12
  if (rootPitch > anchorPitch + 6) rootPitch -= 12

  const pitches: number[] = []
  if (chord.bassIndex !== undefined) {
    let bassPitch = Math.floor(rootPitch / 12) * 12 + chord.bassIndex
    while (bassPitch >= rootPitch) bassPitch -= 12
    pitches.push(clamp(bassPitch, MIN_PITCH, MAX_PITCH))
  }
  for (const semi of chord.intervals) {
    const p = clamp(rootPitch + semi, MIN_PITCH, MAX_PITCH)
    if (!pitches.includes(p)) pitches.push(p)
  }

  const end = Math.max(startTime + 0.08, startTime + durationSec)
  return pitches.map(pitch => ({
    id: crypto.randomUUID(),
    pitch,
    start: startTime,
    end,
    gainDb: -4,
  }))
}

export function previewChordFrequencies(chord: CarrierChordInput, anchorPitch = 60): number[] {
  return buildCarrierChordNotes(chord, 0, 0.5, anchorPitch).map(n => pitchFrequency(n.pitch))
}

export function formatChordNoteNames(chord: CarrierChordInput): string {
  const tones = chord.intervals.map(semi => ROOT_NAMES[(chord.rootIndex + semi) % 12])
  if (chord.bassIndex !== undefined) {
    return `${ROOT_NAMES[chord.bassIndex]} / ${tones.join('·')}`
  }
  return tones.join(' · ')
}

export async function parseMidiFile(file: File, fallbackBpm = 120): Promise<CarrierNote[]> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let pos = 0

  const readStr = (len: number) => {
    const out = String.fromCharCode(...bytes.slice(pos, pos + len))
    pos += len
    return out
  }
  const readU16 = () => {
    const v = (bytes[pos] << 8) | bytes[pos + 1]
    pos += 2
    return v
  }
  const readU32 = () => {
    const v = ((bytes[pos] << 24) | (bytes[pos + 1] << 16) | (bytes[pos + 2] << 8) | bytes[pos + 3]) >>> 0
    pos += 4
    return v
  }
  const readVarLen = () => {
    let val = 0
    while (pos < bytes.length) {
      const b = bytes[pos++]
      val = (val << 7) | (b & 0x7f)
      if ((b & 0x80) === 0) break
    }
    return val
  }

  if (readStr(4) !== 'MThd') {
    throw new Error('Invalid MIDI file header. Choose a standard .mid or .midi file.')
  }
  const headerLen = readU32()
  readU16() // format
  const trackCount = readU16()
  const division = readU16()
  pos += Math.max(0, headerLen - 6)

  const ticksPerQuarter = division & 0x8000 ? 480 : Math.max(1, division)
  let tempoUs = Math.round(60_000_000 / (fallbackBpm > 0 ? fallbackBpm : 120))

  type MidiEv = { tick: number; kind: 'on' | 'off' | 'tempo'; pitch: number; vel: number; tempoUs?: number }
  const evs: MidiEv[] = []

  for (let t = 0; t < trackCount && pos + 8 <= bytes.length; t += 1) {
    const chunkId = readStr(4)
    const chunkLen = readU32()
    const chunkEnd = Math.min(bytes.length, pos + chunkLen)
    if (chunkId !== 'MTrk') {
      pos = chunkEnd
      continue
    }

    let tick = 0
    let runningStatus = 0
    while (pos < chunkEnd) {
      tick += readVarLen()
      if (pos >= chunkEnd) break

      let status = bytes[pos]
      if (status < 0x80) {
        status = runningStatus
      } else {
        pos += 1
        if (status < 0xf0) runningStatus = status
      }

      if (status === 0xff) {
        const metaType = bytes[pos++]
        const len = readVarLen()
        if (metaType === 0x51 && len === 3 && pos + 3 <= chunkEnd) {
          const mpqn = (bytes[pos] << 16) | (bytes[pos + 1] << 8) | bytes[pos + 2]
          evs.push({ tick, kind: 'tempo', pitch: -1, vel: 0, tempoUs: mpqn })
        }
        pos += len
      } else if (status === 0xf0 || status === 0xf7) {
        pos += readVarLen()
      } else {
        const type = status & 0xf0
        const d1 = bytes[pos++] ?? 0
        const d2 = type === 0xc0 || type === 0xd0 ? 0 : (bytes[pos++] ?? 0)
        if (type === 0x90) {
          evs.push({ tick, kind: d2 > 0 ? 'on' : 'off', pitch: d1, vel: d2 })
        } else if (type === 0x80) {
          evs.push({ tick, kind: 'off', pitch: d1, vel: 0 })
        }
      }
    }
    pos = chunkEnd
  }

  evs.sort((a, b) => a.tick - b.tick)

  let lastTick = 0
  let sec = 0
  const toSec = (tick: number) => {
    const dt = Math.max(0, tick - lastTick)
    sec += (dt / ticksPerQuarter) * (tempoUs / 1_000_000)
    lastTick = tick
    return sec
  }

  const openNotes = new Map<number, { start: number; vel: number }>()
  const parsed: CarrierNote[] = []

  for (const ev of evs) {
    const time = toSec(ev.tick)
    if (ev.kind === 'tempo' && ev.tempoUs) {
      tempoUs = ev.tempoUs
      continue
    }
    if (ev.kind === 'on') {
      openNotes.set(ev.pitch, { start: time, vel: ev.vel })
    } else if (ev.kind === 'off') {
      const started = openNotes.get(ev.pitch)
      if (started) {
        openNotes.delete(ev.pitch)
        const end = Math.max(started.start + 0.05, time)
        const gainDb = clamp(Math.round((started.vel / 127 - 1) * 12), -18, 6)
        parsed.push({
          id: crypto.randomUUID(),
          pitch: clamp(ev.pitch, MIN_PITCH, MAX_PITCH),
          start: started.start,
          end,
          gainDb,
        })
      }
    }
  }

  return parsed.sort((a, b) => a.start - b.start || a.pitch - b.pitch)
}
