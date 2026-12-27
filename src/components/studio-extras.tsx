'use client'

import { useEffect, useState } from 'react'
import { Clock, Sparkles, Trash2 } from 'lucide-react'
import {
  deleteRecentProject, hasSeenTutorial, listRecentProjects, markTutorialSeen,
  type SavedBrowserProject,
} from '@/lib/pitchroom/storage'

const tutorialSteps = [
  {
    title: '1. Import or Start a Vocal Track',
    body: 'Drop any WAV, MP3, M4A, or Ogg vocal recording into Pitchroom—or click Import audio. Pitchroom automatically detects every sung note, tempo (BPM), and time signature right in your browser.',
  },
  {
    title: '2. Drag Notes, Box-Select, or Set Pitch',
    body: 'Drag notes up or down to correct pitch, drag across empty space to select multiple notes at once (or press Ctrl+A), or click Set to and tap any piano key twice to lock selected notes to that exact note.',
  },
  {
    title: '3. Sculpt Glides, Snap Scales & Add Harmonies',
    body: 'Use the right-hand inspector to adjust Tune amount (cents) and Slide speed (portamento ms), pick a Key & Tonality to snap melodies into scale, or switch to Split (S) and Harmony tools.',
  },
  {
    title: '4. Auto-Saved Locally & Studio WAV Export',
    body: 'Your work is automatically saved in your browser under Recent projects—even if you close the tab—with zero account needed. When you are ready, download a .pitchroom project file or export a lossless WAV.',
  },
]

export function TutorialModal({
  open,
  onClose,
}: {
  open: boolean
  onClose: () => void
}) {
  const [step, setStep] = useState(0)

  useEffect(() => {
    if (open) setStep(0)
  }, [open])

  if (!open) return null

  function finish() {
    markTutorialSeen()
    onClose()
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Pitchroom Interactive Tutorial"
      onClick={finish}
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
          maxWidth: 480,
          background: '#ffffff',
          borderRadius: 18,
          border: '1px solid rgba(34, 29, 46, 0.12)',
          boxShadow: '0 24px 60px rgba(20, 17, 29, 0.24)',
          overflow: 'hidden',
          color: '#1b152a',
        }}
      >
        <div style={{ background: 'linear-gradient(135deg,#764ce0 0%,#532cb5 100%)', padding: '20px 24px', color: '#fff', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.07em', textTransform: 'uppercase', opacity: 0.85 }}>
              Welcome Tutorial · Step {step + 1} of {tutorialSteps.length}
            </div>
            <h2 style={{ margin: '4px 0 0', fontSize: 18, fontWeight: 800 }}>
              {tutorialSteps[step].title}
            </h2>
          </div>
          <button
            type="button"
            onClick={finish}
            aria-label="Close tutorial"
            style={{ background: 'rgba(255,255,255,0.18)', border: 'none', borderRadius: 8, width: 30, height: 30, color: '#fff', fontWeight: 700, cursor: 'pointer' }}
          >
            ✕
          </button>
        </div>

        <div style={{ padding: '22px 24px' }}>
          <p style={{ margin: '0 0 20px', fontSize: 14.5, lineHeight: 1.65, color: '#3b334d' }}>
            {tutorialSteps[step].body}
          </p>

          <div style={{ display: 'flex', gap: 6, marginBottom: 20 }}>
            {tutorialSteps.map((_, idx) => (
              <div
                key={idx}
                style={{
                  flex: 1,
                  height: 5,
                  borderRadius: 999,
                  background: idx <= step ? '#6841cf' : '#e6dff3',
                  transition: 'background 150ms',
                }}
              />
            ))}
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
            <button type="button" className="pr-button" onClick={finish}>
              Skip
            </button>
            <div style={{ display: 'flex', gap: 8 }}>
              {step > 0 && (
                <button type="button" className="pr-button" onClick={() => setStep(s => s - 1)}>
                  Back
                </button>
              )}
              {step < tutorialSteps.length - 1 ? (
                <button type="button" className="pr-button pr-primary" onClick={() => setStep(s => s + 1)}>
                  Next
                </button>
              ) : (
                <button type="button" className="pr-button pr-primary" onClick={finish}>
                  Start Editing
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

export function RecentProjectsSection({
  refreshSignal,
  onResume,
}: {
  refreshSignal: number
  onResume: (project: SavedBrowserProject) => void
}) {
  const [items, setItems] = useState<SavedBrowserProject[]>([])

  useEffect(() => {
    void listRecentProjects().then(setItems)
  }, [refreshSignal])

  if (!items.length) return null

  async function handleDelete(id: string) {
    await deleteRecentProject(id)
    setItems(await listRecentProjects())
  }

  return (
    <section className="pr-about-section" aria-label="Recent projects">
      <div className="pr-about-header" style={{ marginBottom: 18 }}>
        <span className="pr-about-eyebrow">SAVED ON THIS DEVICE</span>
        <h2 style={{ fontSize: 24 }}>Recent projects</h2>
        <p>Automatically saved in your browser—no account required.</p>
      </div>
      <div className="pr-about-grid">
        {items.map(item => (
          <article key={item.id} className="pr-about-card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 14 }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
                <strong style={{ fontSize: 15.5, color: '#1b152a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.name}</strong>
                <button
                  type="button"
                  onClick={() => void handleDelete(item.id)}
                  title="Delete saved project"
                  aria-label={`Delete ${item.name}`}
                  style={{ background: 'none', border: 'none', color: '#8a809c', cursor: 'pointer', padding: 4 }}
                >
                  <Trash2 size={15} />
                </button>
              </div>
              <div style={{ fontSize: 12, color: '#6b627d', display: 'flex', alignItems: 'center', gap: 6 }}>
                <Clock size={13} />
                <span>{item.noteCount} notes · {new Date(item.updatedAt).toLocaleDateString()}</span>
              </div>
            </div>
            <button
              type="button"
              className="pr-button pr-primary"
              onClick={() => onResume(item)}
              style={{ width: '100%', justifyContent: 'center' }}
            >
              Resume project
            </button>
          </article>
        ))}
      </div>
    </section>
  )
}

export function TutorialButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="pr-button pr-guide-button" onClick={onClick}>
      <Sparkles size={16} aria-hidden="true" /><span>Tutorial</span>
    </button>
  )
}

export { hasSeenTutorial }
