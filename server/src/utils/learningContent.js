const WORDS = /\\S+/g;

function wordCount(value) {
  return (String(value || "").match(WORDS) || []).length;
}

function truncateAtWordBoundary(value, maxChars, maxWords) {
  const words = String(value || "").split(/\\s+/).filter(Boolean);
  const kept = [];
  for (const word of words) {
    if (kept.length >= maxWords) break;
    const candidate = [...kept, word].join(" ");
    if (candidate.length > maxChars) break;
    kept.push(word);
  }
  let output = kept.join(" ").replace(/[,:;—-]+$/, "").trim();
  if (!output) output = String(value || "").slice(0, maxChars).trim();
  if (output.length < String(value || "").trim().length && output.length < maxChars) output += "…";
  return output.slice(0, maxChars);
}

/**
 * Converts generated free text into a compact learner-facing summary.
 * Long paragraphs are reduced to their first complete sentence, then bounded
 * by both character and word count. Short content is preserved verbatim.
 */
export function compactLearningText(value, { maxChars = 180, maxWords = 24, fallback = "" } = {}) {
  const normalized = String(value ?? "")
    .replace(/\\s+/g, " ")
    .replace(/^[\\s•*#-]+/, "")
    .trim();
  if (!normalized) return fallback;
  if (normalized.length <= maxChars && wordCount(normalized) <= maxWords) return normalized;

  const firstSentence = normalized.match(/^.*?[.!?](?:\\s|$)/)?.[0]?.trim() || normalized;
  const candidate = firstSentence || normalized;
  if (candidate.length <= maxChars && wordCount(candidate) <= maxWords) return candidate;
  return truncateAtWordBoundary(candidate, maxChars, maxWords);
}

export function compactLearningList(values, { maxItems = 8, maxChars = 100, maxWords = 14 } = {}) {
  if (!Array.isArray(values)) return [];
  const seen = new Set();
  const output = [];
  for (const value of values) {
    const text = compactLearningText(value, { maxChars, maxWords });
    const key = text.toLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    output.push(text);
    if (output.length >= maxItems) break;
  }
  return output;
}

function compactInstructions(value) {
  const parts = String(value || "")
    .split(/[\\r\\n]+|\\s+\\|\\s+/)
    .map((item) => item.replace(/^\\s*(?:[-*•]|\\d+[.)])\\s*/, "").trim())
    .filter(Boolean)
    .slice(0, 5)
    .map((item) => compactLearningText(item, { maxChars: 118, maxWords: 16 }))
    .filter(Boolean);
  if (parts.length) return parts.join("\\n").slice(0, 520);
  return compactLearningText(value, { maxChars: 260, maxWords: 38 });
}

function compactProject(project = {}) {
  if (!project || typeof project !== "object") return project;
  return {
    ...project,
    description: compactLearningText(project.description, { maxChars: 170, maxWords: 22 }),
    realWorldScenario: compactLearningText(project.realWorldScenario, { maxChars: 180, maxWords: 24 }),
    objectives: compactLearningList(project.objectives, { maxItems: 8, maxChars: 100, maxWords: 14 }),
    requirements: compactLearningList(project.requirements, { maxItems: 8, maxChars: 100, maxWords: 14 }),
    instructions: compactInstructions(project.instructions),
    expectedOutcome: compactLearningText(project.expectedOutcome, { maxChars: 170, maxWords: 22 }),
    features: compactLearningList(project.features, { maxItems: 8, maxChars: 100, maxWords: 14 }),
    architecture: compactLearningList(project.architecture, { maxItems: 8, maxChars: 100, maxWords: 14 }),
    milestones: compactLearningList(project.milestones, { maxItems: 8, maxChars: 105, maxWords: 15 }),
    testingChecklist: compactLearningList(project.testingChecklist, { maxItems: 8, maxChars: 105, maxWords: 15 }),
    industrySkills: compactLearningList(project.industrySkills, { maxItems: 10, maxChars: 60, maxWords: 8 }),
    githubWorkflow: compactLearningList(project.githubWorkflow, { maxItems: 8, maxChars: 105, maxWords: 15 })
  };
}

/**
 * Applies the same display limits to newly generated content and older saved
 * courses before learner-facing course/roadmap APIs return them.
 */
export function compactCourseLearningContent(course) {
  if (!course || typeof course !== "object") return course;
  const value = course.toObject ? course.toObject() : course;
  return {
    ...value,
    title: compactLearningText(value.title, { maxChars: 110, maxWords: 12, fallback: "Learning course" }),
    description: compactLearningText(value.description, { maxChars: 220, maxWords: 30 }),
    learningOutcomes: compactLearningList(value.learningOutcomes, { maxItems: 6, maxChars: 145, maxWords: 20 }),
    modules: (Array.isArray(value.modules) ? value.modules : []).map((module) => ({
      ...module,
      title: compactLearningText(module.title, { maxChars: 95, maxWords: 11, fallback: "Learning module" }),
      description: compactLearningText(module.description, { maxChars: 170, maxWords: 22 }),
      lessons: (Array.isArray(module.lessons) ? module.lessons : []).map((lesson) => ({
        ...lesson,
        title: compactLearningText(lesson.title, { maxChars: 115, maxWords: 13, fallback: "Learning lesson" }),
        description: compactLearningText(lesson.description, { maxChars: 180, maxWords: 24 }),
        tutorial: lesson.tutorial ? {
          ...lesson.tutorial,
          content: compactLearningText(lesson.tutorial.content, { maxChars: 320, maxWords: 42 }),
          requiredTopics: compactLearningList(lesson.tutorial.requiredTopics, { maxItems: 10, maxChars: 90, maxWords: 12 })
        } : lesson.tutorial,
        project: lesson.project ? compactProject(lesson.project) : lesson.project,
        quiz: lesson.quiz ? {
          ...lesson.quiz,
          instructions: compactLearningText(lesson.quiz.instructions, { maxChars: 145, maxWords: 20 }),
          focusTopics: compactLearningList(lesson.quiz.focusTopics, { maxItems: 12, maxChars: 90, maxWords: 12 })
        } : lesson.quiz
      }))
    })),
    roadmap: value.roadmap ? {
      ...value.roadmap,
      stages: (Array.isArray(value.roadmap.stages) ? value.roadmap.stages : []).map((stage) => ({
        ...stage,
        title: compactLearningText(stage.title, { maxChars: 95, maxWords: 11 }),
        outcome: compactLearningText(stage.outcome, { maxChars: 160, maxWords: 22 }),
        skills: compactLearningList(stage.skills, { maxItems: 6, maxChars: 80, maxWords: 10 })
      }))
    } : value.roadmap
  };
}
