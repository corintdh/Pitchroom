import { memo, useEffect, useRef, type CSSProperties, type MouseEvent, type PointerEvent } from 'react'
import { AudioLines, Piano } from 'lucide-react'
import { noteName, type VocalNote } from '@/lib/pitchroom/model'

export const ROW_HEIGHT = 22

export type StudioTool = 'select' | 'split' | 'harmony'

type RollProps = {
  notes: VocalNote[]
  high: number
  low: number
  selectedId: string | null
  drag: { id: string; pitch: number } | null
  position: number
  playing: boolean
  duration: number
  peaks: number[]
  zoom: number
  tool: StudioTool
  session: number
  onSeek: (time: number) => void
  onPiano: (pitch: number) => void
  onNoteDown: (event: PointerEvent<HTMLButtonElement>, note: VocalNote) => void
  onNoteMove: (event: PointerEvent<HTMLButtonElement>) => void
  onNoteUp: (event: PointerEvent<HTMLButtonElement>, note: VocalNote) => void
  onNoteCancel: () => void
  onNoteClick: (note: VocalNote) => void
  onNoteArrow: (note: VocalNote, amount: number) => void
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
  const points = note.contour.map(({ time, pitch }) => {
    const x = (time - note.start) / (note.end - note.start)
    const vibrato = note.vibrato * Math.sin((time - note.start) * 2 * Math.PI * 5.2) / 100
    const y = Math.max(3, Math.min(21, 12 - (pitch - note.originalPitch + vibrato) * 8))
    return (x * 100).toFixed(1) + ',' + y.toFixed(1)
  }).join(' ')
  return (
    <svg viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true">
      <polyline points={points || '0,12 100,12'} vectorEffect="non-scaling-stroke" />
    </svg>
  )
})

export function StudioRoll({
  notes, high, low, selectedId, drag, position, playing, duration, peaks, zoom, tool, session,
  onSeek, onPiano, onNoteDown, onNoteMove, onNoteUp, onNoteCancel, onNoteClick, onNoteArrow,
}: RollProps) {
  const scroller = useRef<HTMLDivElement>(null)
  const timeline = useRef<HTMLDivElement>(null)
  const scrollSession = useRef(-1)
  const pitches = Array.from({ length: high - low + 1 }, (_, index) => high - index)
  const step = rulerStep(duration, zoom)
  const horizon = Math.ceil((duration + Math.min(step * 0.65, 0.55)) / step) * step
  const ticks = Array.from({ length: Math.round(horizon / step) }, (_, index) => index * step)
  const selected = notes.find(note => note.id === selectedId)
  const activePitch = drag?.pitch ?? selected?.pitch
  const rollStyle = {
    '--roll-zoom': zoom,
    '--tick-width': (step / horizon * 100) + '%',
  } as CSSProperties

  useEffect(() => {
    if (!scroller.current || scrollSession.current === session) return
    scrollSession.current = session
    scroller.current.scrollTop = Math.max(0, (high - (selected?.pitch ?? high) - 7) * ROW_HEIGHT)
    scroller.current.scrollLeft = 0
  }, [high, selected, session])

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

  return (
    <div className="pr-roll-scroll" ref={scroller} aria-label="Vocal pitch editor">
      <div className="pr-roll" style={rollStyle}>
        <div className="pr-keys">
          <div className="pr-ruler-label" title="Timeline in seconds"><Piano size={15} aria-hidden="true" /></div>
          <div className="pr-wave-label" title="Original audio waveform"><AudioLines size={19} aria-hidden="true" /><span>Audio</span></div>
          {pitches.map(pitch => (
            <button
              className={'pr-key' + (darkKey(pitch) ? ' pr-key-black' : '') + (pitch === activePitch ? ' pr-key-current' : '') + (pitch % 12 === 0 ? ' pr-key-c' : '')}
              type="button" key={pitch} onClick={() => onPiano(pitch)}
              aria-label={'Play ' + noteName(pitch)}
            >
              <span>{noteName(pitch)}</span>
            </button>
          ))}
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
            className={'pr-pitch-grid pr-grid-' + tool}
            style={{ height: pitches.length * ROW_HEIGHT }}
            data-horizon={horizon}
            onClick={seekFromEvent}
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
            {notes.map(note => {
              const isSelected = note.id === selectedId
              const pitch = drag?.id === note.id ? drag.pitch : note.pitch
              return (
                <button
                  type="button" key={note.id}
                  className={'pr-note' + (note.harmony ? ' pr-note-harmony' : '') + (isSelected ? ' pr-note-selected' : '') + (drag?.id === note.id ? ' pr-note-dragging' : '')}
                  style={{
                    left: (note.start / horizon * 100) + '%',
                    width: ((note.end - note.start) / horizon * 100) + '%',
                    top: (high - pitch) * ROW_HEIGHT + 3,
                  }}
                  aria-label={(note.harmony ? 'Harmony ' : 'Note ') + noteName(pitch) + ' at ' + note.start.toFixed(2) + ' seconds'}
                  aria-pressed={isSelected}
                  onPointerDown={event => onNoteDown(event, note)}
                  onPointerMove={onNoteMove}
                  onPointerUp={event => onNoteUp(event, note)}
                  onPointerCancel={onNoteCancel}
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
          </div>
          <div className="pr-playhead" style={{ left: (position / horizon * 100) + '%' }} aria-hidden="true" />
        </div>
      </div>
    </div>
  )
}
