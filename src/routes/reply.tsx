import { useEffect, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { AudioLines, Send } from 'lucide-react'

export const Route = createFileRoute('/reply')({
  component: ReplyPage,
})

function ReplyPage() {
  const [secret, setSecret] = useState('')
  const [to, setTo] = useState('')
  const [name, setName] = useState('')
  const [subject, setSubject] = useState('')
  const [original, setOriginal] = useState('')
  const [message, setMessage] = useState('')
  const [sending, setSending] = useState(false)
  const [status, setStatus] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get('to')) setTo(params.get('to') || '')
    if (params.get('name')) setName(params.get('name') || '')
    if (params.get('subject')) setSubject(params.get('subject') || '')
    if (params.get('original')) setOriginal(params.get('original') || '')
  }, [])

  async function handleSend(e: React.FormEvent) {
    e.preventDefault()
    if (sending) return
    setSending(true)
    setStatus(null)
    try {
      const res = await fetch('/api/reply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ secret, to, name, subject, message, original }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setStatus({ type: 'err', text: data.error || 'Failed to send reply.' })
      } else {
        setStatus({ type: 'ok', text: `Branded Pitchroom reply sent to ${to} from support@usepitchroom.com!` })
        setMessage('')
      }
    } catch {
      setStatus({ type: 'err', text: 'Network error. Please try again.' })
    } finally {
      setSending(false)
    }
  }

  const inputStyle: React.CSSProperties = {
    width: '100%',
    minWidth: 0,
    boxSizing: 'border-box',
    height: 40,
    padding: '0 12px',
    borderRadius: 10,
    border: '1px solid #d9d1ea',
    fontSize: 16,
  }

  return (
    <div style={{ minHeight: '100vh', background: '#f5f2fa', padding: '20px 14px', boxSizing: 'border-box', fontFamily: 'system-ui, sans-serif', color: '#1b152a' }}>
      <div style={{ width: '100%', maxWidth: 540, margin: '0 auto', background: '#fff', borderRadius: 18, border: '1px solid #e4ddf2', boxShadow: '0 16px 40px rgba(34,20,66,0.08)', overflow: 'hidden', boxSizing: 'border-box' }}>
        <div style={{ background: 'linear-gradient(135deg,#764ce0 0%,#532cb5 100%)', padding: '20px 20px', color: '#fff', display: 'flex', alignItems: 'center', gap: 10 }}>
          <AudioLines size={22} style={{ flexShrink: 0 }} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 800, fontSize: 18 }}>Pitchroom<span style={{ color: '#d8c6ff' }}>.</span> Support Reply</div>
            <div style={{ fontSize: 12, opacity: 0.85 }}>Sends branded HTML email from support@usepitchroom.com</div>
          </div>
        </div>

        <form onSubmit={handleSend} style={{ padding: '20px', display: 'grid', gap: 13, boxSizing: 'border-box' }}>
          <div style={{ display: 'grid', gap: 4 }}>
            <label style={{ fontSize: 12.5, fontWeight: 600 }}>Admin Reply Password</label>
            <input type="password" required value={secret} onChange={e => setSecret(e.target.value)} placeholder="Your ADMIN_REPLY_SECRET" style={inputStyle} />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
            <div style={{ display: 'grid', gap: 4, minWidth: 0 }}>
              <label style={{ fontSize: 12.5, fontWeight: 600 }}>Recipient Email</label>
              <input type="email" required value={to} onChange={e => setTo(e.target.value)} placeholder="user@example.com" style={inputStyle} />
            </div>
            <div style={{ display: 'grid', gap: 4, minWidth: 0 }}>
              <label style={{ fontSize: 12.5, fontWeight: 600 }}>Recipient Name</label>
              <input type="text" value={name} onChange={e => setName(e.target.value)} placeholder="Alex" style={inputStyle} />
            </div>
          </div>

          <div style={{ display: 'grid', gap: 4 }}>
            <label style={{ fontSize: 12.5, fontWeight: 600 }}>Subject</label>
            <input type="text" required value={subject} onChange={e => setSubject(e.target.value)} placeholder="Re: Pitchroom Question" style={inputStyle} />
          </div>

          <div style={{ display: 'grid', gap: 4 }}>
            <label style={{ fontSize: 12.5, fontWeight: 600 }}>Your Branded Reply</label>
            <textarea required rows={5} value={message} onChange={e => setMessage(e.target.value)} placeholder="Write your response here..." style={{ width: '100%', minWidth: 0, boxSizing: 'border-box', padding: '10px 12px', borderRadius: 10, border: '1px solid #d9d1ea', fontSize: 16, fontFamily: 'inherit', resize: 'vertical' }} />
          </div>

          {status && (
            <div style={{ padding: '10px 12px', borderRadius: 10, fontSize: 13, background: status.type === 'ok' ? '#eefaf5' : '#fef2f2', color: status.type === 'ok' ? '#166534' : '#991b1b', border: `1px solid ${status.type === 'ok' ? '#bbf7d0' : '#fecaca'}` }}>
              {status.text}
            </div>
          )}

          <button type="submit" disabled={sending} style={{ width: '100%', height: 44, borderRadius: 10, border: 'none', background: '#6841cf', color: '#fff', fontWeight: 700, fontSize: 15, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
            <Send size={16} />
            <span>{sending ? 'Sending...' : 'Send Pitchroom Reply'}</span>
          </button>
        </form>
      </div>
    </div>
  )
}
