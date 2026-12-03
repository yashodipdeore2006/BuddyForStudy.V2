import test from "node:test";
import assert from "node:assert/strict";
import { compactCourseLearningContent, compactLearningList, compactLearningText } from "../src/utils/learningContent.js";

test("compactLearningText keeps short copy and clips long copy at a sentence or word boundary", () => {
  assert.equal(compactLearningText("Learn Java basics."), "Learn Java basics.");
  const value = compactLearningText("Learn Java syntax, types, methods, classes, and packages. This second sentence is supporting detail.", { maxChars: 90, maxWords: 12 });
  assert.ok(value.length <= 90);
  assert.ok(value.split(/\\s+/).length <= 12);
  assert.equal(value.includes("This second sentence"), false);
});

test("compactLearningList gives each roadmap point a bounded single idea", () => {
  const long = "Create a complete application with authentication, persistence, validation, testing, deployment, logging, and a detailed technical report.";
  const values = compactLearningList([long, "Spring Boot", "Spring Boot", "JPA"], { maxItems: 3, maxChars: 70, maxWords: 10 });
  assert.equal(values.length, 3);
  assert.ok(values.every((item) => item.length <= 70 && item.split(/\\s+/).length <= 10));
});

test("saved course projection compacts descriptions, topic lists, project briefs and quiz instructions", () => {
  const long = "This is an unnecessarily long paragraph with multiple details, explanations, and implementation notes. Another sentence adds more background that should be excluded from the compact learner view.";
  const course = compactCourseLearningContent({
    title: long,
    description: long,
    learningOutcomes: [long],
    modules: [{
      title: long,
      description: long,
      lessons: [{
        title: long,
        description: long,
        tutorial: { content: long, requiredTopics: [long, "JDK setup"] },
        project: { description: long, instructions: [long, long, long].join("\\n"), objectives: [long] },
        quiz: { instructions: long, focusTopics: [long] }
      }]
    }]
  });
  const lesson = course.modules[0].lessons[0];
  assert.ok(course.description.length <= 220);
  assert.ok(course.modules[0].description.length <= 170);
  assert.ok(lesson.description.length <= 180);
  assert.ok(lesson.tutorial.content.length <= 320);
  assert.ok(lesson.project.instructions.length <= 520);
  assert.ok(lesson.project.objectives.every((item) => item.length <= 100));
  assert.ok(lesson.quiz.instructions.length <= 145);
  assert.equal(lesson.description.includes("Another sentence"), false);
});
