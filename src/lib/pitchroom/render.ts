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
    const score = amp * (1 - 0.25 * distNorm * distNorm)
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

  const baseFreq = pitchFrequency(note.originalPitch || readOriginalPitch(start))
  const basePeriod = clamp(sampleRate / Math.max(55, baseFreq), 10, sampleRate * 0.035)
  const firstMark = peakNear(ref, start, Math.round(basePeriod * 0.5))
  const polarity = ref[firstMark] >= 0 ? 1 : -1

  // Build pitch marks spaced along the source waveform
  const marks: number[] = []
  for (let back = 2; back >= 1; back -= 1) {
    marks.push(firstMark - Math.round(basePeriod * back))
  }
  marks.push(firstMark)

  let cursorMark = firstMark
  const maxMarkPos = Math.min(ref.length - 1, end + Math.round(sampleRate * 0.04))
  while (cursorMark <= maxMarkPos) {
    const pHz = pitchFrequency(readOriginalPitch(cursorMark))
    const srcPeriod = clamp(sampleRate / Math.max(55, pHz), 10, sampleRate * 0.035)
    const nextPred = cursorMark + srcPeriod
    const searchRadius = Math.max(1, Math.round(srcPeriod * 0.16))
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

  const contourMedianOrAvg = note.contour.length
    ? note.contour.reduce((sum, pt) => sum + pt.pitch, 0) / note.contour.length
    : note.originalPitch

  // Use a fixed, clean grain spacing based on target pitch so overlap stays uniform (no chorus comb)
  const grainHop = Math.max(6, Math.round(basePeriod * 0.5))
  const grainRadius = Math.max(8, Math.round(basePeriod * 1.05))

  let markCursor = 0
  let targetPos = firstMark - basePeriod * 2
  const maxTargetPos = end + Math.round(sampleRate * 0.025)

  while (targetPos < maxTargetPos) {
    while (
      markCursor + 1 < marks.length &&
      Math.abs(marks[markCursor + 1] - targetPos) < Math.abs(marks[markCursor] - targetPos)
    ) {
      markCursor += 1
    }

    const clampedPos = clamp(targetPos, 0, ref.length - 1)
    const srcPitch = readOriginalPitch(clampedPos)

    const elapsed = Math.max(0, targetPos / sampleRate - note.start)
    let activeTargetPitch = targetBlockPitch
    if (slideSeconds > 0.001 && prevPitch !== undefined && elapsed < slideSeconds) {
      const u = clamp(elapsed / slideSeconds, 0, 1)
      const smooth = u * u * (3 - 2 * u)
      activeTargetPitch = slideFromPitch + (targetBlockPitch - slideFromPitch) * smooth
    }

    const unshiftedFollow = srcPitch + (activeTargetPitch - contourMedianOrAvg)
    const finalPitch =
      correction >= 0.999
        ? activeTargetPitch
        : unshiftedFollow + (activeTargetPitch - unshiftedFollow) * correction

    const vibratoSemis = (note.vibrato / 100) * 0.3 * Math.sin(2 * Math.PI * 5.2 * elapsed)
    const semitoneShift = clamp(finalPitch + vibratoSemis - srcPitch, -18, 18)
    const pitchRatio = clamp(2 ** (semitoneShift / 12), 0.35, 3)

    const centerT = Math.round(targetPos)
    const centerS = marks[markCursor]

    const loOffset = Math.max(-grainRadius, start - centerT, -centerS)
    const hiOffset = Math.min(grainRadius, end - centerT - 1, ref.length - 1 - centerS)

    for (let offset = loOffset; offset <= hiOffset; offset += 1) {
      const norm = offset / grainRadius
      const win = 0.5 * (1 + Math.cos(Math.PI * norm))
      const outIdx = centerT + offset - start
      if (outIdx >= 0 && outIdx < length) {
        weights[outIdx] += win
        for (let ch = 0; ch < channels.length; ch += 1) {
          output[ch][outIdx] += channels[ch][centerS + offset] * win
        }
      }
    }

    // Advance output grain position according to pitch shift without oscillating window size
    targetPos += grainHop / pitchRatio
  }

  return output.map((ch, chIdx) => {
    for (let i = 0; i < length; i += 1) {
      ch[i] = weights[i] > 1e-3 ? ch[i] / weights[i] : channels[chIdx][start + i]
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
          // Replace the dry region cleanly with a tiny boundary crossfade so there is no double-signal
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
