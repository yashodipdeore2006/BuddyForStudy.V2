import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import { contactSubmissionSchema, buildContactMail, sendContactSubmission } from "../src/services/contactSubmission.service.js";
import { createContactController } from "../src/controllers/contact.controller.js";
import { CONTACT_RATE_LIMIT_POLICY, createContactLimiter } from "../src/routes/contact.routes.js";

const validSupportRequest = {
  name: "Asha Learner",
  email: "asha@example.test",
  intent: "learning_support",
  topic: "Roadmap is not opening",
  message: "I cannot open my saved learning roadmap after signing in.",
  issueType: "roadmap_generation",
};

function createMemoryStore() {
  const counts = new Map();
  let windowMs = 60_000;
  return {
    init(options) { windowMs = Number(options?.windowMs) || windowMs; },
    async increment(key) {
      const now = Date.now();
      const current = counts.get(key);
      const bucket = !current || current.resetAt <= now
        ? { totalHits: 0, resetAt: now + windowMs }
        : current;
      bucket.totalHits += 1;
      counts.set(key, bucket);
      return { totalHits: bucket.totalHits, resetTime: new Date(bucket.resetAt) };
    },
    async decrement(key) {
      const current = counts.get(key);
      if (current && current.totalHits > 0) current.totalHits -= 1;
    },
    async resetKey(key) { counts.delete(key); },
    async get(key) {
      const current = counts.get(key);
      if (!current || current.resetAt <= Date.now()) return undefined;
      return { totalHits: current.totalHits, resetTime: new Date(current.resetAt) };
    },
  };
}

async function withServer(app, run) {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") {
    await new Promise((resolve) => server.close(resolve));
    throw new Error("Test server did not bind to an ephemeral TCP port.");
  }
  try {
    await run("http://127.0.0.1:" + address.port);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

test("contact schema validates the support request and rejects malformed emails", () => {
  assert.equal(contactSubmissionSchema.safeParse(validSupportRequest).success, true);
  assert.equal(contactSubmissionSchema.safeParse({ ...validSupportRequest, email: "not-an-email" }).success, false);
  assert.equal(contactSubmissionSchema.safeParse({ ...validSupportRequest, extra: "unexpected" }).success, false);
});

test("course suggestions require a YouTube URL and learner level", () => {
  const suggestion = {
    ...validSupportRequest,
    intent: "course_suggestion",
    topic: "Add a Java Full Stack course",
    track: "Java Full Stack",
    courseUrl: "https://www.youtube.com/playlist?list=PLexample",
    experienceLevel: "beginner",
    issueType: "",
  };
  assert.equal(contactSubmissionSchema.safeParse(suggestion).success, true);
  assert.equal(contactSubmissionSchema.safeParse({ ...suggestion, courseUrl: "https://example.com/course" }).success, false);
  assert.equal(contactSubmissionSchema.safeParse({ ...suggestion, courseUrl: "" }).success, false);
});

test("partnership and feedback requests require their intent-specific routing fields", () => {
  const partnership = {
    ...validSupportRequest,
    intent: "partnership",
    topic: "Educator collaboration",
    issueType: "",
    collaborationType: "educator_content",
  };
  assert.equal(contactSubmissionSchema.safeParse(partnership).success, true);
  assert.equal(contactSubmissionSchema.safeParse({ ...partnership, collaborationType: "" }).success, false);

  const feedback = {
    ...validSupportRequest,
    intent: "feedback_bug",
    topic: "Search improvement idea",
    issueType: "product_feedback",
  };
  assert.equal(contactSubmissionSchema.safeParse(feedback).success, true);
  assert.equal(contactSubmissionSchema.safeParse({ ...feedback, issueType: "" }).success, false);
});

test("contact email escapes user content and prevents subject header injection", () => {
  const untrustedPayload = {
    ...validSupportRequest,
    topic: "Roadmap issue\r\nBcc: attacker@example.test",
    message: "The page shows <script>alert(1)</script> when I open it.",
  };
  assert.equal(contactSubmissionSchema.safeParse(untrustedPayload).success, false);
  const mail = buildContactMail(untrustedPayload, {
    recipient: "support@example.test",
    from: "noreply@example.test",
  });

  assert.equal(mail.to, "support@example.test");
  assert.equal(mail.replyTo, "asha@example.test");
  assert.equal(mail.subject.includes("\r"), false);
  assert.equal(mail.subject.includes("\n"), false);
  assert.equal(mail.html.includes("<script>"), false);
  assert.equal(mail.html.includes("&lt;script&gt;"), true);
});

test("contact controller confirms submission only after the delivery function succeeds", async () => {
  let sentPayload;
  const app = express();
  app.use(express.json());
  app.post("/contact", createContactController({
    send: async (payload) => { sentPayload = payload; },
    logger: { error() {} },
  }));

  await withServer(app, async (baseUrl) => {
    const response = await fetch(baseUrl + "/contact", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(validSupportRequest),
    });
    assert.equal(response.status, 201);
    assert.equal((await response.json()).submitted, true);
    assert.equal(sentPayload.email, "asha@example.test");
  });
});

