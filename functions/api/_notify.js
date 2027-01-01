const RECIPIENT_EMAIL = "kevin@oceanfalls.com";
const SENDER = {
  name: "Ocean Falls Technology",
  email: "noreply@oceanfalls.com"
};

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function isValidEmail(value) {
  return typeof value === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

export function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

export function trimField(value, maxLen = 2000) {
  if (value == null) return "";
  return String(value).trim().slice(0, maxLen);
}

export function spamRejected(body) {
  if (body && typeof body.hp_website === "string" && body.hp_website.trim().length > 0) {
    return "Submission rejected.";
  }
  if (body && typeof body.form_elapsed_ms === "number" && body.form_elapsed_ms < 1500) {
    return "Submission too fast. Please try again.";
  }
  return null;
}

function formatLabel(key) {
  return String(key)
    .replace(/^_+/, "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export async function sendInquiryEmail(env, { subject, fields, replyTo }) {
  if (!env || !env.EMAIL || typeof env.EMAIL.send !== "function") {
    const err = new Error("Email service binding is not configured.");
    err.code = "EMAIL_BINDING_MISSING";
    throw err;
  }

  const entries = Object.entries(fields || {})
    .filter(([, val]) => val !== undefined && val !== null && String(val).trim() !== "")
    .map(([key, val]) => [formatLabel(key), String(val).trim()]);

  const submittedAt = new Date().toISOString();
  const textLines = [
    subject,
    "=".repeat(Math.min(subject.length, 60)),
    "",
    ...entries.map(([label, val]) => `${label}: ${val}`),
    "",
    `Submitted at: ${submittedAt}`
  ];

  const htmlRows = entries.map(([label, val]) => `
        <tr>
            <td style="padding:10px 14px;border-bottom:1px solid #e2e8f0;font-weight:600;color:#0c1d2a;width:34%;vertical-align:top;">${escapeHtml(label)}</td>
            <td style="padding:10px 14px;border-bottom:1px solid #e2e8f0;color:#334155;white-space:pre-wrap;vertical-align:top;">${escapeHtml(val)}</td>
        </tr>`).join("");

  const htmlBody = `<!DOCTYPE html>
<html>
<body style="margin:0;padding:24px;background:#f7f9ff;font-family:Inter,Arial,sans-serif;color:#0c1d2a;">
    <div style="max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
        <div style="background:#283439;color:#ffffff;padding:20px 24px;">
            <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.1em;color:#d6e3ff;font-weight:700;margin-bottom:4px;">Ocean Falls Website</div>
            <div style="font-size:18px;font-weight:700;">${escapeHtml(subject)}</div>
        </div>
        <table style="width:100%;border-collapse:collapse;font-size:14px;">
            ${htmlRows}
        </table>
        <div style="padding:14px 24px;background:#f8fafc;font-size:12px;color:#64748b;">
            Sent via oceanfalls.com Cloudflare Email Service &bull; ${escapeHtml(submittedAt)}
        </div>
    </div>
</body>
</html>`;

  const emailMessage = {
    from: SENDER,
    to: RECIPIENT_EMAIL,
    subject: String(subject).slice(0, 180),
    text: textLines.join("\n"),
    html: htmlBody
  };

  if (isValidEmail(replyTo)) {
    emailMessage.replyTo = replyTo.trim();
  }

  const result = await env.EMAIL.send(emailMessage);
  return result;
}

export async function forwardGoHighLevel(env, payload, waitUntil) {
  const ghlUrl = env && typeof env.GOHIGHLEVEL_WEBHOOK_URL === "string"
    ? env.GOHIGHLEVEL_WEBHOOK_URL.trim()
    : "";
  if (!ghlUrl) return { forwarded: false };

  const postPromise = fetch(ghlUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  }).then((res) => {
    if (!res.ok) {
      console.error("GoHighLevel webhook returned error status:", res.status);
    }
  }).catch((err) => {
    console.error("Failed to send webhook to GoHighLevel:", err);
  });

  if (typeof waitUntil === "function") {
    waitUntil(postPromise);
  } else {
    await postPromise;
  }

  return { forwarded: true };
}

export { RECIPIENT_EMAIL, SENDER };
