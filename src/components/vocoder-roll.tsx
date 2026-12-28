import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from 'react'
import { Piano } from 'lucide-react'
import { clamp, noteName } from '@/lib/pitchroom/model'
import {
  snapDurationSeconds,
  snapSeconds,
  type CarrierNote,
  type GridSubdivision,
} from '@/lib/pitchroom/vocoder-notes'
import { ROW_HEIGHT } from './studio-roll'

export type VocoderRollTool = 'draw' | 'playhead'

type VocoderRollProps = {
  notes: CarrierNote[]
  selectedIds: string[]
  rollTool: VocoderRollTool
  position: number
  playing: boolean
  duration: number
  zoom: number
  gridStep: number
  gridDivision: GridSubdivision
  freeMove: boolean
  session: number
  onChangeNotes: (next: CarrierNote[], mergeKey?: string) => void
  onSelectIds: (ids: string[]) => void
  onSeek: (time: number) => void
  onAuditionPitch: (pitch: number) => void
}

type Interaction =
  | {
      kind: 'scrub'
    }
  | {
      kind: 'draw'
      pitch: number
      startSec: number
      currentSec: number
    }
  | {
      kind: 'move'
      anchorId: string
      ids: string[]
      startX: number
      startY: number
      dtSec: number
      dPitch: number
      initial: Map<string, { start: number; end: number; pitch: number }>
      lastAudition: number
    }
  | {
      kind: 'resize'
      id: string
      origStart: number
      origEnd: number
      startX: number
      nextEnd: number
    }

const LOW_PITCH = 36
const HIGH_PITCH = 84

function rulerStep(duration: number, zoom: number) {
  const preferred = duration / (zoom * 9)
  return [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60].find(s => s >= preferred * 0.89) ?? 60
}

function rulerLabel(seconds: number, step: number) {
  const minutes = Math.floor(seconds / 60)
  const remainder = Math.floor(seconds % 60).toString().padStart(2, '0')
  const fraction = step < 1 ? '.' + String(Math.round((seconds % 1) * 100)).padStart(2, '0') : ''
  return minutes + ':' + remainder + fraction
}

