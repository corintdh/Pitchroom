'use client'

import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from 'react'
import { Piano, Trash2 } from 'lucide-react'
import { clamp, noteName } from '@/lib/pitchroom/model'
import {
  snapDurationSeconds,
  snapSeconds,
  type CarrierNote,
  type GridSubdivision,
} from '@/lib/pitchroom/vocoder-notes'
import { ROW_HEIGHT } from './studio-roll'

export type VocoderRollTool = 'select' | 'draw' | 'playhead'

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
  isUpdating?: boolean
  updatingLabel?: string
  defaultToTalkbox?: boolean
  onModeChange?: (mode: string) => void
  onChangeNotes: (next: CarrierNote[], mergeKey?: string) => void
  onSelectIds: (ids: string[]) => void
  onDeleteSelected?: (ids: string[]) => void
  onSeek: (time: number) => void
  onAuditionPitch: (pitch: number) => void
}

type NoteSnapshot = {
  start: number
  end: number
  pitch: number
}

type Interaction =
  | {
      kind: 'scrub'
      pointerId: number
    }
  | {
      kind: 'marquee'
      pointerId: number
      startX: number
      startY: number
      currentX: number
      currentY: number
      additive: boolean
      initialIds: string[]
      moved: boolean
    }
  | {
      kind: 'draw'
      pointerId: number
      pitch: number
      startSec: number
      currentSec: number
    }
  | {
      kind: 'move'
      pointerId: number
      anchorId: string
      ids: string[]
      startX: number
      startY: number
      dtSec: number
      dPitch: number
      initial: Map<string, NoteSnapshot>
      lastAudition: number
    }
  | {
      kind: 'resize'
      pointerId: number
      anchorId: string
      ids: string[]
      origEnd: number
      startX: number
      deltaSec: number
      initial: Map<string, NoteSnapshot>
    }

