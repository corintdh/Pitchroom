interface Env {
  RESEND_API_KEY: string
  ADMIN_REPLY_SECRET: string
}

function escapeHtml(str: string) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function buildReplyEmail(recipientName: string, subject: string, replyHtml: string, originalQuote?: string) {
  const safeName = recipientName ? escapeHtml(recipientName) : 'there'
  const safeSubject = escapeHtml(subject)
  const quoteBlock = originalQuote
    ? `<div style="margin-top:20px;background:#f8f6fc;border-left:3px solid #cbbaf2;border-radius:8px;padding:12px 14px;font-size:12.5px;line-height:1.55;color:#665d7a;">
        <div style="font-weight:700;color:#3d3452;margin-bottom:4px;">In response to your message:</div>
        ${escapeHtml(originalQuote).replace(/\n/g, '<br/>')}
      </div>`
    : ''

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8" /></head>
<body style="margin:0;padding:0;background:#f4f1fa;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1b152a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border-radius:18px;border:1px solid #e4ddf2;overflow:hidden;box-shadow:0 12px 32px rgba(34,20,66,0.06);">
          <tr>
            <td style="background:linear-gradient(135deg,#764ce0 0%,#532cb5 100%);padding:24px 28px;">
              <div style="font-size:22px;font-weight:800;color:#ffffff;letter-spacing:-0.02em;">Pitchroom<span style="color:#d8c6ff;">.</span></div>
              <div style="display:inline-block;margin-top:8px;padding:4px 10px;border-radius:999px;background:rgba(255,255,255,0.16);color:#ffffff;font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;">Support Response</div>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              <h1 style="margin:0 0 14px;font-size:19px;line-height:1.35;color:#1b152a;">Hi ${safeName},</h1>
              <div style="font-size:14.5px;line-height:1.68;color:#2b233d;">${replyHtml}</div>
              ${quoteBlock}
              <p style="margin:22px 0 0;font-size:14px;color:#4a415e;">
                Best,<br/>
                <strong style="color:#1b152a;">Pitchroom Support</strong>
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:18px 28px;background:#faf8fd;border-top:1px solid #ece7f5;font-size:12px;color:#686077;line-height:1.5;">
              Re: ${safeSubject}<br/>
              <a href="https://usepitchroom.com" style="color:#6841cf;font-weight:600;text-decoration:none;">usepitchroom.com</a> · Browser Vocal Pitch &amp; Harmony Studio
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`
}

export const onRequestPost: PagesFunction<Env> = async (context) => {
  try {
    const raw = await context.request.text()
    const body = JSON.parse(raw || '{}') as {
      secret?: string
      to?: string
      name?: string
      subject?: string
      message?: string
      original?: string
    }

    const expectedSecret = (context.env.ADMIN_REPLY_SECRET || '').trim()
    if (!expectedSecret) {
      return new Response(JSON.stringify({ error: 'ADMIN_REPLY_SECRET is not set on this deployment yet.' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    if ((body.secret || '').trim() !== expectedSecret) {
      return new Response(JSON.stringify({ error: 'Invalid admin password.' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    const to = (body.to || '').trim()
    const name = (body.name || '').trim()
    const subject = (body.subject || 'Re: Pitchroom Support').trim()
    const message = (body.message || '').trim()
    const original = (body.original || '').trim()

    if (!to || !to.includes('@') || !message) {
      return new Response(JSON.stringify({ error: 'Recipient email and reply message are required.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    const apiKey = (context.env.RESEND_API_KEY || '').trim()
    if (!apiKey) {
      return new Response(JSON.stringify({ error: 'RESEND_API_KEY is missing.' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    const replyHtml = escapeHtml(message).replace(/\n/g, '<br/>')
    const html = buildReplyEmail(name, subject, replyHtml, original)
    const resendEndpoint = ['https://', 'api.', 'resend.com', '/emails'].join('')

    const res = await fetch(resendEndpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: 'Pitchroom Support <support@usepitchroom.com>',
        to: [to],
        reply_to: 'support@usepitchroom.com',
        subject: subject.startsWith('Re:') ? subject : `Re: ${subject}`,
        html,
      }),
    })

    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      return new Response(JSON.stringify({ error: `Resend error (${res.status}): ${errText}` }), {
        status: 502,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    return new Response(JSON.stringify({ ok: true }), {
      headers: { 'Content-Type': 'application/json' },
    })
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Unexpected server error.' }),
      {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      }
    )
  }
}
