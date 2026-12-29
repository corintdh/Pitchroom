'use client'

import { useEffect, useEffectEvent, useMemo, useRef, useState, type ChangeEvent, type DragEvent, type PointerEvent } from 'react'
import {
  AudioLines, Check, CheckSquare, CircleHelp, CopyPlus, Crosshair, Download, FilePlus2, FolderOpen, Headphones,
  Home, Layers, Mic, Minus, MousePointer2, Music2, Pause, Play, Plus, Redo2, Save, Scissors, ShieldCheck,
  SkipBack, Sliders, SlidersHorizontal, Sparkles, Square, Undo2, Upload, Volume2, VolumeX, X, ZoomIn,
} from 'lucide-react'
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog'
import { ROW_HEIGHT, StudioRoll, type StudioTool } from '@/components/studio-roll'
import { waveform } from '@/lib/pitchroom/demo'
import {
  decodeProject, detectTrack, downloadFile, encodeProject, encodeWav, fromAudioBuffer, MAX_AUDIO_BYTES,
} from '@/lib/pitchroom/files'
import {
  clamp, detectKey, detectRhythm, MAX_PITCH, MIN_NOTE_SECONDS, MIN_PITCH, noteName, pitchFrequency,
  ROOT_NAMES, SCALE_LABELS, snapPitchToScale, splitNote, trackDuration,
  type AudioTrack, type ScaleMode, type VocalNote,
} from '@/lib/pitchroom/model'
import { usePlayback } from '@/lib/pitchroom/playback'
import { renderMix, renderPreview } from '@/lib/pitchroom/render'
import {
  hasSeenTutorial, RecentProjectsSection, TutorialButton, TutorialModal,
} from '@/components/studio-extras'
import { saveRecentProject, type SavedBrowserProject } from '@/lib/pitchroom/storage'
import { ChordHarmonizer } from '@/components/chord-harmonizer'
import { AutoHarmonizerModal } from '@/components/auto-harmonizer-modal'
import licenseUrl from '../../LICENSE?url&no-inline'
import './studio.css'

type EditHistory = { past: VocalNote[][]; notes: VocalNote[]; future: VocalNote[][] }
type Session = { name: string; track: AudioTrack | null; peaks: number[]; revision: number }
type DragState = {
  id: string
  ids: string[]
  pointer: number
  startY: number
  delta: number
  lastAudition: number
}
type Notice = { type: 'success' | 'error' | 'info'; message: string }
type SingleHarmonyDirection = 'above' | 'below'

const EMPTY_SECONDS = 16
const EMPTY_PEAKS = Array.from({ length: 120 }, () => 0)

function createSilentTrack(seconds = EMPTY_SECONDS, sampleRate = 44100): AudioTrack {
  return {
    sampleRate,
    channels: [new Float32Array(Math.round(seconds * sampleRate))],
  }
}

async function waitForPaint(): Promise<void> {
  await new Promise<void>((resolve) => {
    requestAnimationFrame(() => resolve())
  })
}

const tools = [
  { id: 'select', label: 'Select', icon: MousePointer2, title: 'Select or drag notes to change pitch' },
  { id: 'split', label: 'Split', icon: Scissors, title: 'Click where you want to split a note' },
  { id: 'harmony', label: 'Harmony', icon: CopyPlus, title: 'Click a note to add a harmony note' },
] as const

const zoomLevels = [1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32]

const toolTips: Record<StudioTool, string> = {
  select: 'Drag a note up or down to change its pitch, or press and drag across empty space to select multiple notes.',
  split: 'Click anywhere inside a note to cut it into two independently editable pieces.',
  harmony: 'Click a note to add a quieter harmony copy above or below it. Drag the copy to choose a different pitch.',
}

function clock(seconds: number) {
  const centiseconds = Math.floor(seconds * 100 + 0.001)
  const minutes = Math.floor(centiseconds / 6000)
  const rest = Math.floor(centiseconds / 100) % 60
  return [minutes, rest].map(value => String(value).padStart(2, '0')).join(':')
    + '.' + String(centiseconds % 100).padStart(2, '0')
}

function durationText(seconds: number) {
  return seconds < 60 ? seconds.toFixed(2) + ' s' : clock(seconds)
}

function pickRecorderMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return ''
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ]
  return candidates.find(type => MediaRecorder.isTypeSupported(type)) ?? ''
}

