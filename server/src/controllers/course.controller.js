import { z } from "zod";
import * as courseService from "../services/course.service.js";
import { toPublicCoursePreview } from "../utils/coursePreview.js";
import { toPublicQuiz } from "../utils/quizSecurity.js";
import { Enrollment } from "../models/Enrollment.js";
import { Course } from "../models/Course.js";
import { failure, success } from "../utils/response.js";
import { isValidObjectId } from "../utils/ids.js";
import { canAccessCourse, getEntitlement, hasPaidCourseAccess } from "../services/subscriptionEntitlement.service.js";
import { recoverMissingTutorialResources } from "../services/courseResourceRecovery.service.js";
import { isCourseDomainId } from "../utils/courseTaxonomy.js";
import { compactCourseLearningContent } from "../utils/learningContent.js";

const courseSchema = z.object({
  title: z.string().trim().min(2),
  slug: z.string().trim().min(2).optional(),
  description: z.string().trim().min(2),
  category: z.string().trim().min(1),
  domain: z.string().refine(isCourseDomainId, "Invalid course domain").nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  level: z.enum(["Beginner", "Intermediate", "Advanced"]),
  duration: z.union([z.string(), z.number()]),
  thumbnail: z.string().optional(),
  learningOutcomes: z.array(z.string()).optional(),
  isPublished: z.boolean().optional(),
  pricing: z.object({
    mode: z.enum(["free", "paid"]).optional(),
    price: z.number().min(0).optional(),
    compareAtPrice: z.number().min(0).optional(),
    currency: z.string().trim().length(3).optional(),
    saleEnabled: z.boolean().optional(),
    salePrice: z.number().min(0).optional()
  }).optional(),
  enrollmentEnabled: z.boolean().optional(),
  certificateEnabled: z.boolean().optional(),
  featured: z.boolean().optional()
});