const LOW_PITCH = 36
const HIGH_PITCH = 84
const MIN_FREE_DUR = 0.08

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
  isUpdating = false,
  updatingLabel = 'Updating audio...',
  defaultToTalkbox = false,
  onModeChange,
  onChangeNotes,
  onSelectIds,
  onDeleteSelected,
  onSeek,
  onAuditionPitch,
}: VocoderRollProps) {
  const scroller = useRef<HTMLDivElement>(null)
  const timeline = useRef<HTMLDivElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const scrollSession = useRef(-1)
  const appliedTalkboxDefault = useRef(false)
  const [interaction, setInteraction] = useState<Interaction | null>(null)

  const pitches = Array.from({ length: HIGH_PITCH - LOW_PITCH + 1 }, (_, i) => HIGH_PITCH - i)
  const step = rulerStep(duration, zoom)
  const horizon = Math.ceil((duration + Math.min(step * 0.65, 0.55)) / step) * step
  const ticks = Array.from({ length: Math.round(horizon / step) }, (_, i) => i * step)
  const selectedSet = new Set(selectedIds)
  const minDur = freeMove ? MIN_FREE_DUR : Math.max(MIN_FREE_DUR, gridStep)

  const rollStyle = {
    '--roll-zoom': zoom,
    '--tick-width': (step / horizon * 100) + '%',
  } as CSSProperties

  function releaseCapture(pointerId?: number) {
    const el = gridRef.current
    if (!el || pointerId === undefined) return
    try {
      if (el.hasPointerCapture(pointerId)) {
        el.releasePointerCapture(pointerId)
      }
    } catch {
      // ignore if already released
    }
  }

  function safeSetCapture(pointerId: number) {
    const el = gridRef.current
    if (!el) return
    try {
      el.setPointerCapture(pointerId)
    } catch {
      // ignore if pointer is no longer active
    }
  }

  function cancelInteraction() {
    if (!interaction) return
    releaseCapture(interaction.pointerId)
    setInteraction(null)
  }

  useEffect(() => {
    if (!defaultToTalkbox || appliedTalkboxDefault.current || !onModeChange) return
    appliedTalkboxDefault.current = true
    onModeChange('talkbox')
  }, [defaultToTalkbox, onModeChange])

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

  useEffect(() => {
    if (isUpdating && interaction) {
      cancelInteraction()
    }
  }, [isUpdating])

  useEffect(() => {
    if (!interaction) return
    const activePointerId = interaction.pointerId

    function handleWindowPointerUp(event: globalThis.PointerEvent) {
      if (event.pointerId !== activePointerId) return
      releaseCapture(activePointerId)
      setInteraction(null)
    }

    function handleWindowCancel() {
      releaseCapture(activePointerId)
      setInteraction(null)
    }

    window.addEventListener('pointerup', handleWindowPointerUp)
    window.addEventListener('pointercancel', handleWindowCancel)
    window.addEventListener('blur', handleWindowCancel)
    return () => {
      window.removeEventListener('pointerup', handleWindowPointerUp)
      window.removeEventListener('pointercancel', handleWindowCancel)
      window.removeEventListener('blur', handleWindowCancel)
    }
  }, [interaction])

  function handleDeleteSelectedNotes() {
    if (isUpdating || selectedIds.length === 0) return
    if (onDeleteSelected) {
      onDeleteSelected(selectedIds)
    } else {
      const toRemove = new Set(selectedIds)
      onChangeNotes(notes.filter(note => !toRemove.has(note.id)), 'delete-carrier-notes')
    }
    onSelectIds([])
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (isUpdating || selectedIds.length === 0) return
      if (event.key !== 'Delete' && event.key !== 'Backspace') return
      const target = event.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }
      event.preventDefault()
      handleDeleteSelectedNotes()
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  function seekFromEvent(event: MouseEvent<HTMLDivElement> | PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect()
    if (bounds.width <= 0) return
    const relX = clamp((event.clientX - bounds.left) / bounds.width, 0, 1)
    const rawSec = relX * horizon
    const snapped = snapSeconds(rawSec, gridStep, freeMove, duration)
    onSeek(Math.max(0, Math.min(duration, snapped)))
  }

  function isBlackKey(pitch: number) {
    return [1, 3, 6, 8, 10].includes(((pitch % 12) + 12) % 12)
  }

  function computeResizedEnd(origStart: number, origEnd: number, deltaSec: number): number {
    const rawEnd = origEnd + deltaSec
    const minEnd = Math.min(duration, origStart + minDur)
    if (freeMove) {
      return clamp(rawEnd, minEnd, duration)
    }
    const snappedDur = snapDurationSeconds(rawEnd - origStart, gridStep, false)
    return clamp(origStart + Math.max(minDur, snappedDur), minEnd, duration)
  }

  function onGridPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (isUpdating || event.button !== 0 || !gridRef.current) return
    if ((event.target as HTMLElement).closest('.pr-vnote-wrap')) return

    if (interaction) {
      cancelInteraction()
    }

    const bounds = gridRef.current.getBoundingClientRect()
    if (bounds.width <= 0 || bounds.height <= 0) return

    const relX = clamp((event.clientX - bounds.left) / bounds.width, 0, 1)
    const rawSec = relX * horizon

    if (rollTool === 'playhead') {
      safeSetCapture(event.pointerId)
      onSeek(Math.max(0, Math.min(duration, snapSeconds(rawSec, gridStep, freeMove, duration))))
      setInteraction({ kind: 'scrub', pointerId: event.pointerId })
      return
    }

    const relY = clamp(event.clientY - bounds.top, 0, pitches.length * ROW_HEIGHT - 1)
    const clickedPitch = clamp(HIGH_PITCH - Math.floor(relY / ROW_HEIGHT), LOW_PITCH, HIGH_PITCH)

    if (rollTool === 'select') {
      const x = clamp(event.clientX - bounds.left, 0, bounds.width)
      const y = clamp(event.clientY - bounds.top, 0, bounds.height)
      safeSetCapture(event.pointerId)
      setInteraction({
        kind: 'marquee',
        pointerId: event.pointerId,
        startX: x,
        startY: y,
        currentX: x,
        currentY: y,
        additive: event.shiftKey || event.metaKey || event.ctrlKey,
        initialIds: selectedIds,
        moved: false,
      })
      return
    }

    const maxStart = Math.max(0, duration - MIN_FREE_DUR)
    const startSec = Math.min(maxStart, snapSeconds(rawSec, gridStep, freeMove, maxStart))
    safeSetCapture(event.pointerId)
    onAuditionPitch(clickedPitch)
    setInteraction({
      kind: 'draw',
      pointerId: event.pointerId,
      pitch: clickedPitch,
      startSec,
      currentSec: Math.min(duration, startSec + (freeMove ? 0.25 : gridStep)),
    })
  }

  function onNoteBodyPointerDown(event: PointerEvent<HTMLButtonElement>, note: CarrierNote) {
    if (isUpdating || event.button !== 0 || !gridRef.current) return
    event.stopPropagation()

    if (interaction) {
      cancelInteraction()
    }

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

    const initial = new Map<string, NoteSnapshot>()
    for (const item of notes) {
      if (nextIds.includes(item.id)) {
        initial.set(item.id, { start: item.start, end: item.end, pitch: item.pitch })
      }
    }

    safeSetCapture(event.pointerId)
    onAuditionPitch(note.pitch)
    setInteraction({
      kind: 'move',
      pointerId: event.pointerId,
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
    if (isUpdating || event.button !== 0 || !gridRef.current) return
    event.stopPropagation()

    if (interaction) {
      cancelInteraction()
    }

    const targetIds = selectedSet.has(note.id) && selectedIds.length > 0 ? selectedIds : [note.id]
    if (!selectedSet.has(note.id)) {
      onSelectIds([note.id])
    }

    const initial = new Map<string, NoteSnapshot>()
    for (const item of notes) {
      if (targetIds.includes(item.id)) {
        initial.set(item.id, { start: item.start, end: item.end, pitch: item.pitch })
      }
    }

    safeSetCapture(event.pointerId)
    setInteraction({
      kind: 'resize',
      pointerId: event.pointerId,
      anchorId: note.id,
      ids: targetIds,
      origEnd: note.end,
      startX: event.clientX,
      deltaSec: 0,
      initial,
    })
  }

  function onGridPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!interaction || interaction.pointerId !== event.pointerId || !gridRef.current) return
    const bounds = gridRef.current.getBoundingClientRect()
    if (bounds.width <= 0 || bounds.height <= 0) return

    if (interaction.kind === 'scrub') {
      const relX = clamp((event.clientX - bounds.left) / bounds.width, 0, 1)
      onSeek(Math.max(0, Math.min(duration, snapSeconds(relX * horizon, gridStep, freeMove, duration))))
      return
    }

    if (interaction.kind === 'marquee') {
      const currentX = clamp(event.clientX - bounds.left, 0, bounds.width)
      const currentY = clamp(event.clientY - bounds.top, 0, bounds.height)
      const moved = interaction.moved || Math.hypot(currentX - interaction.startX, currentY - interaction.startY) > 4
      const nextBox: Interaction = { ...interaction, currentX, currentY, moved }
      setInteraction(nextBox)

      if (!moved) return
      const left = Math.min(currentX, interaction.startX)
      const right = Math.max(currentX, interaction.startX)
      const top = Math.min(currentY, interaction.startY)
      const bottom = Math.max(currentY, interaction.startY)

      const hitIds = notes
        .filter(note => {
          const noteLeft = (note.start / horizon) * bounds.width
          const noteRight = (note.end / horizon) * bounds.width
          const noteTop = (HIGH_PITCH - note.pitch) * ROW_HEIGHT + 3
          const noteBottom = noteTop + (ROW_HEIGHT - 6)
          return noteRight >= left && noteLeft <= right && noteBottom >= top && noteTop <= bottom
        })
        .map(note => note.id)

      if (interaction.additive) {
        onSelectIds(Array.from(new Set([...interaction.initialIds, ...hitIds])))
      } else {
        onSelectIds(hitIds)
      }
      return
    }

    if (interaction.kind === 'draw') {
      const relX = clamp((event.clientX - bounds.left) / bounds.width, 0, 1)
      const endSec = snapSeconds(relX * horizon, gridStep, freeMove, duration)
      setInteraction({
        ...interaction,
        currentSec: Math.max(interaction.startSec + minDur, endSec),
      })
      return
    }

    if (interaction.kind === 'resize') {
      const dxSec = ((event.clientX - interaction.startX) / bounds.width) * horizon
      const rawEnd = interaction.origEnd + dxSec
      const snappedEnd = computeResizedEnd(
        interaction.initial.get(interaction.anchorId)?.start ?? 0,
        interaction.origEnd,
        rawEnd - interaction.origEnd,
      )
      const deltaSec = snappedEnd - interaction.origEnd
      if (deltaSec !== interaction.deltaSec) {
        setInteraction({ ...interaction, deltaSec })
      }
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
    if (!interaction || interaction.pointerId !== event.pointerId) return
    releaseCapture(interaction.pointerId)

    if (interaction.kind === 'marquee') {
      if (!interaction.moved && !interaction.additive) {
        onSelectIds([])
      }
      setInteraction(null)
      return
    }

    if (interaction.kind === 'draw') {
      const start = Math.min(interaction.startSec, duration)
      const end = Math.max(start + minDur, Math.min(duration, interaction.currentSec))
      if (end > start) {
        const created: CarrierNote = {
          id: crypto.randomUUID(),
          pitch: interaction.pitch,
          start,
          end,
          gainDb: -3,
        }
        onChangeNotes([...notes, created], 'draw-carrier-note')
        onSelectIds([created.id])
      }
    } else if (interaction.kind === 'resize') {
      if (interaction.deltaSec !== 0) {
        onChangeNotes(
          notes.map(n => {
            const init = interaction.initial.get(n.id)
            if (!init) return n
            const nextEnd = computeResizedEnd(init.start, init.end, interaction.deltaSec)
            return nextEnd !== n.end ? { ...n, end: nextEnd } : n
          }),
          'resize-carrier-note',
        )
      }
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
          'move-carrier-note',
        )
      }
    }

    setInteraction(null)
  }

  function getVisualNote(note: CarrierNote): CarrierNote {
    if (!interaction) return note
    if (interaction.kind === 'resize' && interaction.initial.has(note.id)) {
      const init = interaction.initial.get(note.id)!
      return { ...note, end: computeResizedEnd(init.start, init.end, interaction.deltaSec) }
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
    <div style={{ position: 'relative' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          padding: '6px 12px',
          borderBottom: '1px solid #e9e4ee',
          background: '#fbfaff',
          fontSize: 12,
        }}
      >
        <span>
          {selectedIds.length > 0
            ? `${selectedIds.length} note${selectedIds.length > 1 ? 's' : ''} selected`
            : 'Click or drag to select notes'}
        </span>
        <button
          type="button"
          className="pr-button"
          disabled={isUpdating || selectedIds.length === 0}
          onClick={handleDeleteSelectedNotes}
          aria-label="Delete selected carrier notes"
        >
          <Trash2 size={14} aria-hidden="true" />
          <span>Delete</span>
        </button>
      </div>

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
                disabled={isUpdating}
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
              onClick={e => {
                if (!isUpdating) seekFromEvent(e)
              }}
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
              data-roll-tool={rollTool}
              style={{
                height: pitches.length * ROW_HEIGHT,
                cursor: isUpdating ? 'wait' : undefined,
                position: 'relative',
              }}
              onPointerDown={onGridPointerDown}
              onPointerMove={onGridPointerMove}
              onPointerUp={finishInteraction}
              onPointerCancel={cancelInteraction}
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
                const isBeat =
                  gridDivision === '1/4' ||
                  (gridDivision === '1/8' && idx % 2 === 1) ||
                  (gridDivision === '1/16' && idx % 4 === 3)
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
                const isDragging = interaction?.kind === 'move' && interaction.initial.has(note.id)
                const isResizing = interaction?.kind === 'resize' && interaction.initial.has(note.id)

                return (
                  <div
                    key={note.id}
                    className="pr-vnote-wrap"
                    style={{
                      left: (note.start / horizon) * 100 + '%',
                      width: Math.max(0.6, ((note.end - note.start) / horizon) * 100) + '%',
                      top: (HIGH_PITCH - note.pitch) * ROW_HEIGHT + 3,
                      height: ROW_HEIGHT - 6,
                      zIndex: isSelected ? 4 : 3,
                    }}
                  >
                    <button
                      type="button"
                      disabled={isUpdating}
                      className={
                        'pr-note pr-vnote' +
                        (isSelected ? ' pr-note-selected' : '') +
                        (isDragging ? ' pr-note-dragging' : '')
                      }
                      style={{
                        width: '100%',
                        height: '100%',
                        position: 'relative',
                        left: 0,
                        top: 0,
                        cursor: isDragging ? 'grabbing' : 'grab',
                      }}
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
                      className={'pr-vnote-resize' + (isResizing ? ' is-active' : '')}
                      onPointerDown={e => onResizePointerDown(e, note)}
                    />
                  </div>
                )
              })}

              {interaction?.kind === 'marquee' && interaction.moved && (
                <div
                  className="pr-marquee"
                  style={{
                    left: Math.min(interaction.startX, interaction.currentX),
                    top: Math.min(interaction.startY, interaction.currentY),
                    width: Math.abs(interaction.currentX - interaction.startX),
                    height: Math.abs(interaction.currentY - interaction.startY),
                  }}
                  aria-hidden="true"
                />
              )}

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

      {isUpdating && (
        <div
          role="status"
          aria-live="polite"
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 20,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'rgba(246, 245, 249, 0.78)',
            backdropFilter: 'blur(2px)',
            fontWeight: 700,
            color: '#542eb5',
            pointerEvents: 'auto',
          }}
        >
          {updatingLabel}
        </div>
      )}
    </div>
  )
}
