import { newNote, pitchFrequency, type AudioTrack } from './model'

export const DEMO_NAME = 'Morning Melody'
export const DEMO_SECONDS = 10
export const DEMO_SELECTED = 'demo-4'

const melody = [
  [0.25, 0.87, 64], [1.03, 1.61, 67], [1.76, 2.52, 69],
  [2.69, 3.51, 67], [3.7, 4.24, 65], [4.43, 5.14, 64],
  [5.32, 5.89, 67], [6.01, 6.73, 72], [6.9, 7.53, 71],
  [7.65, 8.36, 69], [8.47, 8.93, 67], [9.04, 9.72, 64],
]

const melodyNotes = melody.map(([start, end, pitch], index) => {
  const contour = Array.from({ length: 44 }, (_, step) => {
    const progress = step / 43
    return {
      time: start + (end - start) * progress,
      pitch: pitch - 0.29 * Math.exp(-progress * 11)
        + 0.17 * Math.sin(step * 0.62 + index * 0.9)
        + 0.06 * Math.sin(step * 1.56 + index)
        - 0.12 * progress ** 9,
    }
  })
  return newNote('demo-' + (index + 1), start, end, pitch, contour)
})

export const demoNotes = [
  ...melodyNotes,
  { ...melodyNotes[7], id: 'demo-harmony-1', pitch: 76, gain: -12, harmony: true },
  { ...melodyNotes[9], id: 'demo-harmony-2', pitch: 72, gain: -12, harmony: true },
]

export function makeDemoTrack(): AudioTrack {
  const sampleRate = 32_000
  const samples = new Float32Array(sampleRate * DEMO_SECONDS)
  let seed = 48161

  melodyNotes.forEach((note, index) => {
    const first = Math.round(note.start * sampleRate)
    const last = Math.round(note.end * sampleRate)
    const vowel = [740, 560, 470][index % 3]
    const harmonics = Array.from({ length: 12 }, (_, harmonic) => {
      const frequency = pitchFrequency(note.originalPitch) * (harmonic + 1)
      return (0.68 + 1.7 * Math.exp(-((frequency - vowel) ** 2) / 105_000)
        + 0.8 * Math.exp(-((frequency - 1440) ** 2) / 208_000)) / (harmonic + 1) ** 1.4
    })
    let phase = 0
    for (let sample = first; sample < last; sample += 1) {
      const progress = (sample - first) / (last - first)
      const contourIndex = progress * (note.contour.length - 1)
      const step = Math.floor(contourIndex)
      const pitch = note.contour[step].pitch + (note.contour[step + 1].pitch - note.contour[step].pitch) * (contourIndex - step)
      phase += (Math.PI * 2 * pitchFrequency(pitch)) / sampleRate
      const envelope = Math.min(1, progress * 13, (1 - progress) * 8) ** 1.2
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      let voice = (seed / 4294967296 - 0.5) * 0.025
      for (let harmonic = 0; harmonic < harmonics.length; harmonic += 1) {
        voice += harmonics[harmonic] * Math.sin(phase * (harmonic + 1) + harmonic * 0.36)
      }
      samples[sample] = voice * envelope * (0.24 + 0.04 * Math.sin(index * 1.9)) * (1 - progress * 0.16)
    }
  })
  return { sampleRate, channels: [samples] }
}

export function waveform(track: AudioTrack, count = 480) {
  const samples = track.channels[0]
  return Array.from({ length: count }, (_, index) => {
    const first = Math.floor(index * samples.length / count)
    const last = Math.floor((index + 1) * samples.length / count)
    let peak = 0
    for (let sample = first; sample < last; sample += 1) {
      peak = Math.max(peak, Math.abs(samples[sample]))
    }
    return peak
  })
}

export const demoWaveform = Array.from({ length: 460 }, (_, index) => {
  const time = index * DEMO_SECONDS / 460
  const note = melodyNotes.find(item => time >= item.start && time <= item.end)
  if (!note) return 0.008 * (1.1 + Math.sin(index * 2.3))
  const progress = (time - note.start) / (note.end - note.start)
  const envelope = Math.min(1, progress * 12, (1 - progress) * 8)
  return envelope * (0.36 + 0.19 * Math.sin(1.73 * index) ** 2 + 0.29 * Math.sin(index * 2.27) ** 2) * (1 - progress * 0.3)
})
