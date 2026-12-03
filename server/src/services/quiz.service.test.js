import test from "node:test";
import assert from "node:assert/strict";

process.env.NODE_ENV = "test";
process.env.MONGO_URI ||= "mongodb://127.0.0.1:27017/buddyforstudy_quiz_service_test";
process.env.JWT_SECRET ||= "quiz-service-test-only-secret";
process.env.GEMINI_API_KEY = "";

const { __quizServiceTestHooks, isValidStoredModuleQuiz } = await import("./quiz.service.js");

test("module quiz validator accepts four concise, distinct answer choices", () => {
  const quiz = __quizServiceTestHooks.validateQuiz({
    title: "Java Fundamentals",
    questions: [
      { question: "Which keyword declares a class in Java?", options: ["class", "struct", "module", "record type"], answer: 0, explanation: "Java uses the class keyword." },
      { question: "Which collection stores unique elements?", options: ["List", "Set", "Queue", "ArrayList"], answer: 1, explanation: "A Set does not store duplicates." },
      { question: "Which layer handles HTTP requests in Spring MVC?", options: ["Controller", "Repository", "Entity", "Migration"], answer: 0, explanation: "Controllers handle incoming web requests." }
    ]
  });
  assert.equal(quiz.questions.length, 3);
});

test("module quiz validator rejects paragraph-style or overlong answer options", () => {
  const longOption = "This answer contains a long explanation with multiple steps and detailed context that belongs in an explanation rather than a multiple choice option.";
  assert.throws(() => __quizServiceTestHooks.validateQuiz({
    questions: [
      { question: "Which choice is correct?", options: [longOption, "A", "B", "C"], answer: 0 },
      { question: "Which choice is correct?", options: ["A", "B", "C", "D"], answer: 0 },
      { question: "Which choice is correct?", options: ["A", "B", "C", "D"], answer: 0 }
    ]
  }), /non-concise/i);
});

test("module quiz validator rejects duplicate options and paragraph questions", () => {
  assert.throws(() => __quizServiceTestHooks.validateQuiz({
    questions: [
      { question: "Which one?", options: ["same", "same", "third", "fourth"], answer: 0 },
      { question: "Which one?", options: ["A", "B", "C", "D"], answer: 0 },
      { question: "Which one?", options: ["A", "B", "C", "D"], answer: 0 }
    ]
  }), /duplicate/i);

  const paragraphQuestion = "This question is written as a long paragraph with multiple details, context and several clauses that should be split into a concise question before presenting an assessment.";
  assert.throws(() => __quizServiceTestHooks.validateQuiz({
    questions: [
      { question: paragraphQuestion, options: ["A", "B", "C", "D"], answer: 0 },
      { question: "Which one?", options: ["A", "B", "C", "D"], answer: 0 },
      { question: "Which one?", options: ["A", "B", "C", "D"], answer: 0 }
    ]
  }), /non-concise/i);
});


test("saved roadmap module quizzes are reusable only while their MCQ options remain concise", () => {
  const valid = {
    title: "Java Fundamentals",
    questions: [
      { question: "Which keyword declares a class?", options: ["class", "struct", "module", "enum"], answer: 0, explanation: "Use class in Java." },
      { question: "Which collection prevents duplicates?", options: ["List", "Set", "Queue", "ArrayList"], answer: 1, explanation: "A Set stores unique elements." },
      { question: "Which framework powers Spring Boot?", options: ["Spring", "Django", "Laravel", "Rails"], answer: 0, explanation: "Spring Boot builds on Spring." }
    ]
  };
  assert.equal(isValidStoredModuleQuiz(valid), true);
  assert.equal(isValidStoredModuleQuiz({
    title: "Older HTTP quiz",
    questions: [{ question: "Which protocol powers web APIs?", options: ["HTTP", "CSV"], answer: 0, explanation: "HTTP is used for web APIs." }]
  }), true, "concise older saved quizzes remain usable even if they contain fewer than four choices");
  const stale = structuredClone(valid);
  stale.questions[0].options[0] = "This is a full paragraph with a detailed explanation and multiple steps, not a concise answer option.";
  assert.equal(isValidStoredModuleQuiz(stale), false);
});


test("module quiz validator rejects long explanations and paragraph-sized question stems", () => {
  const validQuestions = [
    { question: "Which keyword declares a class?", options: ["class", "struct", "module", "record"], answer: 0, explanation: "The class keyword declares a Java class." },
    { question: "Which collection stores unique elements?", options: ["List", "Set", "Queue", "ArrayList"], answer: 1, explanation: "A Set prevents duplicate values." },
    { question: "Which layer receives HTTP requests?", options: ["Controller", "Repository", "Entity", "Migration"], answer: 0, explanation: "Controllers receive web requests." }
  ];
  assert.throws(() => __quizServiceTestHooks.validateQuiz({
    questions: validQuestions.map((question, index) => ({
      ...question,
      explanation: index === 0 ? "This explanation is deliberately long. ".repeat(12) : question.explanation
    }))
  }), /invalid explanation/i);
  assert.throws(() => __quizServiceTestHooks.validateQuiz({
    questions: validQuestions.map((question, index) => ({
      ...question,
      question: index === 0 ? "This is a long paragraph describing multiple concepts and procedures that should not appear as one question stem in a short assessment." : question.question
    }))
  }), /non-concise/i);
});