export function Studio() {
  const [started, setStarted] = useState(false)
  const [history, setHistory] = useState<EditHistory>({ past: [], notes: [], future: [] })
  const [session, setSession] = useState<Session>({ name: 'Untitled project', track: null, peaks: EMPTY_PEAKS, revision: 0 })
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [tool, setTool] = useState<StudioTool>('select')
  const [harmonyDirection, setHarmonyDirection] = useState<SingleHarmonyDirection>('above')
  const [setToMode, setSetToMode] = useState(false)
  const [armedPitch, setArmedPitch] = useState<number | null>(null)
  const [scaleRoot, setScaleRoot] = useState<number>(0)
  const [scaleMode, setScaleMode] = useState<ScaleMode>('chromatic')
  const [previewEnabled, setPreviewEnabled] = useState(true)
  const [compareOriginal, setCompareOriginal] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [dragDisplay, setDragDisplay] = useState<{ ids: string[]; delta: number } | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [busy, setBusy] = useState('')
  const [dropActive, setDropActive] = useState(false)
  const [recorderOpen, setRecorderOpen] = useState(false)
  const [autoHarmonizerOpen, setAutoHarmonizerOpen] = useState(false)
  const [contactOpen, setContactOpen] = useState(false)
  const [contactName, setContactName] = useState('')
  const [contactEmail, setContactEmail] = useState('')
  const [contactTopic, setContactTopic] = useState('General Question')
  const [contactMessage, setContactMessage] = useState('')
  const [contactHoney, setContactHoney] = useState('')
  const [contactSending, setContactSending] = useState(false)
  const [contactStatus, setContactStatus] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)

  async function handleContactSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (contactSending) return
    setContactSending(true)
    setContactStatus(null)
    try {
      const res = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: contactName,
          email: contactEmail,
          topic: contactTopic,
          message: contactMessage,
          website: contactHoney,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setContactStatus({ type: 'err', text: data.error || 'Could not send message. Please try again.' })
      } else {
        setContactStatus({
          type: 'ok',
          text: 'Sent! Check your inbox for an automatic confirmation from support@usepitchroom.com.',
        })
        setContactName('')
        setContactEmail('')
        setContactMessage('')
      }
    } catch {
      setContactStatus({ type: 'err', text: 'Network error. Please try again.' })
    } finally {
      setContactSending(false)
    }
  }
  const [projectId, setProjectId] = useState<string>(() => crypto.randomUUID())
  const [recentRefresh, setRecentRefresh] = useState(0)
  const [tutorialOpen, setTutorialOpen] = useState(false)

  useEffect(() => {
    if (!started || (!session.track && history.notes.length === 0)) return
    const timer = window.setTimeout(() => {
      void saveRecentProject({
        id: projectId,
        name: session.name,
        updatedAt: Date.now(),
        noteCount: history.notes.length,
        track: session.track,
        notes: history.notes,
      }).then(() => setRecentRefresh(n => n + 1))
    }, 600)
    return () => window.clearTimeout(timer)
  }, [started, projectId, session.name, session.track, history.notes])

  function resumeRecent(item: SavedBrowserProject) {
    if (busy) return
    audio.pause()
    audio.stopPreview()
    clearDrag()
    lastEdit.current = null
    setProjectId(item.id)
    setHistory({ past: [], notes: item.notes, future: [] })
    setSession(prev => ({
      name: item.name,
      track: item.track,
      peaks: item.track ? waveform(item.track) : EMPTY_PEAKS,
      revision: prev.revision + 1,
    }))
    setSelectedIds(item.notes[0] ? [item.notes[0].id] : [])
    setSetToMode(false)
    setArmedPitch(null)
    setZoom(1)
    setTool('select')
    setCompareOriginal(false)
    audio.updatePosition(0)
    setStarted(true)
    setNotice({ type: 'success', message: `Resumed "${item.name}" from browser storage.` })
  }
  const drag = useRef<DragState | null>(null)
  const silentTrack = useRef<AudioTrack | null>(null)
  const mix = useRef<{ source: AudioTrack; notes: VocalNote[]; track: AudioTrack } | null>(null)
  const loadedFile = useRef<HTMLInputElement>(null)
  const loadedProject = useRef<HTMLInputElement>(null)
  const lastEdit = useRef<string | null>(null)
  const dropDepth = useRef(0)

  const audio = usePlayback()
  const notes = history.notes
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds])
  const selectedNotes = useMemo(() => notes.filter(note => selectedSet.has(note.id)), [notes, selectedSet])
  const primarySelected = selectedNotes[0]
  const activeDelta = dragDisplay?.delta ?? 0
  const shownPitch = primarySelected ? clamp(primarySelected.pitch + activeDelta, MIN_PITCH, MAX_PITCH) : undefined

  const rhythm = useMemo(() => detectRhythm(notes), [notes])
  const duration = session.track ? trackDuration(session.track) : EMPTY_SECONDS
  const lowest = Math.min(60, ...notes.map(note => note.pitch))
  const highest = Math.max(76, ...notes.map(note => note.pitch))
  const low = Math.max(MIN_PITCH, lowest - 4)
  const high = Math.min(MAX_PITCH, highest + 3)

  function getSource() {
    if (session.track) return session.track
    silentTrack.current ??= createSilentTrack()
    return silentTrack.current
  }

  async function getMix() {
    const source = getSource()
    await waitForPaint()
    if (mix.current?.source !== source || mix.current.notes !== notes) {
      mix.current = { source, notes, track: renderMix(source, notes) }
    }
    return mix.current.track
  }

  function startNewProject() {
    if (busy) return
    audio.pause()
    audio.stopPreview()
    clearDrag()
    lastEdit.current = null
    setHistory({ past: [], notes: [], future: [] })
    setSession(previous => ({
      name: 'Untitled project',
      track: null,
      peaks: EMPTY_PEAKS,
      revision: previous.revision + 1,
    }))
    setSelectedIds([])
    setSetToMode(false)
    setArmedPitch(null)
    setZoom(1)
    setTool('select')
    setCompareOriginal(false)
    audio.updatePosition(0)
    setProjectId(crypto.randomUUID())
    if (!hasSeenTutorial()) setTutorialOpen(true)
    setStarted(true)
    setNotice({ type: 'info', message: 'Started a blank project. Record or import an audio file to detect notes.' })
  }

  function returnToTitle() {
    if (busy) return
    audio.pause()
    audio.stopPreview()
    clearDrag()
    setStarted(false)
    setNotice(null)
  }

  function reportAudioError() {
    setNotice({ type: 'error', message: 'Audio playback could not start. Try pressing Play again.' })
  }

  function audition(note: VocalNote) {
    try {
      const preview = renderPreview(getSource(), note)
      void audio.audition(preview).catch(reportAudioError)
    } catch {
      reportAudioError()
    }
  }

  async function togglePlay() {
    if (busy) return
    if (audio.playing) {
      audio.pause()
      return
    }
    try {
      const target = compareOriginal ? getSource() : await getMix()
      void audio.play(target).catch(reportAudioError)
    } catch {
      reportAudioError()
    }
  }

  async function seek(position: number) {
    if (busy) return
    if (!audio.playing || position >= duration) {
      audio.pause()
      audio.updatePosition(position)
      return
    }
    const target = compareOriginal ? getSource() : await getMix()
    void audio.play(target, position).catch(reportAudioError)
  }

  async function compare() {
    const next = !compareOriginal
    setCompareOriginal(next)
    if (audio.playing) {
      const target = next ? getSource() : await getMix()
      void audio.play(target, audio.currentTime()).catch(reportAudioError)
    }
  }

  function commit(next: VocalNote[], mergeKey?: string) {
    audio.pause()
    setCompareOriginal(false)
    const merge = mergeKey != null && mergeKey === lastEdit.current
    lastEdit.current = mergeKey ?? null
    setHistory(previous => ({
      past: merge ? previous.past : [...previous.past.slice(-59), previous.notes],
      notes: next,
      future: [],
    }))
  }

  function traverseHistory(direction: 'undo' | 'redo') {
    const next = direction === 'undo' ? history.past.at(-1) : history.future[0]
    if (!next || busy) return
    audio.pause()
    setCompareOriginal(false)
    lastEdit.current = null
    setSelectedIds(current => {
      const valid = current.filter(id => next.some(note => note.id === id))
      return valid.length ? valid : next[0] ? [next[0].id] : []
    })
    setHistory(direction === 'undo'
      ? { past: history.past.slice(0, -1), notes: next, future: [notes, ...history.future] }
      : { past: [...history.past, notes], notes: next, future: history.future.slice(1) })
  }

  function updateSelectedNotes(updater: (note: VocalNote) => VocalNote, mergeKey?: string) {
    if (busy || !selectedSet.size) return
    commit(notes.map(note => selectedSet.has(note.id) ? updater(note) : note), mergeKey)
  }

  function shiftSelectedBy(delta: number) {
    if (busy || !selectedNotes.length || delta === 0) return
    const nextNotes = notes.map(note =>
      selectedSet.has(note.id)
        ? { ...note, pitch: clamp(note.pitch + delta, MIN_PITCH, MAX_PITCH) }
        : note,
    )
    commit(nextNotes)
    if (previewEnabled && primarySelected) {
      audition({ ...primarySelected, pitch: clamp(primarySelected.pitch + delta, MIN_PITCH, MAX_PITCH) })
    }
  }

  function moveNote(note: VocalNote, pitch: number) {
    if (busy) return
    const clamped = clamp(pitch, MIN_PITCH, MAX_PITCH)
    if (selectedSet.has(note.id) && selectedSet.size > 1) {
      shiftSelectedBy(clamped - note.pitch)
      return
    }
    const next = { ...note, pitch: clamped }
    if (next.pitch !== note.pitch) {
      commit(notes.map(item => item.id === note.id ? next : item))
    }
    setSelectedIds([note.id])
    if (previewEnabled) audition(next)
  }

  function selectAllNotes() {
    if (busy || !notes.length) return
    setSelectedIds(notes.map(note => note.id))
    setNotice({ type: 'info', message: `Selected all ${notes.length} notes.` })
  }

  function handlePianoKey(pitch: number) {
    void audio.auditionKey(pitch).catch(reportAudioError)
    if (!setToMode) return

    if (!selectedSet.size) {
      setNotice({ type: 'info', message: 'Select one or more notes first, then tap a piano key twice to set them.' })
      return
    }

    if (armedPitch !== pitch) {
      setArmedPitch(pitch)
      setNotice({ type: 'info', message: `Previewing ${noteName(pitch)}. Tap ${noteName(pitch)} again to set ${selectedSet.size} selected note(s) to ${noteName(pitch)}.` })
      return
    }

    const clamped = clamp(pitch, MIN_PITCH, MAX_PITCH)
    commit(notes.map(note => selectedSet.has(note.id) ? { ...note, pitch: clamped } : note))
    setArmedPitch(null)
    setSetToMode(false)
    setNotice({ type: 'success', message: `Set ${selectedSet.size} note(s) to ${noteName(clamped)}.` })
  }

  function applyScaleSnap(root: number, mode: ScaleMode) {
    if (busy || !notes.length) return
    if (mode === 'chromatic') {
      setNotice({ type: 'info', message: 'Choose a Major, Minor, or modal tonality to snap notes to that scale.' })
      return
    }
    const targetAll = selectedSet.size === 0
    const next = notes.map(note => {
      if (!targetAll && !selectedSet.has(note.id)) return note
      return { ...note, pitch: snapPitchToScale(note.pitch, root, mode) }
    })
    commit(next)
    setNotice({
      type: 'success',
      message: `Snapped ${targetAll ? 'all' : selectedSet.size} note(s) to ${ROOT_NAMES[root]} ${SCALE_LABELS[mode]}.`,
    })
  }

  function cut(note: VocalNote, time: number) {
    if (busy) return
    const parts = splitNote(note, time)
    if (!parts) {
      setNotice({ type: 'info', message: 'Choose a split point a little farther from the edge of the note.' })
      return
    }
    setNotice(null)
    commit(notes.flatMap(item => item.id === note.id ? parts : [item]))
    setSelectedIds([parts[1].id])
  }

  function addHarmony(note: VocalNote, direction: SingleHarmonyDirection = harmonyDirection) {
    if (busy) return
    const pitch =
      direction === 'below'
        ? (note.pitch - 4 >= MIN_PITCH ? note.pitch - 4 : clamp(note.pitch + 4, MIN_PITCH, MAX_PITCH))
        : (note.pitch + 4 <= MAX_PITCH ? note.pitch + 4 : clamp(note.pitch - 4, MIN_PITCH, MAX_PITCH))
    const copy = { ...note, id: crypto.randomUUID(), pitch, harmony: true, gain: -9, tuneCents: 0, slideMs: 0 }
    commit([...notes, copy])
    setSelectedIds([copy.id])
    setTool('select')
    if (previewEnabled) audition(copy)
  }

  function removeHarmony(note: VocalNote) {
    if (busy || !note.harmony) return
    commit(notes.filter(item => item.id !== note.id))
    const fallback = notes.find(item => !item.harmony && item.start === note.start)?.id
    setSelectedIds(fallback ? [fallback] : [])
  }

  function deleteSelectedNotes() {
    if (busy || !selectedSet.size) return
    const count = selectedSet.size
    const remaining = notes.filter(note => !selectedSet.has(note.id))
    commit(remaining)
    setSelectedIds([])
    setNotice({ type: 'info', message: `Deleted ${count} note${count === 1 ? '' : 's'}.` })
  }

  function onNoteDown(event: PointerEvent<HTMLButtonElement>, note: VocalNote) {
    if (busy || event.button !== 0 || drag.current) return
    event.stopPropagation()
    event.currentTarget.focus({ preventScroll: true })
    event.currentTarget.setPointerCapture(event.pointerId)

    let activeIds: string[]
    if (event.shiftKey || event.metaKey || event.ctrlKey) {
      activeIds = selectedSet.has(note.id)
        ? selectedIds.filter(id => id !== note.id)
        : [...selectedIds, note.id]
      if (!activeIds.length) activeIds = [note.id]
    } else if (selectedSet.has(note.id)) {
      activeIds = selectedIds
    } else {
      activeIds = [note.id]
    }

    setSelectedIds(activeIds)
    drag.current = {
      id: note.id,
      ids: activeIds,
      pointer: event.pointerId,
      startY: event.clientY,
      delta: 0,
      lastAudition: -Infinity,
    }
  }

  function onNoteMove(event: PointerEvent<HTMLButtonElement>) {
    const gesture = drag.current
    if (!gesture || tool !== 'select' || event.pointerId !== gesture.pointer) return
    const anchorNote = notes.find(item => item.id === gesture.id)
    if (!anchorNote) return

    const rawDelta = Math.round((gesture.startY - event.clientY) / ROW_HEIGHT)
    const draggedNotes = notes.filter(n => gesture.ids.includes(n.id))
    const minDelta = Math.max(...draggedNotes.map(n => low - n.pitch))
    const maxDelta = Math.min(...draggedNotes.map(n => high - n.pitch))
    const delta = clamp(rawDelta, minDelta, maxDelta)

    if (delta === gesture.delta) return
    gesture.delta = delta
    setDragDisplay({ ids: gesture.ids, delta })
    if (audio.playing) audio.pause()
    if (previewEnabled && event.timeStamp - gesture.lastAudition >= 65) {
      gesture.lastAudition = event.timeStamp
      audition({ ...anchorNote, pitch: anchorNote.pitch + delta })
    }
  }

  function clearDrag() {
    drag.current = null
    setDragDisplay(null)
  }

  function onNoteUp(event: PointerEvent<HTMLButtonElement>, note: VocalNote) {
    const gesture = drag.current
    if (!gesture || gesture.pointer !== event.pointerId || gesture.id !== note.id) return
    const delta = gesture.delta
    clearDrag()
    if (tool === 'split') {
      const grid = event.currentTarget.parentElement
      if (!grid) return
      const bounds = grid.getBoundingClientRect()
      cut(note, (event.clientX - bounds.left) / bounds.width * Number(grid.dataset.horizon))
    } else if (tool === 'harmony') {
      addHarmony(note)
    } else if (delta !== 0) {
      shiftSelectedBy(delta)
    } else if (previewEnabled) {
      audition(note)
    }
  }

  function onNoteClick(note: VocalNote) {
    if (busy) return
    setSelectedIds([note.id])
    if (tool === 'split') cut(note, (note.start + note.end) / 2)
    else if (tool === 'harmony') addHarmony(note)
    else if (previewEnabled) audition(note)
  }

  async function load(file: File, asProject: boolean) {
    if (busy) return
    if (file.size > MAX_AUDIO_BYTES) {
      setNotice({ type: 'error', message: 'Choose a file under 150 MB.' })
      return
    }
    audio.pause()
    audio.stopPreview()
    clearDrag()
    setBusy(asProject ? 'Opening project…' : 'Detecting vocal notes…')
    setNotice(null)
    try {
      let track: AudioTrack
      let nextNotes: VocalNote[]
      let name: string
      if (asProject) {
        const project = await decodeProject(file)
        track = project.track
        nextNotes = project.notes
        name = project.name || 'Vocal project'
      } else {
        const context = await audio.context(false)
        let decoded: AudioBuffer
        try {
          decoded = await context.decodeAudioData(await file.arrayBuffer())
        } catch {
          throw new Error('This audio could not be read. Try a WAV, MP3, M4A, or Ogg file.')
        }
        track = fromAudioBuffer(decoded)
        nextNotes = await detectTrack(track)
        name = file.name.replace(/\.[^.]+$/, '') || 'Vocal recording'
      }
      lastEdit.current = null
      setHistory({ past: [], notes: nextNotes, future: [] })
      setSession(previous => ({ name, track, peaks: waveform(track), revision: previous.revision + 1 }))
      setSelectedIds(nextNotes[0] ? [nextNotes[0].id] : [])
      setSetToMode(false)
      setArmedPitch(null)
      setZoom(1)
      setTool('select')
      setCompareOriginal(false)
      audio.updatePosition(0)
      setProjectId(crypto.randomUUID())
      if (!hasSeenTutorial()) setTutorialOpen(true)
      setStarted(true)
      const detected = detectRhythm(nextNotes)
      const detectedKey = detectKey(nextNotes)
      if (detectedKey) {
        setScaleRoot(detectedKey.root)
        setScaleMode(detectedKey.mode)
      }
      const keyPart = detectedKey ? ` · Key: ${detectedKey.label}` : ''
      setNotice(nextNotes.length
        ? {
            type: 'success',
            message: asProject
              ? `Project opened (${detected.bpm} BPM · ${detected.timeSignature}${keyPart}).`
              : `Detected ${nextNotes.length} notes at ~${detected.bpm} BPM (${detected.timeSignature})${keyPart}.`,
          }
        : { type: 'info', message: 'No stable notes found. Try importing a solo vocal with a clear melody.' })
    } catch (error) {
      setNotice({ type: 'error', message: error instanceof SyntaxError
        ? 'The project file is incomplete or damaged.'
        : error instanceof Error ? error.message : 'The file could not be opened.' })
    } finally {
      setBusy('')
    }
  }

  function openRecorder() {
    if (busy) return
    audio.pause()
    audio.stopPreview()
    clearDrag()
    setRecorderOpen(true)
  }

  async function acceptRecordedFile(file: File) {
    setRecorderOpen(false)
    await load(file, false)
  }

  function chooseFile(event: ChangeEvent<HTMLInputElement>, asProject: boolean) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (file) void load(file, asProject)
  }

  function acceptDrop(event: DragEvent<HTMLElement>) {
    event.preventDefault()
    dropDepth.current = 0
    setDropActive(false)
    const file = event.dataTransfer.files[0]
    if (file) void load(file, file.name.toLowerCase().endsWith('.pitchroom'))
  }

  function save() {
    if (busy) return
    try {
      const project = encodeProject({ name: session.name, track: getSource(), notes })
      downloadFile(project, session.name, '.pitchroom')
      setNotice({ type: 'success', message: 'Project downloaded. Use Open project to continue editing it.' })
    } catch {
      setNotice({ type: 'error', message: 'The project could not be downloaded.' })
    }
  }

  async function exportAudio() {
    if (busy) return
    try {
      const mixed = await getMix()
      downloadFile(encodeWav(mixed), session.name + ' - tuned', '.wav')
      setNotice({ type: 'success', message: 'Your tuned WAV was downloaded.' })
    } catch {
      setNotice({ type: 'error', message: 'The WAV could not be exported.' })
    }
  }

  const handleShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (!started || recorderOpen || autoHarmonizerOpen || event.defaultPrevented || event.repeat || busy || document.querySelector('[role="dialog"]')) return
    if (event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable]')) return
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
      event.preventDefault()
      selectAllNotes()
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault()
      traverseHistory(event.shiftKey ? 'redo' : 'undo')
    } else if (event.code === 'Space' && !(event.target instanceof HTMLElement && event.target.closest('button, a'))) {
      event.preventDefault()
      void togglePlay()
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && selectedSet.size > 0) {
      event.preventDefault()
      deleteSelectedNotes()
    } else if (event.key.toLowerCase() === 's' && !event.ctrlKey && !event.metaKey && primarySelected) {
      const time = audio.currentTime()
      if (time > primarySelected.start + MIN_NOTE_SECONDS && time < primarySelected.end - MIN_NOTE_SECONDS) {
        cut(primarySelected, time)
      } else {
        cut(primarySelected, (primarySelected.start + primarySelected.end) / 2)
      }
    }
  })

  useEffect(() => {
    const listener = (event: KeyboardEvent) => handleShortcut(event)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])

  const isMulti = selectedNotes.length > 1
  const currentTuneCents = primarySelected?.tuneCents ?? 0
  const currentSlideMs = primarySelected?.slideMs ?? 0

  return (
    <div className="pr-app">
      <header className="pr-topbar">
        <div className="pr-top-inner">
          <button type="button" className="pr-brand pr-brand-btn" onClick={returnToTitle} title="Back to start screen">
            <div className="pr-logo"><AudioLines size={21} strokeWidth={2.35} aria-hidden="true" /></div>
            <span>Pitchroom<span className="pr-brand-period">.</span></span>
            <span className="pr-open-source">VOCAL STUDIO</span>
          </button>
          <div className="pr-file-actions">
            {started && (
              <button type="button" className="pr-button" disabled={!!busy} onClick={returnToTitle} title="Start screen">
                <Home size={16} aria-hidden="true" /><span>Home</span>
              </button>
            )}
            <button type="button" className="pr-button" disabled={!!busy} onClick={startNewProject} title="Start a new project">
              <FilePlus2 size={16} aria-hidden="true" /><span>New project</span>
            </button>
            <button type="button" className="pr-button" disabled={!!busy} onClick={openRecorder} title="Record vocal from microphone" aria-label="Record vocal">
              <Mic size={16} aria-hidden="true" /><span>Record</span>
            </button>
            <button type="button" className="pr-button pr-button-import" disabled={!!busy} onClick={() => loadedFile.current?.click()} title="Import audio" aria-label="Import audio">
              <Upload size={16} aria-hidden="true" /><span>Import audio</span>
            </button>
            <button type="button" className="pr-button pr-button-open" disabled={!!busy} onClick={() => loadedProject.current?.click()} title="Open project" aria-label="Open project">
              <FolderOpen size={17} aria-hidden="true" /><span>Open project</span>
            </button>
            {started && (
              <>
                <button type="button" className="pr-button pr-button-save" disabled={!!busy} onClick={save} title="Save project" aria-label="Save project">
                  <Save size={16} aria-hidden="true" /><span>Save project</span>
                </button>
                <button type="button" className="pr-button pr-primary" disabled={!!busy} onClick={exportAudio} title="Export WAV">
                  <Download size={16} aria-hidden="true" /><span>Export WAV</span>
                </button>
              </>
            )}
            <input ref={loadedFile} type="file" hidden accept="audio/*,.wav,.mp3,.m4a,.aac,.ogg,.flac,.webm" onChange={event => chooseFile(event, false)} />
            <input ref={loadedProject} type="file" hidden accept=".pitchroom" onChange={event => chooseFile(event, true)} />
          </div>
        </div>
      </header>

      <main
        className="pr-main"
        onDragEnter={event => {
          if (!event.dataTransfer.types.includes('Files')) return
          event.preventDefault()
          dropDepth.current += 1
          setDropActive(true)
        }}
        onDragOver={event => {
          if (event.dataTransfer.types.includes('Files')) event.preventDefault()
        }}
        onDragLeave={() => {
          dropDepth.current = Math.max(0, dropDepth.current - 1)
          if (!dropDepth.current) setDropActive(false)
        }}
        onDrop={acceptDrop}
      >
        {(busy || notice) && (
          <div className={'pr-notice pr-notice-top pr-' + (busy ? 'info' : notice?.type)} role={notice?.type === 'error' && !busy ? 'alert' : 'status'}>
            {notice?.type === 'success' && !busy ? <Check size={16} aria-hidden="true" /> : <AudioLines size={16} aria-hidden="true" />}
            <span>{busy || notice?.message}</span>
            {!busy && <button type="button" className="pr-icon" aria-label="Dismiss message" onClick={() => setNotice(null)}><X size={16} /></button>}
          </div>
        )}

        {!started ? (
          <div className="pr-landing">
            <section className="pr-hero-card" aria-label="Welcome to Pitchroom">
              <div className="pr-hero-pill">
                <Sparkles size={13} aria-hidden="true" />
                <span>BROWSER-BASED VOCAL PITCH &amp; HARMONY ENGINE</span>
              </div>

              <div className="pr-hero-logo-wrap">
                <div className="pr-hero-logo">
                  <AudioLines size={36} strokeWidth={2.3} aria-hidden="true" />
                </div>
              </div>

              <h1 className="pr-hero-title">
                Shape every vocal note<br />
                <span>with studio precision.</span>
              </h1>

              <p className="pr-hero-subtitle">
                Record vocals directly in your browser or import a track, detect melodies automatically, sculpt pitch glides and micro-tuning, snap tracks to any musical scale, and build layered vocal harmonies.
              </p>

              <div className="pr-hero-actions">
                <button
                  type="button"
                  className="pr-hero-btn pr-hero-btn-primary"
                  disabled={!!busy}
                  onClick={openRecorder}
                >
                  <Mic size={19} aria-hidden="true" />
                  <span>Record vocal</span>
                </button>

                <button
                  type="button"
                  className="pr-hero-btn pr-hero-btn-secondary"
                  disabled={!!busy}
                  onClick={() => loadedFile.current?.click()}
                >
                  <Upload size={19} aria-hidden="true" />
                  <span>Import audio</span>
                </button>

                <button
                  type="button"
                  className="pr-hero-btn pr-hero-btn-secondary"
                  disabled={!!busy}
                  onClick={() => loadedProject.current?.click()}
                >
                  <FolderOpen size={19} aria-hidden="true" />
                  <span>Open project</span>
                </button>
              </div>

              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', justifyContent: 'center', marginBottom: 20 }}>
                <button
                  type="button"
                  className="pr-button"
                  disabled={!!busy}
                  onClick={startNewProject}
                >
                  <FilePlus2 size={16} aria-hidden="true" />
                  <span>Start a blank project</span>
                </button>
              </div>

              <div className="pr-hero-dropzone" onClick={() => loadedFile.current?.click()}>
                <Upload size={15} aria-hidden="true" />
                <span>Drag and drop a <strong>WAV, MP3, M4A, Ogg</strong>, or <code>.pitchroom</code> file anywhere to jump straight in</span>
              </div>
            </section>
            <RecentProjectsSection refreshSignal={recentRefresh} onResume={resumeRecent} />
            <section className="pr-about-section" aria-labelledby="pr-about-heading">
              <div className="pr-about-header">
                <span className="pr-about-eyebrow">ABOUT PITCHROOM</span>
                <h2 id="pr-about-heading">Built for vocalists, producers, and songwriters</h2>
                <p>
                  Pitchroom runs a pitch-synchronous vocal engine directly inside your web browser—giving you instant visual pitch control without uploads, subscriptions, or server delays.
                </p>
              </div>

              <div className="pr-about-grid">
                <article className="pr-about-card">
                  <div className="pr-about-icon"><Sliders size={20} aria-hidden="true" /></div>
                  <h3>Note-by-Note &amp; Glide Control</h3>
                  <p>
                    Inspect raw detected pitch curves beneath every note, fine-tune by cents, dial in smooth portamento slide times between notes, or lock selections to a reference piano key.
                  </p>
                </article>

                <article className="pr-about-card">
                  <div className="pr-about-icon"><Layers size={20} aria-hidden="true" /></div>
                  <h3>Scale Snapping &amp; Harmonies</h3>
                  <p>
                    Automatically detect tempo and time signature, snap melodies into Major, Minor, Pentatonic, or modal scales, and stack custom vocal harmonies in seconds.
                  </p>
                </article>

                <article className="pr-about-card">
                  <div className="pr-about-icon"><ShieldCheck size={20} aria-hidden="true" /></div>
                  <h3>100% Private &amp; Free to Use</h3>
                  <p>
                    Your recordings never leave your computer. Use Pitchroom freely on the official site for personal or commercial releases—no credit or payment required.
                  </p>
                </article>
              </div>
            </section>
          </div>
        ) : (
          <>
            <div className="pr-intro">
              <div>
                <h1>Vocal Studio</h1>
                <p>Fine-tune your vocals, one note at a time.</p>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <TutorialButton onClick={() => setTutorialOpen(true)} />
                <Guide />
              </div>
            </div>

            <div className="pr-workspace">
              <section className="pr-editor pr-panel" aria-label="Track editor" aria-busy={!!busy}>
                <div className="pr-trackbar">
                  <div className="pr-track-icon"><AudioLines size={21} aria-hidden="true" /></div>
                  <div className="pr-track-info">
                    <div className="pr-track-title">
                      <h2 title={session.name}>{session.name}</h2>
                      {!session.track && <span>Empty</span>}
                    </div>
                    <p>
                      {durationText(duration)}
                      <span>·</span>
                      {notes.length} {notes.length === 1 ? 'note' : 'notes'}
                      <span>·</span>
                      <strong>{rhythm.bpm} BPM</strong>
                      <span>·</span>
                      <strong>{rhythm.timeSignature}</strong>
                    </p>
                  </div>
                  <div className="pr-legend">
                    <span><i />Lead vocal</span>
                    <span><i />Harmony</span>
                    <span className="pr-legend-raw"><i />Detected pitch</span>
                  </div>
                </div>

                <div className="pr-toolbar pr-toolbar-wrap">
                  <div className="pr-tools" role="group" aria-label="Editing tools">
                    {tools.map(({ id, label, icon: Icon, title }) => (
                      <button
                        type="button" className="pr-tool" disabled={!!busy} key={id}
                        aria-pressed={tool === id && !setToMode} title={title}
                        onClick={() => {
                          setTool(id)
                          setSetToMode(false)
                          setArmedPitch(null)
                        }}
                      >
                        <Icon size={16} aria-hidden="true" /><span>{label}</span>
                      </button>
                    ))}
                  </div>

                  <span className="pr-divider" aria-hidden="true" />

                  <div className="pr-tools" role="group" aria-label="Selection actions">
                    <button
                      type="button" className="pr-tool" disabled={!!busy || !notes.length}
                      title="Select all notes (Ctrl or ⌘ + A)" onClick={selectAllNotes}
                    >
                      <CheckSquare size={15} aria-hidden="true" /><span>Select all</span>
                    </button>
                    <button
                      type="button" className="pr-tool" disabled={!!busy || !notes.length}
                      aria-pressed={setToMode}
                      title="Tap a piano key once to preview its pitch, and a second time to set all selected notes to that note"
                      onClick={() => {
                        const next = !setToMode
                        setSetToMode(next)
                        setArmedPitch(null)
                        if (next) {
                          setTool('select')
                          setNotice({
                            type: 'info',
                            message: selectedSet.size
                              ? `Set-to mode active (${selectedSet.size} selected). Tap any piano key once to hear it, twice to apply.`
                              : 'Select notes first (or click Select all), then tap any piano key twice.',
                          })
                        }
                      }}
                    >
                      <Crosshair size={15} aria-hidden="true" /><span>Set to</span>
                    </button>
                    <button
                      type="button" className="pr-tool pr-tool-snap" disabled={!!busy || !notes.some(n => !n.harmony)}
                      title="Generate stacked harmonies for the whole track based on key, BPM, and vibe"
                      onClick={() => {
                        audio.pause()
                        audio.stopPreview()
                        setAutoHarmonizerOpen(true)
                      }}
                    >
                      <Sparkles size={15} aria-hidden="true" /><span>Auto-Harmonize</span>
                    </button>
                  </div>

                  <span className="pr-divider" aria-hidden="true" />

                  <div className="pr-scale-group" role="group" aria-label="Key and tonality snap">
                    <select
                      className="pr-select" aria-label="Musical key root" disabled={!!busy}
                      value={scaleRoot}
                      onChange={event => {
                        setScaleRoot(Number(event.currentTarget.value))
                      }}
                    >
                      {ROOT_NAMES.map((name, index) => (
                        <option key={name} value={index}>{name}</option>
                      ))}
                    </select>
                    <select
                      className="pr-select" aria-label="Tonality scale" disabled={!!busy}
                      value={scaleMode}
                      onChange={event => {
                        setScaleMode(event.currentTarget.value as ScaleMode)
                      }}
                    >
                      {(Object.keys(SCALE_LABELS) as ScaleMode[]).map(mode => (
                        <option key={mode} value={mode}>{SCALE_LABELS[mode]}</option>
                      ))}
                    </select>
                    {scaleMode !== 'chromatic' && (
                      <button
                        type="button" className="pr-tool pr-tool-snap" disabled={!!busy || !notes.length}
                        title="Snap notes into the chosen key and tonality"
                        onClick={() => applyScaleSnap(scaleRoot, scaleMode)}
                      >
                        Snap
                      </button>
                    )}
                  </div>

                  <span className="pr-divider" aria-hidden="true" />

                  <div className="pr-history" role="group" aria-label="Edit history">
                    <button type="button" className="pr-icon" aria-label="Undo" title="Undo (Ctrl or ⌘ + Z)" disabled={!!busy || !history.past.length} onClick={() => traverseHistory('undo')}><Undo2 size={17} /></button>
                    <button type="button" className="pr-icon" aria-label="Redo" title="Redo (Ctrl or ⌘ + Shift + Z)" disabled={!!busy || !history.future.length} onClick={() => traverseHistory('redo')}><Redo2 size={17} /></button>
                  </div>

                  <button type="button" className="pr-preview-toggle" role="switch" aria-checked={previewEnabled} aria-label="Preview on drag" onClick={() => setPreviewEnabled(!previewEnabled)}>
                    {previewEnabled ? <Volume2 size={16} aria-hidden="true" /> : <VolumeX size={16} aria-hidden="true" />}
                    <span>Preview on drag</span><i aria-hidden="true" />
                  </button>
                </div>

                <StudioRoll
                  notes={notes} high={high} low={low} selectedIds={selectedIds} drag={dragDisplay}
                  setToMode={setToMode} armedPitch={armedPitch}
                  position={audio.position} playing={audio.playing} duration={duration} peaks={session.peaks} zoom={zoom} tool={tool} session={session.revision}
                  onSeek={seek} onPiano={handlePianoKey} onSelectIds={setSelectedIds}
                  onNoteDown={onNoteDown} onNoteMove={onNoteMove} onNoteUp={onNoteUp} onNoteCancel={clearDrag}
                  onNoteClick={onNoteClick} onNoteArrow={(note, amount) => moveNote(note, note.pitch + amount)}
                />

                {!notes.length && !busy && (
                  <div className="pr-no-notes">
                    <Music2 size={19} aria-hidden="true" />
                    <div>
                      <strong>No notes loaded yet</strong>
                      <p>Click <b>Record</b> or <b>Import audio</b> to capture or load a solo vocal and detect notes.</p>
                    </div>
                  </div>
                )}

                <div className="pr-transport">
                  <div className="pr-play-controls" role="group" aria-label="Playback">
                    <button className="pr-icon" type="button" aria-label="Back to start" title="Back to start" disabled={!!busy} onClick={() => {
                      audio.pause()
                      audio.updatePosition(0)
                    }}><SkipBack size={17} fill="currentColor" /></button>
                    <button type="button" className="pr-play" aria-label={audio.playing ? 'Pause' : 'Play'} title={audio.playing ? 'Pause' : 'Play (Space)'} disabled={!!busy} onClick={() => void togglePlay()}>
                      {audio.playing ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}
                    </button>
                  </div>
                  <div className="pr-time"><b>{clock(audio.position)}</b><span>/</span>{clock(duration)}</div>
                  <div className="pr-transport-end">
                    <button type="button" className="pr-compare" aria-pressed={compareOriginal} title="Listen to the original recording" disabled={!!busy} onClick={() => void compare()}><Headphones size={15} aria-hidden="true" /><span>Original</span></button>
                    <span className="pr-divider" aria-hidden="true" />
                    <div className="pr-zoom" role="group" aria-label="Timeline zoom">
                      <ZoomIn size={16} className="pr-zoom-label" aria-hidden="true" />
                      <button type="button" className="pr-icon" aria-label="Zoom out" onClick={() => setZoom(value => zoomLevels[Math.max(0, zoomLevels.indexOf(value) - 1)])} disabled={zoom === 1}><Minus size={14} /></button>
                      <button type="button" className="pr-zoom-level" title="Reset zoom" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
                      <button type="button" className="pr-icon" aria-label="Zoom in" onClick={() => setZoom(value => zoomLevels[Math.min(zoomLevels.length - 1, zoomLevels.indexOf(value) + 1)])} disabled={zoom === zoomLevels.at(-1)}><Plus size={14} /></button>
                    </div>
                  </div>
                </div>
              </section>

              <aside className="pr-sidebar">
                <section className="pr-inspector pr-panel" aria-labelledby="pr-inspector-title">
                  <div className="pr-inspector-title"><SlidersHorizontal size={17} aria-hidden="true" /><h2 id="pr-inspector-title">Note controls</h2></div>
                  {primarySelected && shownPitch !== undefined
                    ? <div className="pr-inspector-body">
                        <div className={'pr-selection' + (primarySelected.harmony && !isMulti ? ' pr-selection-harmony' : '')} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '13px 14px', borderRadius: 11, background: '#f8f6fc', border: '1px solid #ece6f6', marginBottom: 14 }}>
                          <div>
                            <p style={{ margin: '0 0 4px', font: '700 10px/1.1 var(--pr-mono)', letterSpacing: '0.07em', textTransform: 'uppercase', color: 'var(--pr-muted)' }}>
                              {isMulti ? `${selectedNotes.length} NOTES SELECTED` : primarySelected.harmony ? 'HARMONY NOTE' : 'SELECTED NOTE'}
                            </p>
                            <div className="pr-selection-pitch" style={{ font: '800 24px/1.1 var(--pr-display)', letterSpacing: '-0.5px', color: 'var(--pr-ink)' }}>
                              {isMulti ? `${selectedNotes.length} notes` : noteName(shownPitch)}
                            </div>
                            <div className="pr-selection-freq" style={{ marginTop: 5, font: '600 11.5px/1.2 var(--pr-mono)', color: 'var(--pr-purple)' }}>
                              {isMulti
                                ? `Lead: ${noteName(shownPitch)} (${pitchFrequency(shownPitch).toFixed(1)} Hz)`
                                : `${pitchFrequency(shownPitch).toFixed(1)} Hz · ${Math.max(0, Math.min(100, currentTuneCents))}% tuned`}
                            </div>
                          </div>
                          <button
                            type="button" className="pr-note-sound" aria-label="Preview selected note" title="Preview selected note"
                            onClick={() => audition({ ...primarySelected, pitch: shownPitch })} disabled={!!busy}
                          >
                            <Volume2 size={20} />
                          </button>
                        </div>

                        <div className="pr-fields" style={{ display: 'grid', gap: 14 }}>
                          <div className="pr-field">
                            <div className="pr-field-head">
                              <h3>Pitch</h3>
                              <span>{isMulti ? 'Transpose all' : `${durationText(primarySelected.end - primarySelected.start)} long`}</span>
                            </div>
                            <div className="pr-stepper" style={{ display: 'grid', gridTemplateColumns: '38px 1fr 38px', alignItems: 'center', height: 36, borderRadius: 9, border: '1px solid var(--pr-line)', background: 'var(--pr-paper)', overflow: 'hidden', textAlign: 'center', fontWeight: 700, marginBottom: 4 }}>
                              <button
                                type="button" aria-label="Lower pitch by one semitone"
                                disabled={!!busy || shownPitch <= MIN_PITCH}
                                onClick={() => isMulti ? shiftSelectedBy(-1) : moveNote(primarySelected, shownPitch - 1)}
                              >
                                <Minus size={16} />
                              </button>
                              <span>{isMulti ? `${noteName(shownPitch)} (±1 st)` : noteName(shownPitch)}</span>
                              <button
                                type="button" aria-label="Raise pitch by one semitone"
                                disabled={!!busy || shownPitch >= MAX_PITCH}
                                onClick={() => isMulti ? shiftSelectedBy(1) : moveNote(primarySelected, shownPitch + 1)}
                              >
                                <Plus size={16} />
                              </button>
                            </div>
                          </div>

                          {!dragDisplay && (
                            <EffectSlider
                              id="pr-tune-cents" label="Tune amount" value={Math.max(0, Math.min(100, currentTuneCents))} min={0} max={100} unit="%" disabled={!!busy}
                              change={value => updateSelectedNotes(note => ({ ...note, tuneCents: value }), 'batch-tune')}
                              done={() => { lastEdit.current = null }}
                            />
                          )}

                          {isMulti && (
                            <EffectSlider
                              id="pr-slide-speed" label="Slide speed" value={currentSlideMs} min={0} max={500} unit=" ms" disabled={!!busy}
                              change={value => updateSelectedNotes(note => ({ ...note, slideMs: value }), 'batch-slide')}
                              done={() => { lastEdit.current = null }}
                            />
                          )}

                          <EffectSlider
                            id="pr-vibrato" label="Vibrato" value={primarySelected.vibrato} min={0} max={100} unit="%" disabled={!!busy}
                            change={value => updateSelectedNotes(note => ({ ...note, vibrato: value }), 'batch-vibrato')}
                            done={() => { lastEdit.current = null }}
                          />

                          <EffectSlider
                            id="pr-volume" label="Volume" value={primarySelected.gain} min={-18} max={6} unit=" dB" disabled={!!busy}
                            change={value => updateSelectedNotes(note => ({ ...note, gain: value }), 'batch-volume')}
                            done={() => { lastEdit.current = null }}
                          />
                        </div>

                        <div className="pr-inspector-actions" style={{ display: 'grid', gap: 8, marginTop: 14 }}>
                          {!isMulti && (
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                              <button
                                type="button"
                                className="pr-button"
                                disabled={!!busy}
                                onClick={() => setHarmonyDirection('above')}
                                style={{
                                  height: 30,
                                  fontSize: 11.5,
                                  justifyContent: 'center',
                                  background: harmonyDirection === 'above' ? 'var(--pr-lavender)' : undefined,
                                  color: harmonyDirection === 'above' ? 'var(--pr-purple-dark)' : undefined,
                                }}
                              >
                                Above lead
                              </button>
                              <button
                                type="button"
                                className="pr-button"
                                disabled={!!busy}
                                onClick={() => setHarmonyDirection('below')}
                                style={{
                                  height: 30,
                                  fontSize: 11.5,
                                  justifyContent: 'center',
                                  background: harmonyDirection === 'below' ? 'var(--pr-lavender)' : undefined,
                                  color: harmonyDirection === 'below' ? 'var(--pr-purple-dark)' : undefined,
                                }}
                              >
                                Low harmony
                              </button>
                            </div>
                          )}
                          {!isMulti && (
                            <button type="button" className="pr-harmony-button" disabled={!!busy} onClick={() => addHarmony(primarySelected)}>
                              <CopyPlus size={17} />{harmonyDirection === 'below' ? 'Add low harmony' : 'Add harmony'}
                            </button>
                          )}
                          {!isMulti && primarySelected.harmony && (
                            <button type="button" className="pr-remove" disabled={!!busy} onClick={() => removeHarmony(primarySelected)}>
                              Remove harmony
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={!!busy}
                            onClick={deleteSelectedNotes}
                            style={{
                              width: '100%',
                              height: 36,
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: 7,
                              borderRadius: 9,
                              border: '1px solid #f2c7cf',
                              background: '#fff5f7',
                              color: '#b4233c',
                              font: '700 12.5px/1 var(--pr-display)',
                              cursor: 'pointer',
                            }}
                          >
                            <X size={15} aria-hidden="true" />
                            <span>{isMulti ? `Delete ${selectedNotes.length} notes` : 'Delete note'}</span>
                          </button>
                        </div>

                        <div style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--pr-line)' }}>
                          <ChordHarmonizer
                            selectedNotes={selectedNotes}
                            disabled={!!busy}
                            onApplyChord={(chord, newNotes) => {
                              if (!newNotes.length) {
                                setNotice({ type: 'info', message: `Selected note already matches ${chord.name}.` })
                                return
                              }
                              commit([...notes, ...newNotes])
                              setSelectedIds([...selectedIds, ...newNotes.map(n => n.id)])
                              setNotice({
                                type: 'success',
                                message: `Harmonized ${selectedNotes.length} note(s) as ${chord.name} (+${newNotes.length} harmony notes).`,
                              })
                            }}
                          />
                        </div>
                      </div>
                    : <div className="pr-empty-inspector"><Music2 size={22} aria-hidden="true" /><p>Select one or more notes to edit pitch, tune amount, vibrato, chords, and volume.</p></div>}
                </section>

                <section className="pr-tip" aria-label="Tool tip">
                  <div className="pr-tip-icon"><MousePointer2 size={17} aria-hidden="true" /></div>
                  <div><h2>{tool === 'select' ? 'Try dragging or marquee-selecting' : tool === 'split' ? 'Split a note' : 'Build a harmony'}</h2><p>{toolTips[tool]}</p></div>
                </section>
              </aside>
            </div>
          </>
        )}

        <footer className="pr-footer">
          <span><ShieldCheck size={15} aria-hidden="true" /> Free to use for any project on the official site · No credit or payment required.</span>
          <span>
            <button
              type="button"
              onClick={() => {
                setContactStatus(null)
                setContactOpen(true)
              }}
              style={{
                background: 'none',
                border: 'none',
                padding: 0,
                color: '#6841cf',
                fontWeight: 600,
                cursor: 'pointer',
                textDecoration: 'underline',
              }}
            >
              Contact &amp; Support
            </button>
            {' · '}
            <a href={licenseUrl} download="LICENSE.txt">License Terms · All Rights Reserved</a>
          </span>
        </footer>

        {dropActive && <div className="pr-drop-overlay"><Upload size={25} aria-hidden="true" /> Drop an audio file or Pitchroom project</div>}

        <AudioRecorderModal
          open={recorderOpen}
          onClose={() => setRecorderOpen(false)}
          onRecorded={file => { void acceptRecordedFile(file) }}
        />

        <AutoHarmonizerModal
          open={autoHarmonizerOpen}
          notes={notes}
          defaultRoot={scaleRoot}
          defaultMode={scaleMode}
          bpm={rhythm.bpm}
          onClose={() => setAutoHarmonizerOpen(false)}
          onApply={(harmonyNotes, summary) => {
            if (!harmonyNotes.length) {
              setNotice({ type: 'info', message: 'No harmony notes were generated.' })
              return
            }
            commit([...notes, ...harmonyNotes])
            setSelectedIds(harmonyNotes.map(n => n.id))
            setNotice({ type: 'success', message: summary })
          }}
        />

        {contactOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Contact Pitchroom Support"
            onClick={() => setContactOpen(false)}
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 80,
              background: 'rgba(20, 17, 29, 0.5)',
              backdropFilter: 'blur(4px)',
              display: 'grid',
              placeItems: 'center',
              padding: 16,
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                width: '100%',
                maxWidth: 480,
                background: '#ffffff',
                borderRadius: 18,
                border: '1px solid rgba(34, 29, 46, 0.12)',
                boxShadow: '0 24px 60px rgba(20, 17, 29, 0.22)',
                padding: '24px 26px',
                color: '#1b152a',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <h2 style={{ margin: 0, fontSize: 19, fontWeight: 700 }}>Contact &amp; Support</h2>
                <button
                  type="button"
                  onClick={() => setContactOpen(false)}
                  aria-label="Close"
                  style={{
                    background: '#f3effa',
                    border: 'none',
                    borderRadius: 8,
                    width: 30,
                    height: 30,
                    cursor: 'pointer',
                    fontWeight: 700,
                    color: '#4e465e',
                  }}
                >
                  ✕
                </button>
              </div>
              <p style={{ margin: '0 0 16px', fontSize: 13.5, color: '#615970', lineHeight: 1.5 }}>
                Have a question, bug report, or feature idea? Send a message below or email{' '}
                <a href="mailto:support@usepitchroom.com" style={{ color: '#6841cf', fontWeight: 600 }}>
                  support@usepitchroom.com
                </a>
                .
              </p>

              <form onSubmit={handleContactSubmit} style={{ display: 'grid', gap: 12 }}>
                <input
                  type="text"
                  name="website"
                  value={contactHoney}
                  onChange={(e) => setContactHoney(e.target.value)}
                  tabIndex={-1}
                  autoComplete="off"
                  style={{ display: 'none' }}
                />
                <div style={{ display: 'grid', gap: 4 }}>
                  <label style={{ fontSize: 12.5, fontWeight: 600 }}>Your Name</label>
                  <input
                    type="text"
                    required
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                    placeholder="Alex"
                    style={{
                      height: 38,
                      padding: '0 12px',
                      borderRadius: 10,
                      border: '1px solid #d9d1ea',
                      fontSize: 14,
                    }}
                  />
                </div>
                <div style={{ display: 'grid', gap: 4 }}>
                  <label style={{ fontSize: 12.5, fontWeight: 600 }}>Your Email</label>
                  <input
                    type="email"
                    required
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                    placeholder="you@example.com"
                    style={{
                      height: 38,
                      padding: '0 12px',
                      borderRadius: 10,
                      border: '1px solid #d9d1ea',
                      fontSize: 14,
                    }}
                  />
                </div>
                <div style={{ display: 'grid', gap: 4 }}>
                  <label style={{ fontSize: 12.5, fontWeight: 600 }}>Topic</label>
                  <select
                    value={contactTopic}
                    onChange={(e) => setContactTopic(e.target.value)}
                    style={{
                      height: 38,
                      padding: '0 10px',
                      borderRadius: 10,
                      border: '1px solid #d9d1ea',
                      fontSize: 14,
                      background: '#fff',
                    }}
                  >
                    <option>General Question</option>
                    <option>Bug Report</option>
                    <option>Feature Request</option>
                    <option>Licensing / Press</option>
                  </select>
                </div>
                <div style={{ display: 'grid', gap: 4 }}>
                  <label style={{ fontSize: 12.5, fontWeight: 600 }}>Message</label>
                  <textarea
                    required
                    rows={4}
                    value={contactMessage}
                    onChange={(e) => setContactMessage(e.target.value)}
                    placeholder="Tell us how we can help..."
                    style={{
                      padding: '10px 12px',
                      borderRadius: 10,
                      border: '1px solid #d9d1ea',
                      fontSize: 14,
                      resize: 'vertical',
                      fontFamily: 'inherit',
                    }}
                  />
                </div>

                {contactStatus && (
                  <div
                    style={{
                      padding: '10px 12px',
                      borderRadius: 10,
                      fontSize: 13,
                      background: contactStatus.type === 'ok' ? '#eefaf5' : '#fef2f2',
                      color: contactStatus.type === 'ok' ? '#166534' : '#991b1b',
                      border: `1px solid ${contactStatus.type === 'ok' ? '#bbf7d0' : '#fecaca'}`,
                    }}
                  >
                    {contactStatus.text}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={contactSending}
                  className="pr-button pr-primary"
                  style={{ width: '100%', justifyContent: 'center', height: 42, marginTop: 4 }}
                >
                  {contactSending ? 'Sending...' : 'Send Message'}
                </button>
              </form>
            </div>
          </div>
        )}
        <TutorialModal open={tutorialOpen} onClose={() => setTutorialOpen(false)} />
        <style>{`
          .pr-brand-btn { background: transparent; border: 0; padding: 0; color: inherit; }
          .pr-toolbar-wrap { flex-wrap: wrap; }
          .pr-scale-group { display: flex; align-items: center; gap: 5px; }
          .pr-select { height: 31px; padding: 0 8px; border: 1px solid #e5e0ee; border-radius: 6px; background: #fff; color: #1e192b; font-weight: 600; font-size: 11.5px; }
          .pr-tool-snap { background: #f1ebff; color: #542eb5; border-color: #e8ddfa; }
          .pr-legend-raw i { width: 12px; height: 2px; background: #e06d53 !important; border-radius: 1px; }
          .pr-key-armed { background: #fde68a !important; color: #78350f !important; font-weight: 700; box-shadow: inset 0 0 0 1.5px #d97706; }
          .pr-actual-pitch-line { position: absolute; z-index: 2; height: 16px; pointer-events: none; opacity: 0.85; }
          .pr-actual-pitch-line svg { width: 100%; height: 100%; overflow: visible; fill: none; stroke: #e06d53; stroke-width: 1.5; }
          .pr-marquee { position: absolute; z-index: 6; pointer-events: none; background: rgba(104, 65, 207, 0.14); border: 1.5px dashed #6841cf; border-radius: 4px; }
          .pr-notice-top { margin-top: 18px; }
          .pr-landing { max-width: 1040px; margin: 0 auto; padding: 44px 0 36px; display: flex; flex-direction: column; gap: 56px; font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; }
          .pr-hero-card { background: radial-gradient(circle at 50% 0%, #f3ecff 0%, #ffffff 65%); border: 1px solid #e4dcf2; border-radius: 24px; padding: 64px 36px 52px; text-align: center; display: flex; flex-direction: column; align-items: center; box-shadow: 0 14px 40px rgba(45, 28, 86, 0.06); }
          .pr-hero-pill { display: inline-flex; align-items: center; gap: 7px; padding: 6px 14px; border-radius: 999px; background: #efe7ff; border: 1px solid #dfd1fc; color: #5731b8; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-weight: 600; font-size: 11px; letter-spacing: 0.06em; margin-bottom: 24px; }
          .pr-hero-logo-wrap { margin-bottom: 22px; }
          .pr-hero-logo { width: 72px; height: 72px; border-radius: 20px; background: linear-gradient(145deg, #744ce0, #552eb8); color: #fff; display: grid; place-items: center; box-shadow: 0 14px 28px rgba(104, 65, 207, 0.28); }
          .pr-hero-title { margin: 0 0 18px; font-weight: 800; font-size: clamp(36px, 5vw, 54px); line-height: 1.08; letter-spacing: -0.035em; color: #1c162b; }
          .pr-hero-title span { color: #6841cf; }
          .pr-hero-subtitle { margin: 0 auto 34px; max-width: 600px; font-size: 16.5px; line-height: 1.65; color: #5b526c; }
          .pr-hero-actions { display: grid; grid-template-columns: repeat(3, minmax(180px, 1fr)); gap: 14px; width: 100%; max-width: 650px; margin-bottom: 26px; }
          .pr-hero-btn { display: inline-flex; align-items: center; justify-content: center; gap: 9px; height: 50px; padding: 0 20px; border-radius: 12px; font-weight: 700; font-size: 14px; cursor: pointer; }
          .pr-hero-btn-primary { background: #6841cf; border: 1px solid #6841cf; color: #fff; box-shadow: 0 6px 18px rgba(104, 65, 207, 0.28); }
          .pr-hero-btn-primary:hover { background: #542eb5; }
          .pr-hero-btn-secondary { background: #fff; border: 1px solid #ded6ec; color: #1e192b; }
          .pr-hero-btn-secondary:hover { background: #f8f4ff; border-color: #cbb9ec; color: #542eb5; }
          .pr-hero-dropzone { display: inline-flex; align-items: center; justify-content: center; gap: 8px; padding: 11px 20px; border-radius: 11px; border: 1.5px dashed #d3c6eb; background: #faf7ff; color: #5e5470; font-size: 13px; cursor: pointer; }
          .pr-hero-dropzone code { font-family: ui-monospace, monospace; background: #ebe1ff; color: #532db3; padding: 2px 6px; border-radius: 5px; }
          .pr-about-section { display: flex; flex-direction: column; gap: 28px; }
          .pr-about-header { text-align: center; max-width: 640px; margin: 0 auto; }
          .pr-about-eyebrow { display: inline-block; font-family: ui-monospace, monospace; font-weight: 600; font-size: 11px; letter-spacing: 0.08em; color: #6841cf; margin-bottom: 10px; }
          .pr-about-header h2 { margin: 0 0 12px; font-weight: 800; font-size: 30px; line-height: 1.15; letter-spacing: -0.025em; color: #1e192b; }
          .pr-about-header p { margin: 0; font-size: 15px; line-height: 1.65; color: #645c73; }
          .pr-about-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 18px; }
          .pr-about-card { background: #fff; border: 1px solid #e5e0ee; border-radius: 16px; padding: 26px 24px; display: flex; flex-direction: column; gap: 12px; box-shadow: 0 4px 14px rgba(35, 22, 66, 0.03); }
          .pr-about-icon { width: 42px; height: 42px; border-radius: 11px; background: #f1ebff; color: #6841cf; display: grid; place-items: center; }
          .pr-about-card h3 { margin: 2px 0 0; font-weight: 700; font-size: 17px; color: #1e192b; }
          .pr-about-card p { margin: 0; font-size: 13.5px; line-height: 1.6; color: #645c73; }
          @media (max-width: 760px) {
            html, body, .pr-app { overflow-x: hidden; max-width: 100%; }
            .pr-top-inner {
              flex-direction: column;
              align-items: center;
              justify-content: center;
              gap: 12px;
              padding: 12px 14px;
              height: auto;
            }
            .pr-brand { justify-content: center; }
            .pr-file-actions {
              display: flex;
              flex-wrap: wrap;
              justify-content: center;
              gap: 8px;
              width: 100%;
            }
            .pr-file-actions .pr-button {
              flex: 1 1 auto;
              min-width: 125px;
              justify-content: center;
              font-size: 12.5px;
              padding: 0 10px;
              height: 36px;
            }
            .pr-main { padding: 0 14px; }
            .pr-landing { padding: 24px 0 28px; gap: 36px; }
            .pr-hero-card { padding: 36px 18px 32px; border-radius: 18px; }
            .pr-hero-pill { font-size: 9.5px; padding: 5px 11px; max-width: 100%; text-align: center; }
            .pr-hero-subtitle { font-size: 14.5px; margin-bottom: 24px; }
            .pr-hero-actions, .pr-about-grid { grid-template-columns: 1fr; width: 100%; }
            .pr-hero-dropzone { flex-direction: column; text-align: center; padding: 12px 14px; font-size: 12px; }
            .pr-about-header h2 { font-size: 24px; }
            .pr-footer { flex-direction: column; text-align: center; justify-content: center; padding: 18px 14px 28px; }
            .pr-footer span { justify-content: center; flex-wrap: wrap; }
          }
          .pr-footer {
            max-width: 1040px;
            margin: 24px auto 0;
            padding: 20px 0 32px;
            border-top: 1px solid #e5e0ee;
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            justify-content: space-between;
            gap: 16px;
            color: #645c73;
            font-size: 12.5px;
          }
          .pr-footer span {
            display: inline-flex;
            align-items: center;
            gap: 7px;
          }
          .pr-footer a {
            color: #6841cf;
            font-weight: 600;
            text-decoration: none;
          }
          .pr-footer a:hover {
            text-decoration: underline;
          }
        `}</style>
      </main>
    </div>
  )
}

