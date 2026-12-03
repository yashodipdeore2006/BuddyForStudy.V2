import { GoogleGenAI } from "@google/genai";
import { env } from "../config/env.js";
import { resolveGeminiThinkingLevel } from "../utils/geminiThinking.js";

const geminiClient = env.geminiApiKey ? new GoogleGenAI({ apiKey: env.geminiApiKey }) : null;

function parseJson(raw) {
  const normalized = String(raw || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  try { return JSON.parse(normalized); } catch {
    const first = normalized.indexOf("{");
    const last = normalized.lastIndexOf("}");
    if (first !== -1 && last > first) return JSON.parse(normalized.slice(first, last + 1));
    const error = new Error("Gemini quiz provider returned invalid JSON");
    error.status = 502;
    throw error;
  }
}

function isConciseOption(value) {
  const text = String(value || "").trim();
  if (!text || text.length > 100 || text.includes(String.fromCharCode(10)) || text.includes(String.fromCharCode(13))) return false;
  if (text.split(/\\s+/).filter(Boolean).length > 12) return false;
  return (text.match(/[.!?]/g) || []).length <= 1;
}

function validateQuiz(value) {
  if (!value || !Array.isArray(value.questions) || value.questions.length < 3 || value.questions.length > 5) {
    throw Object.assign(new Error("Gemini returned an invalid quiz"), { status: 502 });
  }
  const questions = value.questions.map((question, index) => {
    const questionText = String(question?.question || "").trim();
    if (!questionText || questionText.length > 160 || questionText.includes(String.fromCharCode(10)) || questionText.includes(String.fromCharCode(13)) ||
        questionText.split(/\\s+/).filter(Boolean).length > 20 || (questionText.match(/[.!?]/g) || []).length > 1 ||
        !Array.isArray(question.options) || question.options.length !== 4 || !question.options.every(isConciseOption)) {
      throw Object.assign(new Error("Gemini returned an invalid or non-concise quiz question at index " + index), { status: 502 });
    }
    const normalizedOptions = question.options.map((option) => String(option).trim().toLowerCase().replace(/[^a-z0-9]+/g, " "));
    if (new Set(normalizedOptions).size !== 4) {
      throw Object.assign(new Error("Gemini returned duplicate quiz options at question " + (index + 1)), { status: 502 });
    }
    const answer = Number(question.answer);
    if (!Number.isInteger(answer) || answer < 0 || answer > 3) {
      throw Object.assign(new Error("Gemini returned an invalid answer index at question " + (index + 1)), { status: 502 });
    }
    const explanation = String(question.explanation || "");
    if (explanation.length > 240 || explanation.split(/\\s+/).filter(Boolean).length > 35 ||
        explanation.includes(String.fromCharCode(10)) || explanation.includes(String.fromCharCode(13)) ||
        (explanation.match(/[.!?]/g) || []).length > 2) {
      throw Object.assign(new Error("Gemini returned an invalid explanation at question " + (index + 1)), { status: 502 });
    }
    return { question: questionText, options: question.options.map((option) => String(option).trim()), answer, explanation };
  });
  return { title: String(value.title || "Module Quiz"), questions };
}

export function isValidStoredModuleQuiz(value) {
  const questions = Array.isArray(value?.questions) ? value.questions : [];
  if (!questions.length || questions.length > 15) return false;
  return questions.every((question) => {
    const questionText = String(question?.question || "").trim();
    const options = Array.isArray(question?.options) ? question.options.map((option) => String(option || "").trim()) : [];
    const normalizedOptions = options.map((option) => option.toLowerCase().replace(/[^a-z0-9]+/g, " "));
    const answer = Number(question?.answer);
    const explanation = String(question?.explanation || "");
    return Boolean(questionText) &&
      questionText.length <= 160 &&
      !/[\\r\\n]/.test(questionText) &&
      questionText.split(/\\s+/).filter(Boolean).length <= 20 &&
      (questionText.match(/[.!?]/g) || []).length <= 1 &&
      options.length >= 2 && options.length <= 4 &&
      options.every(isConciseOption) &&
      new Set(normalizedOptions).size === options.length &&
      Number.isInteger(answer) && answer >= 0 && answer < options.length &&
      explanation.length <= 240 &&
      explanation.split(/\\s+/).filter(Boolean).length <= 35 &&
      !/[\\r\\n]/.test(explanation) &&
      (explanation.match(/[.!?]/g) || []).length <= 2;
  });
}

export async function generateModuleQuiz({ module, courseTitle, level = "Beginner" }) {
  if (!geminiClient) {
    const error = new Error("Gemini quiz provider is not configured");
    error.status = 503;
    throw error;
  }

  const lessons = (module.lessons || []).map((lesson) => ({
    title: lesson.title,
    type: lesson.type,
    description: lesson.description,
    topics: lesson.tutorial?.requiredTopics || [],
    project: lesson.project?.objectives || []
  }));

  const prompt = [
    "You are BuddyForStudy quiz generator.",
    "",
    "Course: " + courseTitle,
    "Module: " + module.title,
    "Learner level: " + level,
    "",
    "Create 5 multiple-choice questions using ONLY the learning material below.",
    "Do not test topics that are not present in the module.",
    "Questions should test understanding, not trivia.",
    "Each question must have exactly four plausible options and exactly one correct answer.",
    "Each option must be a concise answer choice of at most 12 words and 100 characters. Never use a paragraph, definition, explanation, or multi-sentence option.",
    "Each question must be one sentence of at most 20 words and 160 characters; each explanation must be at most 35 words and 240 characters.",
    "The answer field must be the zero-based option index.",
    "Return ONLY valid JSON.",
    "",
    "Learning material:",
    JSON.stringify(lessons)
  ].join("\n");

  let lastError;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const response = await geminiClient.models.generateContent({
        model: env.geminiModel,
        contents: prompt,
        config: {
          systemInstruction: "Return only valid JSON. No Markdown fences or commentary.",
          responseMimeType: "application/json",
          thinkingConfig: { thinkingLevel: resolveGeminiThinkingLevel(env.geminiModel, "MINIMAL") },
          maxOutputTokens: 5000
        }
      });
      return validateQuiz(parseJson(response.text));
    } catch (error) {
      lastError = error;
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 1200));
    }
  }
  const raw = String(lastError?.message || lastError || "");
  if (/429|RESOURCE_EXHAUSTED|quota/i.test(raw)) {
    const error = new Error("Quiz generation is temporarily unavailable because the Gemini API quota has been reached. Please try again later.");
    error.status = 429;
    throw error;
  }
  throw lastError;
}

export const __quizServiceTestHooks = Object.freeze({
  isConciseOption,
  validateQuiz,
  isValidStoredModuleQuiz
});
