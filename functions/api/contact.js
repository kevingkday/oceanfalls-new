import { ensureSchema } from "./_schema.js";
import {
  forwardGoHighLevel,
  isValidEmail,
  jsonResponse,
  sendInquiryEmail,
  spamRejected,
  trimField
} from "./_notify.js";

const ALLOWED_INTERESTS = new Set([
  "micronode-inquiry",
  "site-evaluation",
  "insurance-placement",
  "captive-access",
  "listing-update"
]);

export async function onRequestPost(context) {
  try {
    let body;
    try {
      body = await context.request.json();
    } catch (e) {
      return jsonResponse({
        success: false,
        message: "Invalid JSON payload."
      }, 400);
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return jsonResponse({
        success: false,
        message: "Invalid submission payload."
      }, 400);
    }

    const spamError = spamRejected(body);
    if (spamError) {
      return jsonResponse({ success: false, message: spamError }, 400);
    }

    const inquiry = {
      name: trimField(body.name, 200),
      email: trimField(body.email, 320).toLowerCase(),
      phone: trimField(body.phone, 50),
      company: trimField(body.company, 200),
      interest: trimField(body.interest, 80),
      message: trimField(body.message, 5000)
    };

    if (inquiry.name.length < 2) {
      return jsonResponse({ success: false, message: "Please enter your full name." }, 400);
    }
    if (!isValidEmail(inquiry.email)) {
      return jsonResponse({ success: false, message: "Please enter a valid email address." }, 400);
    }
    if (inquiry.company.length < 2) {
      return jsonResponse({ success: false, message: "Please enter your company name." }, 400);
    }
    if (!ALLOWED_INTERESTS.has(inquiry.interest)) {
      return jsonResponse({ success: false, message: "Please select an interest area." }, 400);
    }
    if (inquiry.message.length < 5) {
      return jsonResponse({ success: false, message: "Please include a short message." }, 400);
    }

    const db = context.env && context.env.DB;
    if (!db) {
      return jsonResponse({
        success: false,
        message: "Unable to save your inquiry. Please email kevin@oceanfalls.com directly."
      }, 500);
    }

    await ensureSchema(db);

    const createdAt = new Date().toISOString();
    let inquiryId = null;
    try {
      const insert = await db.prepare(`
        INSERT INTO contact_inquiries (
          name, email, phone, company, interest, message, source, email_status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        inquiry.name,
        inquiry.email,
        inquiry.phone,
        inquiry.company,
        inquiry.interest,
        inquiry.message,
        "oceanfalls-website-contact",
        "pending",
        createdAt
      ).run();
      inquiryId = insert && insert.meta ? insert.meta.last_row_id : null;
    } catch (dbErr) {
      console.error("Failed to persist contact inquiry:", dbErr);
      return jsonResponse({
        success: false,
        message: "Unable to save your inquiry. Please email kevin@oceanfalls.com directly."
      }, 500);
    }

    try {
      await sendInquiryEmail(context.env, {
        subject: `[Ocean Falls Contact] ${inquiry.interest} — ${inquiry.company}`,
        replyTo: inquiry.email,
        fields: {
          form: "Website contact form",
          inquiry_id: inquiryId,
          name: inquiry.name,
          email: inquiry.email,
          phone: inquiry.phone,
          company: inquiry.company,
          interest: inquiry.interest,
          message: inquiry.message,
          submitted_at: createdAt
        }
      });
    } catch (emailErr) {
      console.error("Contact inquiry email failed:", emailErr && emailErr.code, emailErr);
      try {
        await db.prepare(`
          UPDATE contact_inquiries SET email_status = ? WHERE id = ?
        `).bind("failed", inquiryId).run();
      } catch (statusErr) {
        console.error("Could not update contact inquiry email status:", statusErr);
      }
      return jsonResponse({
        success: false,
        saved: true,
        message: "Your inquiry was saved, but we could not deliver the notification. Please email kevin@oceanfalls.com directly."
      }, 502);
    }

    try {
      await db.prepare(`
        UPDATE contact_inquiries SET email_status = ? WHERE id = ?
      `).bind("sent", inquiryId).run();
    } catch (statusErr) {
      console.error("Could not update contact inquiry email status:", statusErr);
    }

    await forwardGoHighLevel(context.env, {
      name: inquiry.name,
      email: inquiry.email,
      phone: inquiry.phone,
      company: inquiry.company,
      interest: inquiry.interest,
      message: inquiry.message,
      source: "oceanfalls-website-contact",
      submitted_at: createdAt
    }, context.waitUntil);

    return jsonResponse({
      success: true,
      message: "Inquiry received successfully."
    });
  } catch (err) {
    console.error("Contact API error:", err);
    return jsonResponse({
      success: false,
      message: "Error processing request. Please email kevin@oceanfalls.com directly."
    }, 500);
  }
}
