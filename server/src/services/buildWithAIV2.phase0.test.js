import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import {
  fixedGeminiRoadmapResponse,
  mockMernSyllabusResponse,
  mockMernYouTubeVideos,
  phase0ExpectedSnapshots
} from "./__fixtures__/buildWithAIV2.phase0.fixtures.js";

const envKeys = [
  "NODE_ENV",
  "MONGO_URI",
  "JWT_SECRET",
  "GEMINI_API_KEY",
  "YOUTUBE_API_KEY",
  "REDIS_URL",
  "USE_CURATION_ENGINE_FOR_AI",
  "INTENT_V2",
  "ASYNC_ROADMAP",
  "YT_COMBINED_SEARCH",
  "ENABLE_TRUSTED_CHANNELS",
  "YT_DAILY_QUOTA_BUDGET",
  "YT_SEARCH_DAILY_LIMIT",
  "YT_SOFT_LIMIT_PCT",
  "NODE_CACHE_TTL_DAYS",
  "NODE_CONCURRENCY",
  "AI_PRIVATE_COURSES_SKIP_REVIEW",
  "NODE_CACHE_TTL_DAYS"
];
const originalEnv = new Map(envKeys.map((key) => [key, process.env[key]]));
const originalFetch = globalThis.fetch;
const providerCalls = [];
let env;
let curateNormalSearch;
let buildCourse;
let originalModelMethods = [];
let resetQuotaAdapters;

function jsonResponse(value) {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "content-type": "application/json" }
  });
}

function youtubeSearchItem(video) {
  return {
    id: { kind: "youtube#video", videoId: video.id },
    snippet: {
      title: video.title,
      description: video.description,
      channelId: video.channelId,
      channelTitle: video.channelTitle,
      publishedAt: video.publishedAt,
      thumbnails: { high: { url: "https://mock.example.test/" + video.id + ".jpg" } },
      defaultLanguage: "en"
    }
  };
}

function youtubeVideoDetails(video) {
  return {
    id: video.id,
    snippet: {
      title: video.title,
      description: video.description,
      channelId: video.channelId,
      channelTitle: video.channelTitle,
      publishedAt: video.publishedAt,
      tags: video.tags,
      thumbnails: { high: { url: "https://mock.example.test/" + video.id + ".jpg" } },
      defaultLanguage: "en",
      defaultAudioLanguage: video.defaultAudioLanguage || ""
    },
    contentDetails: { duration: video.duration },
    statistics: {
      viewCount: String(video.views),
      likeCount: String(video.likes),
      commentCount: "500"
    },
    status: { privacyStatus: "public", embeddable: true }
  };
}

async function mockedProviderFetch(input, init = {}) {
  const url = new URL(typeof input === "string" || input instanceof URL ? String(input) : input.url);
  const hostname = url.hostname;
  const endpoint = url.pathname.split("/").filter(Boolean).at(-1);
  const params = url.searchParams;

  if (hostname === "www.googleapis.com" && url.pathname.includes("/youtube/v3/")) {
    providerCalls.push({ provider: "youtube", endpoint, type: params.get("type") || "" });

    if (endpoint === "search") {
      if (params.get("type") === "playlist") return jsonResponse({ items: [] });
      return jsonResponse({ items: mockMernYouTubeVideos.map(youtubeSearchItem) });
    }

    if (endpoint === "videos") {
      const ids = new Set((params.get("id") || "").split(",").filter(Boolean));
      return jsonResponse({
        items: mockMernYouTubeVideos.filter((video) => ids.has(video.id)).map(youtubeVideoDetails)
      });
    }

    if (endpoint === "channels") {
      const ids = new Set((params.get("id") || "").split(",").filter(Boolean));
      return jsonResponse({
        items: mockMernYouTubeVideos
          .filter((video) => ids.has(video.channelId))
          .map((video) => ({
            id: video.channelId,
            snippet: { title: video.channelTitle },
            statistics: { subscriberCount: String(video.subscribers), viewCount: "1000000", videoCount: "100" },
            // Empty uploads IDs prevent the fixture from triggering additional discovery calls.
            contentDetails: { relatedPlaylists: { uploads: "" } }
          }))
          .filter((channel, index, list) => list.findIndex((item) => item.id === channel.id) === index)
      });
    }

    if (endpoint === "playlists" || endpoint === "playlistItems") return jsonResponse({ items: [] });
    return jsonResponse({ items: [] });
  }

  if (hostname === "generativelanguage.googleapis.com") {
    let bodyText = typeof init.body === "string" ? init.body : "";
    if (!bodyText && typeof Request !== "undefined" && input instanceof Request) {
      bodyText = await input.clone().text();
    }
    const isMetadataRubric = bodyText.includes('"evaluations"') || bodyText.includes('"candidateId"');
    providerCalls.push({ provider: "gemini", kind: isMetadataRubric ? "metadata-rubric" : "syllabus" });
    const value = isMetadataRubric ? { evaluations: [] } : mockMernSyllabusResponse;
    return jsonResponse({
      candidates: [{
        content: { role: "model", parts: [{ text: JSON.stringify(value) }] },
        finishReason: "STOP"
      }]
    });
  }

  // Fail closed instead of allowing a test to make an unmocked external request.
  throw new Error("Unexpected external request in Phase 0 test: " + hostname + url.pathname);
}

