import {
  clamp, MAX_PITCH, MIN_PITCH,
  type AudioTrack, type VocalNote,
} from './model'

const signature = 'PITCHROOM/1\n'
const headerSize = signature.length + 4
export const MAX_AUDIO_BYTES = 500 * 1024 * 1024
const UNLIMITED_SECONDS = 86_400
const MIN_CLEAN_NOTE_SECONDS = 0.085
const OVERLAP_TIME_TOLERANCE = 0.045

type Project = { name: string; track: AudioTrack; notes: VocalNote[] }

export function encodeProject({ name, track, notes }: Project) {
  const { channels, sampleRate } = track
  const metadata = new TextEncoder().encode(JSON.stringify({
    name, notes, sampleRate, channels: channels.length, frames: channels[0].length,
  }))
  const header = new Uint8Array(headerSize)
  header.set(new TextEncoder().encode(signature))
  new DataView(header.buffer).setUint32(signature.length, metadata.byteLength, true)
  return new Blob([header, metadata, ...channels.map(channel => new Float32Array(channel))], {
    type: 'application/octet-stream',
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function between(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}

function validNotes(notes: unknown, duration: number): notes is VocalNote[] {
  if (!Array.isArray(notes) || notes.length > 200_000) return false
  const ids = new Set<string>()
  return notes.every((note: unknown) => {
    if (!isRecord(note) || typeof note.id !== 'string' || ids.has(note.id)
      || !between(note.start, 0, duration) || !between(note.end, note.start + 0.001, duration + 0.001)
      || !between(note.originalPitch, MIN_PITCH - 4, MAX_PITCH + 4)
      || !between(note.pitch, MIN_PITCH, MAX_PITCH) || !Number.isInteger(note.pitch)
      || !between(note.vibrato, 0, 100) || !between(note.gain, -18, 6)
      || (note.tuneCents !== undefined && !between(note.tuneCents, -100, 100))
      || (note.slideMs !== undefined && !between(note.slideMs, 0, 1000))
      || typeof note.harmony !== 'boolean' || !Array.isArray(note.contour)) return false
    ids.add(note.id)
    let previousTime = -1
    return note.contour.every((point: unknown) => {
      if (!isRecord(point) || !between(point.time, 0, duration + 0.001)
        || point.time <= previousTime || !between(point.pitch, MIN_PITCH - 4, MAX_PITCH + 4)) return false
      previousTime = point.time
      return true
    })
  })
}

function intervalsOverlap(a: VocalNote, b: VocalNote): boolean {
  const overlapStart = Math.max(a.start, b.start)
  const overlapEnd = Math.min(a.end, b.end)
  if (overlapEnd - overlapStart > OVERLAP_TIME_TOLERANCE) return true
  const minDur = Math.min(a.end - a.start, b.end - b.start)
  return minDur > 0 && (overlapEnd - overlapStart) / minDur >= 0.45
}

function sanitizeDetectedNotes(rawNotes: VocalNote[]): VocalNote[] {
  if (!Array.isArray(rawNotes) || rawNotes.length === 0) return []

  // 1. Filter out tiny transient/consonant blips and normalize pitch bounds
  const viable = rawNotes
    .filter(n => n && typeof n.start === 'number' && typeof n.end === 'number' && (n.end - n.start) >= MIN_CLEAN_NOTE_SECONDS)
    .map(n => ({
      ...n,
      pitch: clamp(Math.round(n.pitch), MIN_PITCH, MAX_PITCH),
      harmony: false,
    }))
    .sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start))

  if (!viable.length) return []

  // 2. Collapse overlapping octave/harmonic duplicates so a single vocal phrase
  //    doesn't spawn simultaneous stacked/dissonant notes at the same timestamp.
  const cleaned: VocalNote[] = []
  for (const candidate of viable) {
    const conflictIdx = cleaned.findIndex(existing =>
      intervalsOverlap(existing, candidate) && Math.abs(existing.pitch - candidate.pitch) >= 5,
    )

    if (conflictIdx === -1) {
      cleaned.push(candidate)
      continue
    }

    const existing = cleaned[conflictIdx]
    const existingDur = existing.end - existing.start
    const candidateDur = candidate.end - candidate.start
    const existingGain = existing.gain ?? 0
    const candidateGain = candidate.gain ?? 0

    // Prefer the longer / louder note (typically the true fundamental rather than an octave jump)
    const candidateIsStronger =
      candidateDur > existingDur * 1.25 ||
      (Math.abs(candidateDur - existingDur) <= 0.06 && candidateGain > existingGain + 1.5)

    if (candidateIsStronger) {
      cleaned[conflictIdx] = candidate
    }
  }

  return cleaned.sort((a, b) => a.start - b.start || a.pitch - b.pitch)
}

export async function decodeProject(file: File): Promise<Project> {
  const buffer = await file.arrayBuffer()
  const view = new DataView(buffer)
  if (buffer.byteLength < headerSize
    || new TextDecoder().decode(new Uint8Array(buffer, 0, signature.length)) !== signature) {
    throw new Error('This file is not a Pitchroom project. Choose a .pitchroom file.')
  }
  const metadataSize = view.getUint32(signature.length, true)
  const dataStart = headerSize + metadataSize
  if (dataStart > buffer.byteLength || metadataSize > 64 * 1024 * 1024) {
    throw new Error('The project file is incomplete or damaged.')
  }
  const metadata: unknown = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, headerSize, metadataSize)))
  if (!isRecord(metadata) || typeof metadata.name !== 'string'
    || !between(metadata.sampleRate, 8000, 96_000) || !Number.isInteger(metadata.sampleRate)
    || !between(metadata.channels, 1, 2) || !Number.isInteger(metadata.channels)
    || !between(metadata.frames, 1, metadata.sampleRate * UNLIMITED_SECONDS) || !Number.isInteger(metadata.frames)
    || dataStart + metadata.frames * metadata.channels * 4 !== buffer.byteLength
    || !validNotes(metadata.notes, metadata.frames / metadata.sampleRate)) {
    throw new Error('The project file is incomplete or damaged.')
  }
  const bytesPerChannel = metadata.frames * 4
  const channels = Array.from({ length: metadata.channels }, (_, index) => {
    const offset = dataStart + index * bytesPerChannel
    const samples = new Float32Array(buffer.slice(offset, offset + bytesPerChannel))
    for (let sample = 0; sample < samples.length; sample += 1) {
      if (!Number.isFinite(samples[sample])) samples[sample] = 0
    }
    return samples
  })
  return { name: metadata.name.slice(0, 140), track: { sampleRate: metadata.sampleRate, channels }, notes: metadata.notes }
}

