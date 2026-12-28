import { memo, useEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from 'react'
import { AudioLines, Piano } from 'lucide-react'
import { noteName, type VocalNote } from '@/lib/pitchroom/model'

export const ROW_HEIGHT = 22

export type StudioTool = 'select' | 'split' | 'harmony'

type RollProps = {
  notes: VocalNote[]
  high: number
  low: number
  selectedIds: string[]
  drag: { ids: string[]; delta: number } | null
  setToMode: boolean
  armedPitch: number | null
  position: number
  playing: boolean
  duration: number
  peaks: number[]
  zoom: number
  tool: StudioTool
  session: number
  onSeek: (time: number) => void
  onPiano: (pitch: number) => void
  onSelectIds: (ids: string[]) => void
  onNoteDown: (event: PointerEvent<HTMLButtonElement>, note: VocalNote) => void
  onNoteMove: (event: PointerEvent<HTMLButtonElement>) => void
  onNoteUp: (event: PointerEvent<HTMLButtonElement>, note: VocalNote) => void
  onNoteCancel: () => void
  onNoteClick: (note: VocalNote) => void
  onNoteArrow: (note: VocalNote, amount: number) => void
}

type MarqueeBox = {
  startX: number
  startY: number
  currentX: number
  currentY: number
  additive: boolean
  initialIds: string[]
}

function rulerStep(duration: number, zoom: number) {
  const preferred = duration / (zoom * 9)
  return [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60].find(step => step >= preferred * 0.89) ?? 60
}

function rulerLabel(seconds: number, step: number) {
  const minutes = Math.floor(seconds / 60)
  const remainder = Math.floor(seconds % 60).toString().padStart(2, '0')
  const fraction = step < 1 ? '.' + String(Math.round((seconds % 1) * 100)).padStart(2, '0') : ''
  return minutes + ':' + remainder + fraction
}

const Waveform = memo(function Waveform({ peaks, width }: { peaks: number[]; width: number }) {
  const path = peaks.map((peak, index) => {
    const x = ((index + 0.5) * width / peaks.length).toFixed(2)
    const height = 0.6 + Math.min(1, peak) * 21
    return 'M' + x + ' ' + (24 - height).toFixed(2) + 'V' + (24 + height).toFixed(2)
  }).join('')
  return (
    <svg className="pr-waveform" viewBox="0 0 1000 48" preserveAspectRatio="none" aria-hidden="true">
      <path className="pr-wave-center" d="M0 24h1000" vectorEffect="non-scaling-stroke" />
      <path d={path} vectorEffect="non-scaling-stroke" />
    </svg>
  )
})

const Contour = memo(function Contour({ note }: { note: VocalNote }) {
  const correction = Math.max(0, Math.min(100, note.tuneCents ?? 0)) / 100
  const residual = 1 - correction
  const points = note.contour.map(({ time, pitch }) => {
    const x = (time - note.start) / Math.max(0.001, note.end - note.start)
    const vibrato = note.vibrato * Math.sin((time - note.start) * 2 * Math.PI * 5.2) / 100
    const deviation = (pitch - note.originalPitch) * residual + vibrato
    const y = Math.max(3, Math.min(21, 12 - deviation * 8))
    return (x * 100).toFixed(1) + ',' + y.toFixed(1)
  }).join(' ')
  return (
    <svg viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true">
      <polyline points={points || '0,12 100,12'} vectorEffect="non-scaling-stroke" />
    </svg>
  )
})

const ActualPitchLine = memo(function ActualPitchLine({
  note, high, horizon,
}: { note: VocalNote; high: number; horizon: number }) {
  const topPx = (high - note.originalPitch) * ROW_HEIGHT + ROW_HEIGHT / 2 + 8
  const points = note.contour.map(({ time, pitch }) => {
    const x = ((time - note.start) / Math.max(0.001, note.end - note.start)) * 100
    const y = 8 - (pitch - note.originalPitch) * 6
    return x.toFixed(1) + ',' + Math.max(1, Math.min(15, y)).toFixed(1)
  }).join(' ')

  return (
    <div
      className="pr-actual-pitch-line"
      style={{
        left: (note.start / horizon * 100) + '%',
        width: ((note.end - note.start) / horizon * 100) + '%',
        top: topPx,
      }}
      aria-hidden="true"
    >
      <svg viewBox="0 0 100 16" preserveAspectRatio="none">
        <polyline points={points || '0,8 100,8'} vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
  )
})

export function StudioRoll({
  notes, high, low, selectedIds, drag, setToMode, armedPitch, position, playing, duration, peaks, zoom, tool, session,
  onSeek, onPiano, onSelectIds, onNoteDown, onNoteMove, onNoteUp, onNoteCancel, onNoteClick, onNoteArrow,
}: RollProps) {
  const scroller = useRef<HTMLDivElement>(null)
  const timeline = useRef<HTMLDivElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const scrollSession = useRef(-1)
  const [marquee, setMarquee] = useState<MarqueeBox | null>(null)
  const marqueeMoved = useRef(false)

  const pitches = Array.from({ length: high - low + 1 }, (_, index) => high - index)
  const step = rulerStep(duration, zoom)
  const horizon = Math.ceil((duration + Math.min(step * 0.65, 0.55)) / step) * step
  const ticks = Array.from({ length: Math.round(horizon / step) }, (_, index) => index * step)
  const selectedSet = new Set(selectedIds)
  const primarySelected = notes.find(note => note.id === selectedIds[0])
  const activePitch = drag && primarySelected
    ? primarySelected.pitch + drag.delta
    : primarySelected?.pitch

  const rollStyle = {
    '--roll-zoom': zoom,
    '--tick-width': (step / horizon * 100) + '%',
  } as CSSProperties

  useEffect(() => {
    if (!scroller.current || scrollSession.current === session) return
    scrollSession.current = session
    scroller.current.scrollTop = Math.max(0, (high - (primarySelected?.pitch ?? high) - 7) * ROW_HEIGHT)
    scroller.current.scrollLeft = 0
  }, [high, primarySelected, session])

  useEffect(() => {
    const viewport = scroller.current
    const timeArea = timeline.current
    if (!playing || !viewport || !timeArea || viewport.scrollWidth === viewport.clientWidth) return
    const keyboardWidth = viewport.scrollWidth - timeArea.offsetWidth
    const cursor = keyboardWidth + timeArea.offsetWidth * position / horizon
    if (cursor > viewport.scrollLeft + viewport.clientWidth - 22
      || cursor < viewport.scrollLeft + keyboardWidth) {
      viewport.scrollLeft = Math.max(0, cursor - keyboardWidth - viewport.clientWidth * 0.15)
    }
  }, [horizon, playing, position])

  function seekFromEvent(event: MouseEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect()
    onSeek(Math.max(0, Math.min(duration, (event.clientX - bounds.left) / bounds.width * horizon)))
  }

  function darkKey(pitch: number) {
    return [1, 3, 6, 8, 10].includes(pitch % 12)
  }

  function onGridPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || tool !== 'select') return
    if ((event.target as HTMLElement).closest('.pr-note')) return
    const grid = gridRef.current
    if (!grid) return
    const bounds = grid.getBoundingClientRect()
    const x = event.clientX - bounds.left
    const y = event.clientY - bounds.top
    grid.setPointerCapture(event.pointerId)
    marqueeMoved.current = false
    setMarquee({
      startX: x,
      startY: y,
      currentX: x,
      currentY: y,
      additive: event.shiftKey || event.metaKey || event.ctrlKey,
      initialIds: selectedIds,
    })
  }

  function onGridPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!marquee || !gridRef.current) return
    const bounds = gridRef.current.getBoundingClientRect()
    const currentX = Math.max(0, Math.min(bounds.width, event.clientX - bounds.left))
    const currentY = Math.max(0, Math.min(bounds.height, event.clientY - bounds.top))
    if (Math.hypot(currentX - marquee.startX, currentY - marquee.startY) > 4) {
      marqueeMoved.current = true
    }
    const nextBox = { ...marquee, currentX, currentY }
    setMarquee(nextBox)

    if (!marqueeMoved.current) return
    const left = Math.min(nextBox.startX, nextBox.currentX)
    const right = Math.max(nextBox.startX, nextBox.currentX)
    const top = Math.min(nextBox.startY, nextBox.currentY)
    const bottom = Math.max(nextBox.startY, nextBox.currentY)

    const hitIds = notes.filter(note => {
      const noteLeft = (note.start / horizon) * bounds.width
      const noteRight = (note.end / horizon) * bounds.width
      const noteTop = (high - note.pitch) * ROW_HEIGHT + 3
      const noteBottom = noteTop + 16
      return noteRight >= left && noteLeft <= right && noteBottom >= top && noteTop <= bottom
    }).map(note => note.id)

    if (nextBox.additive) {
      onSelectIds(Array.from(new Set([...nextBox.initialIds, ...hitIds])))
    } else {
      onSelectIds(hitIds)
    }
  }

  function onGridPointerUp(event: PointerEvent<HTMLDivElement>) {
    if (!marquee) return
    if (gridRef.current?.hasPointerCapture(event.pointerId)) {
      gridRef.current.releasePointerCapture(event.pointerId)
    }
    const wasDrag = marqueeMoved.current
    marqueeMoved.current = false
    setMarquee(null)
    if (!wasDrag) {
      const bounds = event.currentTarget.getBoundingClientRect()
      onSeek(Math.max(0, Math.min(duration, (event.clientX - bounds.left) / bounds.width * horizon)))
    }
  }

  function clearGridMarquee() {
    marqueeMoved.current = false
    setMarquee(null)
  }

  return (
    <div className="pr-roll-scroll" ref={scroller} aria-label="Vocal pitch editor">
      <div className="pr-roll" style={rollStyle}>
        <div className="pr-keys">
          <div className="pr-ruler-label" title="Timeline in seconds"><Piano size={15} aria-hidden="true" /></div>
          <div className="pr-wave-label" title="Original audio waveform"><AudioLines size={19} aria-hidden="true" /><span>Audio</span></div>
          {pitches.map(pitch => {
            const isArmed = setToMode && armedPitch === pitch
            return (
              <button
                className={
                  'pr-key'
                  + (darkKey(pitch) ? ' pr-key-black' : '')
                  + (pitch === activePitch ? ' pr-key-current' : '')
                  + (isArmed ? ' pr-key-armed' : '')
                  + (pitch % 12 === 0 ? ' pr-key-c' : '')
                }
                type="button" key={pitch} onClick={() => onPiano(pitch)}
                aria-label={setToMode ? `Set selected notes to ${noteName(pitch)}` : 'Play ' + noteName(pitch)}
              >
                <span>{noteName(pitch)}</span>
              </button>
            )
          })}
        </div>
        <div className="pr-timeline" ref={timeline}>
          <div
            className="pr-ruler" onClick={seekFromEvent}
            role="slider" tabIndex={0} aria-label="Playback position in seconds"
            aria-valuemin={0} aria-valuemax={duration} aria-valuenow={position}
            onKeyDown={event => {
              let time: number
              if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') time = position - step
              else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') time = position + step
              else if (event.key === 'Home') time = 0
              else if (event.key === 'End') time = duration
              else return
              event.preventDefault()
              onSeek(Math.max(0, Math.min(duration, time)))
            }}
          >
            {ticks.map(tick => (
              <span className="pr-tick" style={{ left: (tick / horizon * 100) + '%' }} key={tick} aria-hidden="true">
                {rulerLabel(tick, step)}
              </span>
            ))}
          </div>
          <div className="pr-wave-lane" onClick={seekFromEvent} aria-hidden="true">
            <Waveform peaks={peaks} width={1000 * duration / horizon} />
          </div>
          <div
            ref={gridRef}
            className={'pr-pitch-grid pr-grid-' + tool}
            style={{ height: pitches.length * ROW_HEIGHT }}
            data-horizon={horizon}
            onPointerDown={onGridPointerDown}
            onPointerMove={onGridPointerMove}
            onPointerUp={onGridPointerUp}
            onPointerCancel={clearGridMarquee}
            onLostPointerCapture={clearGridMarquee}
            onClick={event => {
              if (tool !== 'select') seekFromEvent(event)
            }}
          >
            <div className="pr-grid-rows" aria-hidden="true">
              {pitches.map(pitch => (
                <div key={pitch} className={
                  (darkKey(pitch) ? 'pr-grid-black' : '')
                  + (pitch % 12 === 0 ? ' pr-grid-c' : '')
                  + (pitch === activePitch ? ' pr-grid-current' : '')
                } />
              ))}
            </div>

            {notes.map(note => (
              <ActualPitchLine key={'raw-' + note.id} note={note} high={high} horizon={horizon} />
            ))}

            {notes.map(note => {
              const isSelected = selectedSet.has(note.id)
              const isDragging = !!drag && drag.ids.includes(note.id)
              const pitch = isDragging ? note.pitch + drag.delta : note.pitch
              return (
                <button
                  type="button" key={note.id}
                  className={'pr-note' + (note.harmony ? ' pr-note-harmony' : '') + (isSelected ? ' pr-note-selected' : '') + (isDragging ? ' pr-note-dragging' : '')}
                  style={{
                    left: (note.start / horizon * 100) + '%',
                    width: ((note.end - note.start) / horizon * 100) + '%',
                    top: (high - pitch) * ROW_HEIGHT + 3,
                  }}
                  aria-label={(note.harmony ? 'Harmony ' : 'Note ') + noteName(pitch) + ' at ' + note.start.toFixed(2) + ' seconds'}
                  aria-pressed={isSelected}
                  onPointerDown={event => onNoteDown(event, note)}
                  onPointerMove={onNoteMove}
                  onPointerUp={event => {
                    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                      event.currentTarget.releasePointerCapture(event.pointerId)
                    }
                    onNoteUp(event, note)
                  }}
                  onPointerCancel={event => {
                    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                      event.currentTarget.releasePointerCapture(event.pointerId)
                    }
                    onNoteCancel()
                  }}
                  onLostPointerCapture={onNoteCancel}
                  onClick={event => {
                    event.stopPropagation()
                    if (event.detail === 0) onNoteClick(note)
                  }}
                  onKeyDown={event => {
                    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
                    event.preventDefault()
                    onNoteArrow(note, event.key === 'ArrowUp' ? 1 : -1)
                  }}
                >
                  <Contour note={note} />
                </button>
              )
            })}

            {marquee && marqueeMoved.current && (
              <div
                className="pr-marquee"
                style={{
                  left: Math.min(marquee.startX, marquee.currentX),
                  top: Math.min(marquee.startY, marquee.currentY),
                  width: Math.abs(marquee.currentX - marquee.startX),
                  height: Math.abs(marquee.currentY - marquee.startY),
                }}
                aria-hidden="true"
              />
            )}
          </div>
          <div className="pr-playhead" style={{ left: (position / horizon * 100) + '%' }} aria-hidden="true" />
        </div>
      </div>
    </div>
  )
}
