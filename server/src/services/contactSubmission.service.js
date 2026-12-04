import nodemailer from "nodemailer";
import { z } from "zod";
import { env } from "../config/env.js";
import { SiteSettings } from "../models/SiteSettings.js";
import { DEFAULT_SITE_SETTINGS, SITE_SETTINGS_KEY, toPublicSiteSettings } from "../utils/siteSettings.js";
import { emailHtmlToText, escapeEmailHtml, renderBrandedEmail } from "../utils/brandedEmail.js";
import { mailRecipientAccepted } from "./notificationDeliveryOutcomes.js";

const INTENT_LABELS = Object.freeze({
  learning_support: "Roadmap and account support",
  course_suggestion: "Course or learning track suggestion",
  partnership: "Educator and partner enquiry",
  feedback_bug: "Product feedback or bug report",
});

const ISSUE_TYPES = [
  "account_access",
  "roadmap_generation",
  "course_content",
  "enrollment_billing",
  "technical_bug",
  "accessibility",
  "product_feedback",
  "other",
];
const PARTNERSHIP_TYPES = [
  "educator_content",
  "open_source",
  "technology",
  "community",
  "other",
];

function isHttpsUrl(value) {
  if (!value) return true;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && Boolean(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
}

function isYouTubeUrl(value) {
  if (!value) return true;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return url.protocol === "https:" &&
      (host === "youtube.com" || host.endsWith(".youtube.com") || host === "youtu.be") &&
      !url.username && !url.password;
  } catch {
    return false;
  }
}

function hasUnsafeControlCharacters(value, { allowLineBreaks = false } = {}) {
  for (const character of value) {
    const code = character.charCodeAt(0);
    if (code === 127) return true;
    if (code <= 31) {
      const allowedLineCharacter = allowLineBreaks && (code === 9 || code === 10 || code === 13);
      if (!allowedLineCharacter) return true;
    }
  }
  return false;
}

function isSafePageReference(value) {
  if (!value) return true;
  if (value.startsWith("/") && !value.startsWith("//") && !value.includes("\\") && !hasUnsafeControlCharacters(value)) {
    return true;
  }
  return isHttpsUrl(value);
}

const optionalText = (max) => z.string().trim().max(max).optional().default("");
const optionalEnum = (values) => z.union([z.enum(values), z.literal("")]).optional().default("");
const httpsUrl = z.string().trim().max(500).refine(isHttpsUrl, "Use a valid HTTPS URL.").optional().default("");
const pageReference = z.string().trim().max(500).refine(isSafePageReference, "Use a valid site path or HTTPS URL.").optional().default("");

export const contactSubmissionSchema = z.object({
  name: z.string().trim().min(2).max(80).refine((value) => !hasUnsafeControlCharacters(value), "Enter a valid name."),
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  intent: z.enum(["learning_support", "course_suggestion", "partnership", "feedback_bug"]),
  topic: z.string().trim().min(2).max(120).refine((value) => !hasUnsafeControlCharacters(value), "Enter a valid subject."),
  message: z.string().trim().min(20).max(4000).refine((value) => !hasUnsafeControlCharacters(value, { allowLineBreaks: true }), "Remove unsupported control characters.").transform((value) => value.replace(/\r\n?/g, "\n")),
  issueType: optionalEnum(ISSUE_TYPES),
  courseUrl: pageReference,
  track: optionalText(120),
  experienceLevel: optionalEnum(["beginner", "intermediate", "advanced", "all-levels", "not-sure"]),
  collaborationType: optionalEnum(PARTNERSHIP_TYPES),
  organizationName: optionalText(120),
  organizationWebsite: httpsUrl,
  portfolioUrl: httpsUrl,
  pageUrl: pageReference,
  reproductionSteps: optionalText(1800),
  expectedBehavior: optionalText(1200),
  actualBehavior: optionalText(1200),
  deviceInfo: optionalText(160),
  website: optionalText(200),
}).strict().superRefine((value, context) => {
  if (value.intent === "learning_support" && !value.issueType) {
    context.addIssue({ code: "custom", path: ["issueType"], message: "Choose the type of support you need." });
  }
  if (value.intent === "course_suggestion") {
    if (!value.track.trim()) context.addIssue({ code: "custom", path: ["track"], message: "Add the technology or learning track." });
    if (!value.courseUrl.trim()) context.addIssue({ code: "custom", path: ["courseUrl"], message: "Add the YouTube course or playlist URL." });
    else if (!isYouTubeUrl(value.courseUrl)) context.addIssue({ code: "custom", path: ["courseUrl"], message: "Use a valid HTTPS YouTube URL." });
    if (!value.experienceLevel) context.addIssue({ code: "custom", path: ["experienceLevel"], message: "Choose the intended learner level." });
  }
  if (value.intent === "partnership" && !value.collaborationType) {
    context.addIssue({ code: "custom", path: ["collaborationType"], message: "Choose the collaboration type." });
  }
  if (value.intent === "feedback_bug" && !value.issueType) {
    context.addIssue({ code: "custom", path: ["issueType"], message: "Choose the feedback or issue type." });
  }
});