export async function list(req, res, next) {
  try {
    if (req.query.domain && !isCourseDomainId(req.query.domain)) return failure(res, "Invalid course domain", 400);
    const sortAliases = {
      recent: "newest",
      title: "title",
      best_match: "best_match",
      quality: "quality",
      popular: "popular",
      highest_rated: "highest_rated",
      newest: "newest"
    };
    const requestedSort = String(req.query.sort || "best_match");
    if (!Object.hasOwn(sortAliases, requestedSort)) {
      return failure(res, "Invalid course sort. Choose best_match, quality, popular, highest_rated, newest, or title.", 400);
    }
    const page = Math.max(Number(req.query.page) || 1, 1);
    const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 50);
    const result = await courseService.listPublished({
      page,
      limit,
      search: req.query.q,
      category: req.query.category,
      domain: req.query.domain,
      level: req.query.level,
      sort: sortAliases[requestedSort],
      includeDiscovery: page === 1 && String(req.query.includeDiscovery ?? "true").toLowerCase() !== "false"
    });
    const courses = result.courses || [];
    const courseIds = courses.map((course) => course?._id).filter(Boolean);
    const enrollmentCounts = courseIds.length ? await Enrollment.aggregate([
      { $match: { course: { $in: courseIds }, status: { $in: ["active", "completed"] } } },
      { $group: { _id: "$course", count: { $sum: 1 } } }
    ]) : [];
    const countsByCourseId = new Map(enrollmentCounts.map((entry) => [String(entry._id), Number(entry.count) || 0]));
    // Course catalogue aggregation deliberately excludes module documents. Fetch
    // only the fields required for safe public card projections and verified
    // YouTube runtime; quiz answers, project briefs and lesson content stay out.
    const includeLongFormMetadata = String(req.query.includeLongFormMetadata || "").toLowerCase() === "true";
    // Course catalogue aggregation deliberately excludes module documents. When
    // the landing showcase opts in, fetch only the fields needed for its safe
    // public preview and verified YouTube runtime; never return raw resources.
    const thumbnailResourceFields = [
      "modules.lessons.tutorial.videos.videoId",
      "modules.lessons.tutorial.videos.url",
      "modules.lessons.tutorial.videos.thumbnail",
      "modules.lessons.project.videos.videoId",
      "modules.lessons.project.videos.url",
      "modules.lessons.project.videos.thumbnail",
      "generation.snapshot.modules.course.videoId",
      "generation.snapshot.modules.course.url",
      "generation.snapshot.modules.course.thumbnail"
    ];
    const longFormResourceFields = [
      "modules._id", "modules.title", "modules.order",
      "modules.lessons._id", "modules.lessons.title", "modules.lessons.type",
      "modules.lessons.order", "modules.lessons.durationSeconds",
      "modules.lessons.tutorial.videos.title", "modules.lessons.tutorial.videos.channelTitle",
      "modules.lessons.tutorial.videos.channelUrl", "modules.lessons.tutorial.videos.channel_url",
      "modules.lessons.tutorial.videos.channelId", "modules.lessons.tutorial.videos.durationSeconds",
      "modules.lessons.tutorial.videos.duration",
      "modules.lessons.project.videos.title", "modules.lessons.project.videos.channelTitle",
      "modules.lessons.project.videos.channelUrl", "modules.lessons.project.videos.channel_url",
      "modules.lessons.project.videos.channelId", "modules.lessons.project.videos.durationSeconds",
      "modules.lessons.project.videos.duration",
      "generation.mode", "generation.sourceResourceType", "generation.query",
      "generation.snapshot.modules.course.title", "generation.snapshot.modules.course.channelTitle",
      "generation.snapshot.modules.course.channelUrl", "generation.snapshot.modules.course.channel_url",
      "generation.snapshot.modules.course.channelId", "generation.snapshot.modules.course.durationSeconds",
      "generation.snapshot.modules.course.duration", "generation.snapshot.modules.course.score",
      "generation.snapshot.modules.course.viewCount", "generation.snapshot.modules.course.likeCount"
    ];
    const previewResourceFields = includeLongFormMetadata
      ? [...new Set([...thumbnailResourceFields, ...longFormResourceFields])]
      : thumbnailResourceFields;
    const previewResourceCourses = courseIds.length ? await Course.find({ _id: { $in: courseIds } })
      .select(previewResourceFields.join(" "))
      .lean() : [];
    const previewResourcesByCourseId = new Map(previewResourceCourses.map((course) => [String(course._id), course]));
    const taxonomy = await courseService.getPublicCourseTaxonomy();
    return success(res, {
      ...result,
      taxonomy,
      courses: courses.map((course) => {
        const previewResources = previewResourcesByCourseId.get(String(course._id)) || {};
        return toPublicCoursePreview({
          ...course,
          ...(includeLongFormMetadata ? previewResources : {}),
          moduleCount: Number.isFinite(Number(course.moduleCount))
            ? Number(course.moduleCount)
            : Array.isArray(previewResources.modules) ? previewResources.modules.length : 0,
          enrollmentCount: course.enrollmentCount ?? countsByCourseId.get(String(course._id)) ?? 0
        }, { thumbnailSource: previewResources });
      })
    });
  } catch (e) { next(e); }
}

export async function search(req, res, next) {
  req.query.q = String(req.query.q || "").trim();
  return list(req, res, next);
}

export async function details(req, res, next) {
  try {
    if (!isValidObjectId(req.params.courseId)) return failure(res, "Invalid courseId", 400);
    const course = await courseService.getCourseDetails(req.params.courseId, req.user?.userId || null);
    if (!course) return failure(res, "Course not found", 404);

    const [enrollmentCount] = await Enrollment.aggregate([
      { $match: { course: course._id, status: { $in: ["active", "completed"] } } },
      { $count: "count" }
    ]);
    const source = typeof course.toObject === "function" ? course.toObject() : course;
    const ownerPrivatePreview = Boolean(
      req.user?.userId &&
      source.visibility === "private" &&
      String(source.createdForUser) === String(req.user.userId)
    );
    const preview = toPublicCoursePreview({
      ...source,
      // This preview is private to its approved owner. It is enrollable by that
      // owner even though it must remain unpublished in the public catalogue.
      isPublished: ownerPrivatePreview ? true : source.isPublished,
      enrollmentCount: source.enrollmentCount ?? enrollmentCount?.count ?? 0
    });
    return success(res, { course: preview });
  } catch (e) { next(e); }
}

