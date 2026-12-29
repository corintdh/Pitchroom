import { clamp, pitchFrequency, type AudioTrack, type VocalNote } from './model'

function pitchAtSample(note: VocalNote, sampleRate: number) {
  let idx = 0
  return (sample: number) => {
    const time = sample / sampleRate
    while (idx + 1 < note.contour.length && note.contour[idx + 1].time <= time) {
      idx += 1
    }
    const left = note.contour[idx]
    const right = note.contour[idx + 1]
    let p = left?.pitch ?? note.originalPitch
    if (left && right && right.time > left.time) {
      const t = clamp((time - left.time) / (right.time - left.time), 0, 1)
      p += (right.pitch - left.pitch) * t
    }
    return p
  }
}

function peakNear(samples: Float32Array, predicted: number, radius: number, polarity = 0) {
  const center = Math.round(predicted)
  let bestIdx = clamp(center, 0, samples.length - 1)
  let bestScore = -Infinity
  const lo = Math.max(0, center - radius)
  const hi = Math.min(samples.length - 1, center + radius)

  for (let i = lo; i <= hi; i += 1) {
    const distNorm = (i - center) / Math.max(1, radius)
    const amp = polarity !== 0 ? samples[i] * polarity : Math.abs(samples[i])
    const score = amp * (1 - 0.3 * distNorm * distNorm)
    if (score > bestScore) {
      bestScore = score
      bestIdx = i
    }
  }
  return bestIdx
}

