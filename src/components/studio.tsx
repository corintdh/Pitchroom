'use client'

import { useEffect, useEffectEvent, useMemo, useRef, useState, type ChangeEvent, type DragEvent, type PointerEvent } from 'react'
import {
  AudioLines, Check, CheckSquare, CircleHelp, CopyPlus, Crosshair, Download, FileMusic, FilePlus2, FolderOpen, Headphones,
  Home, Layers, Minus, MousePointer2, Music2, Pause, Play, Plus, Redo2, Save, Scissors, ShieldCheck,
  SkipBack, Sliders, SlidersHorizontal, Sparkles, Undo2, Upload, Volume2, VolumeX, X, ZoomIn,
} from 'lucide-react'
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog'
import { ROW_HEIGHT, StudioRoll, type StudioTool } from '@/components/studio-roll'
import { VocoderRoll, type VocoderRollTool } from '@/components/vocoder-roll'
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
import { renderVocoderTrack, VOCODER_PRESET_LABELS, type VocoderPreset } from '@/lib/pitchroom/vocoder'
import {
  buildCarrierChordNotes, formatChordNoteNames, gridStepSeconds, parseMidiFile, previewChordFrequencies,
  snapSeconds, type CarrierChordInput, type CarrierNote, type GridSubdivision,
} from '@/lib/pitchroom/vocoder-notes'
import {
  formatChordVoicingLabels, SAVED_CHORDS_KEY, searchChordLibrary, type ResolvedChord,
} from '@/lib/pitchroom/chord-library'
import {
  hasSeenTutorial, RecentProjectsSection, TutorialButton, TutorialModal,
} from '@/components/studio-extras'
import { saveRecentProject, type SavedBrowserProject } from '@/lib/pitchroom/storage'
import { ChordHarmonizer } from '@/components/chord-harmonizer'
import licenseUrl from '../../LICENSE?url&no-inline'
import './studio.css'

type StudioMode = 'vocal' | 'vocoder'
type EditHistory = { past: VocalNote[][]; notes: VocalNote[]; future: VocalNote[][] }
type CarrierHistory = { past: CarrierNote[][]; notes: CarrierNote[]; future: CarrierNote[][] }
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

const EMPTY_SECONDS = 16
const MAX_EMPTY_SECONDS = 60
const EMPTY_PEAKS = Array.from({ length: 120 }, () => 0)
const MIN_CARRIER_SECONDS = 0.05

const DEFAULT_ACTIVE_CHORD: ResolvedChord = {
  id: 'Cmaj7',
  name: 'Cmaj7',
  fullLabel: 'C Major 7th',
  rootIndex: 0,
  intervals: [0, 4, 7, 11],
}

function toCarrierChord(chord: ResolvedChord): CarrierChordInput {
  return {
    name: chord.name,
    rootIndex: chord.rootIndex,
    intervals: chord.intervals,
    bassIndex: chord.bassIndex,
  }
}

function getChordPreviewPitches(chord: CarrierChordInput, baseMidi = 60): number[] {
  const rootMidi = clamp(baseMidi + chord.rootIndex, MIN_PITCH, MAX_PITCH)
  const pitches: number[] = []

  if (chord.bassIndex !== undefined) {
    let bassMidi = Math.floor(rootMidi / 12) * 12 + chord.bassIndex
    while (bassMidi >= rootMidi) bassMidi -= 12
    pitches.push(clamp(bassMidi, MIN_PITCH, MAX_PITCH))
  }

  for (const semi of chord.intervals) {
    const midi = clamp(rootMidi + semi, MIN_PITCH, MAX_PITCH)
    if (!pitches.includes(midi)) pitches.push(midi)
  }

  return pitches
}

function resolveDefaultTalkboxPreset(): VocoderPreset {
  const keys = Object.keys(VOCODER_PRESET_LABELS) as VocoderPreset[]
  const talkboxMatch = keys.find(key => key.toLowerCase().includes('talkbox'))
  if (talkboxMatch) return talkboxMatch
  if (keys.includes('classic-saw' as VocoderPreset)) return 'classic-saw' as VocoderPreset
  return keys[0] ?? ('classic-saw' as VocoderPreset)
}

function createSilentTrack(seconds = EMPTY_SECONDS, sampleRate = 44100): AudioTrack {
  const safeSeconds = clamp(seconds, 1, MAX_EMPTY_SECONDS)
  return {
    sampleRate,
    channels: [new Float32Array(Math.max(1, Math.round(safeSeconds * sampleRate)))],
  }
}

const tools = [
  { id: 'select', label: 'Select', icon: MousePointer2, title: 'Select or drag notes to change pitch' },
  { id: 'split', label: 'Split', icon: Scissors, title: 'Click where you want to split a note' },
  { id: 'harmony', label: 'Harmony', icon: CopyPlus, title: 'Click a note to add a harmony above it' },
] as const

const zoomLevels = [1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32]