export async function create(req, res, next) {
  try {
    const input = courseSchema.parse(req.body);
    // Creation always starts as a draft; publication has a separate readiness-gated workflow.
    input.isPublished = false;
    const course = await courseService.createCourse(input);
    return success(res, { course }, "Course created successfully", 201);
  } catch (e) {
    if (e instanceof z.ZodError) return failure(res, "Validation failed", 400, e.flatten().fieldErrors);
    next(e);
  }
}

export async function update(req, res, next) {
  try {
    if (!isValidObjectId(req.params.courseId)) return failure(res, "Invalid courseId", 400);
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
    if (Object.hasOwn(req.body || {}, "pricing") && (reason.length < 10 || reason.length > 500)) {
      return failure(res, "A reason between 10 and 500 characters is required to change course pricing.", 400);
    }
    const input = courseSchema.partial().parse(req.body);
    if (req.body?.isPublished === true) return failure(res, "Use the readiness-gated publish action to publish a course.", 400);
    const course = await courseService.updateCourse(req.params.courseId, input, {
      actor: req.user?.user?._id || req.user?.userId || null,
      reason: reason || "Admin course update"
    });
    if (!course) return failure(res, "Course not found", 404);
    return success(res, { course }, "Course updated successfully");
  } catch (e) {
    if (e instanceof z.ZodError) return failure(res, "Validation failed", 400, e.flatten().fieldErrors);
    next(e);
  }
}

export async function remove(req, res, next) {
  try {
    if (!isValidObjectId(req.params.courseId)) return failure(res, "Invalid courseId", 400);
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
    if (reason.length < 10 || reason.length > 500) {
      return failure(res, "A reason between 10 and 500 characters is required to delete a course.", 400);
    }
    const course = await courseService.deleteCourse(req.params.courseId, {
      actor: req.user?.user?._id || req.user?.userId || null,
      reason
    });
    if (!course) return failure(res, "Course not found", 404);
    return success(res, { course }, "Course moved to trash. It can be restored from content quality.");
  } catch (e) { next(e); }
}


function sanitizeLearningLesson(lesson) {
  const value = lesson?.toObject ? lesson.toObject() : lesson;
  if (!value || value.type !== "quiz" || !value.quiz) return value;
  return { ...value, quiz: toPublicQuiz(value.quiz) };
}

function sanitizeLearningCourse(course) {
  const value = compactCourseLearningContent(course);
  return {
    ...value,
    modules: (value.modules || []).map((module) => ({
      ...module,
      lessons: (module.lessons || []).map(sanitizeLearningLesson)
    }))
  };
}

