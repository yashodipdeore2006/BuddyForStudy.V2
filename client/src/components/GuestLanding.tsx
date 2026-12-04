import { useState, type FormEvent } from "react";
import {
  ArrowRight,
  CheckCircle2,
  Clock3,
  Code2,
  GraduationCap,
  Layers3,
  NotebookPen,
  Route,
  Sparkles,
  Target,
  Youtube,
} from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { useSiteSettings } from "@/context/SiteSettingsContext";
import { routes } from "@/lib/routes";
import LongFormCourseCarousel from "@/components/LongFormCourseCarousel";
import "@/styles/guest-landing.css";

const topicSuggestions = [
  "Java Full Stack Development",
  "MERN Stack Development",
  "Android Development",
  "AI Engineering",
  "System Design",
];

const roadmapStages = [
  {
    number: "01",
    title: "Java Foundations",
    description: "Build a strong base in the language before moving into frameworks.",
    topics: ["Syntax, types and control flow", "Object-oriented programming", "Collections and exception handling"],
  },
  {
    number: "02",
    title: "Databases & SQL",
    description: "Understand how applications store, query and manage information.",
    topics: ["Relational database concepts", "SQL queries and joins", "JDBC and data access"],
  },
  {
    number: "03",
    title: "Backend Development",
    description: "Build services and APIs that power real applications.",
    topics: ["Spring Boot fundamentals", "REST APIs and validation", "Hibernate and persistence"],
  },
  {
    number: "04",
    title: "Frontend Integration",
    description: "Connect an accessible interface to your backend services.",
    topics: ["HTML and CSS", "JavaScript fundamentals", "React and API integration"],
  },
  {
    number: "05",
    title: "Testing & Deployment",
    description: "Bring the pieces together in a working portfolio project.",
    topics: ["Testing and debugging", "Git and collaboration", "Deployment and capstone project"],
  },
];

const audienceCards = [
  {
    icon: Code2,
    title: "Self-taught developers",
    description: "Turn tutorials, documentation and side projects into a learning sequence you can follow.",
  },
  {
    icon: GraduationCap,
    title: "CS & IT students",
    description: "Connect classroom concepts with practical technology skills and project work.",
  },
  {
    icon: Target,
    title: "Career-focused learners",
    description: "Understand prerequisites and learning priorities before investing your time in a new skill.",
  },
];

