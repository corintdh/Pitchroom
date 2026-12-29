import { clamp, pitchFrequency, type AudioTrack, type VocalNote } from './model'

function pitchAtSample(note: VocalNote, sampleRate: number) {
  let point = 0
  return (sample: number) => {
    const time = sample / sampleRate
    while (point + 1 < note.contour.length && note.contour[point + 1].time <= time) point += 1
    const left = note.contour[point]
    const right = note.contour[point + 1]
    let pitch = left?.pitch ?? note.originalPitch
    if (left && right && right.time > left.time) {
      const progress = clamp((time - left.time) / (right.time - left.time), 0, 1)
      pitch += (right.pitch - left.pitch) * progress
    }
    return pitch
  }
}

function periodReader(note: VocalNote, sampleRate: number) {
  const readPitch = pitchAtSample(note, sampleRate)
  return (sample: number) => sampleRate / pitchFrequency(readPitch(sample))
}

function peakNear(samples: Float32Array, predicted: number, radius: number, polarity = 0) {
  const center = Math.round(predicted)
  let peak = clamp(center, 0, samples.length - 1)
  let best = -Infinity
  for (let index = Math.max(0, center - radius); index <= Math.min(samples.length - 1, center + radius); index += 1) {
    const distance = (index - center) / Math.max(1, radius)
    const amplitude = polarity ? samples[index] * polarity : Math.abs(samples[index])
    const score = amplitude * (1 - 0.35 * distance * distance)
    if (score > best) {
      best = score
      peak = index
    }
  }
  return peak
}

function shiftRegion(track: AudioTrack, note: VocalNote, start: number, end: number, prevPitch?: number) {
  const { channels, sampleRate } = track
  const reference = channels[0]
  const readPitch = pitchAtSample(note, sampleRate)
  const sourcePeriod = (sample: number) => sampleRate / pitchFrequency(readPitch(sample))
  const firstPeriod = sourcePeriod(start)
  const firstMark = peakNear(reference, start, Math.round(firstPeriod / 2))
  const polarity = reference[firstMark] >= 0 ? 1 : -1
  const marks = [firstMark - Math.round(firstPeriod), firstMark]
  let mark = firstMark
  while (mark <= end + sampleRate * 0.035) {
    const period = sourcePeriod(mark)
    const predicted = mark + period
    const radius = Math.round(period * 0.22)
    mark = predicted + radius < reference.length
      ? peakNear(reference, predicted, radius, polarity)
      : Math.round(predicted)
    marks.push(mark)
  }

  const output = channels.map(() => new Float32Array(end - start))
  const weights = new Float32Array(end - start)
  const targetPeriod = periodReader(note, sampleRate)
  const correction = clamp((note.tuneCents ?? 0) / 100, 0, 1)
  const baseTargetPitch = note.pitch
  const slideSeconds = (note.slideMs ?? 0) / 1000
  const startPitch = prevPitch ?? baseTargetPitch
  const anchorOriginalPitch = note.contour.length
    ? note.contour.reduce((acc, p) => acc + p.pitch, 0) / note.contour.length
    : note.originalPitch

  let nearest = 0
  let target = firstMark - firstPeriod
  while (target < end + sampleRate * 0.025) {
    while (nearest + 1 < marks.length
      && Math.abs(marks[nearest + 1] - target) <= Math.abs(marks[nearest] - target)) nearest += 1
    const period = targetPeriod(target)
    const targetCenter = Math.round(target)
    const sourceCenter = marks[nearest]
    const radius = Math.ceil(period * 1.35)
    const left = Math.max(-radius, start - targetCenter, -sourceCenter)
    const right = Math.min(radius, end - targetCenter - 1, reference.length - sourceCenter - 1)
    for (let offset = left; offset <= right; offset += 1) {
      const weight = 0.5 + 0.5 * Math.cos(Math.PI * offset / radius)
      const index = targetCenter + offset - start
      weights[index] += weight
      for (let channel = 0; channel < channels.length; channel += 1) {
        output[channel][index] += channels[channel][sourceCenter + offset] * weight
      }
    }

    const elapsed = Math.max(0, target / sampleRate - note.start)
    let currentTarget = baseTargetPitch
    if (slideSeconds > 0.001 && prevPitch !== undefined && elapsed < slideSeconds) {
      const t = clamp(elapsed / slideSeconds, 0, 1)
      const smooth = t * t * (3 - 2 * t)
      currentTarget = startPitch + (baseTargetPitch - startPitch) * smooth
    }

    const instantOriginal = readPitch(target)
    const naturalPitch = instantOriginal + (currentTarget - anchorOriginalPitch)
    const correctedPitch = correction >= 0.999
      ? currentTarget
      : naturalPitch + (currentTarget - naturalPitch) * correction
    const shift = correctedPitch - instantOriginal

    const vibrato = (note.vibrato / 100) * Math.sin(2 * Math.PI * 5.2 * elapsed)
    const stepRatio = Math.max(0.25, 2 ** ((shift + vibrato) / 12))
    target += period / stepRatio
  }

  return output.map((channel, index) => {
    for (let sample = 0; sample < channel.length; sample += 1) {
      channel[sample] = weights[sample] > 0.001 ? channel[sample] / weights[sample] : channels[index][start + sample]
    }
    return channel
  })
}

