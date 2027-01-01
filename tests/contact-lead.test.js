import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker from "../index.js";
import { onRequestPost as contactPost } from "../functions/api/contact.js";
import { onRequestPost as leadPost } from "../functions/api/lead.js";

function createMockDb(options = {}) {
  const state = {
    inquiries: [],
    contactsUpdated: 0,
    siteExists: options.siteExists !== false,
    failInsert: Boolean(options.failInsert),
    failContactUpdate: Boolean(options.failContactUpdate)
  };

  return {
    state,
    prepare(sql) {
      const statement = {
        sql,
        args: [],
        bind(...args) {
          this.args = args;
          return this;
        },
        async first() {
          if (sql.includes("FROM sites WHERE id")) {
            return state.siteExists
              ? { id: this.args[0], name: "Test Site", assessment_track: "industrial" }
              : null;
          }
          if (sql.includes("FROM sites s")) {
            return {
              site_name: "Test Site",
              city: "Ocean Falls",
              province_state: "BC",
              assessment_track: "industrial",
              classification: "Promising",
              calculated_score: 70,
              confidence_level: "Medium",
              key_strengths: "[]",
              verification_issues: "[]",
              potential_constraints: "[]",
              recommended_steps: "[]",
              raw_submission_json: "{}"
            };
          }
          if (sql.includes("COUNT(*)")) return { cnt: 100 };
          if (sql.includes("assessment_track")) return { assessment_track: "industrial" };
          if (sql.includes("FROM sites") || sql.includes("FROM datacentres")) return { id: 1 };
          return { id: 1 };
        },
        async run() {
          if (sql.includes("INSERT INTO contact_inquiries")) {
            if (state.failInsert) throw new Error("insert failed");
            const row = {
              id: state.inquiries.length + 1,
              name: this.args[0],
              email: this.args[1],
              phone: this.args[2],
              company: this.args[3],
              interest: this.args[4],
              message: this.args[5],
              source: this.args[6],
              email_status: this.args[7],
              created_at: this.args[8]
            };
            state.inquiries.push(row);
            return { success: true, meta: { last_row_id: row.id, changes: 1 } };
          }
          if (sql.includes("UPDATE contact_inquiries SET email_status")) {
            const row = state.inquiries.find((item) => item.id === this.args[1]);
            if (row) row.email_status = this.args[0];
            return { success: true, meta: { changes: row ? 1 : 0 } };
          }
          if (sql.includes("UPDATE contacts")) {
            if (state.failContactUpdate) {
              return { success: true, meta: { changes: 0 } };
            }
            state.contactsUpdated += 1;
            return { success: true, meta: { changes: 1 } };
          }
          return { success: true, meta: { changes: 1, last_row_id: 1 } };
        }
      };
      return statement;
    }
  };
}

function createEmailBinding({ fail = false } = {}) {
  const sent = [];
  return {
    sent,
    async send(message) {
      if (fail) {
        const err = new Error("send failed");
        err.code = "E_DELIVERY_FAILED";
        throw err;
      }
      sent.push(message);
      return { messageId: "test-message-id" };
    }
  };
}

function jsonRequest(url, body) {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
}

const validContact = {
  name: "Ada Lovelace",
  email: "ada@example.com",
  phone: "604-555-0100",
  company: "Analytical Engines",
  interest: "micronode-inquiry",
  message: "We want a private MicroNode pilot.",
  form_elapsed_ms: 4000
};

const validLead = {
  site_id: 12,
  assessment_track: "industrial",
  name: "Ada Lovelace",
  company: "Analytical Engines",
  email: "ada@example.com",
  phone: "604-555-0100",
  relationship_to_property: "I own the property",
  preferred_contact_method: "Email",
  comments: "Please review transformer capacity.",
  form_elapsed_ms: 4000
};