export function VocoderRoll({
  notes,
  selectedIds,
  rollTool,
  position,
  playing,
  duration,
  zoom,
  gridStep,
  gridDivision,
  freeMove,
  session,
  onChangeNotes,
  onSelectIds,
  onSeek,
  onAuditionPitch,
}: VocoderRollProps) {
  const scroller = useRef<HTMLDivElement>(null)
  const timeline = useRef<HTMLDivElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const scrollSession = useRef(-1)
  const [interaction, setInteraction] = useState<Interaction | null>(null)

  const pitches = Array.from({ length: HIGH_PITCH - LOW_PITCH + 1 }, (_, i) => HIGH_PITCH - i)
  const step = rulerStep(duration, zoom)
  const horizon = Math.ceil((duration + Math.min(step * 0.65, 0.55)) / step) * step
  const ticks = Array.from({ length: Math.round(horizon / step) }, (_, i) => i * step)
  const selectedSet = new Set(selectedIds)

  const rollStyle = {
    '--roll-zoom': zoom,
    '--tick-width': (step / horizon * 100) + '%',
  } as CSSProperties

  useEffect(() => {
    if (!scroller.current || scrollSession.current === session) return
    scrollSession.current = session
    scroller.current.scrollTop = Math.max(0, (HIGH_PITCH - 64 - 6) * ROW_HEIGHT)
    scroller.current.scrollLeft = 0
  }, [session])

  useEffect(() => {
    const viewport = scroller.current
    const timeArea = timeline.current
    if (!playing || !viewport || !timeArea || viewport.scrollWidth === viewport.clientWidth) return
    const keyboardWidth = viewport.scrollWidth - timeArea.offsetWidth
    const cursor = keyboardWidth + timeArea.offsetWidth * position / horizon
    if (cursor > viewport.scrollLeft + viewport.clientWidth - 22 || cursor < viewport.scrollLeft + keyboardWidth) {
      viewport.scrollLeft = Math.max(0, cursor - keyboardWidth - viewport.clientWidth * 0.15)
    }
  }, [horizon, playing, position])

  function seekFromEvent(event: MouseEvent<HTMLDivElement> | PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect()
    const relX = clamp((event.clientX - bounds.left) / bounds.width, 0, 1)
    const rawSec = relX * horizon
    const snapped = snapSeconds(rawSec, gridStep, freeMove, duration)
    onSeek(Math.max(0, Math.min(duration, snapped)))
  }

  function isBlackKey(pitch: number) {
    return [1, 3, 6, 8, 10].includes(((pitch % 12) + 12) % 12)
  }

  function onGridPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !gridRef.current) return
    if ((event.target as HTMLElement).closest('.pr-vnote')) return

    const bounds = gridRef.current.getBoundingClientRect()
    const relX = clamp((event.clientX - bounds.left) / bounds.width, 0, 1)
    const rawSec = relX * horizon

    if (rollTool === 'playhead') {
      gridRef.current.setPointerCapture(event.pointerId)
      onSeek(Math.max(0, Math.min(duration, snapSeconds(rawSec, gridStep, freeMove, duration))))
      setInteraction({ kind: 'scrub' })
      return
    }

    const relY = clamp(event.clientY - bounds.top, 0, pitches.length * ROW_HEIGHT - 1)
    const clickedPitch = clamp(HIGH_PITCH - Math.floor(relY / ROW_HEIGHT), LOW_PITCH, HIGH_PITCH)
    const startSec = snapSeconds(rawSec, gridStep, freeMove, Math.max(0, duration - 0.05))

    gridRef.current.setPointerCapture(event.pointerId)
    onAuditionPitch(clickedPitch)
    setInteraction({
      kind: 'draw',
      pitch: clickedPitch,
      startSec,
      currentSec: Math.min(duration, startSec + (freeMove ? 0.25 : gridStep)),
    })
  }

  function onNoteBodyPointerDown(event: PointerEvent<HTMLButtonElement>, note: CarrierNote) {
    if (event.button !== 0 || !gridRef.current) return
    event.stopPropagation()

    const additive = event.shiftKey || event.metaKey || event.ctrlKey
    let nextIds: string[]
    if (additive) {
      nextIds = selectedSet.has(note.id) ? selectedIds.filter(id => id !== note.id) : [...selectedIds, note.id]
      if (!nextIds.length) nextIds = [note.id]
    } else if (selectedSet.has(note.id)) {
      nextIds = selectedIds
    } else {
      nextIds = [note.id]
    }
    onSelectIds(nextIds)

    const initial = new Map<string, { start: number; end: number; pitch: number }>()
    for (const item of notes) {
      if (nextIds.includes(item.id)) {
        initial.set(item.id, { start: item.start, end: item.end, pitch: item.pitch })
      }
    }

    gridRef.current.setPointerCapture(event.pointerId)
    onAuditionPitch(note.pitch)
    setInteraction({
      kind: 'move',
      anchorId: note.id,
      ids: nextIds,
      startX: event.clientX,
      startY: event.clientY,
      dtSec: 0,
      dPitch: 0,
      initial,
      lastAudition: event.timeStamp,
    })
  }

  function onResizePointerDown(event: PointerEvent<HTMLSpanElement>, note: CarrierNote) {
    if (event.button !== 0 || !gridRef.current) return
    event.stopPropagation()
    onSelectIds([note.id])
    gridRef.current.setPointerCapture(event.pointerId)
    setInteraction({
      kind: 'resize',
      id: note.id,
      origStart: note.start,
      origEnd: note.end,
      startX: event.clientX,
      nextEnd: note.end,
    })
  }

  function onGridPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!interaction || !gridRef.current) return
    const bounds = gridRef.current.getBoundingClientRect()

    if (interaction.kind === 'scrub') {
      const relX = clamp((event.clientX - bounds.left) / bounds.width, 0, 1)
      onSeek(Math.max(0, Math.min(duration, snapSeconds(relX * horizon, gridStep, freeMove, duration))))
      return
    }

    if (interaction.kind === 'draw') {
      const relX = clamp((event.clientX - bounds.left) / bounds.width, 0, 1)
      const endSec = snapSeconds(relX * horizon, gridStep, freeMove, duration)
      setInteraction({
        ...interaction,
        currentSec: Math.max(interaction.startSec + (freeMove ? 0.08 : gridStep), endSec),
      })
      return
    }

    if (interaction.kind === 'resize') {
      const dxSec = ((event.clientX - interaction.startX) / bounds.width) * horizon
      const rawEnd = interaction.origEnd + dxSec
      const minEnd = interaction.origStart + (freeMove ? 0.08 : gridStep)
      const snappedEnd = freeMove
        ? clamp(rawEnd, minEnd, duration)
        : clamp(interaction.origStart + snapDurationSeconds(rawEnd - interaction.origStart, gridStep, false), minEnd, duration)
      setInteraction({ ...interaction, nextEnd: snappedEnd })
      return
    }

    if (interaction.kind === 'move') {
      const dxSec = ((event.clientX - interaction.startX) / bounds.width) * horizon
      const dPitch = Math.round((interaction.startY - event.clientY) / ROW_HEIGHT)
      const dtSec = freeMove ? dxSec : Math.round(dxSec / gridStep) * gridStep

      if (dtSec !== interaction.dtSec || dPitch !== interaction.dPitch) {
        const anchorInit = interaction.initial.get(interaction.anchorId)
        const previewPitch = anchorInit ? clamp(anchorInit.pitch + dPitch, LOW_PITCH, HIGH_PITCH) : 60
        let lastAudition = interaction.lastAudition
        if (dPitch !== interaction.dPitch && event.timeStamp - lastAudition >= 70) {
          lastAudition = event.timeStamp
          onAuditionPitch(previewPitch)
        }
        setInteraction({ ...interaction, dtSec, dPitch, lastAudition })
      }
    }
  }

  function finishInteraction(event: PointerEvent<HTMLDivElement>) {
    if (!interaction) return
    if (gridRef.current?.hasPointerCapture(event.pointerId)) {
      gridRef.current.releasePointerCapture(event.pointerId)
    }

    if (interaction.kind === 'draw') {
      const start = Math.min(interaction.startSec, duration)
      const end = Math.max(start + (freeMove ? 0.08 : gridStep), Math.min(duration, interaction.currentSec))
      if (end > start) {
        const created: CarrierNote = {
          id: crypto.randomUUID(),
          pitch: interaction.pitch,
          start,
          end,
          gainDb: -3,
        }
        onChangeNotes([...notes, created])
        onSelectIds([created.id])
      }
    } else if (interaction.kind === 'resize') {
      onChangeNotes(
        notes.map(n => (n.id === interaction.id ? { ...n, end: interaction.nextEnd } : n)),
      )
    } else if (interaction.kind === 'move') {
      if (interaction.dtSec !== 0 || interaction.dPitch !== 0) {
        onChangeNotes(
          notes.map(n => {
            const init = interaction.initial.get(n.id)
            if (!init) return n
            const dur = init.end - init.start
            const nextStart = clamp(init.start + interaction.dtSec, 0, Math.max(0, duration - dur))
            const nextEnd = Math.min(duration, nextStart + dur)
            const nextPitch = clamp(init.pitch + interaction.dPitch, LOW_PITCH, HIGH_PITCH)
            return { ...n, start: nextStart, end: nextEnd, pitch: nextPitch }
          }),
        )
      }
    }

    setInteraction(null)
  }

  function getVisualNote(note: CarrierNote): CarrierNote {
    if (!interaction) return note
    if (interaction.kind === 'resize' && interaction.id === note.id) {
      return { ...note, end: interaction.nextEnd }
    }
    if (interaction.kind === 'move' && interaction.initial.has(note.id)) {
      const init = interaction.initial.get(note.id)!
      const dur = init.end - init.start
      const nextStart = clamp(init.start + interaction.dtSec, 0, Math.max(0, duration - dur))
      const nextEnd = Math.min(duration, nextStart + dur)
      const nextPitch = clamp(init.pitch + interaction.dPitch, LOW_PITCH, HIGH_PITCH)
      return { ...note, start: nextStart, end: nextEnd, pitch: nextPitch }
    }
    return note
  }

  const gridLines: number[] = []
  if (!freeMove && gridStep > 0 && horizon > 0) {
    const count = Math.min(512, Math.floor(horizon / gridStep))
    for (let i = 1; i <= count; i += 1) {
      gridLines.push(i * gridStep)
    }
  }

  return (
    <div className="pr-roll-scroll" ref={scroller} aria-label="Vocoder carrier piano roll">
      <div className="pr-roll" style={rollStyle}>
        <div className="pr-keys">
          <div className="pr-ruler-label" title="Timeline in seconds">
            <Piano size={15} aria-hidden="true" />
          </div>
          {pitches.map(pitch => (
            <button
              key={pitch}
              type="button"
              className={
                'pr-key' +
                (isBlackKey(pitch) ? ' pr-key-black' : '') +
                (pitch % 12 === 0 ? ' pr-key-c' : '')
              }
              onClick={() => onAuditionPitch(pitch)}
              aria-label={'Play carrier note ' + noteName(pitch)}
            >
              <span>{noteName(pitch)}</span>
            </button>
          ))}
        </div>

        <div className="pr-timeline" ref={timeline}>
          <div
            className="pr-ruler"
            onClick={seekFromEvent}
            role="slider"
            tabIndex={0}
            aria-label="Playback position in seconds"
            aria-valuemin={0}
            aria-valuemax={duration}
            aria-valuenow={position}
          >
            {ticks.map(tick => (
              <span
                key={tick}
                className="pr-tick"
                style={{ left: (tick / horizon) * 100 + '%' }}
                aria-hidden="true"
              >
                {rulerLabel(tick, step)}
              </span>
            ))}
          </div>

          <div
            ref={gridRef}
            className="pr-pitch-grid"
            style={{
              height: pitches.length * ROW_HEIGHT,
              cursor: rollTool === 'playhead' ? 'ew-resize' : 'crosshair',
              position: 'relative',
            }}
            onPointerDown={onGridPointerDown}
            onPointerMove={onGridPointerMove}
            onPointerUp={finishInteraction}
            onPointerCancel={() => setInteraction(null)}
            onLostPointerCapture={() => setInteraction(null)}
          >
            <div className="pr-grid-rows" aria-hidden="true">
              {pitches.map(pitch => (
                <div
                  key={pitch}
                  className={
                    (isBlackKey(pitch) ? 'pr-grid-black ' : '') +
                    (pitch % 12 === 0 ? 'pr-grid-c' : '')
                  }
                />
              ))}
            </div>

            {gridLines.map((t, idx) => {
              const isBeat = gridDivision === '1/4' || (gridDivision === '1/8' && idx % 2 === 1) || (gridDivision === '1/16' && idx % 4 === 3)
              return (
                <div
                  key={t}
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    top: 0,
                    bottom: 0,
                    left: (t / horizon) * 100 + '%',
                    width: 1,
                    pointerEvents: 'none',
                    background: isBeat ? 'rgba(104, 65, 207, 0.14)' : 'rgba(104, 65, 207, 0.06)',
                  }}
                />
              )
            })}

            {notes.map(raw => {
              const note = getVisualNote(raw)
              const isSelected = selectedSet.has(note.id)
              return (
                <div
                  key={note.id}
                  style={{
                    position: 'absolute',
                    left: (note.start / horizon) * 100 + '%',
                    width: Math.max(0.6, ((note.end - note.start) / horizon) * 100) + '%',
                    top: (HIGH_PITCH - note.pitch) * ROW_HEIGHT + 3,
                    height: ROW_HEIGHT - 6,
                    zIndex: isSelected ? 4 : 3,
                  }}
                >
                  <button
                    type="button"
                    className={'pr-note pr-vnote' + (isSelected ? ' pr-note-selected' : '')}
                    style={{ width: '100%', height: '100%', position: 'relative', left: 0, top: 0 }}
                    onPointerDown={e => onNoteBodyPointerDown(e, note)}
                    onClick={e => e.stopPropagation()}
                    aria-label={'Carrier note ' + noteName(note.pitch)}
                  >
                    <span style={{ fontSize: 10, fontWeight: 700, padding: '0 5px', pointerEvents: 'none' }}>
                      {noteName(note.pitch)}
                    </span>
                  </button>
                  <span
                    role="separator"
                    aria-label="Resize carrier note end"
                    onPointerDown={e => onResizePointerDown(e, note)}
                    style={{
                      position: 'absolute',
                      right: 0,
                      top: 0,
                      bottom: 0,
                      width: 7,
                      cursor: 'ew-resize',
                      background: isSelected ? 'rgba(255,255,255,0.35)' : 'transparent',
                    }}
                  />
                </div>
              )
            })}

            {interaction?.kind === 'draw' && (
              <div
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  left: (interaction.startSec / horizon) * 100 + '%',
                  width: Math.max(0.8, ((interaction.currentSec - interaction.startSec) / horizon) * 100) + '%',
                  top: (HIGH_PITCH - interaction.pitch) * ROW_HEIGHT + 3,
                  height: ROW_HEIGHT - 6,
                  borderRadius: 5,
                  background: 'rgba(104, 65, 207, 0.45)',
                  border: '1.5px solid #6841cf',
                  pointerEvents: 'none',
                  zIndex: 5,
                }}
              />
            )}
          </div>

          <div className="pr-playhead" style={{ left: (position / horizon) * 100 + '%' }} aria-hidden="true" />
        </div>
      </div>
    </div>
  )
}