export default function GuestLanding() {
  const { settings } = useSiteSettings();
  const siteName = settings.brand.siteName.trim() || "BuddyForStudy";
  const navigate = useNavigate();
  const [topic, setTopic] = useState("");
  const [expandedStage, setExpandedStage] = useState("01");
  const [previewTab, setPreviewTab] = useState<"roadmap" | "notes">("roadmap");

  const openBuilder = () => {
    const params = new URLSearchParams({ build: "1" });
    if (topic.trim()) params.set("topic", topic.trim());
    navigate(routes.explore() + "?" + params.toString());
  };

  const handleTopicSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    openBuilder();
  };

  return (
    <div className="bfs-landing" id="main-content">
      <section className="bfs-landing-hero" aria-labelledby="landing-title">
        <div className="bfs-landing-shell bfs-landing-hero__grid">
          <div className="bfs-landing-hero__copy">
            <span className="bfs-landing-eyebrow">
              <Sparkles size={15} aria-hidden="true" />
              A clearer way to learn tech with {siteName}
            </span>
            <h1 id="landing-title">
              Still confused about what to learn next?
              <span>Stop collecting tutorials. Start building skills.</span>
            </h1>
            <p className="bfs-landing-hero__description">
              Turn your learning goal into a structured path with curated deep-dive YouTube courses,
              practical learning stages and timestamped notes—all in one focused place.
            </p>

            <form className="bfs-landing-topic-form" onSubmit={handleTopicSubmit}>
              <label htmlFor="landing-topic">What do you want to learn?</label>
              <div className="bfs-landing-topic-form__field">
                <input
                  id="landing-topic"
                  name="topic"
                  value={topic}
                  onChange={(event) => setTopic(event.target.value)}
                  placeholder="e.g. Java Full Stack Development"
                  autoComplete="off"
                />
                <button type="submit" className="bfs-landing-button" aria-label="Build my free roadmap">
                  Build my free roadmap <ArrowRight size={17} aria-hidden="true" />
                </button>
              </div>
              <div className="bfs-landing-topic-form__suggestions" role="group" aria-label="Popular learning goals">
                <span>Popular:</span>
                {topicSuggestions.map((suggestion) => (
                  <button
                    type="button"
                    key={suggestion}
                    className={topic === suggestion ? "is-selected" : ""}
                    aria-pressed={topic === suggestion}
                    onClick={() => setTopic(suggestion)}
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </form>

            <div className="bfs-landing-hero__actions">
              <Link className="bfs-landing-text-link" to={routes.explore()}>
                Explore courses <ArrowRight size={15} aria-hidden="true" />
              </Link>
              <span className="bfs-landing-hero__trust">
                <CheckCircle2 size={15} aria-hidden="true" />
                Free to start · No bootcamp paywall
              </span>
            </div>
          </div>

          <div className="bfs-landing-workspace" role="group" aria-label="Example of the BuddyForStudy learning experience">
            <div className="bfs-landing-workspace__top">
              <div>
                <span className="bfs-landing-workspace__kicker">YOUR LEARNING WORKSPACE</span>
                <h2>Learn with a clear next step.</h2>
              </div>
              <span className="bfs-landing-workspace__icon"><NotebookPen size={19} aria-hidden="true" /></span>
            </div>
            <div className="bfs-landing-workspace__resource">
              <span className="bfs-landing-workspace__resource-icon"><Youtube size={19} aria-hidden="true" /></span>
              <div>
                <strong>Curated long-form lessons</strong>
                <span>Spend your time learning, not searching.</span>
              </div>
              <CheckCircle2 size={17} aria-hidden="true" />
            </div>
            <div className="bfs-landing-workspace__resource">
              <span className="bfs-landing-workspace__resource-icon"><NotebookPen size={19} aria-hidden="true" /></span>
              <div>
                <strong>Timestamped notes</strong>
                <span>Capture useful ideas at the right moment.</span>
              </div>
              <CheckCircle2 size={17} aria-hidden="true" />
            </div>
            <div className="bfs-landing-workspace__resource">
              <span className="bfs-landing-workspace__resource-icon"><Target size={19} aria-hidden="true" /></span>
              <div>
                <strong>One next step at a time</strong>
                <span>Know what to focus on as you progress.</span>
              </div>
              <CheckCircle2 size={17} aria-hidden="true" />
            </div>
            <div className="bfs-landing-workspace__footer">
              <span className="bfs-landing-workspace__footer-mark"><Sparkles size={15} aria-hidden="true" /></span>
              <span>A focused learning experience, built around your goal.</span>
            </div>
          </div>
        </div>
      </section>

      <section className="bfs-landing-section bfs-landing-how" id="how-it-works" aria-labelledby="how-title">
        <div className="bfs-landing-shell">
          <div className="bfs-landing-section-heading">
            <span className="bfs-landing-eyebrow">PERSONALIZED IN THREE LAYERS</span>
            <h2 id="how-title">A learning path that starts with you.</h2>
            <p>Share what you want to achieve, where you are starting and the time you can commit. BuddyForStudy uses that context to shape a more relevant learning experience.</p>
          </div>
          <div className="bfs-landing-steps">
            <article className="bfs-landing-step">
              <span className="bfs-landing-step__number">01</span>
              <span className="bfs-landing-step__icon"><Target size={21} aria-hidden="true" /></span>
              <h3>Choose your learning goal</h3>
              <p>Name the technology, skill or role you want to work towards.</p>
            </article>
            <article className="bfs-landing-step">
              <span className="bfs-landing-step__number">02</span>
              <span className="bfs-landing-step__icon"><GraduationCap size={21} aria-hidden="true" /></span>
              <h3>Set your starting point</h3>
              <p>Share your current experience so the path can account for what you already know.</p>
            </article>
            <article className="bfs-landing-step">
              <span className="bfs-landing-step__number">03</span>
              <span className="bfs-landing-step__icon"><Clock3 size={21} aria-hidden="true" /></span>
              <h3>Choose your learning pace</h3>
              <p>Set a realistic study commitment and build a routine around your availability.</p>
            </article>
          </div>
          <div className="bfs-landing-inline-cta">
            <p>You don't need to figure everything out before you begin.</p>
            <button type="button" className="bfs-landing-button bfs-landing-button--compact" onClick={openBuilder}>
              Personalize my learning path <ArrowRight size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
      </section>

      <section className="bfs-landing-section bfs-landing-preview" id="learning-preview" aria-labelledby="preview-title">
        <div className="bfs-landing-shell">
          <div className="bfs-landing-section-heading">
            <span className="bfs-landing-eyebrow">SEE THE LEARNING EXPERIENCE</span>
            <h2 id="preview-title">A clear path, with useful resources at every step.</h2>
            <p>Explore how a structured learning path and focused notes work together. This is an example of the experience—not a generated personal roadmap.</p>
          </div>
          <div className="bfs-landing-preview__frame">
            <div className="bfs-landing-preview__header">
              <div>
                <span className="bfs-landing-preview__label">EXAMPLE LEARNING PATH</span>
                <h3>Java Full Stack Development</h3>
                <p>Beginner · Fundamentals to deployment</p>
              </div>
              <span className="bfs-landing-preview__badge">Example</span>
            </div>
            <div className="bfs-landing-preview__tabs" role="tablist" aria-label="Learning experience preview">
              <button
                type="button"
                role="tab"
                id="landing-roadmap-tab"
                aria-selected={previewTab === "roadmap"}
                aria-controls="landing-preview-panel"
                onClick={() => setPreviewTab("roadmap")}
              >
                <Route size={15} aria-hidden="true" /> Learning stages
              </button>
              <button
                type="button"
                role="tab"
                id="landing-notes-tab"
                aria-selected={previewTab === "notes"}
                aria-controls="landing-preview-panel"
                onClick={() => setPreviewTab("notes")}
              >
                <NotebookPen size={15} aria-hidden="true" /> Timestamped notes
              </button>
            </div>
            <div className="bfs-landing-preview__panel" id="landing-preview-panel" role="tabpanel" aria-labelledby={previewTab === "roadmap" ? "landing-roadmap-tab" : "landing-notes-tab"}>
              {previewTab === "roadmap" ? (
                <div className="bfs-landing-roadmap-list">
                  {roadmapStages.map((stage) => {
                    const isExpanded = expandedStage === stage.number;
                    return (
                      <article className={isExpanded ? "bfs-landing-roadmap-stage is-expanded" : "bfs-landing-roadmap-stage"} key={stage.number}>
                        <button
                          type="button"
                          className="bfs-landing-roadmap-stage__trigger"
                          aria-expanded={isExpanded}
                          onClick={() => setExpandedStage(isExpanded ? "" : stage.number)}
                        >
                          <span className="bfs-landing-roadmap-stage__number">{stage.number}</span>
                          <span className="bfs-landing-roadmap-stage__copy">
                            <strong>{stage.title}</strong>
                            <small>{stage.description}</small>
                          </span>
                          <span className="bfs-landing-roadmap-stage__toggle">{isExpanded ? "−" : "+"}</span>
                        </button>
                        {isExpanded && (
                          <ul className="bfs-landing-roadmap-stage__topics">
                            {stage.topics.map((item) => <li key={item}>{item}</li>)}
                          </ul>
                        )}
                      </article>
                    );
                  })}
                </div>
              ) : (
                <div className="bfs-landing-notes">
                  <div className="bfs-landing-notes__meta">
                    <span>JAVA FUNDAMENTALS</span>
                    <span>Example note format</span>
                  </div>
                  <article className="bfs-landing-note">
                    <span className="bfs-landing-note__time">08:42</span>
                    <div>
                      <h4>Encapsulation</h4>
                      <p>Keep object data protected and expose controlled access through methods.</p>
                    </div>
                  </article>
                  <article className="bfs-landing-note">
                    <span className="bfs-landing-note__time">12:16</span>
                    <div>
                      <h4>Access modifiers</h4>
                      <p>Use visibility rules to define which parts of a class can be accessed.</p>
                    </div>
                  </article>
                  <div className="bfs-landing-notes__practice">
                    <span>TRY IT</span>
                    <p>Create a <code>BankAccount</code> class with deposit and withdrawal methods.</p>
                  </div>
                </div>
              )}
            </div>
            <div className="bfs-landing-preview__foot">
              <span><Layers3 size={15} aria-hidden="true" /> Skills are organized into manageable stages.</span>
              <span><NotebookPen size={15} aria-hidden="true" /> Notes help you retain what matters.</span>
            </div>
          </div>
          <div className="bfs-landing-preview__cta">
            <div>
              <h3>Your learning path should fit your goal—not someone else's playlist.</h3>
              <p>Start with your topic and shape a path around your current level and available time.</p>
            </div>
            <button type="button" className="bfs-landing-button" onClick={openBuilder}>
              Build my free roadmap <ArrowRight size={17} aria-hidden="true" />
            </button>
          </div>
        </div>
      </section>

      <LongFormCourseCarousel />

      <section className="bfs-landing-section bfs-landing-compare" aria-labelledby="compare-title">
        <div className="bfs-landing-shell">
          <div className="bfs-landing-section-heading">
            <span className="bfs-landing-eyebrow">LEARN WITH DIRECTION</span>
            <h2 id="compare-title">Keep the depth of YouTube. Add the structure around it.</h2>
            <p>Great tutorials are everywhere. Knowing what to learn first, what to learn next and how each lesson fits together is the difficult part.</p>
          </div>
          <div className="bfs-landing-compare__grid">
            <article className="bfs-landing-compare-card">
              <span className="bfs-landing-compare-card__eyebrow">WITHOUT A CLEAR PATH</span>
              <h3>More searching. Less learning.</h3>
              <ul>
                <li><span>×</span> Repeatedly search for the next tutorial.</li>
                <li><span>×</span> Save unrelated playlists and bookmarks.</li>
                <li><span>×</span> Take scattered notes across different tools.</li>
                <li><span>×</span> Guess which skill should come next.</li>
              </ul>
            </article>
            <article className="bfs-landing-compare-card bfs-landing-compare-card--featured">
              <span className="bfs-landing-compare-card__eyebrow">WITH BUDDYFORSTUDY</span>
              <h3>One goal. A more focused learning flow.</h3>
              <ul>
                <li><CheckCircle2 size={17} aria-hidden="true" /> Follow a structured learning sequence.</li>
                <li><CheckCircle2 size={17} aria-hidden="true" /> Explore curated long-form resources.</li>
                <li><CheckCircle2 size={17} aria-hidden="true" /> Capture concepts with timestamped notes.</li>
                <li><CheckCircle2 size={17} aria-hidden="true" /> Keep your next learning step visible.</li>
              </ul>
            </article>
          </div>
        </div>
      </section>

      <section className="bfs-landing-section bfs-landing-audience" aria-labelledby="audience-title">
        <div className="bfs-landing-shell">
          <div className="bfs-landing-section-heading">
            <span className="bfs-landing-eyebrow">BUILT FOR YOUR LEARNING JOURNEY</span>
            <h2 id="audience-title">For people who want to build real skills.</h2>
            <p>Whether you're learning independently or alongside your degree, make your next step easier to see.</p>
          </div>
          <div className="bfs-landing-audience__grid">
            {audienceCards.map(({ icon: Icon, title, description }) => (
              <article className="bfs-landing-audience-card" key={title}>
                <span className="bfs-landing-audience-card__icon"><Icon size={22} aria-hidden="true" /></span>
                <h3>{title}</h3>
                <p>{description}</p>
              </article>
            ))}
          </div>
          <div className="bfs-landing-trust-strip">
            <span><CheckCircle2 size={16} aria-hidden="true" /> Personalized learning paths</span>
            <span><CheckCircle2 size={16} aria-hidden="true" /> Curated long-form resources</span>
            <span><CheckCircle2 size={16} aria-hidden="true" /> Timestamped study notes</span>
          </div>
        </div>
      </section>

      <section className="bfs-landing-final-cta" aria-labelledby="final-cta-title">
        <div className="bfs-landing-shell bfs-landing-final-cta__inner">
          <span className="bfs-landing-eyebrow">YOUR NEXT STEP STARTS HERE</span>
          <h2 id="final-cta-title">Your next tutorial shouldn't be a guess.</h2>
          <p>Choose what you want to learn, set your pace and get a clearer path to follow.</p>
          <div className="bfs-landing-final-cta__actions">
            <button type="button" className="bfs-landing-button bfs-landing-button--light" onClick={openBuilder}>
              Build my free roadmap <ArrowRight size={17} aria-hidden="true" />
            </button>
            <Link className="bfs-landing-final-cta__link" to={routes.explore()}>Explore learning paths</Link>
          </div>
          <span className="bfs-landing-final-cta__trust">Free to start · Your goal, your pace, your next step.</span>
        </div>
      </section>
    </div>
  );
}
