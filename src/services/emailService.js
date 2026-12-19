// The emails CineReserve sends: what they say and who they go to.
// Templates take PLAIN TEXT and escape it when building the HTML, so a user whose name
// is "<script>" can't inject markup into an email.

const config = require('../config/environment');
const { sendMail } = require('./mailer');

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => {
    const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return map[char];
  });
}

function renderEmail({ heading, paragraphs, buttonText, link, footer }) {
  const text = [
    heading,
    '',
    ...paragraphs,
    '',
    ...(link ? [`${buttonText}: ${link}`, ''] : []),
    footer,
  ].join('\n');

  const paragraphHtml = paragraphs
    .map((p) => `<p style="margin:0 0 16px;line-height:1.5;">${escapeHtml(p)}</p>`)
    .join('');

  const buttonHtml = link
    ? `<p style="margin:24px 0;">
         <a href="${escapeHtml(link)}"
            style="background:#e11d48;color:#ffffff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:600;display:inline-block;">
           ${escapeHtml(buttonText)}
         </a>
       </p>
       <p style="margin:0 0 16px;color:#6b7280;font-size:13px;">Or paste this link into your browser:<br>${escapeHtml(link)}</p>`
    : '';

  const html = `<!DOCTYPE html>
<html>
  <body style="margin:0;padding:24px;background:#f4f4f5;font-family:Arial,Helvetica,sans-serif;color:#18181b;">
    <div style="max-width:520px;margin:0 auto;background:#ffffff;padding:32px;border-radius:12px;">
      <h2 style="margin:0 0 24px;color:#e11d48;">${escapeHtml(heading)}</h2>
      ${paragraphHtml}
      ${buttonHtml}
      <p style="margin:24px 0 0;color:#6b7280;font-size:13px;">${escapeHtml(footer)}</p>
    </div>
  </body>
</html>`;

  return { text, html };
}

function link(path, token) {
  const base = `${config.appBaseUrl}${path}`;
  return token ? `${base}?token=${encodeURIComponent(token)}` : base;
}

async function sendVerificationEmail(user, rawToken) {
  const { text, html } = renderEmail({
    heading: 'Verify your email',
    paragraphs: [
      `Hi ${user.name},`,
      'Welcome to CineReserve! Please confirm your email address to start booking tickets.',
      'This link works for 24 hours and can be used once.',
    ],
    buttonText: 'Verify email',
    link: link('/verify-email', rawToken),
    footer: "If you didn't create this account, you can ignore this email.",
  });

  return sendMail({ to: user.email, subject: 'Verify your CineReserve email', text, html });
}

async function sendPasswordResetEmail(user, rawToken) {
  const { text, html } = renderEmail({
    heading: 'Reset your password',
    paragraphs: [
      `Hi ${user.name},`,
      'We received a request to reset your CineReserve password.',
      'This link works for 1 hour and can be used once.',
    ],
    buttonText: 'Reset password',
    link: link('/reset-password', rawToken),
    footer: "If you didn't request this, ignore this email. Your password will not change.",
  });

  return sendMail({ to: user.email, subject: 'Reset your CineReserve password', text, html });
}

// A security notification: if an attacker changes the password, the real owner finds out.
async function sendPasswordChangedEmail(user) {
  const { text, html } = renderEmail({
    heading: 'Your password was changed',
    paragraphs: [
      `Hi ${user.name},`,
      'The password for your CineReserve account was just changed, and all other devices were signed out.',
      "If this was you, no action is needed. If it wasn't, reset your password right away.",
    ],
    buttonText: 'Reset password',
    link: link('/forgot-password'),
    footer: 'This is an automated security message.',
  });

  return sendMail({ to: user.email, subject: 'Your CineReserve password was changed', text, html });
}

module.exports = { sendVerificationEmail, sendPasswordResetEmail, sendPasswordChangedEmail };