const toolTips: Record<StudioTool, string> = {
  select: 'Drag a note up or down to change its pitch, or press and drag across empty space to select multiple notes.',
  split: 'Click anywhere inside a note to cut it into two independently editable pieces.',
  harmony: 'Click a note to add a quieter copy a major third above it. Drag the copy to choose a different pitch.',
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

function waitForPaint() {
  return new Promise<void>(resolve => {
    window.requestAnimationFrame(() => {
      window.setTimeout(() => resolve(), 24)
    })
  })
}

export function Studio() {
  const defaultTalkbox = useMemo(() => resolveDefaultTalkboxPreset(), [])

  const [started, setStarted] = useState(false)
  const [mode, setMode] = useState<StudioMode>('vocoder')
  const [history, setHistory] = useState<EditHistory>({ past: [], notes: [], future: [] })
  const [carrierHistory, setCarrierHistory] = useState<CarrierHistory>({ past: [], notes: [], future: [] })
  const [notesVersion, setNotesVersion] = useState(0)
  const [carrierVersion, setCarrierVersion] = useState(0)
  const [session, setSession] = useState<Session>({ name: 'Untitled project', track: null, peaks: EMPTY_PEAKS, revision: 0 })
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [selectedCarrierIds, setSelectedCarrierIds] = useState<string[]>([])
  const [tool, setTool] = useState<StudioTool>('select')
  const [rollTool, setRollTool] = useState<VocoderRollTool>('select')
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

  // 2-track mixer & vocoder state
  const [vocalEnabled, setVocalEnabled] = useState(true)
  const [vocalDb, setVocalDb] = useState(0)
  const [vocoderEnabled, setVocoderEnabled] = useState(true)
  const [vocoderDb, setVocoderDb] = useState(0)
  const [vocoderPreset, setVocoderPreset] = useState<VocoderPreset>(defaultTalkbox)
  const [gridDivision, setGridDivision] = useState<GridSubdivision>('1/8')
  const [freeMove, setFreeMove] = useState(false)
  const [chordSearch, setChordSearch] = useState('')
  const [chordDropdownOpen, setChordDropdownOpen] = useState(false)
  const [chordActiveIndex, setChordActiveIndex] = useState(0)
  const [activeChord, setActiveChord] = useState<ResolvedChord>(DEFAULT_ACTIVE_CHORD)
  const [savedChords, setSavedChords] = useState<ResolvedChord[]>([])

  const [contactOpen, setContactOpen] = useState(false)
  const [contactName, setContactName] = useState('')
  const [contactEmail, setContactEmail] = useState('')
  const [contactTopic, setContactTopic] = useState('General Question')
  const [contactMessage, setContactMessage] = useState('')
  const [contactHoney, setContactHoney] = useState('')
  const [contactSending, setContactSending] = useState(false)
  const [contactStatus, setContactStatus] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(SAVED_CHORDS_KEY)
      if (raw) {
        const parsed = JSON.parse(raw)
        if (Array.isArray(parsed)) setSavedChords(parsed)
      }
    } catch {
      // ignore storage errors
    }
  }, [mode])

  function enterVocoderMode() {
    audio.pause()
    setMode('vocoder')
    setRollTool('select')
    setVocoderPreset(defaultTalkbox)
  }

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
    if (!started || (!session.track && history.notes.length === 0 && carrierHistory.notes.length === 0)) return
    const timer = window.setTimeout(() => {
      void saveRecentProject({
        id: projectId,
        name: session.name,
        updatedAt: Date.now(),
        noteCount: history.notes.length + carrierHistory.notes.length,
        track: session.track,
        notes: history.notes,
      }).then(() => setRecentRefresh(n => n + 1))
    }, 600)
    return () => window.clearTimeout(timer)
  }, [started, projectId, session.name, session.track, history.notes, carrierHistory.notes.length])

  function resumeRecent(item: SavedBrowserProject) {
    if (busy) return
    audio.pause()
    audio.stopPreview()
    clearDrag()
    lastEdit.current = null
    mixCache.current = null
    setProjectId(item.id)
    setHistory({ past: [], notes: item.notes, future: [] })
    setCarrierHistory({ past: [], notes: [], future: [] })
    setNotesVersion(v => v + 1)
    setCarrierVersion(v => v + 1)
    setSession(prev => ({
      name: item.name,
      track: item.track,
      peaks: item.track ? waveform(item.track) : EMPTY_PEAKS,
      revision: prev.revision + 1,
    }))
    setSelectedIds(item.notes[0] ? [item.notes[0].id] : [])
    setSelectedCarrierIds([])
    setSetToMode(false)
    setArmedPitch(null)
    setZoom(1)
    setTool('select')
    setRollTool('select')
    setCompareOriginal(false)
    audio.updatePosition(0)
    setStarted(true)
    setNotice({ type: 'success', message: `Resumed "${item.name}" from browser storage.` })
  }

  const drag = useRef<DragState | null>(null)
  const silentTrack = useRef<AudioTrack | null>(null)
  const mixCache = useRef<{
    key: string
    track: AudioTrack
  } | null>(null)
  const loadedFile = useRef<HTMLInputElement>(null)
  const loadedProject = useRef<HTMLInputElement>(null)
  const loadedMidi = useRef<HTMLInputElement>(null)
  const lastEdit = useRef<string | null>(null)
  const dropDepth = useRef(0)
  const chordPreviewTimers = useRef<number[]>([])

  const audio = usePlayback()
  const notes = history.notes
  const carrierNotes = carrierHistory.notes
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds])
  const selectedCarrierSet = useMemo(() => new Set(selectedCarrierIds), [selectedCarrierIds])
  const selectedNotes = useMemo(() => notes.filter(note => selectedSet.has(note.id)), [notes, selectedSet])
  const selectedCarrierNotes = useMemo(
    () => carrierNotes.filter(note => selectedCarrierSet.has(note.id)),
    [carrierNotes, selectedCarrierSet],
  )
  const primaryCarrier = selectedCarrierNotes[0]
  const primarySelected = selectedNotes[0]
  const activeDelta = dragDisplay?.delta ?? 0
  const shownPitch = primarySelected ? clamp(primarySelected.pitch + activeDelta, MIN_PITCH, MAX_PITCH) : undefined

  const rhythm = useMemo(() => detectRhythm(notes), [notes])
  const gridStep = useMemo(() => gridStepSeconds(rhythm.bpm, gridDivision), [rhythm.bpm, gridDivision])
  const maxCarrierEnd = useMemo(() => carrierNotes.reduce((m, n) => Math.max(m, n.end), 0), [carrierNotes])
  const baseDuration = session.track ? trackDuration(session.track) : EMPTY_SECONDS
  const duration = session.track
    ? Math.max(baseDuration, Math.ceil(maxCarrierEnd + 1))
    : Math.min(Math.max(baseDuration, Math.ceil(maxCarrierEnd + 1)), MAX_EMPTY_SECONDS)

  const lowest = Math.min(60, ...notes.map(note => note.pitch))
  const highest = Math.max(76, ...notes.map(note => note.pitch))
  const low = Math.max(MIN_PITCH, lowest - 4)
  const high = Math.min(MAX_PITCH, highest + 3)

  const chordMatches = useMemo(
    () => searchChordLibrary(chordSearch, undefined, savedChords, 12),
    [chordSearch, savedChords],
  )

  const quickChordBlocks = useMemo(
    () => searchChordLibrary(chordSearch, undefined, savedChords, 8),
    [chordSearch, savedChords],
  )

  const chosenChord = chordMatches[chordActiveIndex] ?? activeChord

  function getSource() {
    if (session.track) return session.track
    if (!silentTrack.current || trackDuration(silentTrack.current) < duration) {
      silentTrack.current = createSilentTrack(duration)
    }
    return silentTrack.current
  }

  function buildMixKey() {
    return [
      session.revision,
      duration.toFixed(2),
      mode,
      notesVersion,
      carrierVersion,
      vocoderPreset,
      vocalEnabled ? 1 : 0,
      vocalDb,
      vocoderEnabled ? 1 : 0,
      vocoderDb,
    ].join('::')
  }

  function getMix(): AudioTrack {
    const source = getSource()
    const cacheKey = buildMixKey()

    if (mixCache.current?.key === cacheKey) {
      return mixCache.current.track
    }

    const vocalRendered = renderMix(source, notes)
    const finalTrack = mode === 'vocoder'
      ? renderVocoderTrack(vocalRendered, carrierNotes, {
          preset: vocoderPreset,
          bands: 8,
          vocalEnabled,
          vocalDb,
          vocoderEnabled,
          vocoderDb,
        })
      : vocalRendered

    mixCache.current = { key: cacheKey, track: finalTrack }
    return finalTrack
  }

  async function prepareTrackForPlayback(useOriginal: boolean): Promise<AudioTrack> {
    if (useOriginal) return getSource()
    const cacheKey = buildMixKey()
    if (mixCache.current?.key === cacheKey) {
      return mixCache.current.track
    }
    setBusy(mode === 'vocoder' ? 'Updating vocoder audio — please wait…' : 'Updating audio — please wait…')
    try {
      await waitForPaint()
      return getMix()
    } finally {
      setBusy('')
    }
  }

  async function runCarrierBusyUpdate(label: string, action: () => void) {
    if (busy) return
    setBusy(label)
    try {
      await waitForPaint()
      action()
      await waitForPaint()
    } finally {
      setBusy('')
    }
  }

  function startNewProject() {
    if (busy) return
    audio.pause()
    audio.stopPreview()
    clearDrag()
    lastEdit.current = null
    mixCache.current = null
    setHistory({ past: [], notes: [], future: [] })
    setCarrierHistory({ past: [], notes: [], future: [] })
    setNotesVersion(v => v + 1)
    setCarrierVersion(v => v + 1)
    setSession(previous => ({
      name: 'Untitled project',
      track: null,
      peaks: EMPTY_PEAKS,
      revision: previous.revision + 1,
    }))
    setSelectedIds([])
    setSelectedCarrierIds([])
    setSetToMode(false)
    setArmedPitch(null)
    setZoom(1)
    setTool('select')
    setRollTool('select')
    setVocoderPreset(defaultTalkbox)
    setCompareOriginal(false)
    audio.updatePosition(0)
    setProjectId(crypto.randomUUID())
    if (!hasSeenTutorial()) setTutorialOpen(true)
    setStarted(true)
    setNotice({
      type: 'info',
      message: mode === 'vocoder'
        ? 'Started a blank Vocoder project in Talkbox mode. Select, draw carrier notes, insert chords, or import MIDI.'
        : 'Started a blank project. Import an audio file or drop one anywhere to detect notes.',
    })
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

  function auditionCarrierPitch(pitch: number) {
    if (!previewEnabled) return
    void audio.auditionKey(pitch).catch(reportAudioError)
  }

  function previewChord(chord: CarrierChordInput | ResolvedChord) {
    if (!previewEnabled || busy) return
    const carrierChord = toCarrierChord(chord as ResolvedChord)
    const freqs = previewChordFrequencies(carrierChord, 60)
    if (!freqs.length) return

    for (const id of chordPreviewTimers.current) {
      window.clearTimeout(id)
    }
    chordPreviewTimers.current = []

    const pitches = getChordPreviewPitches(carrierChord, 60)
    pitches.forEach((pitch, index) => {
      const timerId = window.setTimeout(() => {
        void audio.auditionKey(pitch).catch(reportAudioError)
      }, index * 35)
      chordPreviewTimers.current.push(timerId)
    })
  }

  async function togglePlay() {
    if (busy) return
    if (audio.playing) {
      audio.pause()
      return
    }
    try {
      const track = await prepareTrackForPlayback(compareOriginal)
      await audio.play(track)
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
    try {
      const track = await prepareTrackForPlayback(compareOriginal)
      await audio.play(track, position)
    } catch {
      reportAudioError()
    }
  }

  async function compare() {
    if (busy) return
    const next = !compareOriginal
    setCompareOriginal(next)
    if (audio.playing) {
      try {
        const track = await prepareTrackForPlayback(next)
        await audio.play(track, audio.currentTime())
      } catch {
        reportAudioError()
      }
    }
  }

  function commit(next: VocalNote[], mergeKey?: string) {
    audio.pause()
    setCompareOriginal(false)
    setNotesVersion(v => v + 1)
    const merge = mergeKey != null && mergeKey === lastEdit.current
    lastEdit.current = mergeKey ?? null
    setHistory(previous => ({
      past: merge ? previous.past : [...previous.past.slice(-59), previous.notes],
      notes: next,
      future: [],
    }))
  }

  function commitCarrier(next: CarrierNote[], mergeKey?: string) {
    audio.pause()
    setCompareOriginal(false)
    setCarrierVersion(v => v + 1)
    const merge = mergeKey != null && mergeKey === lastEdit.current
    lastEdit.current = mergeKey ?? null
    setCarrierHistory(previous => ({
      past: merge ? previous.past : [...previous.past.slice(-59), previous.notes],
      notes: next,
      future: [],
    }))
  }

  function traverseHistory(direction: 'undo' | 'redo') {
    if (mode === 'vocoder') {
      const next = direction === 'undo' ? carrierHistory.past.at(-1) : carrierHistory.future[0]
      if (!next || busy) return
      audio.pause()
      setCompareOriginal(false)
      setCarrierVersion(v => v + 1)
      lastEdit.current = null
      setSelectedCarrierIds(current => {
        const valid = current.filter(id => next.some(n => n.id === id))
        return valid.length ? valid : next[0] ? [next[0].id] : []
      })
      setCarrierHistory(direction === 'undo'
        ? { past: carrierHistory.past.slice(0, -1), notes: next, future: [carrierNotes, ...carrierHistory.future] }
        : { past: [...carrierHistory.past, carrierNotes], notes: next, future: carrierHistory.future.slice(1) })
      return
    }

    const next = direction === 'undo' ? history.past.at(-1) : history.future[0]
    if (!next || busy) return
    audio.pause()
    setCompareOriginal(false)
    setNotesVersion(v => v + 1)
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
    if (busy) return
    if (mode === 'vocoder') {
      if (!carrierNotes.length) return
      setSelectedCarrierIds(carrierNotes.map(n => n.id))
      setNotice({ type: 'info', message: `Selected all ${carrierNotes.length} carrier notes.` })
      return
    }
    if (!notes.length) return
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

  function applyScaleSnap(root: number, modeScale: ScaleMode) {
    if (busy || !notes.length) return
    if (modeScale === 'chromatic') {
      setNotice({ type: 'info', message: 'Choose a Major, Minor, or modal tonality to snap notes to that scale.' })
      return
    }
    const targetAll = selectedSet.size === 0
    const next = notes.map(note => {
      if (!targetAll && !selectedSet.has(note.id)) return note
      return { ...note, pitch: snapPitchToScale(note.pitch, root, modeScale) }
    })
    commit(next)
    setNotice({
      type: 'success',
      message: `Snapped ${targetAll ? 'all' : selectedSet.size} note(s) to ${ROOT_NAMES[root]} ${SCALE_LABELS[modeScale]}.`,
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

  function addHarmony(note: VocalNote) {
    if (busy) return
    const pitch = note.pitch + 4 <= MAX_PITCH ? note.pitch + 4 : note.pitch - 4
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
    if (busy) return
    if (mode === 'vocoder') {
      if (!selectedCarrierSet.size) return
      const count = selectedCarrierSet.size
      void runCarrierBusyUpdate('Updating vocoder audio — please wait…', () => {
        commitCarrier(carrierNotes.filter(n => !selectedCarrierSet.has(n.id)))
        setSelectedCarrierIds([])
        setNotice({ type: 'info', message: `Deleted ${count} carrier note${count === 1 ? '' : 's'}.` })
      })
      return
    }
    if (!selectedSet.size) return
    const count = selectedSet.size
    const remaining = notes.filter(note => !selectedSet.has(note.id))
    commit(remaining)
    setSelectedIds([])
    setNotice({ type: 'info', message: `Deleted ${count} note${count === 1 ? '' : 's'}.` })
  }

  function shiftCarrierSelection(deltaPitch: number, deltaTime: number, extendDelta: number) {
    if (!selectedCarrierSet.size) return
    const nextNotes = carrierNotes.map(n => {
      if (!selectedCarrierSet.has(n.id)) return n
      const nextStart = Math.max(0, Number((n.start + deltaTime).toFixed(3)))
      const currentDur = Math.max(MIN_CARRIER_SECONDS, n.end - n.start)
      const nextDur = Math.max(MIN_CARRIER_SECONDS, Number((currentDur + extendDelta).toFixed(3)))
      const nextEnd = Math.max(nextStart + MIN_CARRIER_SECONDS, Number((nextStart + nextDur).toFixed(3)))
      const nextPitch = clamp(n.pitch + deltaPitch, MIN_PITCH, MAX_PITCH)
      return {
        ...n,
        start: nextStart,
        end: nextEnd,
        pitch: nextPitch,
      }
    })
    commitCarrier(nextNotes, 'carrier-adjust')
    if (deltaPitch !== 0 && previewEnabled) {
      const updatedPrimary = nextNotes.find(n => n.id === primaryCarrier?.id)
      if (updatedPrimary) auditionCarrierPitch(updatedPrimary.pitch)
    }
  }

  function insertChordOntoCarrier(chordInput: CarrierChordInput | ResolvedChord) {
    if (busy) return
    const chord = toCarrierChord(chordInput as ResolvedChord)
    const startAt = snapSeconds(audio.currentTime(), gridStep, freeMove, Math.max(0, duration - 0.1))
    const blockLen = Math.min(Math.max(0.25, gridStep * 4), Math.max(0.25, duration - startAt))
    const added = buildCarrierChordNotes(chord, startAt, blockLen, 60)
    void runCarrierBusyUpdate(`Adding ${chord.name} to vocoder — please wait…`, () => {
      commitCarrier([...carrierNotes, ...added])
      setSelectedCarrierIds(added.map(n => n.id))
      setNotice({
        type: 'success',
        message: `Inserted ${chord.name} (${formatChordNoteNames(chord)}) onto the vocoder roll at ${startAt.toFixed(2)}s.`,
      })
    })
  }

  async function handleMidiFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file || busy) return
    setBusy('Importing MIDI carrier notes…')
    try {
      await waitForPaint()
      const parsed = await parseMidiFile(file, rhythm.bpm)
      if (!parsed.length) {
        setNotice({ type: 'info', message: 'No note events were found in that MIDI file.' })
        return
      }
      commitCarrier([...carrierNotes, ...parsed])
      setSelectedCarrierIds(parsed.map(n => n.id))
      setNotice({ type: 'success', message: `Imported ${parsed.length} MIDI carrier notes from "${file.name}".` })
    } catch (err) {
      setNotice({ type: 'error', message: err instanceof Error ? err.message : 'Could not read MIDI file.' })
    } finally {
      setBusy('')
    }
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
      setNotice({ type: 'error', message: 'Choose a file under 500 MB.' })
      return
    }
    audio.pause()
    audio.stopPreview()
    clearDrag()
    setBusy(asProject ? 'Opening project…' : 'Detecting vocal notes…')
    setNotice(null)
    try {
      await waitForPaint()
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
      mixCache.current = null
      setHistory({ past: [], notes: nextNotes, future: [] })
      setCarrierHistory({ past: [], notes: [], future: [] })
      setNotesVersion(v => v + 1)
      setCarrierVersion(v => v + 1)
      setSession(previous => ({ name, track, peaks: waveform(track), revision: previous.revision + 1 }))
      setSelectedIds(nextNotes[0] ? [nextNotes[0].id] : [])
      setSelectedCarrierIds([])
      setSetToMode(false)
      setArmedPitch(null)
      setZoom(1)
      setTool('select')
      setRollTool('select')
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
    if (!file) return
    const lower = file.name.toLowerCase()
    if (lower.endsWith('.mid') || lower.endsWith('.midi')) {
      enterVocoderMode()
      void (async () => {
        setBusy('Importing MIDI carrier notes…')
        try {
          await waitForPaint()
          const parsed = await parseMidiFile(file, rhythm.bpm)
          commitCarrier([...carrierNotes, ...parsed])
          setSelectedCarrierIds(parsed.map(n => n.id))
          setNotice({ type: 'success', message: `Imported ${parsed.length} MIDI carrier notes.` })
        } catch (err) {
          setNotice({ type: 'error', message: err instanceof Error ? err.message : 'Could not read MIDI file.' })
        } finally {
          setBusy('')
        }
      })()
      return
    }
    void load(file, lower.endsWith('.pitchroom'))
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
    setBusy(mode === 'vocoder' ? 'Rendering vocoder WAV…' : 'Rendering tuned WAV…')
    try {
      await waitForPaint()
      const suffix = mode === 'vocoder' ? ' - vocoder' : ' - tuned'
      downloadFile(encodeWav(getMix()), session.name + suffix, '.wav')
      setNotice({ type: 'success', message: `Your ${mode === 'vocoder' ? 'vocoder' : 'tuned'} WAV was downloaded.` })
    } catch {
      setNotice({ type: 'error', message: 'The WAV could not be exported.' })
    } finally {
      setBusy('')
    }
  }

  const handleShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (!started || event.defaultPrevented || event.repeat || busy || document.querySelector('[role="dialog"]')) return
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
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && (mode === 'vocoder' ? selectedCarrierSet.size > 0 : selectedSet.size > 0)) {
      event.preventDefault()
      deleteSelectedNotes()
    } else if (mode === 'vocal' && event.key.toLowerCase() === 's' && !event.ctrlKey && !event.metaKey && primarySelected) {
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
    return () => {
      window.removeEventListener('keydown', listener)
      for (const id of chordPreviewTimers.current) {
        window.clearTimeout(id)
      }
    }
  }, [])

  const isMulti = selectedNotes.length > 1
  const currentTuneCents = primarySelected?.tuneCents ?? 0
  const currentSlideMs = primarySelected?.slideMs ?? 0
  const canUndo = mode === 'vocoder' ? carrierHistory.past.length > 0 : history.past.length > 0
  const canRedo = mode === 'vocoder' ? carrierHistory.future.length > 0 : history.future.length > 0

  return (
    <div className="pr-app">
      <header className="pr-topbar">
        <div className="pr-top-inner">
          <button type="button" className="pr-brand pr-brand-btn" onClick={returnToTitle} title="Back to start screen">
            <div className="pr-logo"><AudioLines size={21} strokeWidth={2.35} aria-hidden="true" /></div>
            <span>Pitchroom<span className="pr-brand-period">.</span></span>
            <span className="pr-open-source">{mode === 'vocoder' ? 'VOCODER STUDIO' : 'VOCAL STUDIO'}</span>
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
                <button type="button" className="pr-button pr-primary" disabled={!!busy} onClick={() => void exportAudio()} title="Export WAV">
                  <Download size={16} aria-hidden="true" /><span>Export WAV</span>
                </button>
              </>
            )}
            <input ref={loadedFile} type="file" hidden accept="audio/*,.wav,.mp3,.m4a,.aac,.ogg,.flac,.webm" onChange={event => chooseFile(event, false)} />
            <input ref={loadedProject} type="file" hidden accept=".pitchroom" onChange={event => chooseFile(event, true)} />
            <input ref={loadedMidi} type="file" hidden accept=".mid,.midi" onChange={handleMidiFile} />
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
                <span>BROWSER-BASED VOCAL PITCH, HARMONY &amp; VOCODER ENGINE</span>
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
                Detect melodies automatically, sculpt pitch glides and micro-tuning, snap tracks to scales, build layered harmonies, or vocode through synth chords—right in your browser.
              </p>

              <div className="pr-mode-choice" role="group" aria-label="Choose studio mode">
                <button
                  type="button"
                  className={'pr-mode-pill' + (mode === 'vocal' ? ' is-active' : '')}
                  aria-pressed={mode === 'vocal'}
                  onClick={() => setMode('vocal')}
                >
                  <Sliders size={15} aria-hidden="true" />
                  <span>Vocal Pitch</span>
                </button>
                <button
                  type="button"
                  className={'pr-mode-pill' + (mode === 'vocoder' ? ' is-active' : '')}
                  aria-pressed={mode === 'vocoder'}
                  onClick={enterVocoderMode}
                >
                  <Layers size={15} aria-hidden="true" />
                  <span>Vocoder</span>
                </button>
              </div>

              <div className="pr-hero-actions">
                <button
                  type="button"
                  className="pr-hero-btn pr-hero-btn-primary"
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

                <button
                  type="button"
                  className="pr-hero-btn pr-hero-btn-secondary"
                  disabled={!!busy}
                  onClick={startNewProject}
                >
                  <FilePlus2 size={19} aria-hidden="true" />
                  <span>Start a new project</span>
                </button>
              </div>

              <div className="pr-hero-dropzone" onClick={() => loadedFile.current?.click()}>
                <Upload size={15} aria-hidden="true" />
                <span>Drag and drop a <strong>WAV, MP3, M4A, Ogg</strong>, <strong>MIDI</strong>, or <code>.pitchroom</code> file anywhere to jump straight in</span>
              </div>
            </section>
            <RecentProjectsSection refreshSignal={recentRefresh} onResume={resumeRecent} />
            <section className="pr-about-section" aria-labelledby="pr-about-heading">
              <div className="pr-about-header">
                <span className="pr-about-eyebrow">ABOUT PITCHROOM</span>
                <h2 id="pr-about-heading">Built for vocalists, producers, and songwriters</h2>
                <p>
                  Pitchroom runs a pitch-synchronous vocal and channel-vocoder engine directly inside your web browser—giving you instant visual control without uploads, subscriptions, or server delays.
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
                  <h3>Scale Snapping, Harmonies &amp; Vocoder</h3>
                  <p>
                    Snap melodies into scales, stack custom vocal harmonies, or switch to Vocoder mode to draw synth carrier chords, import MIDI, and mix vocal + vocoder tracks in real time.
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
                <h1>{mode === 'vocoder' ? 'Vocoder Studio' : 'Vocal Studio'}</h1>
                <p>
                  {mode === 'vocoder'
                    ? 'Shape your vocal through a polyphonic synth carrier, MIDI chords, and a 2-track mixer.'
                    : 'Fine-tune your vocals, one note at a time.'}
                </p>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <div className="pr-mode-switch" role="group" aria-label="Switch studio mode">
                  <button
                    type="button"
                    className={'pr-mode-tab' + (mode === 'vocal' ? ' is-active' : '')}
                    aria-pressed={mode === 'vocal'}
                    disabled={!!busy}
                    onClick={() => {
                      audio.pause()
                      setMode('vocal')
                    }}
                  >
                    Vocal Pitch
                  </button>
                  <button
                    type="button"
                    className={'pr-mode-tab' + (mode === 'vocoder' ? ' is-active' : '')}
                    aria-pressed={mode === 'vocoder'}
                    disabled={!!busy}
                    onClick={enterVocoderMode}
                  >
                    Vocoder
                  </button>
                </div>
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
                      {mode === 'vocoder'
                        ? `${carrierNotes.length} carrier ${carrierNotes.length === 1 ? 'note' : 'notes'}`
                        : `${notes.length} ${notes.length === 1 ? 'note' : 'notes'}`}
                      <span>·</span>
                      <strong>{rhythm.bpm} BPM</strong>
                      <span>·</span>
                      <strong>{rhythm.timeSignature}</strong>
                    </p>
                  </div>
                  {mode === 'vocal' ? (
                    <div className="pr-legend">
                      <span><i />Lead vocal</span>
                      <span><i />Harmony</span>
                      <span className="pr-legend-raw"><i />Detected pitch</span>
                    </div>
                  ) : (
                    <div className="pr-legend">
                      <span><i />Carrier synth</span>
                      <span className="pr-legend-raw"><i />Vocal modulator</span>
                    </div>
                  )}
                </div>

                {mode === 'vocoder' && (
                  <div className="pr-mixer-strip" aria-label="2-track live mixer">
                    <div className="pr-mixer-track">
                      <button
                        type="button"
                        className={'pr-mixer-mute' + (vocalEnabled ? ' is-on' : '')}
                        aria-pressed={vocalEnabled}
                        disabled={!!busy}
                        onClick={() => {
                          audio.pause()
                          setVocalEnabled(v => !v)
                        }}
                      >
                        {vocalEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
                        <span>Vocal</span>
                      </button>
                      <label className="pr-mixer-db" htmlFor="pr-vocal-db">
                        <span>{vocalDb > 0 ? `+${vocalDb}` : vocalDb} dB</span>
                        <input
                          id="pr-vocal-db"
                          type="range"
                          min={-24}
                          max={6}
                          value={vocalDb}
                          disabled={!vocalEnabled || !!busy}
                          onChange={e => {
                            audio.pause()
                            setVocalDb(Number(e.currentTarget.value))
                          }}
                        />
                      </label>
                    </div>

                    <div className="pr-mixer-track">
                      <button
                        type="button"
                        className={'pr-mixer-mute' + (vocoderEnabled ? ' is-on' : '')}
                        aria-pressed={vocoderEnabled}
                        disabled={!!busy}
                        onClick={() => {
                          audio.pause()
                          setVocoderEnabled(v => !v)
                        }}
                      >
                        {vocoderEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
                        <span>Vocoder Synth</span>
                      </button>
                      <label className="pr-mixer-db" htmlFor="pr-vocoder-db">
                        <span>{vocoderDb > 0 ? `+${vocoderDb}` : vocoderDb} dB</span>
                        <input
                          id="pr-vocoder-db"
                          type="range"
                          min={-24}
                          max={6}
                          value={vocoderDb}
                          disabled={!vocoderEnabled || !!busy}
                          onChange={e => {
                            audio.pause()
                            setVocoderDb(Number(e.currentTarget.value))
                          }}
                        />
                      </label>
                    </div>

                    <div className="pr-mixer-preset">
                      <label htmlFor="pr-vocoder-preset">Carrier</label>
                      <select
                        id="pr-vocoder-preset"
                        className="pr-select"
                        disabled={!!busy}
                        value={vocoderPreset}
                        onChange={e => {
                          audio.pause()
                          setVocoderPreset(e.currentTarget.value as VocoderPreset)
                        }}
                      >
                        {(Object.keys(VOCODER_PRESET_LABELS) as VocoderPreset[]).map(presetKey => (
                          <option key={presetKey} value={presetKey}>
                            {VOCODER_PRESET_LABELS[presetKey]}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                {mode === 'vocal' ? (
                  <>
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
                      </div>

                      <span className="pr-divider" aria-hidden="true" />

                      <div className="pr-scale-group" role="group" aria-label="Key and tonality snap">
                        <select
                          className="pr-select" aria-label="Musical key root" disabled={!!busy}
                          value={scaleRoot}
                          onChange={event => {
                            const nextRoot = Number(event.currentTarget.value)
                            setScaleRoot(nextRoot)
                            if (scaleMode !== 'chromatic') applyScaleSnap(nextRoot, scaleMode)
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
                            const nextMode = event.currentTarget.value as ScaleMode
                            setScaleMode(nextMode)
                            if (nextMode !== 'chromatic') applyScaleSnap(scaleRoot, nextMode)
                          }}
                        >
                          {(Object.keys(SCALE_LABELS) as ScaleMode[]).map(modeKey => (
                            <option key={modeKey} value={modeKey}>{SCALE_LABELS[modeKey]}</option>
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
                        <button type="button" className="pr-icon" aria-label="Undo" title="Undo (Ctrl or ⌘ + Z)" disabled={!!busy || !canUndo} onClick={() => traverseHistory('undo')}><Undo2 size={17} /></button>
                        <button type="button" className="pr-icon" aria-label="Redo" title="Redo (Ctrl or ⌘ + Shift + Z)" disabled={!!busy || !canRedo} onClick={() => traverseHistory('redo')}><Redo2 size={17} /></button>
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
                      onSeek={pos => void seek(pos)} onPiano={handlePianoKey} onSelectIds={setSelectedIds}
                      onNoteDown={onNoteDown} onNoteMove={onNoteMove} onNoteUp={onNoteUp} onNoteCancel={clearDrag}
                      onNoteClick={onNoteClick} onNoteArrow={(note, amount) => moveNote(note, note.pitch + amount)}
                    />

                    {!notes.length && !busy && (
                      <div className="pr-no-notes">
                        <Music2 size={19} aria-hidden="true" />
                        <div>
                          <strong>No notes loaded yet</strong>
                          <p>Click <b>Import audio</b> or drop a solo vocal file anywhere to detect and edit notes.</p>
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <div className="pr-toolbar pr-toolbar-wrap">
                      <div className="pr-tools" role="group" aria-label="Vocoder roll tool">
                        <button
                          type="button"
                          className="pr-tool"
                          disabled={!!busy}
                          aria-pressed={rollTool === 'select'}
                          onClick={() => setRollTool('select')}
                        >
                          <MousePointer2 size={15} aria-hidden="true" />
                          <span>Select</span>
                        </button>
                        <button
                          type="button"
                          className="pr-tool"
                          disabled={!!busy}
                          aria-pressed={rollTool === 'draw'}
                          onClick={() => setRollTool('draw')}
                        >
                          <Plus size={15} aria-hidden="true" />
                          <span>Draw Note</span>
                        </button>
                        <button
                          type="button"
                          className="pr-tool"
                          disabled={!!busy}
                          aria-pressed={rollTool === 'playhead'}
                          onClick={() => setRollTool('playhead')}
                        >
                          <Crosshair size={15} aria-hidden="true" />
                          <span>Move Playhead</span>
                        </button>
                      </div>

                      <span className="pr-divider" aria-hidden="true" />

                      <div className="pr-scale-group" role="group" aria-label="Grid snap">
                        <select
                          className="pr-select"
                          aria-label="Grid subdivision"
                          disabled={!!busy || freeMove}
                          value={gridDivision}
                          onChange={e => setGridDivision(e.currentTarget.value as GridSubdivision)}
                        >
                          <option value="1/4">1/4 Beat</option>
                          <option value="1/8">1/8 Note</option>
                          <option value="1/16">1/16 Note</option>
                        </select>
                        <button
                          type="button"
                          className="pr-tool"
                          aria-pressed={freeMove}
                          disabled={!!busy}
                          title="Toggle free placement without grid snapping"
                          onClick={() => setFreeMove(f => !f)}
                        >
                          <span>Free Move</span>
                        </button>
                      </div>

                      <span className="pr-divider" aria-hidden="true" />

                      <button
                        type="button"
                        className="pr-tool"
                        disabled={!!busy}
                        onClick={() => loadedMidi.current?.click()}
                        title="Import a .mid or .midi file onto the carrier roll"
                      >
                        <FileMusic size={15} aria-hidden="true" />
                        <span>Import MIDI</span>
                      </button>

                      <div
                        className="pr-scale-group"
                        role="group"
                        aria-label="Search and insert chord onto carrier roll"
                        style={{ position: 'relative' }}
                      >
                        <input
                          type="search"
                          className="pr-select"
                          aria-label="Search chord library"
                          placeholder="Search chord (e.g. Cmaj7, G/B)…"
                          disabled={!!busy}
                          value={chordSearch}
                          onFocus={() => {
                            setChordDropdownOpen(true)
                            setChordActiveIndex(0)
                            if (chordMatches[0]) previewChord(chordMatches[0])
                          }}
                          onBlur={() => {
                            window.setTimeout(() => setChordDropdownOpen(false), 150)
                          }}
                          onChange={e => {
                            const nextQuery = e.currentTarget.value
                            setChordSearch(nextQuery)
                            setChordDropdownOpen(true)
                            setChordActiveIndex(0)
                            const firstMatch = searchChordLibrary(nextQuery, undefined, savedChords, 12)[0]
                            if (firstMatch) previewChord(firstMatch)
                          }}
                          onKeyDown={e => {
                            if (!chordMatches.length) return
                            if (e.key === 'ArrowDown') {
                              e.preventDefault()
                              const nextIdx = (chordActiveIndex + 1) % chordMatches.length
                              setChordActiveIndex(nextIdx)
                              previewChord(chordMatches[nextIdx])
                            } else if (e.key === 'ArrowUp') {
                              e.preventDefault()
                              const nextIdx = (chordActiveIndex - 1 + chordMatches.length) % chordMatches.length
                              setChordActiveIndex(nextIdx)
                              previewChord(chordMatches[nextIdx])
                            } else if (e.key === 'Enter') {
                              e.preventDefault()
                              const picked = chordMatches[chordActiveIndex] ?? chordMatches[0]
                              setActiveChord(picked)
                              setChordSearch(picked.name)
                              setChordDropdownOpen(false)
                              previewChord(picked)
                              insertChordOntoCarrier(picked)
                            } else if (e.key === 'Escape') {
                              setChordDropdownOpen(false)
                            }
                          }}
                          style={{ width: 175, cursor: 'text' }}
                        />

                        <button
                          type="button"
                          className="pr-tool pr-tool-snap"
                          disabled={!!busy}
                          onClick={() => {
                            previewChord(chosenChord)
                            insertChordOntoCarrier(chosenChord)
                          }}
                        >
                          <Plus size={14} aria-hidden="true" />
                          <span>Insert {chosenChord.name}</span>
                        </button>

                        {chordDropdownOpen && chordMatches.length > 0 && (
                          <div
                            role="listbox"
                            aria-label="Matching chords from library"
                            style={{
                              position: 'absolute',
                              left: 0,
                              top: 'calc(100% + 5px)',
                              minWidth: 280,
                              maxHeight: 230,
                              overflowY: 'auto',
                              zIndex: 40,
                              background: '#ffffff',
                              border: '1px solid #dfd6f2',
                              borderRadius: 10,
                              boxShadow: '0 12px 28px rgba(30, 22, 54, 0.14)',
                              padding: 4,
                            }}
                          >
                            {chordMatches.map((chord, idx) => {
                              const selected = idx === chordActiveIndex
                              return (
                                <button
                                  key={chord.id}
                                  type="button"
                                  role="option"
                                  aria-selected={selected}
                                  onMouseDown={e => {
                                    e.preventDefault()
                                    setActiveChord(chord)
                                    setChordSearch(chord.name)
                                    setChordDropdownOpen(false)
                                    previewChord(chord)
                                    insertChordOntoCarrier(chord)
                                  }}
                                  onMouseEnter={() => {
                                    setChordActiveIndex(idx)
                                    previewChord(chord)
                                  }}
                                  style={{
                                    width: '100%',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    gap: 10,
                                    padding: '7px 9px',
                                    border: 'none',
                                    borderRadius: 7,
                                    background: selected ? 'var(--pr-lavender)' : 'transparent',
                                    color: selected ? 'var(--pr-purple-dark)' : 'var(--pr-ink)',
                                    textAlign: 'left',
                                    cursor: 'pointer',
                                  }}
                                >
                                  <span style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                                    <strong style={{ fontSize: 12.5, fontWeight: 700 }}>{chord.name}</strong>
                                    <span style={{ fontSize: 10.5, color: 'var(--pr-muted)' }}>{chord.fullLabel}</span>
                                  </span>
                                  <span style={{ fontSize: 10.5, fontFamily: 'var(--pr-mono)', color: 'var(--pr-purple)' }}>
                                    {formatChordVoicingLabels(chord)}
                                  </span>
                                </button>
                              )
                            })}
                          </div>
                        )}
                      </div>

                      <span className="pr-divider" aria-hidden="true" />

                      <div className="pr-history" role="group" aria-label="Carrier edit history">
                        <button type="button" className="pr-icon" aria-label="Undo" title="Undo (Ctrl or ⌘ + Z)" disabled={!!busy || !canUndo} onClick={() => traverseHistory('undo')}><Undo2 size={17} /></button>
                        <button type="button" className="pr-icon" aria-label="Redo" title="Redo (Ctrl or ⌘ + Shift + Z)" disabled={!!busy || !canRedo} onClick={() => traverseHistory('redo')}><Redo2 size={17} /></button>
                      </div>

                      <button type="button" className="pr-preview-toggle" role="switch" aria-checked={previewEnabled} aria-label="Preview notes" onClick={() => setPreviewEnabled(!previewEnabled)}>
                        {previewEnabled ? <Volume2 size={16} aria-hidden="true" /> : <VolumeX size={16} aria-hidden="true" />}
                        <span>Preview</span><i aria-hidden="true" />
                      </button>
                    </div>

                    <VocoderRoll
                      notes={carrierNotes}
                      selectedIds={selectedCarrierIds}
                      rollTool={rollTool}
                      position={audio.position}
                      playing={audio.playing}
                      duration={duration}
                      zoom={zoom}
                      gridStep={gridStep}
                      gridDivision={gridDivision}
                      freeMove={freeMove}
                      session={session.revision}
                      isUpdating={!!busy}
                      updatingLabel={busy || 'Updating vocoder audio — please wait…'}
                      defaultToTalkbox={true}
                      onModeChange={nextMode => {
                        if (nextMode === 'vocal' || nextMode === 'vocoder') {
                          setMode(nextMode)
                        }
                      }}
                      onChangeNotes={(next, mergeKey) => commitCarrier(next, mergeKey)}
                      onSelectIds={setSelectedCarrierIds}
                      onDeleteSelected={ids => {
                        if (busy || !ids.length) return
                        const idSet = new Set(ids)
                        void runCarrierBusyUpdate('Updating vocoder audio — please wait…', () => {
                          commitCarrier(carrierNotes.filter(n => !idSet.has(n.id)))
                          setSelectedCarrierIds([])
                        })
                      }}
                      onSeek={pos => void seek(pos)}
                      onAuditionPitch={auditionCarrierPitch}
                    />
                  </>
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
                      <button type="button" className="pr-icon" aria-label="Zoom out" disabled={!!busy || zoom === 1} onClick={() => setZoom(value => zoomLevels[Math.max(0, zoomLevels.indexOf(value) - 1)])}><Minus size={14} /></button>
                      <button type="button" className="pr-zoom-level" title="Reset zoom" disabled={!!busy} onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
                      <button type="button" className="pr-icon" aria-label="Zoom in" disabled={!!busy || zoom === zoomLevels.at(-1)} onClick={() => setZoom(value => zoomLevels[Math.min(zoomLevels.length - 1, zoomLevels.indexOf(value) + 1)])}><Plus size={14} /></button>
                    </div>
                  </div>
                </div>
              </section>

              <aside className="pr-sidebar">
                {mode === 'vocoder' ? (
                  <section className="pr-inspector pr-panel" aria-labelledby="pr-vocoder-inspector-title">
                    <div className="pr-inspector-title">
                      <Layers size={17} aria-hidden="true" />
                      <h2 id="pr-vocoder-inspector-title">Carrier &amp; Chords</h2>
                    </div>
                    <div className="pr-inspector-body" style={{ display: 'grid', gap: 12 }}>
                      <p style={{ margin: 0, fontSize: 12.5, color: 'var(--pr-muted)', lineHeight: 1.5 }}>
                        Use <strong>Select</strong> to pick or drag notes, <strong>Draw Note</strong> to place notes, or <strong>Move Playhead</strong> to park the playhead anywhere, then insert chords or press Play.
                      </p>

                      {selectedCarrierNotes.length > 0 && (
                        <div style={{ padding: 10, borderRadius: 10, background: '#f8f6fc', border: '1px solid #ece6f6', display: 'grid', gap: 8 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--pr-ink)' }}>
                              Selected ({selectedCarrierNotes.length})
                            </span>
                            {primaryCarrier && (
                              <span style={{ fontSize: 11, fontFamily: 'var(--pr-mono)', color: 'var(--pr-purple)' }}>
                                {noteName(primaryCarrier.pitch)} · {(primaryCarrier.end - primaryCarrier.start).toFixed(2)}s
                              </span>
                            )}
                          </div>

                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                            <button
                              type="button"
                              className="pr-button"
                              disabled={!!busy}
                              style={{ height: 28, justifyContent: 'center', fontSize: 11.5 }}
                              onClick={() => shiftCarrierSelection(0, -gridStep, 0)}
                            >
                              ← Earlier
                            </button>
                            <button
                              type="button"
                              className="pr-button"
                              disabled={!!busy}
                              style={{ height: 28, justifyContent: 'center', fontSize: 11.5 }}
                              onClick={() => shiftCarrierSelection(0, gridStep, 0)}
                            >
                              Later →
                            </button>
                            <button
                              type="button"
                              className="pr-button"
                              disabled={!!busy}
                              style={{ height: 28, justifyContent: 'center', fontSize: 11.5 }}
                              onClick={() => shiftCarrierSelection(0, 0, -gridStep)}
                            >
                              Shorten
                            </button>
                            <button
                              type="button"
                              className="pr-button pr-tool-snap"
                              disabled={!!busy}
                              style={{ height: 28, justifyContent: 'center', fontSize: 11.5 }}
                              onClick={() => shiftCarrierSelection(0, 0, gridStep)}
                            >
                              Extend +
                            </button>
                            <button
                              type="button"
                              className="pr-button"
                              disabled={!!busy}
                              style={{ height: 28, justifyContent: 'center', fontSize: 11.5 }}
                              onClick={() => shiftCarrierSelection(-1, 0, 0)}
                            >
                              -1 Pitch
                            </button>
                            <button
                              type="button"
                              className="pr-button"
                              disabled={!!busy}
                              style={{ height: 28, justifyContent: 'center', fontSize: 11.5 }}
                              onClick={() => shiftCarrierSelection(1, 0, 0)}
                            >
                              +1 Pitch
                            </button>
                          </div>
                        </div>
                      )}

                      <div style={{ display: 'grid', gap: 6 }}>
                        <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--pr-ink)' }}>Quick Chord Blocks</span>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                          {quickChordBlocks.map(ch => {
                            const carrierChord = toCarrierChord(ch)
                            return (
                              <button
                                key={ch.id}
                                type="button"
                                className="pr-button"
                                disabled={!!busy}
                                style={{ height: 28, padding: '0 9px', fontSize: 11.5 }}
                                onMouseEnter={() => {
                                  previewChord(carrierChord)
                                }}
                                onClick={() => {
                                  setActiveChord(ch)
                                  previewChord(carrierChord)
                                  insertChordOntoCarrier(carrierChord)
                                }}
                              >
                                + {ch.name}
                              </button>
                            )
                          })}
                        </div>
                      </div>

                      {selectedCarrierIds.length > 0 && (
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
                          <span>Delete {selectedCarrierIds.length} carrier note{selectedCarrierIds.length === 1 ? '' : 's'}</span>
                        </button>
                      )}
                    </div>
                  </section>
                ) : (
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
                              <button type="button" className="pr-harmony-button" disabled={!!busy} onClick={() => addHarmony(primarySelected)}>
                                <CopyPlus size={17} />Add harmony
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
                )}

                <section className="pr-tip" aria-label="Tool tip">
                  <div className="pr-tip-icon"><MousePointer2 size={17} aria-hidden="true" /></div>
                  <div>
                    <h2>{mode === 'vocoder' ? 'Vocoder carrier tip' : tool === 'select' ? 'Try dragging or marquee-selecting' : tool === 'split' ? 'Split a note' : 'Build a harmony'}</h2>
                    <p>{mode === 'vocoder' ? 'Mute Vocal or Vocoder Synth in the 2-track mixer to audition individual layers, or insert a chord block at the playhead.' : toolTips[tool]}</p>
                  </div>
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

        {busy && (
          <div
            role="dialog"
            aria-modal="true"
            aria-live="polite"
            aria-label="Updating audio"
            className="pr-busy-backdrop"
            onPointerDown={e => {
              e.preventDefault()
              e.stopPropagation()
            }}
            onClick={e => {
              e.preventDefault()
              e.stopPropagation()
            }}
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 999,
              background: 'rgba(20, 17, 29, 0.52)',
              backdropFilter: 'blur(3px)',
              display: 'grid',
              placeItems: 'center',
              padding: 16,
              pointerEvents: 'auto',
              touchAction: 'none',
            }}
          >
            <div
              className="pr-busy-card"
              style={{
                width: '100%',
                maxWidth: 380,
                background: '#ffffff',
                borderRadius: 16,
                border: '1px solid rgba(104, 65, 207, 0.2)',
                boxShadow: '0 22px 54px rgba(20, 17, 29, 0.28)',
                padding: '22px 24px',
                textAlign: 'center',
                color: '#1b152a',
              }}
            >
              <div className="pr-busy-spinner" aria-hidden="true" />
              <div style={{ fontWeight: 800, fontSize: 16, color: '#542eb5', marginBottom: 6 }}>
                Updating…
              </div>
              <p style={{ margin: 0, fontSize: 13.5, color: '#4e465e', lineHeight: 1.5 }}>
                {busy}
              </p>
            </div>
          </div>
        )}

        {dropActive && <div className="pr-drop-overlay"><Upload size={25} aria-hidden="true" /> Drop an audio file, MIDI, or Pitchroom project</div>}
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
        </main>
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
          <DialogDescription>Import a solo vocal, open a saved project, or start fresh.</DialogDescription>
        </DialogHeader>
        <ol>
          <li><Upload size={17} aria-hidden="true" /><div><strong>Import a recording</strong><p>Use a single sung melody for the clearest note detection, or switch to Vocoder mode to shape vocals through synth chords.</p></div></li>
          <li><MousePointer2 size={17} aria-hidden="true" /><div><strong>Select and edit notes</strong><p>Click a note, press and drag across empty space to box-select multiple notes, or click Select all.</p></div></li>
          <li><Crosshair size={17} aria-hidden="true" /><div><strong>Set to note, Scale snap &amp; Vocoder</strong><p>Use Set to + tap any piano key twice to lock selected notes, snap to a scale, or draw/import MIDI carrier notes in Vocoder mode.</p></div></li>
        </ol>
        <DialogClose asChild><button type="button" className="pr-button pr-primary">Got it</button></DialogClose>
      </DialogContent>
    </Dialog>
  )
}
