// The only file that knows HOW emails are delivered (SMTP via Nodemailer).
//
//  - SMTP_HOST set   -> use that real SMTP server (production).
//  - SMTP_HOST empty -> development: create a free throwaway inbox on Ethereal
//                       (ethereal.email). Nothing is delivered to a real person;
//                       instead we print a preview URL you can open in the browser.
//                       This needs an internet connection.

const nodemailer = require('nodemailer');
const config = require('../config/environment');

let transporterPromise = null;

async function createTransporter() {
  if (config.mail.host) {
    return nodemailer.createTransport({
      host: config.mail.host,
      port: config.mail.port,
      secure: config.mail.port === 465, // 465 = implicit TLS; 587 uses STARTTLS
      auth: config.mail.user ? { user: config.mail.user, pass: config.mail.pass } : undefined,
    });
  }

  const account = await nodemailer.createTestAccount();
  console.log(`📧 Using Ethereal test inbox: ${account.user}`);

  return nodemailer.createTransport({
    host: account.smtp.host,
    port: account.smtp.port,
    secure: account.smtp.secure,
    auth: { user: account.user, pass: account.pass },
  });
}

// Created lazily and reused. If creation fails we forget it so the next send retries.
function getTransporter() {
  if (!transporterPromise) {
    transporterPromise = createTransporter().catch((err) => {
      transporterPromise = null;
      throw err;
    });
  }
  return transporterPromise;
}

async function sendMail({ to, subject, text, html }) {
  const transporter = await getTransporter();
  const info = await transporter.sendMail({ from: config.mail.from, to, subject, text, html });

  // Only Ethereal messages have a preview URL.
  const previewUrl = nodemailer.getTestMessageUrl(info);
  if (previewUrl) {
    console.log(`📧 Email preview (${subject}): ${previewUrl}`);
  }
  return info;
}

module.exports = { sendMail };