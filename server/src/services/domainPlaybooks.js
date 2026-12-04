export const domainPlaybooks = Object.freeze({
  java_full_stack: [
    "For Java Full Stack Web Development requests, keep the curriculum specific to Java on the backend. The core backend stack is Java, object-oriented programming, collections/generics/streams, SQL, JDBC, JPA and Hibernate, Spring Framework, Spring Boot, REST APIs, Spring Security, testing, and deployment.",
    "Do not substitute JavaScript/TypeScript backend frameworks such as Node.js or Express.js for Java/Spring. Frontend HTML, CSS and JavaScript are complementary web skills; React may be included as a frontend option when appropriate, but TypeScript is not a required core stage unless the learner explicitly requests it.",
    "Sequence Java foundations before OOP, collections, data structures, database access, JPA and Hibernate and Spring Boot. Teach REST API design and validation before Spring Security and production deployment.",
    "Include Git/GitHub, Maven or Gradle, JUnit/Mockito, Docker, CI/CD, environment configuration and production debugging where appropriate.",
    "Never include unrelated school subjects such as Chemistry or Biology in a Java Full Stack curriculum. Preserve the requested Java Full Stack subject in module titles, descriptions, skills, capstone projects and resource-search queries.",
    "End a complete Java Full Stack path with a portfolio-grade application using Spring Boot, a relational database, a responsive browser frontend, authentication/authorization, tests and deployment. Generate Java/Spring-specific long-form tutorial search queries for each stage."
  ].join(String.fromCharCode(10)),
  software_web: [
    "For software/web/full-stack learning paths, explicitly include a Git & GitHub workflow stage after the core programming/foundation stage and before heavy framework work. Teach repositories, branches, commits, pull requests, issues, README/documentation, code review, and collaborative workflow.",
    "For web/full-stack paths, include production readiness: HTTP and APIs, validation, authentication/authorization, security basics, testing/debugging, environment configuration, deployment, monitoring, and performance where relevant.",
    "Also teach software engineering fundamentals that transfer across stacks: clean code, debugging strategy, API contracts/documentation, data modeling, security, testing strategy, deployment, observability, performance trade-offs, and basic system design when relevant.",
    "At the END of a web/full-stack curriculum, provide 1-2 portfolio-grade capstone projects that combine the major technologies. For MERN, these must be full-stack MERN applications. Generate one strong YouTube search query per capstone for a long-form project build tutorial."
  ].join("\n"),
  programming: [
    "For broad programming-language requests such as Python, Java, JavaScript, or C++, generate a complete prerequisite-ordered curriculum, not one generic skill or one video.",
    "For Python, cover environment/setup and syntax, control flow and functions, data structures and problem solving, object-oriented programming, files/exceptions/modules, packages/testing/APIs, and automation or practical applications. Omit or move past stages the learner explicitly marks as already known.",
    "Target 6-9 distinct skill modules for a broad beginner or complete-learning-path request. Every module needs multiple concrete topics, a lesson-specific search query, a knowledge check, and practical exercises; add projects at meaningful milestones.",
    "Search separately for each lesson/module. Prefer structured playlists with multiple playable lessons or focused long-form tutorials that match the requested language, level, and topic. Never present one short video as a complete multi-hour course."
  ].join("\n"),
  data: [
    "Preserve the user's requested topic precisely. Do not silently replace Data Analytics with Data Science, or substitute a neighboring discipline just because the topics overlap.",
    "If the request is a course-search phrase such as 'data analytics full course', interpret 'full course' as a completeness preference, not as a different subject.",
    "For Data Analytics requests, generate a complete Data Analytics curriculum rather than a generic Data Science curriculum. It must cover spreadsheet analysis (Excel), SQL and relational querying, descriptive statistics and probability basics, Python for analytics, NumPy and Pandas, data cleaning and exploratory data analysis, data visualization foundations, a dedicated Power BI module (Power Query, modelling, DAX, reports and dashboards), a separate dedicated Tableau module (data connections, calculated fields, dashboards and stories), AI-powered data analysis (AI-assisted SQL/Python, automated EDA, insight drafting, validation and privacy), business metrics and communicating insights, and portfolio projects.",
    "Do not combine Power BI and Tableau into one vague module and do not treat a single generic visualization lesson as coverage of either tool. If the learner asks for a complete path, include both tools unless the learner explicitly excludes one.",
    "AI-powered data analysis is a distinct modern analytics capability, not a substitute for statistics, SQL, Python or BI fundamentals. Teach learners to verify generated queries, calculations and claims against source data and document privacy limitations.",
    "For a broad career or full-course request such as Data Analytics, target 10-12 ordered skill modules unless the learner explicitly says they already know or want to skip parts. Each module must contain multiple concrete topics, a lesson-specific long-form tutorial search query, a knowledge check and applied practice at meaningful milestones. Include a final capstone that uses a realistic dataset and ends with actionable business recommendations.",
    "Never append a second generic short 'learning path' module that repeats the skill modules already present. Revision material belongs inside the relevant module or an explicitly optional revision section."
  ].join("\n"),
  exam: "Build an exam-oriented learning path only from the supplied exam and syllabus context. Clearly distinguish user-provided syllabus items from typical topics.",
  language: "Sequence language learning from foundations through guided practice, comprehension, production, and review appropriate to the learner's level.",
  creative: "Sequence creative learning from foundational concepts through deliberate practice, critique, and a portfolio-ready applied project.",
  general: "Create a balanced prerequisite-ordered curriculum tailored to the requested topic without imposing an unrelated domain's technologies."
});
export function resolveRoadmapDomain({ domain, topic } = {}) {
  const value = String(topic || "").toLowerCase();
  if (/(^|[^a-z])java($|[^a-z])/.test(value) && !/javascript/.test(value) && /ful{1,2}[\s-]?stack|web development|spring boot|java developer/.test(value)) return "java_full_stack";
  const requested = String(domain || "").trim().toLowerCase().replace(/-/g, "_");
  if (Object.hasOwn(domainPlaybooks, requested) && requested !== "general") return requested;
  if (/data analytics|data analyst|business intelligence|power bi|tableau|pandas|data cleaning/.test(value)) return "data";
  if (/exam|certification|syllabus|test preparation/.test(value)) return "exam";
  if (/language|english speaking|grammar|vocabulary|spanish|french/.test(value)) return "language";
  if (/design|drawing|photography|music|creative|video editing/.test(value)) return "creative";
  if (/mern|mean|full.?stack|web development|frontend|backend|react|node\.js|express|next\.js|java full stack|\.net|web app/.test(value)) return "software_web";
  if (/\bpython\b|\bjavascript\b|\btypescript\b|\bjava\b|\bc\+\+\b|\bc\b|programming|coding|software engineering|developer/.test(value)) return "programming";
  if (/software engineering/.test(value)) return "software_web";
  return "general";
}

export function composeRoadmapPrompt({ basePrompt, domain, topic, skills = [] } = {}) {
  const selectedDomain = resolveRoadmapDomain({ domain, topic });
  const relevant = skills.slice(0, 40).map((skill) => ({ id: skill.id, name: skill.name, domain: skill.domain || selectedDomain }));
  const registryInstruction = [
    "CANONICAL SKILL REGISTRY: Reuse the listed canonical IDs when a generated skill is the same skill. Set that skill's id to the canonical ID. Do not create a new ID for a synonym or spelling variation.",
    "Relevant canonical skills (reuse IDs when the skill is the same):",
    JSON.stringify(relevant)
  ].join("\n");
  return [String(basePrompt || "").trim(), "DOMAIN PLAYBOOK (" + selectedDomain + "):\n" + domainPlaybooks[selectedDomain], registryInstruction]
    .filter(Boolean).join("\n\n");
}
