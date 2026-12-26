import {
  clamp, MAX_PITCH, MAX_SECONDS, MIN_PITCH, trackDuration,
  type AudioTrack, type VocalNote,
} from './model'

const signature = 'PITCHROOM/1\n'
const headerSize = signature.length + 4
export const MAX_AUDIO_BYTES = 150 * 1024 * 1024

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
  if (!Array.isArray(notes) || notes.length > 20_000) return false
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

export async function decodeProject(file: File): Promise<Project> {
  const buffer = await file.arrayBuffer()
  const view = new DataView(buffer)
  if (buffer.byteLength < headerSize
    || new TextDecoder().decode(new Uint8Array(buffer, 0, signature.length)) !== signature) {
    throw new Error('This file is not a Pitchroom project. Choose a .pitchroom file.')
  }
  const metadataSize = view.getUint32(signature.length, true)
  const dataStart = headerSize + metadataSize
  if (dataStart > buffer.byteLength || metadataSize > 18 * 1024 * 1024) {
    throw new Error('The project file is incomplete or damaged.')
  }
  const metadata: unknown = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, headerSize, metadataSize)))
  if (!isRecord(metadata) || typeof metadata.name !== 'string'
    || !between(metadata.sampleRate, 8000, 96_000) || !Number.isInteger(metadata.sampleRate)
    || !between(metadata.channels, 1, 2) || !Number.isInteger(metadata.channels)
    || !between(metadata.frames, 1, metadata.sampleRate * MAX_SECONDS) || !Number.isInteger(metadata.frames)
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
  const track = { sampleRate: decoded.sampleRate, channels }
  if (trackDuration(track) > MAX_SECONDS) throw new Error('Choose a vocal recording that is 5 minutes or shorter.')
  return track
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
      resolve(event.data)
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
