import { useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Bug,
  CheckCircle2,
  Clock3,
  Handshake,
  Mail,
  MessageCircle,
  ShieldCheck,
  Youtube,
  type LucideIcon,
} from "lucide-react";
import { Link } from "react-router-dom";
import PublicSocialLinks from "@/components/PublicSocialLinks";
import { useSiteSettings } from "@/context/SiteSettingsContext";
import { apiFetch } from "@/lib/api";
import { routes } from "@/lib/routes";
import "@/styles/contact-page.css";

type ContactIntent = "learning_support" | "course_suggestion" | "partnership" | "feedback_bug";
type ContactFeedback = { type: "success" | "error"; message: string };

type ContactFormValues = {
  name: string;
  email: string;
  topic: string;
  message: string;
  issueType: string;
  courseUrl: string;
  track: string;
  experienceLevel: string;
  collaborationType: string;
  organizationName: string;
  organizationWebsite: string;
  portfolioUrl: string;
  pageUrl: string;
  reproductionSteps: string;
  expectedBehavior: string;
  actualBehavior: string;
  deviceInfo: string;
};

const INITIAL_FORM: ContactFormValues = {
  name: "",
  email: "",
  topic: "Roadmap or account support",
  message: "",
  issueType: "account_access",
  courseUrl: "",
  track: "",
  experienceLevel: "beginner",
  collaborationType: "educator_content",
  organizationName: "",
  organizationWebsite: "",
  portfolioUrl: "",
  pageUrl: "",
  reproductionSteps: "",
  expectedBehavior: "",
  actualBehavior: "",
  deviceInfo: "",
};

const INTENTS: Array<{
  id: ContactIntent;
  title: string;
  description: string;
  icon: LucideIcon;
}> = [
  {
    id: "learning_support",
    title: "Roadmap & account support",
    description: "Help with your account, learning path, course access or progress.",
    icon: BookOpen,
  },
  {
    id: "course_suggestion",
    title: "Suggest a course or track",
    description: "Recommend a substantial YouTube course or a technology to add.",
    icon: Youtube,
  },
  {
    id: "partnership",
    title: "Educator & partner enquiries",
    description: "Discuss education, open-source, creator or product collaborations.",
    icon: Handshake,
  },
  {
    id: "feedback_bug",
    title: "Feedback & bug reports",
    description: "Share an improvement idea or explain something that is not working.",
    icon: Bug,
  },
];

const INTENT_TOPICS: Record<ContactIntent, string> = {
  learning_support: "Roadmap or account support",
  course_suggestion: "Course or learning track suggestion",
  partnership: "Partnership enquiry",
  feedback_bug: "Product feedback or bug report",
};

const ISSUE_OPTIONS = [
  { value: "account_access", label: "Account or sign-in" },
  { value: "roadmap_generation", label: "Build with AI or roadmap" },
  { value: "course_content", label: "Course or learning content" },
  { value: "enrollment_billing", label: "Enrollment, plans or billing" },
  { value: "technical_bug", label: "Technical issue" },
  { value: "accessibility", label: "Accessibility" },
  { value: "product_feedback", label: "Feature or product feedback" },
  { value: "other", label: "Something else" },
];

function Field({
  id,
  label,
  hint,
  required = false,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="bfs-contact-field">
      <label htmlFor={id}>
        {label}
        {required && <span aria-hidden="true"> *</span>}
      </label>
      {children}
      {hint && <p className="bfs-contact-field__hint">{hint}</p>}
    </div>
  );
}