export function fromAudioBuffer(decoded: AudioBuffer): AudioTrack {
  const channels = Array.from({ length: Math.min(2, decoded.numberOfChannels) }, (_, index) =>
    decoded.getChannelData(index).slice(),
  )
  return { sampleRate: decoded.sampleRate, channels }
}

export function detectTrack(track: AudioTrack): Promise<VocalNote[]> {
  const { channels, sampleRate } = track
  const samples = channels[0].slice()
  const other = channels[1]
  if (other) {
    let mixEnergy = 0
    let leftEnergy = 0
    let rightEnergy = 0
    for (let index = 0; index < samples.length; index += 1) {
      samples[index] = (channels[0][index] + other[index]) / 2
      mixEnergy += samples[index] ** 2
      leftEnergy += channels[0][index] ** 2
      rightEnergy += other[index] ** 2
    }
    if (mixEnergy < Math.max(leftEnergy, rightEnergy) * 0.1) samples.set(leftEnergy >= rightEnergy ? channels[0] : other)
  }
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./detect.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (event: MessageEvent<VocalNote[]>) => {
      worker.terminate()
      resolve(sanitizeDetectedNotes(event.data))
    }
    worker.onerror = () => {
      worker.terminate()
      reject(new Error('Note detection could not finish. Try importing a shorter vocal recording.'))
    }
    worker.postMessage({ samples, sampleRate }, [samples.buffer])
  })
}

export function encodeWav({ channels, sampleRate }: AudioTrack) {
  const frames = channels[0].length
  const block = channels.length * 2
  const bytes = new ArrayBuffer(44 + frames * block)
  const view = new DataView(bytes)
  const text = (offset: number, label: string) => {
    for (let i = 0; i < label.length; i += 1) view.setUint8(offset + i, label.charCodeAt(i))
  }
  text(0, 'RIFF')
  view.setUint32(4, bytes.byteLength - 8, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, channels.length, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * block, true)
  view.setUint16(32, block, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, frames * block, true)
  for (let frame = 0; frame < frames; frame += 1) {
    for (let channel = 0; channel < channels.length; channel += 1) {
      const sample = clamp(channels[channel][frame], -1, 1)
      view.setInt16(44 + frame * block + channel * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true)
    }
  }
  return new Blob([bytes], { type: 'audio/wav' })
}

export function downloadFile(blob: Blob, name: string, extension: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = (name.replace(/[^\p{L}\p{N}._ -]+/gu, '_').trim() || 'Pitchroom') + extension
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
}