describe("POST /api/contact", () => {
  let db;
  let email;

  beforeEach(() => {
    db = createMockDb();
    email = createEmailBinding();
  });

  it("rejects invalid payloads", async () => {
    const res = await contactPost({
      request: jsonRequest("https://oceanfalls.com/api/contact", { name: "A" }),
      env: { DB: db, EMAIL: email }
    });
    const data = await res.json();
    assert.equal(res.status, 400);
    assert.equal(data.success, false);
    assert.equal(email.sent.length, 0);
  });

  it("rejects honeypot submissions", async () => {
    const res = await contactPost({
      request: jsonRequest("https://oceanfalls.com/api/contact", {
        ...validContact,
        hp_website: "https://spam.example"
      }),
      env: { DB: db, EMAIL: email }
    });
    assert.equal(res.status, 400);
    assert.equal(db.state.inquiries.length, 0);
  });

  it("saves the inquiry and emails kevin with reply-to", async () => {
    const res = await contactPost({
      request: jsonRequest("https://oceanfalls.com/api/contact", validContact),
      env: { DB: db, EMAIL: email, GOHIGHLEVEL_WEBHOOK_URL: "" }
    });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.success, true);
    assert.equal(db.state.inquiries.length, 1);
    assert.equal(db.state.inquiries[0].email_status, "sent");
    assert.equal(email.sent.length, 1);
    assert.equal(email.sent[0].to, "kevin@oceanfalls.com");
    assert.equal(email.sent[0].replyTo, "ada@example.com");
    assert.match(email.sent[0].subject, /Ocean Falls Contact/);
    assert.match(email.sent[0].text, /Ada Lovelace/);
    assert.match(email.sent[0].text, /Analytical Engines/);
    assert.match(email.sent[0].text, /private MicroNode pilot/);
  });

  it("returns 502 and keeps the saved inquiry when email fails", async () => {
    const failingEmail = createEmailBinding({ fail: true });
    const res = await contactPost({
      request: jsonRequest("https://oceanfalls.com/api/contact", validContact),
      env: { DB: db, EMAIL: failingEmail }
    });
    const data = await res.json();
    assert.equal(res.status, 502);
    assert.equal(data.success, false);
    assert.equal(data.saved, true);
    assert.equal(db.state.inquiries.length, 1);
    assert.equal(db.state.inquiries[0].email_status, "failed");
  });

  it("returns 502 when the email binding is missing", async () => {
    const res = await contactPost({
      request: jsonRequest("https://oceanfalls.com/api/contact", validContact),
      env: { DB: db }
    });
    const data = await res.json();
    assert.equal(res.status, 502);
    assert.equal(data.success, false);
    assert.equal(db.state.inquiries.length, 1);
  });

  it("returns 500 when the inquiry cannot be saved", async () => {
    db = createMockDb({ failInsert: true });
    const res = await contactPost({
      request: jsonRequest("https://oceanfalls.com/api/contact", validContact),
      env: { DB: db, EMAIL: email }
    });
    const data = await res.json();
    assert.equal(res.status, 500);
    assert.equal(data.success, false);
    assert.equal(email.sent.length, 0);
  });

  it("still succeeds when the optional GoHighLevel webhook fails", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      throw new Error("ghl down");
    };
    try {
      const res = await contactPost({
        request: jsonRequest("https://oceanfalls.com/api/contact", validContact),
        env: {
          DB: db,
          EMAIL: email,
          GOHIGHLEVEL_WEBHOOK_URL: "https://example.invalid/ghl"
        }
      });
      const data = await res.json();
      assert.equal(res.status, 200);
      assert.equal(data.success, true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe("POST /api/lead", () => {
  let db;
  let email;

  beforeEach(() => {
    db = createMockDb();
    email = createEmailBinding();
  });

  it("rejects a missing or unsaved site id", async () => {
    const res = await leadPost({
      request: jsonRequest("https://oceanfalls.com/api/lead", { ...validLead, site_id: 0 }),
      env: { DB: db, EMAIL: email }
    });
    const data = await res.json();
    assert.equal(res.status, 400);
    assert.equal(data.success, false);
    assert.equal(email.sent.length, 0);
  });

  it("saves the lead and emails kevin with reply-to", async () => {
    const res = await leadPost({
      request: jsonRequest("https://oceanfalls.com/api/lead", validLead),
      env: { DB: db, EMAIL: email, GOHIGHLEVEL_WEBHOOK_URL: "" }
    });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.success, true);
    assert.equal(db.state.contactsUpdated, 1);
    assert.equal(email.sent.length, 1);
    assert.equal(email.sent[0].to, "kevin@oceanfalls.com");
    assert.equal(email.sent[0].replyTo, "ada@example.com");
    assert.match(email.sent[0].subject, /Ocean Falls Assessment Lead/);
    assert.match(email.sent[0].text, /Ada Lovelace/);
    assert.match(email.sent[0].text, /transformer capacity/);
  });

  it("returns 502 when lead notification email fails", async () => {
    const failingEmail = createEmailBinding({ fail: true });
    const res = await leadPost({
      request: jsonRequest("https://oceanfalls.com/api/lead", validLead),
      env: { DB: db, EMAIL: failingEmail }
    });
    const data = await res.json();
    assert.equal(res.status, 502);
    assert.equal(data.success, false);
    assert.equal(data.saved, true);
    assert.equal(db.state.contactsUpdated, 1);
  });
});

describe("Worker www.oceanfalls.com routing", () => {
  it("handles POST /api/contact on www.oceanfalls.com without a cross-origin 301 redirect", async () => {
    const db = createMockDb();
    const email = createEmailBinding();
    const res = await worker.fetch(
      jsonRequest("https://www.oceanfalls.com/api/contact", validContact),
      { DB: db, EMAIL: email, GOHIGHLEVEL_WEBHOOK_URL: "" },
      { waitUntil() {} }
    );
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.success, true);
    assert.equal(db.state.inquiries.length, 1);
    assert.equal(email.sent.length, 1);
  });

  it("still redirects non-API requests from www.oceanfalls.com to oceanfalls.com", async () => {
    const res = await worker.fetch(
      new Request("https://www.oceanfalls.com/some-page", { method: "GET" }),
      {},
      { waitUntil() {} }
    );
    assert.equal(res.status, 301);
    assert.equal(res.headers.get("location"), "https://oceanfalls.com/some-page");
  });
});
