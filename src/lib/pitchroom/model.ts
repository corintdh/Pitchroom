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
}

export type AudioTrack = { sampleRate: number; channels: Float32Array[] }

export const MIN_PITCH = 24
export const MAX_PITCH = 96
export const MAX_SECONDS = 300
export const MIN_NOTE_SECONDS = 0.065

const pitchNames = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']

export function noteName(pitch: number) {
  return pitchNames[pitch % 12] + (Math.floor(pitch / 12) - 1)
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
