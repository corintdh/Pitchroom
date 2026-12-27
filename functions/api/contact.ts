interface Env {
  RESEND_API_KEY: string
}

function escapeHtml(str: string) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function buildEmailShell(badge: string, heading: string, bodyHtml: string, footerNote: string) {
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
              <div style="display:inline-block;margin-top:8px;padding:4px 10px;border-radius:999px;background:rgba(255,255,255,0.16);color:#ffffff;font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;">${badge}</div>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              <h1 style="margin:0 0 14px;font-size:20px;line-height:1.3;color:#1b152a;">${heading}</h1>
              ${bodyHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:18px 28px;background:#faf8fd;border-top:1px solid #ece7f5;font-size:12px;color:#686077;line-height:1.5;">
              ${footerNote}<br/>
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
      name?: string
      email?: string
      topic?: string
      message?: string
      website?: string
    }

    if (body.website) {
      return new Response(JSON.stringify({ ok: true }), {
        headers: { 'Content-Type': 'application/json' },
      })
    }

    const name = (body.name || '').trim().slice(0, 100)
    const email = (body.email || '').trim().slice(0, 160)
    const topic = (body.topic || 'General Question').trim().slice(0, 80)
    const message = (body.message || '').trim().slice(0, 4000)

    if (!name || !email || !email.includes('@') || !message) {
      return new Response(JSON.stringify({ error: 'Please fill out your name, valid email, and message.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    const apiKey = (context.env.RESEND_API_KEY || '').trim()
    if (!apiKey) {
      return new Response(JSON.stringify({ error: 'Email service is not configured yet.' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    const safeName = escapeHtml(name)
    const safeEmail = escapeHtml(email)
    const safeTopic = escapeHtml(topic)
    const safeMessage = escapeHtml(message).replace(/\n/g, '<br/>')

    const replyUrl =
      'https://usepitchroom.com' +
      '/reply?to=' + encodeURIComponent(email) +
      '&name=' + encodeURIComponent(name) +
      '&subject=' + encodeURIComponent(`[Pitchroom ${topic}] ${name}`) +
      '&original=' + encodeURIComponent(message.slice(0, 600))

    const adminHtml = buildEmailShell(
      `New ${safeTopic}`,
      `Message from ${safeName}`,
      `
        <div style="background:#f8f6fc;border:1px solid #e6dff3;border-radius:12px;padding:14px 16px;margin-bottom:18px;font-size:13.5px;line-height:1.6;">
          <div><strong>From:</strong> ${safeName} (&lt;${safeEmail}&gt;)</div>
          <div><strong>Topic:</strong> ${safeTopic}</div>
        </div>
        <div style="font-size:14.5px;line-height:1.65;color:#2b233d;">${safeMessage}</div>
        <div style="margin-top:20px;">
          <a href="${replyUrl}" style="display:inline-block;background:#6841cf;color:#ffffff;padding:11px 18px;border-radius:10px;font-size:13.5px;font-weight:700;text-decoration:none;">
            Reply with Pitchroom Theme →
          </a>
        </div>
      `,
      'Tap the button above to reply from support@usepitchroom.com with Pitchroom branding.'
    )

    const resendEndpoint = ['https://', 'api.', 'resend.com', '/emails'].join('')

    const adminRes = await fetch(resendEndpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: 'Pitchroom Support <support@usepitchroom.com>',
        to: ['support@usepitchroom.com'],
        reply_to: email,
        subject: `[Pitchroom ${topic}] ${name}`,
        html: adminHtml,
      }),
    })

    if (!adminRes.ok) {
      const errText = await adminRes.text().catch(() => '')
      return new Response(JSON.stringify({ error: `Resend error (${adminRes.status}): ${errText}` }), {
        status: 502,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    const autoReplyHtml = buildEmailShell(
      'Message Received',
      `Thanks for reaching out, ${safeName}!`,
      `
        <p style="margin:0 0 14px;font-size:14.5px;line-height:1.65;color:#2b233d;">
          We've received your message about <strong>${safeTopic}</strong> and will get back to you soon.
        </p>
        <div style="background:#f8f6fc;border-left:3px solid #6841cf;border-radius:8px;padding:12px 14px;font-size:13px;line-height:1.6;color:#514866;">
          <div style="font-weight:700;color:#1b152a;margin-bottom:4px;">Your copy:</div>
          ${safeMessage}
        </div>
      `,
      'This is an automated confirmation from Pitchroom Support.'
    )

    await fetch(resendEndpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: 'Pitchroom Support <support@usepitchroom.com>',
        to: [email],
        subject: 'We got your message — Pitchroom Support',
        html: autoReplyHtml,
      }),
    })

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