function restoreEnv() {
  for (const [key, value] of originalEnv) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

before(async () => {
  process.env.NODE_ENV = "test";
  process.env.MONGO_URI ||= "mongodb://127.0.0.1:27017/buddyforstudy_phase0_test";
  process.env.JWT_SECRET ||= "phase0-test-only-secret-not-used-for-auth";
  process.env.GEMINI_API_KEY = "phase0-mock-gemini-key";
  process.env.YOUTUBE_API_KEY = "phase0-mock-youtube-key";
  process.env.REDIS_URL = "";

  // Explicit false values keep these tests independent of developer machine configuration.
  process.env.USE_CURATION_ENGINE_FOR_AI = "false";
  process.env.INTENT_V2 = "false";
  process.env.ASYNC_ROADMAP = "false";
  process.env.YT_COMBINED_SEARCH = "false";
  process.env.ENABLE_TRUSTED_CHANNELS = "false";
  process.env.YT_DAILY_QUOTA_BUDGET = "9000";
  process.env.YT_SEARCH_DAILY_LIMIT = "90";
  process.env.YT_SOFT_LIMIT_PCT = "80";
  process.env.NODE_CACHE_TTL_DAYS = "14";
  process.env.NODE_CONCURRENCY = "3";
  process.env.AI_PRIVATE_COURSES_SKIP_REVIEW = "false";

  globalThis.fetch = mockedProviderFetch;

  const envModule = await import("../config/env.js");
  env = envModule.env;
  const quotaModule = await import("./quota.service.js");
  let quotaUnits = 0;
  let quotaSearchCalls = 0;
  let defaultExhausted = false;
  let searchExhausted = false;
  quotaModule.__setQuotaTestAdapters({
    getState: async () => {
      const defaultState = quotaModule.__quotaTestHooks.stateFor(quotaUnits, defaultExhausted);
      const searchState = quotaModule.__quotaTestHooks.searchStateFor(quotaSearchCalls, searchExhausted);
      return {
        state: quotaModule.__quotaTestHooks.combinedState(defaultState, searchState),
        defaultState,
        searchState,
        units: quotaUnits,
        budget: 9000,
        searchCalls: quotaSearchCalls,
        searchLimit: 90,
        softLimitPct: 80,
        resetDay: "test",
        store: "mock"
      };
    },
    consumeWithinBudget: async (cost, budget) => {
      if (defaultExhausted || quotaUnits + cost > budget) return null;
      quotaUnits += cost;
      return quotaUnits;
    },
    consumeSearchWithinBudget: async (cost, budget) => {
      if (searchExhausted || quotaSearchCalls + cost > budget) return null;
      quotaSearchCalls += cost;
      return quotaSearchCalls;
    },
    markQuotaExceeded: async (bucket) => {
      if (bucket === "search") searchExhausted = true;
      else defaultExhausted = true;
    }
  });
  resetQuotaAdapters = () => quotaModule.__setQuotaTestAdapters(null);

  const { CourseCurationCache } = await import("../models/CourseCurationCache.js");
  const { PlatformSetting } = await import("../models/PlatformSetting.js");
  for (const [target, name] of [
    [CourseCurationCache, "findOne"],
    [CourseCurationCache, "updateOne"],
    [PlatformSetting, "findOne"]
  ]) {
    originalModelMethods.push({ target, name, value: target[name] });
  }

  // Keep the fixture test self-contained: no DB/Redis access or writes.
  CourseCurationCache.findOne = () => ({ lean: async () => null });
  CourseCurationCache.updateOne = async () => ({ acknowledged: true });
  PlatformSetting.findOne = () => ({
    select: () => ({ lean: async () => null })
  });

  ({ curateNormalSearch } = await import("./courseCurationDecisionEngine.service.js"));
  ({ buildCourse } = await import("./aiRoadmap.service.js"));
});

after(() => {
  globalThis.fetch = originalFetch;
  resetQuotaAdapters?.();
  for (const { target, name, value } of originalModelMethods) target[name] = value;
  restoreEnv();
});

test("Phase 0 feature flags stay off under the baseline configuration", () => {
  assert.equal(env.useCurationEngineForAi, false);
  assert.equal(env.intentV2, false);
  assert.equal(env.asyncRoadmap, false);
  assert.equal(env.ytCombinedSearch, false);
  assert.equal(env.enableTrustedChannels, false);
  assert.equal(env.aiPrivateCoursesSkipReview, false);
  assert.equal(env.ytDailyQuotaBudget, 9000);
  assert.equal(env.ytSearchDailyLimit, 90);
  assert.equal(env.ytSoftLimitPct, 80);
  assert.equal(env.nodeCacheTtlDays, 14);
  assert.equal(env.nodeConcurrency, 3);
});

test("MERN stack normal-search snapshot and structured request telemetry remain stable", async () => {
  const originalInfo = console.info;
  let missLog;
  console.info = (message, fields) => {
    if (message === "Course curation completed") missLog = fields;
    else originalInfo(message, fields);
  };

  let response;
  try {
    response = await curateNormalSearch("MERN stack", { level: "Beginner", language: "en" });
  } finally {
    console.info = originalInfo;
  }

  const actual = response.resources.map((resource) => ({
    id: resource.id,
    score: Number(Number(resource.score).toFixed(2))
  }));
  assert.deepEqual(actual, phase0ExpectedSnapshots.normalSearchRanked);
  assert.equal(typeof missLog.requestId, "string");
  assert.ok(missLog.requestId.length > 0);
  assert.equal(missLog.skillId, null);
  assert.equal(typeof missLog.cacheHit, "boolean");
  assert.equal(missLog.resultCacheHit, false);
  assert.ok(Number.isInteger(missLog.searchCalls));
  assert.ok(Number.isInteger(missLog.quotaUnits));
  assert.ok(missLog.searchCalls > 0, "the mocked cold query should issue YouTube search requests");
  assert.ok(missLog.quotaUnits >= missLog.searchCalls, "search.list calls should contribute one quota unit each");

  let hitLog;
  console.info = (message, fields) => {
    if (message === "Course curation completed") hitLog = fields;
    else originalInfo(message, fields);
  };
  try {
    const cached = await curateNormalSearch("MERN stack", { level: "Beginner", language: "en" });
    assert.deepEqual(cached.resources.map((item) => ({ id: item.id, score: Number(Number(item.score).toFixed(2)) })), actual);
  } finally {
    console.info = originalInfo;
  }
  assert.equal(hitLog.cacheHit, true);
  assert.equal(hitLog.resultCacheHit, true);
  assert.equal(hitLog.searchCalls, 0);
  assert.equal(hitLog.quotaUnits, 0);
});

test("buildCourse output preserves the Phase 0 structure with compact project briefs", async () => {
  const built = await buildCourse(fixedGeminiRoadmapResponse, {
    topic: "MERN stack",
    level: "Beginner",
    studyTimeMinutesPerDay: 60,
    goals: ["Career or work growth"],
    knownSkills: []
  }, {
    resolveSkill: async (name, options = {}) => ({
      id: String(options.aliases?.[0] || name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""),
      name,
      aliases: options.aliases || [],
      domain: options.domain || "general"
    }),
    logger: { info() {} }
  });
  const actual = JSON.parse(JSON.stringify(built.course));
  assert.match(built.course.duration, /learning hours · self-paced/);
  delete actual.duration;
  const expectedBaseline = structuredClone(phase0ExpectedSnapshots.builtCourse);
  delete expectedBaseline.duration;

  // Later roadmap phases add goal-specific modules to the original Phase 0 output.
  // Keep this snapshot focused on the Phase 0 baseline while checking the additive
  // interview module and ensuring project briefs now use compact learner-facing copy.
  const goalModules = actual.modules.filter((module) => module.goalModule);
  assert.ok(goalModules.some((module) => module.goalModule === "interview"));
  for (const module of goalModules) {
    assert.ok(Array.isArray(module.lessons));
    assert.ok(module.lessons.length > 0);
  }
  actual.modules = actual.modules.filter((module) => !module.goalModule);

  const actualProjects = actual.modules.flatMap((module) => module.lessons.filter((lesson) => lesson.type === "project"));
  const expectedProjects = expectedBaseline.modules.flatMap((module) => module.lessons.filter((lesson) => lesson.type === "project"));
  assert.equal(actualProjects.length, expectedProjects.length);
  for (let index = 0; index < actualProjects.length; index += 1) {
    const project = actualProjects[index].project;
    const baseline = expectedProjects[index].project;
    assert.equal(project.description, baseline.description);
    assert.equal(project.realWorldScenario, baseline.realWorldScenario);
    assert.ok(project.description.length <= 165);
    assert.ok(project.realWorldScenario.length <= 170);
    assert.ok(project.instructions.length <= 520);
    assert.ok(project.expectedOutcome.length <= 150);
    assert.ok(project.objectives.every((item) => item.length <= 105));
    assert.ok(project.milestones.every((item) => item.length <= 92));
    delete actualProjects[index].project;
    delete expectedProjects[index].project;
  }

  assert.deepEqual(actual, expectedBaseline);
});

test("Phase 0 curation fixture uses mocked YouTube and Gemini providers only", () => {
  assert.ok(providerCalls.some((call) => call.provider === "youtube" && call.endpoint === "search"));
  assert.ok(providerCalls.some((call) => call.provider === "gemini" && call.kind === "syllabus"));
});