export async function learn(req, res, next) {
  try {
    if (!isValidObjectId(req.params.courseId)) return failure(res, "Invalid courseId", 400);
    const course = await courseService.getPublished(req.params.courseId, req.user?.userId || null);
    if (!course) return failure(res, "Course not found", 404);
    const enrolled = await (await import("../models/Enrollment.js")).Enrollment.findOne({
      user: req.user.userId, course: req.params.courseId, status: { $in: ["active", "completed"] }, revokedBy: null
    });
    if (!enrolled) return failure(res, "Active or completed enrollment required", 403);
    if (!(await canAccessCourse(req.user.userId, req.params.courseId))) {
      return failure(res, "Course access is no longer available. Check your purchase or subscription status.", 403);
    }

    // Opening the authenticated lesson player is a learning activity. Persist it
    // so reminders do not nudge learners who have recently returned to a course.
    const { Progress } = await import("../models/Progress.js");
    await Progress.findOneAndUpdate(
      { user: req.user.userId, course: req.params.courseId },
      {
        $set: { lastAccessedAt: new Date(), totalLessons: courseService.totalLessons(course) },
        $setOnInsert: {
          user: req.user.userId,
          course: req.params.courseId,
          completedCount: 0,
          percentage: 0
        }
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    // Opening the lesson player is the start signal for My Learning. Avoid
    // downgrading a completed enrollment when the learner opens it to review.
    await Enrollment.updateOne(
      { user: req.user.userId, course: req.params.courseId, status: "active" },
      { $set: { learningStatus: "in-progress" } }
    );

    const projectsAllowed =
      (req.user.role === "admin" && req.user.accessType === "admin") ||
      (await getEntitlement(req.user.userId, "project_based_learning")).allowed ||
      (await hasPaidCourseAccess(req.user.userId, req.params.courseId));

    if (!projectsAllowed) {
      course.modules = (course.modules || []).map((module) => ({
        ...module,
        lessons: (module.lessons || []).filter((lesson) => lesson.type !== "project")
      }));
    }

    return success(res, { course: sanitizeLearningCourse(course) });
  } catch (e) { next(e); }
}

export async function retryLearningItemResource(req, res, next) {
  try {
    const { courseId, itemId } = req.params;
    if (!isValidObjectId(courseId) || !isValidObjectId(itemId)) return failure(res, "Invalid identifier", 400);
    const visibleCourse = await courseService.getPublished(courseId, req.user?.userId || null);
    if (!visibleCourse) return failure(res, "Course not found", 404);
    const enrolled = await Enrollment.findOne({
      user: req.user.userId,
      course: courseId,
      status: { $in: ["active", "completed"] },
      revokedBy: null
    });
    if (!enrolled) return failure(res, "Active or completed enrollment required", 403);
    if (!(await canAccessCourse(req.user.userId, courseId))) {
      return failure(res, "Course access is no longer available. Check your purchase or subscription status.", 403);
    }
    const course = await courseService.getAny(courseId);
    if (!course) return failure(res, "Course not found", 404);
    const located = courseService.findLearningItem(course, itemId);
    if (!located) return failure(res, "Learning item not found", 404);
    if (located.item.type !== "tutorial") return failure(res, "Only tutorial lessons have recoverable video resources.", 400);

    const recovery = await recoverMissingTutorialResources(course, { lessonId: itemId });
    const refreshed = await courseService.getPublished(courseId, req.user?.userId || null);
    const refreshedItem = refreshed && courseService.findLearningItem(refreshed, itemId);
    return success(res, {
      item: sanitizeLearningLesson(refreshedItem?.item || located.item),
      recovery: recovery || { examined: 0, recovered: 0, unavailable: 0, quotaLimited: false }
    }, recovery?.recovered ? "A missing lesson resource was recovered." : "No playable resource is available yet.");
  } catch (error) { next(error); }
}

export async function learningItem(req, res, next) {
  try {
    const { courseId, itemId } = req.params;
    if (!isValidObjectId(courseId) || !isValidObjectId(itemId)) return failure(res, "Invalid identifier", 400);
    const course = await courseService.getPublished(courseId, req.user?.userId || null);
    if (!course) return failure(res, "Course not found", 404);
    const enrolled = await (await import("../models/Enrollment.js")).Enrollment.findOne({
      user: req.user.userId, course: courseId, status: { $in: ["active", "completed"] }, revokedBy: null
    });
    if (!enrolled) return failure(res, "Active or completed enrollment required", 403);
    if (!(await canAccessCourse(req.user.userId, courseId))) {
      return failure(res, "Course access is no longer available. Check your purchase or subscription status.", 403);
    }
    const located = courseService.findLearningItem(course, itemId);
    if (!located) return failure(res, "Learning item not found", 404);

    if (
      located.item.type === "project" &&
      !(req.user.role === "admin" && req.user.accessType === "admin") &&
      !(await getEntitlement(req.user.userId, "project_based_learning")).allowed &&
      !(await hasPaidCourseAccess(req.user.userId, courseId))
    ) {
      return failure(res, "Project-based learning is not included in your current plan.", 403);
    }

    const progress = await (await import("../models/Progress.js")).Progress.findOne({ user: req.user.userId, course: courseId });
    const completed = !!progress?.completedLessons.some(x => x.lessonId.toString() === itemId);
    return success(res, {
      item: sanitizeLearningLesson(located.item),
      completed,
      module: {
        title: String(located.module.title || ""),
        description: String(located.module.description || ""),
        resources: (located.module.resources || []).map((resource) => ({
          title: String(resource.title || ""),
          url: String(resource.url || ""),
          type: String(resource.type || "link")
        }))
      }
    });
  } catch (e) { next(e); }
}
