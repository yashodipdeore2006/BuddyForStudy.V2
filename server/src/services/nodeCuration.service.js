import { createHash } from "node:crypto";
import { env } from "../config/env.js";
import { CourseCurationCache } from "../models/CourseCurationCache.js";
import { curateNormalSearch, extractCurationChapters } from "./courseCurationDecisionEngine.service.js";
import { withYouTubeRequestMetrics } from "./youtubeRequestMetrics.js";
import { QuotaBudgetError } from "./quota.service.js";

const ENGINE_VERSION = "node-curation-v4";
const JAVA_SUBJECT_GUARD_VERSION = "node-curation-java-subject-v1";
const LOW_CONFIDENCE_THRESHOLD = 45;
let selectorForNode = curateNormalSearch;
let nodeCacheTestAdapters = null;
const GENERIC_SKILL = /\b(basics|fundamentals|introduction|overview|intermediate|advanced|projects)\b/i;

function digest(value) {
  return createHash("sha256").update(String(value)).digest("hex");
}
function normalized(value) {
  return String(value || "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}+#.]+/gu, " ").trim().replace(/\s+/g, " ");
}
function normalizeLanguageCode(value) {
  const raw = String(value || "en").trim().toLowerCase().replace(/_/g, "-");
  const primary = raw.split("-")[0];
  const aliases = { english: "en", hindi: "hi", marathi: "mr", bengali: "bn", tamil: "ta", telugu: "te", spanish: "es", french: "fr", german: "de", portuguese: "pt", japanese: "ja", korean: "ko", arabic: "ar" };
  return aliases[raw] || aliases[primary] || primary || "en";
}

function durationBounds(durationPolicy = {}) {
  const minMinutes = Math.max(1, Number(durationPolicy.minMinutes) || 30);
  const targetMinutes = Math.max(minMinutes, Number(durationPolicy.targetMinutes) || minMinutes);
  const maxMinutes = Math.max(targetMinutes, Number(durationPolicy.maxMinutes) || targetMinutes);
  const mode = targetMinutes >= 180 ? "full_course" : targetMinutes >= 60 ? "crash_course" : "quick_reference";
  return {
    mode,
    // These are lesson-resource bounds, not whole-course study hours. Respect
    // the AI's per-lesson minimum instead of silently capping it at 30 minutes.
    minVideoSeconds: minMinutes * 60,
    maxVideoSeconds: maxMinutes * 60,
    minPlaylistSeconds: Math.max(
      minMinutes,
      Number(durationPolicy.minPlaylistMinutes) || minMinutes
    ) * 60,
    targetRuntimeSeconds: targetMinutes * 60,
    minPlaylistItems: Math.max(
      1,
      Number(durationPolicy.minPlaylistItems) || (mode === "full_course" ? 3 : 2)
    ),
    excludeShorts: Boolean(durationPolicy.excludeShorts),
    halfLifeDays: Number(durationPolicy.halfLifeDays) > 0 ? Number(durationPolicy.halfLifeDays) : undefined
  };
}
function buildInjectedSyllabus(skill) {
  const topics = [...new Set((Array.isArray(skill.topics) ? skill.topics : []).map((topic) => String(topic || "").trim()).filter(Boolean))];
  const names = topics.length ? topics : [String(skill.name || "Skill").trim()];
  return {
    topic: String(skill.name || names[0] || "Skill"),
    aliases: [],
    source: "roadmap-skill",
    confidence: 1,
    modules: names.slice(0, 15).map((name) => ({ name, weight: 1, keyConcepts: [name], prerequisites: [] }))
  };
}
function nodeCacheKey({ canonicalSkillId, mode, level, language, boundsHash, cacheScope = "", engineVersion = ENGINE_VERSION }) {
  return `node:${engineVersion}:${digest([canonicalSkillId, mode, level, normalizeLanguageCode(language), boundsHash, cacheScope].join("|"))}`;
}
function isJavaFullStackTopic(topic) {
  const value = normalized(topic);
  return /\\bjava\\b/.test(value) && !/\\bjavascript\\b/.test(value) &&
    /\\bful{1,2}\\s*stack\\b|\\bweb development\\b|\\bspring boot\\b|\\bjava developer\\b/.test(value);
}
function resourceEvidence(resource) {
  const itemText = (Array.isArray(resource?.items) ? resource.items : []).flatMap((item) => [
    item?.title, item?.description, item?.channelTitle, ...(Array.isArray(item?.tags) ? item.tags : [])
  ]);
  return normalized([
    resource?.title, resource?.description, resource?.channelTitle,
    ...(Array.isArray(resource?.tags) ? resource.tags : []), ...itemText
  ].filter(Boolean).join(" "));
}
function isJavaFullStackResourceRelevant(resource, skill = {}) {
  const evidence = resourceEvidence(resource);
  if (!evidence) return false;
  // Reject cross-discipline results and TypeScript-only lessons for this Java path.
  if (/\\b(chemistry|biology|biochemistry|botany|zoology|physics)\\b/.test(evidence)) return false;
  if (/\\btypescript\\b/.test(evidence)) return false;

  const skillContext = normalized([
    skill?.name,
    ...(Array.isArray(skill?.topics) ? skill.topics : []),
    ...(Array.isArray(skill?.searchQueries) ? skill.searchQueries : [])
  ].filter(Boolean).join(" "));
  if (/frontend|front end|\\bhtml\\b|\\bcss\\b|javascript|\\breact\\b/.test(skillContext)) {
    return /\\b(html|css|javascript|react|frontend|front end|web development)\\b/.test(evidence);
  }
  if (/\\bgit\\b|github|version control/.test(skillContext)) {
    return /\\b(git|github|version control|maven|gradle)\\b/.test(evidence);
  }
  if (/\\bsql\\b|database|jdbc|jpa|hibernate/.test(skillContext)) {
    return /\\b(sql|mysql|postgres(?:ql)?|mariadb|database|jdbc|jpa|hibernate|relational)\\b/.test(evidence);
  }
  if (/\\b(rest|api|http|swagger|openapi)\\b/.test(skillContext)) {
    return /\\b(rest|api|http|swagger|openapi|spring|java)\\b/.test(evidence);
  }
  if (/\\b(test|testing|debug|quality|junit|mockito)\\b/.test(skillContext)) {
    return /\\b(test|testing|debug|quality|junit|mockito|java|spring)\\b/.test(evidence);
  }
  if (/\\b(deploy|deployment|production|docker|ci cd)\\b/.test(skillContext)) {
    return /\\b(deploy|deployment|production|docker|ci cd|pipeline|java|spring)\\b/.test(evidence);
  }
  return /\\b(java|spring|hibernate|jdbc|jpa|maven|gradle|junit)\\b/.test(evidence);
}
async function readNodeCache(key) {
  if (nodeCacheTestAdapters?.read) return nodeCacheTestAdapters.read(key);
  try {
    const cached = await CourseCurationCache.findOne({ key, kind: "node", expiresAt: { $gt: new Date() } }).lean();
    return cached?.payload || null;
  } catch {
    return null;
  }
}
async function writeNodeCache(key, payload) {
  if (nodeCacheTestAdapters?.write) return nodeCacheTestAdapters.write(key, payload);
  const expiresAt = new Date(Date.now() + env.nodeCacheTtlDays * 24 * 60 * 60 * 1000);
  try {
    await CourseCurationCache.updateOne({ key }, { $set: { kind: "node", payload, expiresAt } }, { upsert: true });
  } catch (error) {
    console.warn("Node curation cache persistence unavailable", { message: error?.message || String(error) });
  }
}
function scoreOf(resource) {
  return Number(resource?.finalScore ?? resource?.score ?? resource?.qualityScore ?? 0);
}
function mapResource(resource, reason = "Selected by shared course curation engine") {
  if (!resource) return null;
  const item = resource.items?.[0] || {};
  const videoId = resource.videoId || item.videoId || (String(resource.id || "").startsWith("video:") ? String(resource.id).slice(6) : "");
  const playlistId = resource.playlistId || (String(resource.id || "").startsWith("playlist:") ? String(resource.id).slice(9) : "");
  const chapters = extractCurationChapters(resource.description || item.description || "");
  const items = (Array.isArray(resource.items) ? resource.items : []).map((entry) => ({
    videoId: String(entry.videoId || entry.id || ""),
    title: String(entry.title || ""),
    description: String(entry.description || ""),
    channelTitle: String(entry.channelTitle || resource.channelTitle || ""),
    durationSeconds: Math.max(0, Number(entry.durationSeconds) || 0),
    duration: String(entry.duration || ""),
    thumbnail: String(entry.thumbnail || resource.thumbnail || ""),
    url: String(entry.url || (entry.videoId ? `https://www.youtube.com/watch?v=${entry.videoId}` : "")),
    defaultAudioLanguage: String(entry.defaultAudioLanguage || ""),
    publishedAt: entry.publishedAt || null
  })).filter((entry) => entry.videoId);
  return {
    videoId,
    playlistId,
    sourceType: resource.sourceType || (playlistId ? "playlist" : "video"),
    title: String(resource.title || item.title || ""),
    description: String(resource.description || item.description || ""),
    channelTitle: String(resource.channelTitle || item.channelTitle || ""),
    defaultAudioLanguage: String(resource.defaultAudioLanguage || item.defaultAudioLanguage || ""),
    durationSeconds: Math.max(0, Number(resource.durationSeconds || item.durationSeconds) || 0),
    thumbnail: String(resource.thumbnail || item.thumbnail || ""),
    chapters: chapters.map((chapter) => ({ title: chapter.title, timestampSeconds: chapter.timestampSeconds, timestampLabel: chapter.timestampLabel })),
    items,
    fetchedAt: new Date(),
    reason,
    url: resource.sourceUrl || resource.url || item.url || (videoId ? `https://www.youtube.com/watch?v=${videoId}` : playlistId ? `https://www.youtube.com/playlist?list=${playlistId}` : ""),
    score: scoreOf(resource)
  };
}

export async function curateForNode({ skill, profile = {}, durationPolicy = {}, cacheScope = "", forceRefresh = false }) {
  const skillName = String(skill?.name || "").trim();
  if (skillName.length < 2) return { best: null, alternatives: [], meta: { cacheHit: false, searchCalls: 0, quotaUnits: 0, lowConfidence: true, state: "failed" } };
  const canonicalSkillId = String(skill.canonicalSkillId || skill.id || normalized(skillName).replace(/\s+/g, "-")).slice(0, 160);
  const query = GENERIC_SKILL.test(skillName) && profile.topic
    ? `${String(profile.topic).trim()} ${skillName}`
    : skillName;
  const extraQueries = (Array.isArray(skill.searchQueries) ? skill.searchQueries : []).map((item) => String(item || "").trim()).filter(Boolean).slice(0, 1);
  const syllabus = buildInjectedSyllabus(skill);
  const bounds = durationBounds(durationPolicy);
  const level = ["Beginner", "Intermediate", "Advanced"].includes(profile.level) ? profile.level : "Beginner";
  const language = normalizeLanguageCode(profile.language || "en");
  const boundsHash = digest(JSON.stringify(bounds));
  const javaFullStackProfile = isJavaFullStackTopic(profile.topic);
  const key = nodeCacheKey({ canonicalSkillId, mode: bounds.mode, level, language, boundsHash, cacheScope, engineVersion: javaFullStackProfile ? JAVA_SUBJECT_GUARD_VERSION : ENGINE_VERSION });
  const cached = forceRefresh ? null : await readNodeCache(key);
  if (cached) return { ...cached, meta: { ...cached.meta, cacheHit: true, searchCalls: 0, quotaUnits: 0 } };

  const selectorCacheScope = cacheScope
    ? `node:${canonicalSkillId}:${digest(cacheScope)}`
    : `node:${canonicalSkillId}`;
  const callSelector = async (overrides) => selectorForNode(query, {
    level,
    language,
    syllabus,
    overrides,
    maxQueries: 2,
    extraQueries,
    nodeType: "lesson",
    cacheScope: selectorCacheScope,
    skillId: canonicalSkillId,
    forceRefresh
  });
  const requestMetrics = { requestId: `node:${canonicalSkillId}`, skillId: canonicalSkillId, searchCalls: 0, quotaUnits: 0 };
  let searchCalls = 0;
  let quotaUnits = 0;
  let result;
  let widened = false;
  try {
    result = await withYouTubeRequestMetrics(requestMetrics, () => callSelector(bounds));
    searchCalls = Number(result?.meta?.searchCalls ?? requestMetrics.searchCalls ?? 0);
    quotaUnits = Number(result?.meta?.quotaUnits ?? requestMetrics.quotaUnits ?? 0);
    const filterByDurationPolicy = (items) => (Array.isArray(items) ? items : []).filter((resource) => {
      const isPlaylist = resource?.sourceType === "playlist" || Boolean(resource?.playlistId);
      const runtime = Math.max(0, Number(resource?.durationSeconds) || 0);
      if (isPlaylist) {
        const itemCount = Number(resource?.itemCount || resource?.items?.length || 0);
        const playableItems = Array.isArray(resource?.items) ? resource.items : [];
        const hasShortItems = bounds.excludeShorts && playableItems.some((item) => item?.isShort);
        return !hasShortItems && itemCount >= bounds.minPlaylistItems && runtime >= bounds.minPlaylistSeconds;
      }
      return (!bounds.excludeShorts || !resource?.isShort) &&
        runtime >= bounds.minVideoSeconds && runtime <= bounds.maxVideoSeconds;
    });
    let resources = filterByDurationPolicy(result?.resources);
    if (javaFullStackProfile) {
      resources = resources.filter((resource) => isJavaFullStackResourceRelevant(resource, skill));
    }
    // Do not repeat provider searches for a node that returned no qualified match.
    // The first pass is intentionally quota-bounded; a retry can multiply API cost
    // across every lesson in a personalized roadmap.
    const ranked = resources.map((resource) => ({ raw: resource, score: scoreOf(resource) })).sort((a, b) => b.score - a.score);
    const best = mapResource(ranked[0]?.raw, widened ? "Selected after widening duration bounds" : "Selected by shared course curation engine");
    const alternatives = ranked.slice(1, 3).map(({ raw }) => mapResource(raw, "Alternative from shared course curation engine")).filter(Boolean);
    const output = {
      best,
      alternatives,
      meta: {
        cacheHit: Boolean(result?.meta?.resultCacheHit || result?.meta?.cacheHit),
        searchCalls,
        quotaUnits,
        lowConfidence: !best || scoreOf(ranked[0]?.raw) < LOW_CONFIDENCE_THRESHOLD,
        state: best ? (scoreOf(ranked[0]?.raw) < LOW_CONFIDENCE_THRESHOLD ? "low_confidence" : "ready") : "failed",
        widenedBounds: widened
      }
    };
    // Cache only successful selections. Empty/failed results must be searchable again
    // on a later attempt instead of suppressing recovery for the full cache TTL.
    if (best) await writeNodeCache(key, output);
    return output;
  } catch (error) {
    if (error instanceof QuotaBudgetError || error?.name === "QuotaBudgetError") {
      // Keep the node in a retryable state. Do not write an empty cache entry:
      // after the Pacific quota reset a fresh request must be allowed to curate it.
      return { best: null, alternatives: [], meta: { cacheHit: false, searchCalls, quotaUnits, lowConfidence: true, state: "quota_limited", quotaState: error.state } };
    }
    throw error;
  }
}

export function __setNodeCurationSelectorForTests(selector = null) { selectorForNode = selector || curateNormalSearch; }
export function __setNodeCurationCacheForTests(adapters = null) { nodeCacheTestAdapters = adapters; }

export const __nodeCurationTestHooks = Object.freeze({
  buildInjectedSyllabus,
  durationBounds,
  nodeCacheKey,
  mapResource,
  scoreOf,
  GENERIC_SKILL,
  isJavaFullStackTopic,
  resourceEvidence,
  isJavaFullStackResourceRelevant
});
