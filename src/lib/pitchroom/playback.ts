import { useEffect, useRef, useState } from 'react'
import { pitchFrequency, trackDuration, type AudioTrack } from './model'

type Playback = { node: AudioBufferSourceNode; started: number; offset: number; duration: number }
type Preview = { stop: () => void }

export function usePlayback() {
  const audio = useRef<AudioContext | null>(null)
  const buffers = useRef(new WeakMap<AudioTrack, AudioBuffer>())
  const active = useRef<Playback | null>(null)
  const preview = useRef<Preview | null>(null)
  const previewRequest = useRef(0)
  const playRequest = useRef(0)
  const frame = useRef(0)
  const positionRef = useRef(0)
  const [position, setPosition] = useState(0)
  const [playing, setPlaying] = useState(false)

  useEffect(() => () => {
    window.cancelAnimationFrame(frame.current)
    if (audio.current) void audio.current.close()
  }, [])

  async function context(activate = true) {
    const current = audio.current ?? new AudioContext({ sampleRate: 44_100 })
    audio.current = current
    if (activate && current.state !== 'running') await current.resume()
    return current
  }

  function updatePosition(time: number) {
    positionRef.current = time
    setPosition(time)
  }

  function currentTime() {
    const playing = active.current
    if (!playing || !audio.current) return positionRef.current
    return Math.min(playing.duration, playing.offset + audio.current.currentTime - playing.started)
  }

  function pause() {
    playRequest.current += 1
    if (!active.current) return
    updatePosition(currentTime())
    const { node } = active.current
    active.current = null
    node.stop()
    window.cancelAnimationFrame(frame.current)
    setPlaying(false)
  }

  function stopPreview() {
    previewRequest.current += 1
    preview.current?.stop()
    preview.current = null
  }

  function makeSource(current: AudioContext, track: AudioTrack) {
    let buffer = buffers.current.get(track)
    if (!buffer) {
      buffer = current.createBuffer(track.channels.length, track.channels[0].length, track.sampleRate)
      track.channels.forEach((channel, index) => buffer.getChannelData(index).set(channel))
      buffers.current.set(track, buffer)
    }
    const source = current.createBufferSource()
    source.buffer = buffer
    return source
  }

  async function play(track: AudioTrack, offset = currentTime()) {
    pause()
    stopPreview()
    const request = ++playRequest.current
    const current = await context()
    if (request !== playRequest.current) return
    const duration = trackDuration(track)
    const start = offset >= duration ? 0 : offset
    const node = makeSource(current, track)
    node.connect(current.destination)
    active.current = { node, offset: start, started: current.currentTime, duration }
    updatePosition(start)
    setPlaying(true)
    node.onended = () => {
      node.disconnect()
      if (active.current?.node !== node) return
      active.current = null
      window.cancelAnimationFrame(frame.current)
      updatePosition(duration)
      setPlaying(false)
    }
    node.start(0, start)

    function tick() {
      updatePosition(currentTime())
      if (active.current?.node === node) frame.current = window.requestAnimationFrame(tick)
    }
    frame.current = window.requestAnimationFrame(tick)
  }

  async function audition(track: AudioTrack) {
    stopPreview()
    const request = previewRequest.current
    const current = await context()
    if (request !== previewRequest.current) return
    const node = makeSource(current, track)
    const gain = current.createGain()
    gain.gain.value = 0.8
    node.connect(gain).connect(current.destination)
    node.start()
    const instance = {
      stop: () => {
        const time = current.currentTime
        gain.gain.setTargetAtTime(0, time, 0.006)
        node.stop(time + 0.023)
      },
    }
    preview.current = instance
    node.onended = () => {
      node.disconnect()
      gain.disconnect()
      if (preview.current === instance) preview.current = null
    }
  }

  async function auditionKey(pitch: number) {
    stopPreview()
    const request = previewRequest.current
    const current = await context()
    if (request !== previewRequest.current) return
    const now = current.currentTime
    const tone = current.createOscillator()
    const gain = current.createGain()
    tone.type = 'triangle'
    tone.frequency.value = pitchFrequency(pitch)
    tone.connect(gain).connect(current.destination)
    gain.gain.setValueAtTime(0, now)
    gain.gain.linearRampToValueAtTime(0.14, now + 0.013)
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.31)
    tone.start(now)
    tone.stop(now + 0.32)
    const instance = {
      stop: () => {
        const time = current.currentTime
        gain.gain.cancelScheduledValues(time)
        gain.gain.setTargetAtTime(0, time, 0.005)
        tone.stop(time + 0.024)
      },
    }
    preview.current = instance
    tone.onended = () => {
      tone.disconnect()
      gain.disconnect()
      if (preview.current === instance) preview.current = null
    }
  }

  return { context, position, playing, currentTime, updatePosition, play, pause, audition, auditionKey, stopPreview }
}