test("contact controller does not report success when delivery is unavailable", async () => {
  const app = express();
  app.use(express.json());
  app.post("/contact", createContactController({
    send: async () => { throw Object.assign(new Error("mail unavailable"), { status: 503 }); },
    logger: { error() {} },
  }));

  await withServer(app, async (baseUrl) => {
    const response = await fetch(baseUrl + "/contact", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(validSupportRequest),
    });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).submitted, undefined);
  });
});

test("contact route applies a bounded shared-store rate-limit policy", async () => {
  assert.equal(CONTACT_RATE_LIMIT_POLICY.windowMs, 60 * 60 * 1000);
  assert.equal(CONTACT_RATE_LIMIT_POLICY.limit, 5);
  assert.equal(CONTACT_RATE_LIMIT_POLICY.standardHeaders, true);
  assert.equal(CONTACT_RATE_LIMIT_POLICY.legacyHeaders, false);

  const app = express();
  app.use(express.json());
  app.post("/contact", createContactLimiter({ store: createMemoryStore() }), (_req, res) => res.json({ success: true }));
  await withServer(app, async (baseUrl) => {
    let lastResponse;
    for (let attempt = 0; attempt < CONTACT_RATE_LIMIT_POLICY.limit + 1; attempt += 1) {
      lastResponse = await fetch(baseUrl + "/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
    }
    assert.ok(lastResponse);
    assert.equal(lastResponse.status, 429);
    assert.equal((await lastResponse.json()).success, false);
  });
});


test("contact delivery confirms only recipients explicitly accepted by the SMTP transport", async () => {
  const mailer = {
    async sendMail(message) {
      assert.equal(message.to, "support@example.test");
      assert.equal(message.replyTo, "asha@example.test");
      return { accepted: ["support@example.test"], rejected: [] };
    },
  };
  const result = await sendContactSubmission(validSupportRequest, {
    mailer,
    recipient: "support@example.test",
    from: "noreply@example.test",
  });
  assert.deepEqual(result, { accepted: true });

  await assert.rejects(
    sendContactSubmission(validSupportRequest, {
      mailer: { sendMail: async () => ({ accepted: [], rejected: ["support@example.test"] }) },
      recipient: "support@example.test",
      from: "noreply@example.test",
    }),
    (error) => error.status === 502 && error.code === "CONTACT_EMAIL_NOT_ACCEPTED",
  );
});

test("contact controller rejects honeypot submissions without calling the mail service", async () => {
  let sendCount = 0;
  const app = express();
  app.use(express.json());
  app.post("/contact", createContactController({
    send: async () => { sendCount += 1; },
    logger: { error() {} },
  }));

  await withServer(app, async (baseUrl) => {
    const response = await fetch(baseUrl + "/contact", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...validSupportRequest, website: "https://spam.example" }),
    });
    assert.equal(response.status, 400);
    assert.equal(sendCount, 0);
  });
});