function shiftRegion(
  track: AudioTrack,
  note: VocalNote,
  start: number,
  end: number,
  prevPitch?: number,
) {
  const { channels, sampleRate } = track
  const ref = channels[0]
  const readOriginalPitch = pitchAtSample(note, sampleRate)
  const length = Math.max(0, end - start)
  const output = channels.map(() => new Float32Array(length))
  const weights = new Float32Array(length)

  if (length === 0 || ref.length === 0) return output

  const firstFreq = pitchFrequency(readOriginalPitch(start))
  const firstPeriod = clamp(sampleRate / Math.max(50, firstFreq), 8, sampleRate * 0.04)
  const firstMark = peakNear(ref, start, Math.round(firstPeriod * 0.5))
  const polarity = ref[firstMark] >= 0 ? 1 : -1

  const marks: number[] = [firstMark - Math.round(firstPeriod), firstMark]
  let cursorMark = firstMark
  const maxMarkPos = Math.min(ref.length - 1, end + Math.round(sampleRate * 0.04))

  while (cursorMark <= maxMarkPos) {
    const pHz = pitchFrequency(readOriginalPitch(cursorMark))
    const srcPeriod = clamp(sampleRate / Math.max(50, pHz), 8, sampleRate * 0.04)
    const nextPred = cursorMark + srcPeriod
    const searchRadius = Math.max(1, Math.round(srcPeriod * 0.2))
    cursorMark =
      nextPred + searchRadius < ref.length
        ? peakNear(ref, nextPred, searchRadius, polarity)
        : Math.round(nextPred)
    marks.push(cursorMark)
  }

  const correction = clamp((note.tuneCents ?? 0) / 100, 0, 1)
  const targetBlockPitch = note.pitch
  const slideSeconds = (note.slideMs ?? 0) / 1000
  const slideFromPitch = prevPitch ?? targetBlockPitch

  const contourAvgPitch = note.contour.length
    ? note.contour.reduce((sum, pt) => sum + pt.pitch, 0) / note.contour.length
    : note.originalPitch

  let markIdx = 0
  let targetPos = firstMark - firstPeriod
  const maxTargetPos = end + Math.round(sampleRate * 0.03)

  while (targetPos < maxTargetPos) {
    while (
      markIdx + 1 < marks.length &&
      Math.abs(marks[markIdx + 1] - targetPos) <= Math.abs(marks[markIdx] - targetPos)
    ) {
      markIdx += 1
    }

    const srcPitch = readOriginalPitch(clamp(targetPos, 0, ref.length - 1))
    const srcPeriod = clamp(sampleRate / Math.max(50, srcPitch), 8, sampleRate * 0.04)

    const elapsed = Math.max(0, targetPos / sampleRate - note.start)
    let activeTargetPitch = targetBlockPitch
    if (slideSeconds > 0.001 && prevPitch !== undefined && elapsed < slideSeconds) {
      const u = clamp(elapsed / slideSeconds, 0, 1)
      const smooth = u * u * (3 - 2 * u)
      activeTargetPitch = slideFromPitch + (targetBlockPitch - slideFromPitch) * smooth
    }

    // At 100% tune amount, lock directly to the note block's exact pitch (no extra semitone drift)
    const unshiftedFollow = srcPitch + (activeTargetPitch - contourAvgPitch)
    const finalPitch =
      correction >= 0.999
        ? activeTargetPitch
        : unshiftedFollow + (activeTargetPitch - unshiftedFollow) * correction

    const vibratoSemis = (note.vibrato / 100) * 0.35 * Math.sin(2 * Math.PI * 5.4 * elapsed)
    const semitoneShift = finalPitch + vibratoSemis - srcPitch
    const pitchRatio = clamp(2 ** (semitoneShift / 12), 0.25, 4)

    const targetPeriod = clamp(srcPeriod / pitchRatio, 8, sampleRate * 0.04)
    const centerT = Math.round(targetPos)
    const centerS = marks[markIdx]
    const grainRadius = Math.max(2, Math.ceil(targetPeriod * 1.25))

    const loOffset = Math.max(-grainRadius, start - centerT, -centerS)
    const hiOffset = Math.min(grainRadius, end - centerT - 1, ref.length - 1 - centerS)

    for (let offset = loOffset; offset <= hiOffset; offset += 1) {
      const win = 0.5 + 0.5 * Math.cos((Math.PI * offset) / grainRadius)
      const outIdx = centerT + offset - start
      if (outIdx >= 0 && outIdx < length) {
        weights[outIdx] += win
        for (let ch = 0; ch < channels.length; ch += 1) {
          output[ch][outIdx] += channels[ch][centerS + offset] * win
        }
      }
    }

    targetPos += targetPeriod
  }

  return output.map((ch, chIdx) => {
    for (let i = 0; i < length; i += 1) {
      ch[i] = weights[i] > 1e-4 ? ch[i] / weights[i] : channels[chIdx][start + i]
    }
    return ch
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

function renderRegion(
  track: AudioTrack,
  note: VocalNote,
  start: number,
  end: number,
  prevPitch?: number,
) {
  if (
    note.pitch === Math.round(note.originalPitch) &&
    note.vibrato === 0 &&
    (note.tuneCents ?? 0) <= 0 &&
    ((note.slideMs ?? 0) === 0 || prevPitch === undefined)
  ) {
    return track.channels.map(ch => ch.subarray(start, end))
  }
  return shiftRegion(track, note, start, end, prevPitch)
}

export function renderMix(track: AudioTrack, notes: VocalNote[]): AudioTrack {
  const { channels, sampleRate } = track
  const edits = notes.filter(isEdited)
  if (!edits.length) return track

  const sortedLead = notes
    .filter(n => !n.harmony)
    .slice()
    .sort((a, b) => a.start - b.start)
  const sortedHarmony = notes
    .filter(n => n.harmony)
    .slice()
    .sort((a, b) => a.start - b.start)

  const prevPitchById = new Map<string, number>()
  for (let i = 1; i < sortedLead.length; i += 1) {
    prevPitchById.set(sortedLead[i].id, sortedLead[i - 1].pitch)
  }
  for (let i = 1; i < sortedHarmony.length; i += 1) {
    prevPitchById.set(sortedHarmony[i].id, sortedHarmony[i - 1].pitch)
  }

  const output = channels.map(ch => ch.slice())
  const totalFrames = channels[0].length

  for (const note of edits) {
    const start = Math.max(0, Math.round(note.start * sampleRate))
    const end = Math.min(totalFrames, Math.round(note.end * sampleRate))
    if (end <= start) continue

    const regionLen = end - start
    const rendered = renderRegion(track, note, start, end, prevPitchById.get(note.id))
    const fade = Math.max(1, Math.min(Math.round(sampleRate * 0.008), Math.floor(regionLen / 4)))
    const gainLinear = 10 ** (note.gain / 20)

    for (let ch = 0; ch < output.length; ch += 1) {
      for (let offset = 0; offset < regionLen; offset += 1) {
        const edgeFade = Math.min(1, offset / fade, (regionLen - 1 - offset) / fade)
        const wet = rendered[ch][offset] * gainLinear
        const samplePos = start + offset

        if (note.harmony) {
          output[ch][samplePos] += wet * edgeFade
        } else {
          // Crossfade cleanly to the tuned signal instead of subtracting raw phase
          const dry = channels[ch][samplePos]
          output[ch][samplePos] = dry * (1 - edgeFade) + wet * edgeFade
        }
      }
    }
  }

  return { sampleRate, channels: output }
}

export function renderPreview(track: AudioTrack, note: VocalNote): AudioTrack {
  const { sampleRate } = track
  const totalFrames = track.channels[0].length
  const start = Math.max(0, Math.round(note.start * sampleRate))
  const end = Math.min(totalFrames, Math.round(note.end * sampleRate), start + Math.round(sampleRate * 0.38))
  if (end <= start) return { sampleRate, channels: track.channels.map(() => new Float32Array(0)) }

  const fade = Math.max(1, Math.min(Math.round(sampleRate * 0.02), Math.floor((end - start) / 4)))
  const gainLinear = 10 ** (note.gain / 20)
  const rawChannels = renderRegion(track, note, start, end)

  const channels = rawChannels.map((ch, chIdx) => {
    const out = new Float32Array(ch.length)
    for (let i = 0; i < ch.length; i += 1) {
      const env = Math.min(1, i / fade, (ch.length - 1 - i) / fade)
      const val = i < ch.length ? ch[i] : track.channels[chIdx][start + i]
      out[i] = clamp(val * gainLinear, -1, 1) * env
    }
    return out
  })

  return { sampleRate, channels }
}