function AudioRecorderModal({ open, onClose, onRecorded }: {
  open: boolean
  onClose: () => void
  onRecorded: (file: File) => void
}) {
  const [phase, setPhase] = useState<'idle' | 'countdown' | 'recording' | 'review'>('idle')
  const [countdown, setCountdown] = useState(3)
  const [useCountIn, setUseCountIn] = useState(true)
  const [elapsedMs, setElapsedMs] = useState(0)
  const [level, setLevel] = useState(0)
  const [error, setError] = useState('')
  const [takeName, setTakeName] = useState('Vocal take')
  const [recordedFile, setRecordedFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState('')

  const streamRef = useRef<MediaStream | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<BlobPart[]>([])
  const meterCtxRef = useRef<AudioContext | null>(null)
  const rafRef = useRef<number>(0)
  const timerRef = useRef<number>(0)
  const startedAtRef = useRef<number>(0)
  const mimeRef = useRef<string>('')
  const cancelledRef = useRef<boolean>(false)

  function stopMeter() {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = 0
    }
    if (meterCtxRef.current) {
      void meterCtxRef.current.close().catch(() => {})
      meterCtxRef.current = null
    }
    setLevel(0)
  }

  function stopStream() {
    stopMeter()
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop()
      }
      streamRef.current = null
    }
  }

  function clearTimers() {
    if (timerRef.current) {
      window.clearInterval(timerRef.current)
      timerRef.current = 0
    }
  }

  function cleanupPreviewUrl(url: string) {
    if (url) URL.revokeObjectURL(url)
  }

  function resetAll() {
    cancelledRef.current = true
    clearTimers()
    const rec = recorderRef.current
    recorderRef.current = null
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop()
      } catch {
        // Ignore already-stopped recorder
      }
    }
    stopStream()
    chunksRef.current = []
    setElapsedMs(0)
    setCountdown(3)
    setPhase('idle')
    setError('')
    setRecordedFile(null)
    setPreviewUrl(prev => {
      cleanupPreviewUrl(prev)
      return ''
    })
  }

  useEffect(() => {
    if (!open) {
      resetAll()
    }
    return () => {
      resetAll()
    }
  }, [open])

  function startLevelMeter(stream: MediaStream) {
    stopMeter()
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) return
    try {
      const ctx = new AudioCtx()
      const source = ctx.createMediaStreamSource(stream)
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 512
      analyser.smoothingTimeConstant = 0.78
      source.connect(analyser)
      meterCtxRef.current = ctx

      const data = new Uint8Array(analyser.frequencyBinCount)
      const tick = () => {
        if (!meterCtxRef.current) return
        analyser.getByteTimeDomainData(data)
        let peak = 0
        for (let i = 0; i < data.length; i++) {
          const norm = Math.abs((data[i] - 128) / 128)
          if (norm > peak) peak = norm
        }
        setLevel(Math.min(1, peak * 1.8))
        rafRef.current = requestAnimationFrame(tick)
      }
      rafRef.current = requestAnimationFrame(tick)
    } catch {
      // Meter is optional; recording still works without it
    }
  }

  function beginMediaRecorder(stream: MediaStream) {
    if (cancelledRef.current) return
    if (typeof MediaRecorder === 'undefined') {
      setError('This browser does not support in-browser audio recording.')
      stopStream()
      setPhase('idle')
      return
    }
    const mimeType = pickRecorderMimeType()
    mimeRef.current = mimeType
    chunksRef.current = []

    let recorder: MediaRecorder
    try {
      recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream)
    } catch {
      recorder = new MediaRecorder(stream)
    }

    recorder.ondataavailable = (event: BlobEvent) => {
      if (event.data && event.data.size > 0) {
        chunksRef.current.push(event.data)
      }
    }

    recorder.onstop = () => {
      clearTimers()
      stopStream()
      if (cancelledRef.current) return
      const resolvedMime = mimeRef.current || recorder.mimeType || 'audio/webm'
      const blob = new Blob(chunksRef.current, { type: resolvedMime })
      chunksRef.current = []
      if (blob.size === 0) {
        setError('No audio was captured. Check your microphone and try again.')
        setPhase('idle')
        return
      }
      const ext = resolvedMime.includes('mp4') ? 'm4a' : resolvedMime.includes('ogg') ? 'ogg' : 'webm'
      const cleanBase = (takeName.trim() || 'Vocal take').replace(/[^\w\- ]+/g, '').trim() || 'Vocal take'
      const file = new File([blob], `${cleanBase}.${ext}`, { type: resolvedMime })
      const url = URL.createObjectURL(blob)
      setPreviewUrl(prev => {
        cleanupPreviewUrl(prev)
        return url
      })
      setRecordedFile(file)
      setPhase('review')
    }

    recorderRef.current = recorder
    startedAtRef.current = performance.now()
    setElapsedMs(0)
    setPhase('recording')
    recorder.start(250)

    timerRef.current = window.setInterval(() => {
      setElapsedMs(performance.now() - startedAtRef.current)
    }, 100)
  }

  async function startRecordingFlow() {
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Microphone access is not supported in this browser or context.')
      return
    }
    cancelledRef.current = false
    setError('')
    setRecordedFile(null)
    setPreviewUrl(prev => {
      cleanupPreviewUrl(prev)
      return ''
    })

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      })
      if (cancelledRef.current) {
        for (const track of stream.getTracks()) track.stop()
        return
      }
      streamRef.current = stream
      startLevelMeter(stream)

      if (useCountIn) {
        let count = 3
        setCountdown(count)
        setPhase('countdown')
        timerRef.current = window.setInterval(() => {
          count -= 1
          if (count > 0) {
            setCountdown(count)
          } else {
            clearTimers()
            beginMediaRecorder(stream)
          }
        }, 850)
      } else {
        beginMediaRecorder(stream)
      }
    } catch (err) {
      stopStream()
      const name = err instanceof DOMException ? err.name : ''
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setError('Microphone permission was denied. Allow mic access in your browser and try again.')
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        setError('No microphone was found on this device.')
      } else {
        setError('Could not access the microphone. Check device permissions and try again.')
      }
      setPhase('idle')
    }
  }

  function stopRecording() {
    clearTimers()
    const rec = recorderRef.current
    if (rec && rec.state !== 'inactive') {
      rec.stop()
    } else {
      stopStream()
      setPhase('idle')
    }
  }

  function handleUseTake() {
    if (!recordedFile) return
    const resolvedMime = recordedFile.type || mimeRef.current || 'audio/webm'
    const ext = resolvedMime.includes('mp4') ? 'm4a' : resolvedMime.includes('ogg') ? 'ogg' : 'webm'
    const cleanBase = (takeName.trim() || 'Vocal take').replace(/[^\w\- ]+/g, '').trim() || 'Vocal take'
    const finalFile = new File([recordedFile], `${cleanBase}.${ext}`, { type: resolvedMime })
    resetAll()
    onRecorded(finalFile)
  }

  if (!open) return null

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Record Vocal Audio"
      onClick={() => {
        resetAll()
        onClose()
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 85,
        background: 'rgba(20, 17, 29, 0.55)',
        backdropFilter: 'blur(4px)',
        display: 'grid',
        placeItems: 'center',
        padding: 16,
      }}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 460,
          background: '#ffffff',
          borderRadius: 18,
          border: '1px solid rgba(34, 29, 46, 0.12)',
          boxShadow: '0 24px 60px rgba(20, 17, 29, 0.24)',
          padding: '24px 26px',
          color: '#1b152a',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <div style={{
              width: 34,
              height: 34,
              borderRadius: 10,
              background: '#f1ebff',
              color: '#6841cf',
              display: 'grid',
              placeItems: 'center',
            }}>
              <Mic size={18} aria-hidden="true" />
            </div>
            <h2 style={{ margin: 0, fontSize: 19, fontWeight: 700 }}>Record Vocal</h2>
          </div>
          <button
            type="button"
            onClick={() => {
              resetAll()
              onClose()
            }}
            aria-label="Close recorder"
            style={{
              background: '#f3effa',
              border: 'none',
              borderRadius: 8,
              width: 30,
              height: 30,
              cursor: 'pointer',
              fontWeight: 700,
              color: '#4e465e',
            }}
          >
            ✕
          </button>
        </div>

        <p style={{ margin: '0 0 16px', fontSize: 13.5, color: '#615970', lineHeight: 1.5 }}>
          Sing a clear melody into your mic. When you finish, Pitchroom will detect notes automatically right in your browser.
        </p>

        <div style={{ display: 'grid', gap: 6, marginBottom: 14 }}>
          <label htmlFor="pr-take-name" style={{ fontSize: 12.5, fontWeight: 600 }}>Take name</label>
          <input
            id="pr-take-name"
            type="text"
            value={takeName}
            disabled={phase === 'countdown' || phase === 'recording'}
            onChange={e => setTakeName(e.target.value)}
            placeholder="Vocal take"
            style={{
              height: 38,
              padding: '0 12px',
              borderRadius: 10,
              border: '1px solid #d9d1ea',
              fontSize: 14,
            }}
          />
        </div>

        {(phase === 'idle' || phase === 'countdown' || phase === 'recording') && (
          <div style={{
            padding: 14,
            borderRadius: 12,
            background: '#f8f6fc',
            border: '1px solid #e7e0f4',
            marginBottom: 16,
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: '#5731b8' }}>
                {phase === 'countdown'
                  ? `Starting in ${countdown}…`
                  : phase === 'recording'
                    ? `Recording · ${clock(elapsedMs / 1000)}`
                    : 'Mic input level'}
              </span>
              <span style={{ fontSize: 11.5, color: '#645c73' }}>
                {Math.round(level * 100)}%
              </span>
            </div>
            <div style={{
              height: 10,
              borderRadius: 999,
              background: '#e5def3',
              overflow: 'hidden',
            }}>
              <div style={{
                height: '100%',
                width: `${Math.max(4, Math.min(100, level * 100))}%`,
                background: phase === 'recording' ? '#dc2626' : '#6841cf',
                transition: 'width 60ms linear',
              }} />
            </div>

            {phase === 'idle' && (
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12, fontSize: 13, color: '#4e465e', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={useCountIn}
                  onChange={e => setUseCountIn(e.target.checked)}
                />
                <span>3-second count-in before recording</span>
              </label>
            )}
          </div>
        )}

        {phase === 'review' && previewUrl && (
          <div style={{
            padding: 14,
            borderRadius: 12,
            background: '#f8f6fc',
            border: '1px solid #e7e0f4',
            marginBottom: 16,
            display: 'grid',
            gap: 10,
          }}>
            <div style={{ fontSize: 12.5, fontWeight: 700, color: '#1e192b' }}>
              Take captured ({clock(elapsedMs / 1000)})
            </div>
            <audio src={previewUrl} controls style={{ width: '100%', height: 38 }} />
          </div>
        )}

        {error && (
          <div style={{
            padding: '10px 12px',
            borderRadius: 10,
            fontSize: 13,
            background: '#fef2f2',
            color: '#991b1b',
            border: '1px solid #fecaca',
            marginBottom: 14,
          }}>
            {error}
          </div>
        )}

        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          {phase === 'idle' && (
            <button
              type="button"
              className="pr-button pr-primary"
              onClick={() => { void startRecordingFlow() }}
              style={{ width: '100%', justifyContent: 'center', height: 42 }}
            >
              <Mic size={16} aria-hidden="true" />
              <span>Start recording</span>
            </button>
          )}

          {(phase === 'countdown' || phase === 'recording') && (
            <button
              type="button"
              onClick={stopRecording}
              style={{
                width: '100%',
                height: 42,
                borderRadius: 10,
                border: '1px solid #fecaca',
                background: '#dc2626',
                color: '#fff',
                fontWeight: 700,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                cursor: 'pointer',
              }}
            >
              <Square size={15} fill="currentColor" aria-hidden="true" />
              <span>{phase === 'countdown' ? 'Cancel count-in' : 'Stop recording'}</span>
            </button>
          )}

          {phase === 'review' && (
            <>
              <button
                type="button"
                className="pr-button"
                onClick={() => {
                  resetAll()
                  void startRecordingFlow()
                }}
              >
                Record again
              </button>
              <button
                type="button"
                className="pr-button pr-primary"
                onClick={handleUseTake}
              >
                Detect notes &amp; edit
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

function EffectSlider({ id, label, value, min, max, unit, disabled, change, done }: {
  id: string; label: string; value: number; min: number; max: number; unit: string; disabled: boolean
  change: (value: number) => void; done: () => void
}) {
  return (
    <div className="pr-field">
      <div className="pr-field-head"><label htmlFor={id}>{label}</label><output htmlFor={id}>{value}{unit}</output></div>
      <input
        className="pr-range" id={id} type="range" value={value} min={min} max={max} disabled={disabled}
        aria-valuetext={value + unit} onChange={event => change(Number(event.currentTarget.value))}
        onPointerDown={done} onPointerUp={done} onPointerCancel={done} onBlur={done} onKeyUp={done}
        style={{ backgroundSize: ((value - min) / (max - min)) * 100 + '% 100%' }}
      />
    </div>
  )
}

function Guide() {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button type="button" className="pr-button pr-guide-button"><CircleHelp size={17} aria-hidden="true" /><span>Quick guide</span></button>
      </DialogTrigger>
      <DialogContent className="pr-guide-dialog">
        <DialogHeader>
          <DialogTitle>Get started with Pitchroom</DialogTitle>
          <DialogDescription>Record a vocal, import a track, open a saved project, or start fresh.</DialogDescription>
        </DialogHeader>
        <ol>
          <li><Mic size={17} aria-hidden="true" /><div><strong>Record or import a vocal</strong><p>Sing a single melody into your mic or import an audio file up to 5 minutes long for clear note detection.</p></div></li>
          <li><MousePointer2 size={17} aria-hidden="true" /><div><strong>Select and edit notes</strong><p>Click a note, press and drag across empty space to box-select multiple notes, or click Select all.</p></div></li>
          <li><Crosshair size={17} aria-hidden="true" /><div><strong>Set to note &amp; Scale snap</strong><p>Use Set to + tap any piano key twice to lock selected notes to one pitch, or choose a Key &amp; Tonality and click Snap.</p></div></li>
        </ol>
        <DialogClose asChild><button type="button" className="pr-button pr-primary">Got it</button></DialogClose>
      </DialogContent>
    </Dialog>
  )
}
