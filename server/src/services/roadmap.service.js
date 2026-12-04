import { LearningRoadmap } from "../models/LearningRoadmap.js";
import { generateModuleQuiz, isValidStoredModuleQuiz } from "./quiz.service.js";
import { sanitizeLearningRoadmap } from "../utils/roadmapSecurity.js";

function flattenLessons(course) {
  let order = 0;
  return (course.modules || []).flatMap((module) =>
    (module.lessons || []).map((lesson) => ({
      lessonId: String(lesson.id || lesson._id || `module-${module.order || "x"}-lesson-${lesson.order || (++order)}`),
      title: lesson.title,
      type: lesson.type,
      moduleTitle: module.title,
      order: ++order
    }))
  );
}

function decorate(roadmap) {
  const data = sanitizeLearningRoadmap(roadmap);
  const total = data.lessons?.length || 0;
  const completed = data.completedLessonIds?.length || 0;
  return { ...data, progress: { completedCount: completed, totalLessons: total, percentage: total ? Math.round((completed / total) * 100) : 0 } };
}

export async function saveRoadmap(userId, input) {
  const roadmap = await LearningRoadmap.create({
    user: userId, query: input.query, canonicalTopic: input.canonicalTopic,
    intent: input.intent, careerOutcome: input.careerOutcome,
    level: input.course.level || input.level || "Beginner",
    course: input.course, skillGraph: input.skillGraph || [], personalization: input.personalization || {},
    lessons: flattenLessons(input.course)
  });
  return decorate(roadmap);
}

export async function listRoadmaps(userId) {
  const roadmaps = await LearningRoadmap.find({ user: userId }).sort({ updatedAt: -1 }).lean();
  return roadmaps.map(decorate);
}

export async function deleteRoadmap(userId, roadmapId) {
  const deleted = await LearningRoadmap.findOneAndDelete({ _id: roadmapId, user: userId });
  if (!deleted) {
    const error = new Error("Learning roadmap not found");
    error.status = 404;
    throw error;
  }
  return { id: String(deleted._id) };
}

export async function getRoadmap(userId, roadmapId) {
  const roadmap = await LearningRoadmap.findOne({ _id: roadmapId, user: userId });
  if (!roadmap) { const error = new Error("Learning roadmap not found"); error.status = 404; throw error; }
  roadmap.lastAccessedAt = new Date();
  await roadmap.save();
  return decorate(roadmap);
}

export async function completeLesson(userId, roadmapId, lessonId) {
  const roadmap = await LearningRoadmap.findOne({ _id: roadmapId, user: userId });
  if (!roadmap) { const error = new Error("Learning roadmap not found"); error.status = 404; throw error; }
  if (!roadmap.lessons.some((lesson) => lesson.lessonId === lessonId)) {
    const error = new Error("Roadmap lesson not found"); error.status = 404; throw error;
  }
  if (!roadmap.completedLessonIds.includes(lessonId)) roadmap.completedLessonIds.push(lessonId);
  roadmap.lastLessonId = lessonId;
  roadmap.lastAccessedAt = new Date();
  if (roadmap.completedLessonIds.length >= roadmap.lessons.length && roadmap.lessons.length) {
    roadmap.status = "completed";
    roadmap.completedAt ||= new Date();
  }
  await roadmap.save();
  return decorate(roadmap);
}

export async function generateModuleQuizForRoadmap(userId, roadmapId, moduleIndex) {
  const roadmap = await LearningRoadmap.findOne({ _id: roadmapId, user: userId });
  if (!roadmap) { const error = new Error("Learning roadmap not found"); error.status = 404; throw error; }
  const module = roadmap.course?.modules?.[moduleIndex];
  if (!module) { const error = new Error("Roadmap module not found"); error.status = 404; throw error; }
  // Saved roadmaps may contain MCQs generated before concise-option validation
  // was introduced. Regenerate those once rather than serving paragraph answers forever.
  if (module.quiz?.questions?.length && isValidStoredModuleQuiz(module.quiz)) return decorate(roadmap);

  module.quiz = await generateModuleQuiz({ module, courseTitle: roadmap.course.title, level: roadmap.level });
  roadmap.markModified("course.modules");
  roadmap.lastAccessedAt = new Date();
  await roadmap.save();
  return decorate(roadmap);
}

export async function submitQuiz(userId, roadmapId, moduleIndex, answers) {
  const roadmap = await LearningRoadmap.findOne({ _id: roadmapId, user: userId });
  if (!roadmap) { const error = new Error("Learning roadmap not found"); error.status = 404; throw error; }
  const quiz = roadmap.course?.modules?.[moduleIndex]?.quiz;
  if (!quiz?.questions?.length) { const error = new Error("Quiz not found for this module"); error.status = 404; throw error; }
  if (answers.length !== quiz.questions.length) { const error = new Error("Answer all quiz questions before submitting"); error.status = 400; throw error; }
  const score = answers.reduce((total, answer, index) => total + (Number(answer) === Number(quiz.questions[index].answer) ? 1 : 0), 0);
  roadmap.quizAttempts.push({ moduleIndex, score, total: quiz.questions.length, answers });
  const percentage = Math.round((score / quiz.questions.length) * 100);
  const moduleTitle = roadmap.course?.modules?.[moduleIndex]?.title || `Module ${moduleIndex + 1}`;
  const recommendation = percentage < 50
    ? { action: "reinforce", message: `Review ${moduleTitle} before moving forward. Focus on the concepts you missed.` }
    : percentage < 80
      ? { action: "practice", message: `Do one more practice task for ${moduleTitle}, then continue to the next stage.` }
      : { action: "advance", message: `You have demonstrated strong understanding of ${moduleTitle}. Continue to the next stage.` };
  roadmap.adaptiveState = {
    lastQuiz: { moduleIndex, score, total: quiz.questions.length, percentage, attemptedAt: new Date() },
    recommendation
  };
  roadmap.lastAccessedAt = new Date();
  await roadmap.save();
  return decorate(roadmap);
}