function isEdited(note: VocalNote) {
  return (
    note.harmony ||
    note.gain !== 0 ||
    note.vibrato !== 0 ||
    (note.tuneCents ?? 0) > 0 ||
    (note.slideMs ?? 0) > 0 ||
    note.pitch !== Math.round(note.originalPitch)
  )
}

function renderRegion(track: AudioTrack, note: VocalNote, start: number, end: number, prevPitch?: number) {
  if (
    note.pitch === Math.round(note.originalPitch) &&
    note.vibrato === 0 &&
    (note.tuneCents ?? 0) <= 0 &&
    ((note.slideMs ?? 0) === 0 || prevPitch === undefined)
  ) {
    return track.channels.map(channel => channel.subarray(start, end))
  }
  return shiftRegion(track, note, start, end, prevPitch)
}

export function renderMix(track: AudioTrack, notes: VocalNote[]): AudioTrack {
  const { channels, sampleRate } = track
  const edits = notes.filter(isEdited)
  if (!edits.length) return track

  const sortedLead = notes.filter(n => !n.harmony).slice().sort((a, b) => a.start - b.start)
  const sortedHarmony = notes.filter(n => n.harmony).slice().sort((a, b) => a.start - b.start)

  const prevPitchById = new Map<string, number>()
  for (let i = 1; i < sortedLead.length; i += 1) {
    prevPitchById.set(sortedLead[i].id, sortedLead[i - 1].pitch)
  }
  for (let i = 1; i < sortedHarmony.length; i += 1) {
    prevPitchById.set(sortedHarmony[i].id, sortedHarmony[i - 1].pitch)
  }

  const output = channels.map(channel => channel.slice())
  for (const note of edits) {
    const start = Math.round(note.start * sampleRate)
    const end = Math.min(Math.round(note.end * sampleRate), channels[0].length)
    if (end <= start) continue
    const rendered = renderRegion(track, note, start, end, prevPitchById.get(note.id))
    const fade = Math.max(1, Math.min(Math.round(sampleRate * 0.008), (end - start) / 4))
    const gain = 10 ** (note.gain / 20)
    for (let channel = 0; channel < output.length; channel += 1) {
      for (let offset = 0; offset < end - start; offset += 1) {
        const envelope = Math.min(1, offset / fade, (end - start - 1 - offset) / fade)
        const sample = start + offset
        const value = rendered[channel][offset] * gain - (note.harmony ? 0 : channels[channel][sample])
        output[channel][sample] += value * envelope
      }
    }
  }
  return { sampleRate, channels: output }
}

export function renderPreview(track: AudioTrack, note: VocalNote): AudioTrack {
  const { sampleRate } = track
  const start = Math.round(note.start * sampleRate)
  const end = Math.min(Math.round(note.end * sampleRate), start + Math.round(sampleRate * 0.38), track.channels[0].length)
  const fade = Math.max(1, Math.min(Math.round(sampleRate * 0.022), (end - start) / 4))
  const gain = 10 ** (note.gain / 20)
  const channels = renderRegion(track, note, start, end).map(channel =>
    Float32Array.from(channel, (value, index) => {
      const envelope = Math.min(1, index / fade, (channel.length - 1 - index) / fade)
      return clamp(value * gain, -1, 1) * envelope
    }),
  )
  return { sampleRate, channels }
}