export default function Contact() {
  const { settings, loading: settingsLoading } = useSiteSettings();
  const [intent, setIntent] = useState<ContactIntent>("learning_support");
  const [form, setForm] = useState<ContactFormValues>(INITIAL_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<ContactFeedback | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const supportEmail = settings.contact.supportEmail.trim();
  const emailSubject = encodeURIComponent("BuddyForStudy support request");
  const mailto = supportEmail ? "mailto:" + supportEmail + "?subject=" + emailSubject : "";

  function updateField<K extends keyof ContactFormValues>(field: K, value: ContactFormValues[K]) {
    setForm((current) => ({ ...current, [field]: value }));
    if (feedback) setFeedback(null);
  }

  function selectIntent(nextIntent: ContactIntent) {
    if (nextIntent === intent) return;

    setIntent(nextIntent);
    setForm((current) => ({
      ...current,
      topic: INTENT_TOPICS[nextIntent],
      issueType: nextIntent === "feedback_bug"
        ? "technical_bug"
        : nextIntent === "learning_support"
          ? "account_access"
          : "",
      // Clear fields belonging to the previous request type so hidden values
      // are not accidentally included when a visitor changes their intent.
      courseUrl: "",
      track: "",
      experienceLevel: INITIAL_FORM.experienceLevel,
      collaborationType: INITIAL_FORM.collaborationType,
      organizationName: "",
      organizationWebsite: "",
      portfolioUrl: "",
      pageUrl: "",
      reproductionSteps: "",
      expectedBehavior: "",
      actualBehavior: "",
      deviceInfo: "",
    }));
    setFeedback(null);
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    document.getElementById("contact-message-form")?.scrollIntoView({
      behavior: reduceMotion ? "auto" : "smooth",
      block: "start",
    });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || !supportEmail) return;

    setSubmitting(true);
    setFeedback(null);

    const honeypot = formRef.current?.querySelector<HTMLInputElement>('input[name="website"]');
    const payload = {
      ...form,
      intent,
      website: honeypot?.value || "",
    };

    try {
      const response = await apiFetch<{ submitted?: boolean }>("/api/public/contact", {
        method: "POST",
        body: JSON.stringify(payload),
      });

      if (!response.submitted) {
        throw new Error("We couldn't confirm that your message was sent. Please try again.");
      }

      setFeedback({
        type: "success",
        message: "Your message has been sent. We’ll reply to the email address you provided.",
      });
      setForm({
        ...INITIAL_FORM,
        name: form.name,
        email: form.email,
        topic: INTENT_TOPICS[intent],
        issueType: intent === "feedback_bug" ? "technical_bug" : INITIAL_FORM.issueType,
      });
      if (honeypot) honeypot.value = "";
    } catch (error) {
      setFeedback({
        type: "error",
        message: error instanceof Error
          ? error.message
          : "We couldn't send your message. Please try again or use the published support email.",
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="bfs-contact-page">
      <section className="bfs-contact-hero">
        <div className="bfs-contact-shell">
          <span className="bfs-contact-eyebrow">
            <MessageCircle size={15} aria-hidden="true" />
            Contact BuddyForStudy
          </span>
          <h1>We’re here to help you keep learning.</h1>
          <p>
            Have a question, an idea or something that isn’t working? Tell us
            what you need, and we’ll help you find the right direction.
          </p>
          <div className="bfs-contact-hero__meta">
            <span className="bfs-contact-response">
              <Clock3 size={15} aria-hidden="true" />
              Response times vary by request
            </span>
            <span className="bfs-contact-hero__note">
              We’ll reply to the email address you provide.
            </span>
          </div>
        </div>
      </section>

      <div className="bfs-contact-shell bfs-contact-content">
        <section className="bfs-contact-section" aria-labelledby="contact-intents-title">
          <div className="bfs-contact-section__heading">
            <span className="bfs-contact-eyebrow">Start here</span>
            <h2 id="contact-intents-title">What can we help you with?</h2>
            <p>Choose the closest match. We’ll tailor the form to your request.</p>
          </div>

          <div className="bfs-contact-intents">
            {INTENTS.map(({ id, title, description, icon: Icon }) => (
              <button
                className={"bfs-contact-intent" + (intent === id ? " is-selected" : "")}
                type="button"
                key={id}
                aria-pressed={intent === id}
                aria-controls="contact-message-form"
                onClick={() => selectIntent(id)}
              >
                <span className="bfs-contact-intent__icon">
                  <Icon size={21} aria-hidden="true" />
                </span>
                <span className="bfs-contact-intent__copy">
                  <strong>{title}</strong>
                  <span>{description}</span>
                </span>
                <ArrowRight className="bfs-contact-intent__arrow" size={17} aria-hidden="true" />
              </button>
            ))}
          </div>
        </section>

        <section className="bfs-contact-section" aria-labelledby="contact-form-title">
          <div className="bfs-contact-section__heading">
            <span className="bfs-contact-eyebrow">Send a message</span>
            <h2 id="contact-form-title">Tell us a little more.</h2>
            <p>Fields marked with an asterisk are required. More context helps us route your message.</p>
          </div>

          <div className="bfs-contact-main-grid">
            <form
              ref={formRef}
              id="contact-message-form"
              aria-labelledby="contact-form-title"
              className="bfs-contact-form-card"
              onSubmit={handleSubmit}
            >
              <div className="bfs-contact-form-card__top">
                <div>
                  <span className="bfs-contact-form-card__eyebrow">Your request</span>
                  <h3>{INTENTS.find((item) => item.id === intent)?.title}</h3>
                </div>
                <span className="bfs-contact-form-card__step">01 / 02</span>
              </div>

              <div className="bfs-contact-form-grid">
                <Field id="contact-name" label="Your name" required>
                  <input
                    id="contact-name"
                    name="name"
                    autoComplete="name"
                    value={form.name}
                    onChange={(event) => updateField("name", event.target.value)}
                    minLength={2}
                    maxLength={80}
                    required
                    placeholder="Enter your name"
                  />
                </Field>
                <Field id="contact-email" label="Email address" required>
                  <input
                    id="contact-email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    value={form.email}
                    onChange={(event) => updateField("email", event.target.value)}
                    maxLength={254}
                    required
                    placeholder="you@example.com"
                  />
                </Field>
                <div className="bfs-contact-form-grid__full">
                  <Field id="contact-topic" label="Subject" required>
                    <input
                      id="contact-topic"
                      name="topic"
                      value={form.topic}
                      onChange={(event) => updateField("topic", event.target.value)}
                      minLength={2}
                      maxLength={120}
                      required
                      placeholder="A short summary of your message"
                    />
                  </Field>
                </div>
              </div>

              {intent === "learning_support" && (
                <div className="bfs-contact-dynamic-fields">
                  <Field id="contact-support-type" label="What do you need help with?" required>
                    <select
                      id="contact-support-type"
                      name="issueType"
                      value={form.issueType}
                      onChange={(event) => updateField("issueType", event.target.value)}
                      required
                    >
                      {ISSUE_OPTIONS.filter((option) => option.value !== "product_feedback").map((option) => (
                        <option key={option.value} value={option.value}>{option.label}</option>
                      ))}
                    </select>
                  </Field>
                  <Field
                    id="contact-course-url"
                    label="Related course or page link (optional)"
                    hint="Paste the BuddyForStudy page URL if it helps us understand the issue."
                  >
                    <input
                      id="contact-course-url"
                      name="courseUrl"
                      type="url"
                      value={form.courseUrl}
                      onChange={(event) => updateField("courseUrl", event.target.value)}
                      maxLength={500}
                      placeholder="https://buddyforstudy.in/..."
                    />
                  </Field>
                </div>
              )}

              {intent === "course_suggestion" && (
                <div className="bfs-contact-dynamic-fields">
                  <Field id="contact-track" label="Technology or learning track" required>
                    <input
                      id="contact-track"
                      name="track"
                      value={form.track}
                      onChange={(event) => updateField("track", event.target.value)}
                      minLength={2}
                      maxLength={120}
                      required
                      placeholder="e.g. Java Full Stack, Android, Data Science"
                    />
                  </Field>
                  <Field
                    id="contact-youtube-url"
                    label="YouTube course or playlist URL"
                    hint="Share the original YouTube video or playlist link. We prioritise substantial, structured learning content."
                    required
                  >
                    <input
                      id="contact-youtube-url"
                      name="courseUrl"
                      type="url"
                      value={form.courseUrl}
                      onChange={(event) => updateField("courseUrl", event.target.value)}
                      maxLength={500}
                      required
                      placeholder="https://www.youtube.com/playlist?list=..."
                    />
                  </Field>
                  <Field id="contact-level" label="Who is this track for?" required>
                    <select
                      id="contact-level"
                      name="experienceLevel"
                      value={form.experienceLevel}
                      onChange={(event) => updateField("experienceLevel", event.target.value)}
                      required
                    >
                      <option value="beginner">Beginner</option>
                      <option value="intermediate">Intermediate</option>
                      <option value="advanced">Advanced</option>
                      <option value="all-levels">All levels</option>
                      <option value="not-sure">Not sure</option>
                    </select>
                  </Field>
                </div>
              )}

              {intent === "partnership" && (
                <div className="bfs-contact-dynamic-fields">
                  <Field id="contact-partnership-type" label="What kind of collaboration?" required>
                    <select
                      id="contact-partnership-type"
                      name="collaborationType"
                      value={form.collaborationType}
                      onChange={(event) => updateField("collaborationType", event.target.value)}
                      required
                    >
                      <option value="educator_content">Educator or content collaboration</option>
                      <option value="open_source">Open-source contribution</option>
                      <option value="technology">Technology or product partnership</option>
                      <option value="community">Community or campus collaboration</option>
                      <option value="other">Other</option>
                    </select>
                  </Field>
                  <Field id="contact-organization" label="Organisation or project (optional)">
                    <input
                      id="contact-organization"
                      name="organizationName"
                      value={form.organizationName}
                      onChange={(event) => updateField("organizationName", event.target.value)}
                      maxLength={120}
                      placeholder="Organisation, channel or project name"
                    />
                  </Field>
                  <Field id="contact-organization-url" label="Organisation website (optional)">
                    <input
                      id="contact-organization-url"
                      name="organizationWebsite"
                      type="url"
                      value={form.organizationWebsite}
                      onChange={(event) => updateField("organizationWebsite", event.target.value)}
                      maxLength={500}
                      placeholder="https://..."
                    />
                  </Field>
                  <Field id="contact-portfolio" label="Portfolio or channel (optional)">
                    <input
                      id="contact-portfolio"
                      name="portfolioUrl"
                      type="url"
                      value={form.portfolioUrl}
                      onChange={(event) => updateField("portfolioUrl", event.target.value)}
                      maxLength={500}
                      placeholder="https://..."
                    />
                  </Field>
                </div>
              )}

              {intent === "feedback_bug" && (
                <div className="bfs-contact-dynamic-fields">
                  <Field id="contact-feedback-type" label="What would you like to share?" required>
                    <select
                      id="contact-feedback-type"
                      name="issueType"
                      value={form.issueType}
                      onChange={(event) => updateField("issueType", event.target.value)}
                      required
                    >
                      {ISSUE_OPTIONS.filter((option) => option.value !== "account_access" && option.value !== "roadmap_generation" && option.value !== "course_content" && option.value !== "enrollment_billing").map((option) => (
                        <option key={option.value} value={option.value}>{option.label}</option>
                      ))}
                    </select>
                  </Field>
                  <Field
                    id="contact-page-url"
                    label="Page where it happened (optional)"
                    hint="A page link helps us locate the problem."
                  >
                    <input
                      id="contact-page-url"
                      name="pageUrl"
                      type="url"
                      value={form.pageUrl}
                      onChange={(event) => updateField("pageUrl", event.target.value)}
                      maxLength={500}
                      placeholder="https://buddyforstudy.in/..."
                    />
                  </Field>
                  <div className="bfs-contact-form-grid__full">
                    <Field id="contact-steps" label="Steps to reproduce (optional)">
                      <textarea
                        id="contact-steps"
                        name="reproductionSteps"
                        value={form.reproductionSteps}
                        onChange={(event) => updateField("reproductionSteps", event.target.value)}
                        maxLength={1800}
                        rows={3}
                        placeholder="1. Open… 2. Select… 3. The issue appears…"
                      />
                    </Field>
                  </div>
                  <Field id="contact-expected" label="What did you expect? (optional)">
                    <textarea
                      id="contact-expected"
                      name="expectedBehavior"
                      value={form.expectedBehavior}
                      onChange={(event) => updateField("expectedBehavior", event.target.value)}
                      maxLength={1200}
                      rows={3}
                      placeholder="Describe the expected result"
                    />
                  </Field>
                  <Field id="contact-actual" label="What happened instead? (optional)">
                    <textarea
                      id="contact-actual"
                      name="actualBehavior"
                      value={form.actualBehavior}
                      onChange={(event) => updateField("actualBehavior", event.target.value)}
                      maxLength={1200}
                      rows={3}
                      placeholder="Describe what you saw"
                    />
                  </Field>
                  <div className="bfs-contact-form-grid__full">
                    <Field id="contact-device" label="Browser and device (optional)">
                      <input
                        id="contact-device"
                        name="deviceInfo"
                        value={form.deviceInfo}
                        onChange={(event) => updateField("deviceInfo", event.target.value)}
                        maxLength={160}
                        placeholder="e.g. Chrome on Windows 11"
                      />
                    </Field>
                  </div>
                </div>
              )}

              <div className="bfs-contact-form-grid__full">
                <Field
                  id="contact-message"
                  label="Message"
                  hint="Please do not include passwords, OTPs, full payment-card details or other private credentials."
                  required
                >
                  <textarea
                    id="contact-message"
                    name="message"
                    value={form.message}
                    onChange={(event) => updateField("message", event.target.value)}
                    minLength={20}
                    maxLength={4000}
                    rows={6}
                    required
                    placeholder="Share the details that will help us understand your request…"
                  />
                </Field>
              </div>

              <div className="bfs-contact-honeypot" aria-hidden="true">
                <label htmlFor="contact-website">Leave this field empty</label>
                <input id="contact-website" name="website" type="text" tabIndex={-1} autoComplete="off" />
              </div>

              {feedback && (
                <div
                  className={"bfs-contact-feedback bfs-contact-feedback--" + feedback.type}
                  role={feedback.type === "error" ? "alert" : "status"}
                  aria-live={feedback.type === "error" ? "assertive" : "polite"}
                >
                  {feedback.type === "success" ? (
                    <CheckCircle2 size={19} aria-hidden="true" />
                  ) : (
                    <ShieldCheck size={19} aria-hidden="true" />
                  )}
                  <p>{feedback.message}</p>
                </div>
              )}

              {!settingsLoading && !supportEmail && (
                <p className="bfs-contact-form-notice" role="status">
                  The contact form is temporarily unavailable because an official support email has not been published. Please use the Help Centre for now.
                  {" "}
                  <Link to={routes.faq()}>Open FAQs</Link>.
                </p>
              )}

              <div className="bfs-contact-form-card__footer">
                <p>
                  Your details are used to respond to this request. See our{" "}
                  <Link to="/legal/privacy-policy">Privacy Policy</Link>.
                </p>
                <button
                  type="submit"
                  className="bfs-contact-submit"
                  disabled={submitting || settingsLoading || !supportEmail}
                >
                  {submitting ? "Sending message…" : "Send message"}
                  {!submitting && <ArrowRight size={17} aria-hidden="true" />}
                </button>
              </div>
            </form>

            <aside className="bfs-contact-sidebar" aria-label="Other ways to get help">
              <section className="bfs-contact-side-card">
                <span className="bfs-contact-side-card__icon"><Mail size={20} aria-hidden="true" /></span>
                <h3>Prefer email?</h3>
                {supportEmail ? (
                  <>
                    <p>Reach the support address published by BuddyForStudy.</p>
                    <a className="bfs-contact-side-link" href={mailto}>
                      {supportEmail} <ArrowUpRight size={15} aria-hidden="true" />
                    </a>
                  </>
                ) : (
                  <p>The official support email has not been published yet.</p>
                )}
                {settings.contact.supportPhone && (
                  <div className="bfs-contact-side-detail">
                    <span>Phone</span>
                    <a href={"tel:" + settings.contact.supportPhone.replace(/[^+0-9]/g, "")}>
                      {settings.contact.supportPhone}
                    </a>
                  </div>
                )}
                {settings.contact.businessHours && (
                  <div className="bfs-contact-side-detail">
                    <span>Published support hours</span>
                    <strong>{settings.contact.businessHours}</strong>
                  </div>
                )}
                {settings.contact.officeAddress && (
                  <div className="bfs-contact-side-detail">
                    <span>Office address</span>
                    <strong>{settings.contact.officeAddress}</strong>
                  </div>
                )}
              </section>

              <section className="bfs-contact-self-help" aria-labelledby="contact-self-help-title">
                <span className="bfs-contact-eyebrow">Before you reach out</span>
                <h3 id="contact-self-help-title">You may find your answer faster.</h3>
                <p>Explore the learning tools and help articles already available on BuddyForStudy.</p>
                <Link to={routes.buildPath()} aria-label="Build a learning roadmap">
                  Build a learning roadmap <ArrowRight size={15} aria-hidden="true" />
                </Link>
                <Link to={routes.faq()}>
                  Browse the Help Centre <ArrowRight size={15} aria-hidden="true" />
                </Link>
              </section>

              <section className="bfs-contact-social" aria-labelledby="contact-social-title">
                <h3 id="contact-social-title">Follow BuddyForStudy</h3>
                <p>Find product updates and learning announcements on our configured social channels.</p>
                <PublicSocialLinks variant="contact" showLabels showEmptyMessage={false} />
              </section>
            </aside>
          </div>
        </section>

        <section className="bfs-contact-section bfs-contact-faq-section" aria-labelledby="contact-faq-title">
          <div className="bfs-contact-section__heading">
            <span className="bfs-contact-eyebrow">A few quick answers</span>
            <h2 id="contact-faq-title">Before you send your message</h2>
            <p>These answers cover the questions learners and collaborators ask most often.</p>
          </div>

          <div className="bfs-contact-faq-list">
            <details className="bfs-contact-faq-item">
              <summary>Where should I start if I’m unsure what to learn?</summary>
              <p>
                Open the learning roadmap builder, describe the role or skill you want to work towards,
                and use the generated path to organise your next steps.
                <Link to={routes.buildPath()} aria-label="Build a learning roadmap"> Build a roadmap <ArrowRight size={14} aria-hidden="true" /></Link>.
              </p>
            </details>
            <details className="bfs-contact-faq-item">
              <summary>Can I suggest a long YouTube course or a new technology track?</summary>
              <p>
                Yes. Choose “Suggest a course or track” above and share the YouTube video or playlist URL,
                the technology area and the intended learner level. Substantial, structured courses are
                especially useful suggestions.
              </p>
            </details>
            <details className="bfs-contact-faq-item">
              <summary>What should I include in a bug report?</summary>
              <p>
                Share the page link, the steps that led to the issue, what you expected to happen,
                what happened instead, and your browser or device. Never include passwords, OTPs,
                card numbers or security codes.
              </p>
            </details>
            <details className="bfs-contact-faq-item">
              <summary>How soon will I receive a response?</summary>
              <p>
                Response times vary by request and volume. We’ll reply to the email address you provide.
                Any published support hours are shown in the contact information above.
              </p>
            </details>
          </div>
        </section>
      </div>
    </main>
  );
}
