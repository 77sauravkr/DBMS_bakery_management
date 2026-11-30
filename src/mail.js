// Sends through Resend's HTTP API. APP_URL is fixed so a forged Host header cannot change the link.
const configured = () => Boolean(process.env.RESEND_API_KEY && process.env.MAIL_FROM && process.env.APP_URL);

async function sendResetLink(to, token) {
  const link = `${process.env.APP_URL.replace(/\/$/, "")}/reset?token=${token}`;
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.MAIL_FROM,
      to,
      subject: "Reset your password - Happy Belly Bakes",
      text: `Set a new password using this link. It works once, for 30 minutes.\n\n${link}\n\nIf you did not ask for this, ignore this email.`,
    }),
  });
  if (!response.ok) throw new Error(`Mail service returned ${response.status}`);
}

module.exports = { configured, sendResetLink };