let transport;

function getContactMailer() {
  if (!env.smtpHost || !env.smtpUser || !env.smtpPass || !env.mailFrom) return null;
  if (!transport) {
    transport = nodemailer.createTransport({
      host: env.smtpHost,
      port: env.smtpPort,
      secure: env.smtpSecure,
      auth: { user: env.smtpUser, pass: env.smtpPass },
      requireTLS: true,
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 20000,
    });
  }
  return transport;
}

function getHttpError(message, status, code) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

function readableValue(value) {
  return String(value ?? "").trim();
}

export function buildContactMail(payload, { recipient, from = env.mailFrom } = {}) {
  const intentLabel = INTENT_LABELS[payload.intent] || "Contact enquiry";
  const safeSubjectTopic = readableValue(payload.topic).replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").slice(0, 120);
  const subject = "[BuddyForStudy] " + intentLabel + " — " + safeSubjectTopic;

  const details = [
    ["Name", payload.name],
    ["Email", payload.email],
    ["Request type", intentLabel],
    ["Subject", payload.topic],
    ["Technology / track", payload.track],
    ["YouTube course / playlist", payload.courseUrl],
    ["Learner level", payload.experienceLevel],
    ["Support / feedback type", payload.issueType],
    ["Collaboration type", payload.collaborationType],
    ["Organisation / project", payload.organizationName],
    ["Organisation website", payload.organizationWebsite],
    ["Portfolio / channel", payload.portfolioUrl],
    ["Page", payload.pageUrl],
    ["Steps to reproduce", payload.reproductionSteps],
    ["Expected behaviour", payload.expectedBehavior],
    ["Actual behaviour", payload.actualBehavior],
    ["Browser / device", payload.deviceInfo],
  ].filter(([, value]) => readableValue(value));

  const detailRows = details.map(([label, value]) =>
    "<tr>" +
      '<td style="padding:9px 12px;border-bottom:1px solid #e5e7ef;color:#666980;font-size:12px;vertical-align:top;width:34%;">' +
        escapeEmailHtml(label) +
      "</td>" +
      '<td style="padding:9px 12px;border-bottom:1px solid #e5e7ef;color:#292a40;font-size:13px;vertical-align:top;overflow-wrap:anywhere;">' +
        escapeEmailHtml(value) +
      "</td>" +
    "</tr>"
  ).join("");

  const messageHtml = escapeEmailHtml(payload.message).replace(/\r?\n/g, "<br>");
  const contentHtml =
    '<h1 style="margin:0 0 10px;color:#1A1B41;font-size:22px;">New contact request</h1>' +
    '<p style="margin:0 0 20px;color:#666980;font-size:13px;">A message was submitted through the BuddyForStudy contact page.</p>' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">' +
      detailRows +
    "</table>" +
    '<h2 style="margin:24px 0 8px;color:#1A1B41;font-size:15px;">Message</h2>' +
    '<div style="padding:14px;border:1px solid #e5e7ef;border-radius:10px;color:#292a40;font-size:14px;line-height:1.7;overflow-wrap:anywhere;">' +
      messageHtml +
    "</div>" +
    '<p style="margin:22px 0 0;color:#666980;font-size:11px;">You can reply directly to this email to reach the sender.</p>';

  const html = renderBrandedEmail({
    contentHtml,
    preheader: intentLabel + ": " + safeSubjectTopic,
    appUrl: env.clientUrl,
    footerNote: "This message was submitted through the public BuddyForStudy contact form.",
  });

  return {
    from,
    to: recipient,
    replyTo: payload.email,
    subject,
    text: emailHtmlToText(html),
    html,
  };
}

export async function sendContactSubmission(payload, dependencies = {}) {
  const mailer = dependencies.mailer || getContactMailer();
  if (!mailer) {
    throw getHttpError("Contact email delivery is not configured.", 503, "CONTACT_EMAIL_NOT_CONFIGURED");
  }

  let recipient = dependencies.recipient;
  if (!recipient) {
    const record = await SiteSettings.findOne({ key: SITE_SETTINGS_KEY }).lean();
    recipient = toPublicSiteSettings(record || DEFAULT_SITE_SETTINGS).contact.supportEmail;
  }
  if (!recipient) {
    throw getHttpError("The support email has not been configured.", 503, "CONTACT_RECIPIENT_NOT_CONFIGURED");
  }

  const mail = buildContactMail(payload, { recipient, from: dependencies.from || env.mailFrom });
  const result = await mailer.sendMail(mail);
  if (!mailRecipientAccepted(result, recipient)) {
    throw getHttpError("The mail server did not confirm acceptance of the contact message.", 502, "CONTACT_EMAIL_NOT_ACCEPTED");
  }

  return { accepted: true };
}
