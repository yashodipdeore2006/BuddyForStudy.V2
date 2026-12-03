function plainQuestion(question) {
  return question && typeof question.toObject === "function" ? question.toObject() : (question || {});
}

function plainOption(option) {
  return option && typeof option.toObject === "function" ? option.toObject() : (option || {});
}

function isCompactQuestionText(value) {
  const text = String(value || "").trim();
  return Boolean(text) && text.length <= 160 && !/[\r\n]/.test(text) &&
    text.split(/\s+/).filter(Boolean).length <= 20 && (text.match(/[.!?]/g) || []).length <= 1;
}

function isCompactOptionText(value) {
  const text = String(value || "").trim();
  return Boolean(text) && text.length <= 100 && !/[\r\n]/.test(text) &&
    text.split(/\s+/).filter(Boolean).length <= 12 && (text.match(/[.!?]/g) || []).length <= 1;
}

function isCompactExplanation(value) {
  const text = String(value || "").trim();
  return text.length <= 240 && text.split(/\s+/).filter(Boolean).length <= 35 &&
    !/[\r\n]/.test(text) && (text.match(/[.!?]/g) || []).length <= 2;
}

function isValidPublicQuizQuestion(rawQuestion) {
  const question = plainQuestion(rawQuestion);
  const options = Array.isArray(question.options) ? question.options.map(plainOption) : [];
  return isCompactQuestionText(question.question) &&
    options.length >= 2 && options.length <= 4 &&
    options.every((option) => isCompactOptionText(option.text)) &&
    isCompactExplanation(question.explanation || "");
}

// New shared question-bank records must satisfy the full four-option MCQ contract.
export function isConciseQuizQuestion(rawQuestion) {
  const question = plainQuestion(rawQuestion);
  const questionText = String(question.question || "").trim();
  if (!question.id || !isCompactQuestionText(questionText)) return false;
  const options = Array.isArray(question.options) ? question.options.map(plainOption) : [];
  if (options.length !== 4) return false;
  const optionIds = options.map((option) => String(option.id || "").trim());
  const optionTexts = options.map((option) => String(option.text || "").trim());
  const normalizedTexts = optionTexts.map((value) => value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim());
  if (optionIds.some((value) => !value) || optionTexts.some((value) => !isCompactOptionText(value))) return false;
  if (new Set(optionIds).size !== 4 || new Set(normalizedTexts).size !== 4) return false;
  if (!optionIds.includes(String(question.correctOptionId || ""))) return false;
  return isCompactExplanation(question.explanation);
}

export function toPublicQuizQuestion(question) {
  const value = plainQuestion(question);
  return {
    id: String(value.id || ""),
    ...(value.topic ? { topic: String(value.topic) } : {}),
    question: String(value.question || ""),
    options: (Array.isArray(value.options) ? value.options : []).map((option) => {
      const item = option && typeof option.toObject === "function" ? option.toObject() : (option || {});
      return { id: String(item.id || ""), text: String(item.text || "") };
    })
  };
}

export function toPublicQuiz(quiz) {
  const value = quiz && typeof quiz.toObject === "function" ? quiz.toObject() : (quiz || {});
  const questions = (Array.isArray(value.questions) ? value.questions : [])
    .filter(isValidPublicQuizQuestion)
    .map(toPublicQuizQuestion);
  return {
    ...(value.scope ? { scope: value.scope } : {}),
    ...(value.title ? { title: String(value.title).slice(0, 100) } : {}),
    ...(value.instructions ? { instructions: String(value.instructions).replace(/\s+/g, " ").trim().slice(0, 145) } : {}),
    questionCount: questions.length,
    passingScore: Number(value.passingScore ?? 70),
    ...(Array.isArray(value.focusTopics) ? { focusTopics: value.focusTopics.filter(isCompactOptionText).slice(0, 12) } : {}),
    ...(value.generatedAt ? { generatedAt: value.generatedAt } : {}),
    questions
  };
}

export function gradeQuizSubmission(questions, answers = {}, passingScore = 70) {
  const list = Array.isArray(questions) ? questions : [];
  const results = list.map((rawQuestion) => {
    const question = plainQuestion(rawQuestion);
    const questionId = String(question.id || "");
    const selectedOptionId = typeof answers?.[questionId] === "string" ? answers[questionId] : "";
    const options = Array.isArray(question.options) ? question.options.map((option) =>
      option && typeof option.toObject === "function" ? option.toObject() : option
    ) : [];
    const validSelection = options.some((option) => String(option?.id || "") === selectedOptionId);
    const isCorrect = validSelection && selectedOptionId === String(question.correctOptionId || "");
    return {
      questionId,
      selectedOptionId: selectedOptionId || null,
      correctOptionId: String(question.correctOptionId || ""),
      isCorrect,
      explanation: String(question.explanation || "")
    };
  });
  const correctCount = results.filter((result) => result.isCorrect).length;
  const questionCount = results.length;
  const score = questionCount ? Math.round((correctCount / questionCount) * 100) : 0;
  const threshold = Number(passingScore);
  const normalizedPassingScore = Number.isFinite(threshold) ? Math.min(100, Math.max(0, threshold)) : 70;
  return {
    score,
    passed: questionCount > 0 && score >= normalizedPassingScore,
    correctCount,
    questionCount,
    results
  };
}

export function normalizeQuizAnswers(questions, answers = {}, questionIdPrefix = "") {
  const list = Array.isArray(questions) ? questions : [];
  if (!list.length) return { valid: false, questionId: "" };
  const normalized = {};
  for (const rawQuestion of list) {
    const question = plainQuestion(rawQuestion);
    const questionId = String(question.id || "");
    if (!questionId) return { valid: false, questionId: "" };
    const answerKey = questionIdPrefix + questionId;
    const selectedOptionId = typeof answers?.[answerKey] === "string" ? answers[answerKey] : "";
    const options = Array.isArray(question.options) ? question.options.map((option) =>
      option && typeof option.toObject === "function" ? option.toObject() : option
    ) : [];
    if (!selectedOptionId || !options.some((option) => String(option?.id || "") === selectedOptionId)) {
      return { valid: false, questionId: answerKey };
    }
    normalized[questionId] = selectedOptionId;
  }
  return { valid: true, answers: normalized };
}
