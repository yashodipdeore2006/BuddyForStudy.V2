import { test, expect, type Locator, type Page, type Route } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const baseURL = process.env.E2E_BASE_URL ?? "http://127.0.0.1:4173";

test.beforeEach(async ({ page }, testInfo) => {
  // Keep the consent banner out of unrelated navigation tests. The dedicated
  // cookie-consent test intentionally starts with a fresh browser choice.
  if (testInfo.title.includes("cookie banner offers reject")) return;
  await page.addInitScript((origin) => {
    try {
      if (window.location.origin !== origin) return;
      localStorage.setItem("bfs-cookie-consent-v1", JSON.stringify({
        version: "cookie-choice-v1",
        preferences: { necessary: true, analytics: false, marketing: false },
        updatedAt: new Date().toISOString()
      }));
    } catch { /* Tests that cannot access storage still exercise the app. */ }
  }, new URL(baseURL).origin);
});
const learner = {
  id: "learner-1",
  name: "Learner",
  email: "learner@example.test",
  role: "user",
  authProvider: "local",
  isActive: true,
};

function courseFixture(id: string, overrides: Record<string, unknown> = {}) {
  return {
    _id: id,
    title: "Course fixture",
    description: "Fixture course",
    category: "Development",
    level: "Beginner",
    duration: "2 hours",
    isPublished: true,
    learningOutcomes: [],
    modules: [{
      _id: "module-1",
      title: "Module one",
      lessons: [{
        _id: "lesson-1",
        title: "Lesson one",
        type: "tutorial",
        description: "",
        duration: "5 min",
      }],
    }],
    pricing: { mode: "free", price: 0, currency: "INR" },
    ...overrides,
  };
}

function learningEnrollmentFixture(
  course: ReturnType<typeof courseFixture>,
  learningStatus: "in-progress" | "not-started" | "completed",
  progress: Partial<{ completedCount: number; totalLessons: number; percentage: number; nextLessonId: string | null; lastLessonId: string | null; lastAccessedAt: string | null }> = {},
) {
  const courseId = String(course._id);
  const completedCount = progress.completedCount ?? (learningStatus === "completed" ? 1 : 0);
  const totalLessons = progress.totalLessons ?? 1;
  return {
    _id: "enrollment-" + courseId,
    user: learner.id,
    course,
    status: learningStatus === "completed" ? "completed" : "active",
    learningStatus,
    enrolledAt: "2026-10-20T10:00:00.000Z",
    createdAt: "2026-10-20T10:00:00.000Z",
    updatedAt: "2026-10-24T10:00:00.000Z",
    learningProgress: {
      completedCount,
      totalLessons,
      percentage: progress.percentage ?? (totalLessons > 0 ? Math.round(completedCount / totalLessons * 100) : 0),
      nextLessonId: progress.nextLessonId !== undefined ? progress.nextLessonId : learningStatus === "completed" ? null : "lesson-1",
      lastLessonId: progress.lastLessonId ?? null,
      lastAccessedAt: progress.lastAccessedAt ?? (learningStatus === "in-progress" ? "2026-10-24T10:00:00.000Z" : null),
    },
  };
}

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
}

async function mockAppApi(page: Page, options: {
  authenticated?: boolean;
  courseId?: string;
  course?: ReturnType<typeof courseFixture>;
  catalogCourses?: Array<ReturnType<typeof courseFixture>>;
  catalogDiscovery?: Record<string, unknown>;
  enrolled?: boolean;
  hasPlanAccess?: boolean;
  pushAvailable?: boolean;
  consentStatus?: Record<string, unknown>;
  cookiePreferences?: Record<string, unknown> | null;
  missingCourse?: boolean;
  missingProgress?: boolean;
  roadmapStages?: Array<Record<string, unknown>>;
  roadmapProgress?: Record<string, unknown> | null;
  learningEnrollments?: Array<Record<string, unknown>>;
  unauthenticatedPaths?: string[];
  savedMutationFailure?: "save" | "remove";
  practiceQuizFailure?: boolean;
  reviewMutationFailure?: boolean;
  checkoutOrderFailure?: boolean;
  billingPlans?: Array<Record<string, unknown>>;
  trialOffer?: Record<string, unknown>;
  trialOfferDelayMs?: number;
  trialClaimResponse?: Record<string, unknown>;
} = {}) {
  const courseId = options.courseId || "course-fixture";
  const course = options.course || courseFixture(courseId);
  const completedLessons: Array<{ lessonId: string; type: "tutorial"; completedAt: string }> = [];
  const courseLessonCount = (course.modules || []).reduce((count: number, module: { lessons?: unknown[] }) => count + (module.lessons?.length || 0), 0);
  const stages = options.roadmapStages ?? [{
    id: "stage-1",
    order: 1,
    title: "Stage one",
    hours: 2,
    lessonIds: ["lesson-1"],
    skills: ["Foundations"],
    outcome: "Understand the foundations.",
  }];
  const roadmapProgress = options.roadmapProgress === undefined ? null : options.roadmapProgress;
  let trialClaimed = false;

  if (options.authenticated) {
    await page.addInitScript(() => localStorage.setItem("bfs_token", "e2e-token"));
  }

  await page.route("**/api/**", async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    const method = route.request().method();

    if (pathname === "/api/trials/offer" && method === "GET") {
      if (options.trialOfferDelayMs) {
        await new Promise((resolve) => setTimeout(resolve, options.trialOfferDelayMs));
      }
      return json(route, trialClaimed
        ? { available: false, offer: null, eligibility: { eligible: false, reasonCodes: ["PREVIOUS_TRIAL"], reasons: [] } }
        : options.trialOffer || { available: false, offer: null, eligibility: { eligible: false, reasonCodes: ["NO_AVAILABLE_CAMPAIGN"], reasons: [] } });
    }
    if (/^\/api\/trials\/campaigns\/[^/]+\/claim$/.test(pathname) && method === "POST") {
      trialClaimed = true;
      return json(route, options.trialClaimResponse || {
        claim: { status: "active", trialEndsAt: "2026-12-05T10:00:00.000Z" }
      }, 201);
    }

    if (pathname.endsWith("/api/auth/me")) {
      const currentPath = new URL(page.url()).pathname;
      const authenticated = Boolean(options.authenticated) && !(options.unauthenticatedPaths || []).includes(currentPath);
      if (process.env.E2E_DEBUG === "1") console.log("[E2E] auth-me route", route.request().url(), "authenticated=", authenticated);
      return authenticated
        ? json(route, { user: learner })
        : json(route, { message: "Authentication required" }, 401);
    }
    if (pathname === "/api/notifications/preferences") {
      return json(route, { preferences: { pushEnabled: false }, pushAvailable: options.pushAvailable === true });
    }
    if (pathname === "/api/consent/status") {
      return json(route, {
        status: options.consentStatus || {
          requiresLegalAcceptance: false,
          requiresProfileCompletion: false,
          policies: {
            termsVersion: "terms-fixture-v1",
            privacyVersion: "privacy-fixture-v1",
            termsPublished: true,
            privacyPublished: true,
            termsUrl: "/legal/terms-of-service",
            privacyUrl: "/legal/privacy-policy",
          },
          user: {
            authProvider: options.authenticated ? "local" : "local",
            marketingEmailConsent: false,
            phoneNumber: "",
            city: "",
            learningGoal: "",
          },
        },
      });
    }
    if (pathname === "/api/consent/cookies" && route.request().method() === "GET") {
      return json(route, { preferences: options.cookiePreferences || null, version: "cookies-fixture-v1" });
    }
    if (pathname === "/api/consent/cookies" && route.request().method() === "PUT") {
      const body = route.request().postDataJSON() as { analytics?: boolean; marketing?: boolean };
      return json(route, { preferences: { necessary: true, analytics: body.analytics === true, marketing: body.marketing === true } });
    }
    if (pathname === "/api/consent/accept") {
      return json(route, { status: {
        ...(options.consentStatus || {}),
        requiresLegalAcceptance: false,
        requiresProfileCompletion: Boolean((options.consentStatus as { requiresProfileCompletion?: boolean } | undefined)?.requiresProfileCompletion),
      } });
    }
    if (pathname === "/api/consent/profile/complete" || pathname === "/api/consent/profile/skip") {
      return json(route, { status: { requiresLegalAcceptance: false, requiresProfileCompletion: false, user: { authProvider: "google", phoneNumber: " +919876543210 " } } });
    }
    if (pathname === "/api/consent/profile" && route.request().method() === "PUT") return json(route, { status: { requiresProfileCompletion: false } });
    if (pathname === "/api/consent/marketing-email" && route.request().method() === "PUT") {
      const body = route.request().postDataJSON() as { enabled?: boolean };
      return json(route, { marketingEmailConsent: body.enabled === true });
    }
    if (pathname === "/api/enrollments" && route.request().method() === "GET") {
      return json(route, { enrollments: options.learningEnrollments || [] });
    }
    if (pathname === "/api/saved-courses" && route.request().method() === "GET") {
      return json(route, { savedCourses: [] });
    }
    if (pathname === "/api/saved-courses" && route.request().method() === "POST") {
      if (options.savedMutationFailure === "save") return json(route, { message: "Saving courses is temporarily unavailable." }, 503);
      return json(route, { savedCourse: { course: courseId } });
    }
    if (pathname.startsWith("/api/saved-courses/") && route.request().method() === "DELETE") {
      if (options.savedMutationFailure === "remove") return json(route, { message: "Removing saved courses is temporarily unavailable." }, 503);
      return json(route, { success: true });
    }
    if (pathname === "/api/courses") {
      const params = new URL(route.request().url()).searchParams;
      const query = String(params.get("q") || "").trim().toLowerCase();
      const level = String(params.get("level") || "all").toLowerCase();
      const category = String(params.get("category") || "all").toLowerCase();
      const domain = String(params.get("domain") || "all").toLowerCase();
      const page = Math.max(1, Number(params.get("page") || 1) || 1);
      const limit = Math.max(1, Math.min(50, Number(params.get("limit") || 12) || 12));
      const sort = String(params.get("sort") || "best_match");
      const rows = (options.catalogCourses || []).filter((item) => {
        const searchable = [item.title, item.description, item.category, item.domain]
          .map((value) => String(value || "").toLowerCase()).join(" ");
        return (!query || searchable.includes(query))
          && (level === "all" || String(item.level || "").toLowerCase() === level)
          && (category === "all" || String(item.category || "").toLowerCase() === category)
          && (domain === "all" || String(item.domain || "").toLowerCase() === domain);
      });
      const ranking = (item: ReturnType<typeof courseFixture>) =>
        (item as unknown as { ranking?: { score?: number; qualityScore?: number; components?: { confidenceAdjustedRating?: number }; rating?: { count?: number }; enrollmentCount?: number } }).ranking || {};
      const byQuality = (a: ReturnType<typeof courseFixture>, b: ReturnType<typeof courseFixture>) =>
        Number(ranking(b).qualityScore || 0) - Number(ranking(a).qualityScore || 0)
        || Number(ranking(b).score || 0) - Number(ranking(a).score || 0);
      const sorted = [...rows].sort((a, b) => {
        if (sort === "quality") return byQuality(a, b);
        if (sort === "popular") return Number(ranking(b).enrollmentCount || 0) - Number(ranking(a).enrollmentCount || 0) || byQuality(a, b);
        if (sort === "highest_rated") {
          return Number(ranking(b).components?.confidenceAdjustedRating || 0) - Number(ranking(a).components?.confidenceAdjustedRating || 0)
            || Number(ranking(b).rating?.count || 0) - Number(ranking(a).rating?.count || 0)
            || byQuality(a, b);
        }
        if (sort === "title") return String(a.title).localeCompare(String(b.title));
        if (sort === "newest") {
          const created = (item: ReturnType<typeof courseFixture>) => String((item as unknown as { createdAt?: string }).createdAt || "");
          return created(b).localeCompare(created(a)) || byQuality(a, b);
        }
        return Number(ranking(b).score || 0) - Number(ranking(a).score || 0) || byQuality(a, b);
      });
      const total = sorted.length;
      const pages = total ? Math.ceil(total / limit) : 0;
      const courses = sorted.slice((page - 1) * limit, page * limit);
      const includeDiscovery = params.get("includeDiscovery") !== "false";
      return json(route, {
        courses,
        pagination: { page, limit, total, pages },
        ...(options.catalogDiscovery && query && includeDiscovery ? { discovery: options.catalogDiscovery } : {}),
      });
    }
    if (pathname === `/api/courses/${courseId}/roadmap`) {
      return json(route, {
        roadmap: {
          courseId,
          title: String(course.title || "Course fixture"),
          theme: "development",
          totalHours: 2,
          stages,
          progress: roadmapProgress,
        },
      });
    }
    if (pathname === `/api/courses/${courseId}/learn`) {
      return json(route, { course });
    }
    if (pathname === `/api/courses/${courseId}`) {
      if (options.missingCourse) {
        return json(route, { message: "The requested item could not be found." }, 404);
      }
      return json(route, { course });
    }
    if (pathname === "/api/payments/course/order" && route.request().method() === "POST" && options.checkoutOrderFailure) {
      return json(route, { message: "Checkout is temporarily unavailable. Please try again." }, 503);
    }
    if (pathname === `/api/reviews/courses/${courseId}`) {
      if (route.request().method() === "POST" && options.reviewMutationFailure) {
        return json(route, { message: "Review service is temporarily unavailable." }, 503);
      }
      return json(route, { reviews: [], stats: { count: 0, average: 0, distribution: {} } });
    }
    if (pathname === "/api/ai/practice-quiz" && route.request().method() === "POST" && options.practiceQuizFailure) {
      return json(route, { message: "Practice quiz generation is temporarily unavailable." }, 503);
    }
    if (pathname === "/api/billing/me") {
      return json(route, {
        subscription: null,
        effectivePlan: { id: "free-plan-fixture", name: "Free", isDefaultFree: true },
        paymentsEnabled: false,
      });
    }
    if (pathname === "/api/billing/payments") return json(route, { payments: [] });
    if (pathname === "/api/billing/refunds") return json(route, { refunds: [] });
    if (pathname === "/api/billing/issues") return json(route, { issues: [] });
    if (pathname === "/api/billing/trial") return json(route, { trial: null });
    if (pathname === "/api/billing/plans") return json(route, { plans: options.billingPlans || [] });
    if (pathname === "/api/billing/entitlements") {
      return json(route, {
        plan: options.hasPlanAccess ? { id: "plan-fixture", name: "Current plan" } : null,
        features: { published_courses: Boolean(options.hasPlanAccess) },
      });
    }
    if (pathname.endsWith(`/api/enrollments/course/${courseId}`)) {
      if (process.env.E2E_DEBUG === "1") console.log("[E2E] enrollment route", route.request().url(), "enrolled=", Boolean(options.enrolled));
      return json(route, { enrollment: options.enrolled ? { status: "active" } : null });
    }
    const completionPrefix = `/api/progress/${courseId}/items/`;
    const completionMethod = route.request().method();
    if (
      pathname.startsWith(completionPrefix) &&
      pathname.endsWith("/complete") &&
      (completionMethod === "POST" || completionMethod === "DELETE")
    ) {
      const lessonId = decodeURIComponent(pathname.slice(completionPrefix.length).replace(/\/complete$/, ""));
      if (completionMethod === "POST") {
        if (!completedLessons.some((entry) => entry.lessonId === lessonId)) {
          completedLessons.push({ lessonId, type: "tutorial", completedAt: new Date().toISOString() });
        }
      } else {
        const completedIndex = completedLessons.findIndex((entry) => entry.lessonId === lessonId);
        if (completedIndex >= 0) completedLessons.splice(completedIndex, 1);
      }
      const totalLessons = Math.max(courseLessonCount, 1);
      return json(route, {
        progress: {
          _id: "progress-1",
          user: learner.id,
          course: courseId,
          completedLessons,
          completedCount: completedLessons.length,
          totalLessons,
          lastLessonId: completedLessons.at(-1)?.lessonId || null,
          percentage: Math.min(100, Math.round(completedLessons.length / totalLessons * 100)),
          lastAccessedAt: new Date().toISOString(),
        },
      });
    }
    if (pathname === `/api/progress/${courseId}`) {
      if (options.missingProgress) return json(route, { message: "Progress not found" }, 404);
      const totalLessons = courseLessonCount || stages.reduce((count, stage) => count + (Array.isArray(stage.lessonIds) ? stage.lessonIds.length : 0), 0);
      return json(route, {
        progress: {
          _id: "progress-1",
          user: learner.id,
          course: courseId,
          completedLessons,
          completedCount: completedLessons.length,
          totalLessons,
          lastLessonId: completedLessons.at(-1)?.lessonId || null,
          percentage: totalLessons ? Math.min(100, Math.round(completedLessons.length / totalLessons * 100)) : 0,
          lastAccessedAt: completedLessons.length ? completedLessons.at(-1)?.completedAt : null,
        },
      });
    }
    if (pathname === "/api/achievements/me") return json(route, { stats: null });
    if (pathname === "/api/me/learning-pace") return json(route, { success: true });
    // Keep unrelated optional widgets deterministic without introducing real services.
    return json(route, {});
  });
}


type EnrollmentResumeAuthOptions = {
  loginRequiresOtp?: boolean;
  loginRequiresEmailVerification?: boolean;
  loginFailsOnce?: boolean;
  verifyEmailFailsOnce?: boolean;
  alreadyEnrolled?: boolean;
  registrationRequiresVerification?: boolean;
};

async function mockEnrollmentResumeAuth(page: Page, options: EnrollmentResumeAuthOptions = {}) {
  let authenticated = false;
  let enrollmentPosts = 0;
  let checkoutPosts = 0;
  let loginAttempts = 0;
  let emailVerificationAttempts = 0;

  await page.route("**/api/auth/me", async (route) => authenticated
    ? json(route, { user: learner })
    : json(route, { message: "Authentication required" }, 401));

  await page.route("**/api/auth/login", async (route) => {
    loginAttempts += 1;
    if (options.loginFailsOnce && loginAttempts === 1) {
      return json(route, { message: "Invalid email or password." }, 401);
    }
    if (options.loginRequiresEmailVerification) {
      return json(route, { message: "Email not verified. Please verify your email before signing in." }, 403);
    }
    if (options.loginRequiresOtp) {
      return json(route, { requiresOtp: true, email: learner.email });
    }
    authenticated = true;
    return json(route, { token: "resume-e2e-token", user: learner });
  });

  await page.route("**/api/auth/verify-login", async (route) => {
    authenticated = true;
    return json(route, { token: "resume-e2e-token", user: learner });
  });

  await page.route("**/api/auth/register", async (route) => {
    if (options.registrationRequiresVerification === false) {
      authenticated = true;
      return json(route, { token: "resume-e2e-token", user: learner });
    }
    return json(route, { requiresVerification: true, email: learner.email });
  });

  await page.route("**/api/auth/verify-email", async (route) => {
    emailVerificationAttempts += 1;
    if (options.verifyEmailFailsOnce && emailVerificationAttempts === 1) {
      return json(route, { message: "The verification code is invalid or expired." }, 400);
    }
    authenticated = true;
    return json(route, { token: "resume-e2e-token", user: learner });
  });

  await page.route("**/api/auth/google", async (route) => {
    authenticated = true;
    return json(route, { token: "resume-e2e-token", user: learner });
  });

  await page.route("**/api/enrollments/course-fixture", async (route) => {
    if (route.request().method() === "POST") {
      enrollmentPosts += 1;
      return json(route, { enrollment: { status: "active" } }, 201);
    }
    return json(route, { enrollment: options.alreadyEnrolled || enrollmentPosts ? { status: "active" } : null });
  });

  await page.route("**/api/enrollments/course/course-fixture", async (route) => {
    return json(route, { enrollment: options.alreadyEnrolled || enrollmentPosts ? { status: "active" } : null });
  });

  await page.route("**/api/payments/course/order", async (route) => {
    checkoutPosts += 1;
    return json(route, { message: "Checkout fixture intentionally blocked." }, 503);
  });

  return {
    enrollmentPosts: () => enrollmentPosts,
    checkoutPosts: () => checkoutPosts,
  };
}

test.describe("privacy and consent controls", () => {
  test("Google Identity SDK is not loaded on pages without Google sign-in UI", async ({ page }) => {
    await mockAppApi(page, { authenticated: true });
    await page.goto(baseURL + "/home");
    await expect(page.locator("#main-content")).toBeVisible();
    await expect(page.locator('script[src="https://accounts.google.com/gsi/client"]')).toHaveCount(0);
    await expect(page.locator('script[data-bfs-google-identity="true"]')).toHaveCount(0);
  });

  test("push permission is not requested until the learner explicitly enables it", async ({ page }) => {
    await page.addInitScript(() => {
      if (!("Notification" in window)) return;
      const notificationType = window.Notification;
      Object.defineProperty(notificationType, "requestPermission", {
        configurable: true,
        value: async () => {
          const target = window as Window & { __bfsPushPermissionPromptCount?: number };
          target.__bfsPushPermissionPromptCount = (target.__bfsPushPermissionPromptCount || 0) + 1;
          return "default";
        },
      });
    });
    await mockAppApi(page, { authenticated: true, pushAvailable: true });
    await page.goto(baseURL + "/settings");
    await expect(page.getByRole("heading", { name: "Desktop notifications" })).toBeVisible();
    await expect(page.getByRole("switch", { name: "Browser push notifications" })).toBeVisible();
    await page.waitForTimeout(200);
    const promptCount = await page.evaluate(() => (window as Window & { __bfsPushPermissionPromptCount?: number }).__bfsPushPermissionPromptCount || 0);
    expect(promptCount).toBe(0);
  });

  test("an anonymous cookie choice syncs to the account after sign-in", async ({ page }) => {
    const syncedChoices: Array<{ analytics?: boolean; marketing?: boolean }> = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (request.method() === "PUT" && url.pathname === "/api/consent/cookies") {
        try {
          syncedChoices.push(request.postDataJSON() as { analytics?: boolean; marketing?: boolean });
        } catch { /* A malformed request is not counted as a valid sync. */ }
      }
    });

    await mockAppApi(page, { authenticated: true, cookiePreferences: null });
    await page.goto(baseURL + "/home");
    await expect(page.getByRole("heading", { name: "Your privacy choices" })).toHaveCount(0);
    await expect.poll(() => syncedChoices.length).toBeGreaterThan(0);
    expect(syncedChoices[0]).toEqual({ analytics: false, marketing: false });
  });

  test("cookie banner offers reject, granular settings, and persists a choice", async ({ page }) => {
    await mockAppApi(page);
    await page.goto(baseURL + "/login");
    await expect(page.getByRole("heading", { name: "Your privacy choices" })).toBeVisible();

    await page.getByRole("button", { name: "Cookie settings", exact: true }).last().click();
    await expect(page.getByText("Essential storage", { exact: true })).toBeVisible();
    await expect(page.getByLabel(/Analytics/)).not.toBeChecked();
    await expect(page.getByLabel(/Marketing/)).not.toBeChecked();

    await page.getByRole("button", { name: "Reject optional", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Your privacy choices" })).toHaveCount(0);
    const rejected = await page.evaluate(() => JSON.parse(localStorage.getItem("bfs-cookie-consent-v1") || "{}"));
    expect(rejected.preferences.analytics).toBe(false);
    expect(rejected.preferences.marketing).toBe(false);

    await page.evaluate(() => window.dispatchEvent(new Event("bfs:open-cookie-settings")));
    await expect(page.getByRole("heading", { name: "Your privacy choices" })).toBeVisible();
    await expect(page.getByLabel(/Analytics/)).not.toBeChecked();
    await page.getByRole("button", { name: "Accept all" }).click();
    const accepted = await page.evaluate(() => JSON.parse(localStorage.getItem("bfs-cookie-consent-v1") || "{}"));
    expect(accepted.preferences.analytics).toBe(true);
    expect(accepted.preferences.marketing).toBe(true);
  });

  test("registration uses inline Terms and Privacy notice while marketing stays optional", async ({ page }) => {
    await mockAppApi(page);
    await page.goto(baseURL + "/register");
    const createAccount = page.getByRole("button", { name: "Create Account" });
    await expect(createAccount).toBeEnabled();
    const legalNotice = page.getByText(/By continuing, you agree to our/);
    await expect(legalNotice).toBeVisible();
    await expect(legalNotice.getByRole("link", { name: "Terms of Service" })).toHaveAttribute("href", "/legal/terms-of-service");
    await expect(legalNotice.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/legal/privacy-policy");
    await expect(page.getByLabel(/Send me optional product news/)).not.toBeChecked();
    await expect(page.getByRole("checkbox")).toHaveCount(1);
  });

  test("Google sign-in account gate asks for policy acknowledgement before profile completion", async ({ page }) => {
    await mockAppApi(page, {
      authenticated: true,
      consentStatus: {
        requiresLegalAcceptance: true,
        requiresProfileCompletion: true,
        policies: {
          termsVersion: "terms-fixture-v1",
          privacyVersion: "privacy-fixture-v1",
          termsPublished: true,
          privacyPublished: true,
          termsUrl: "/legal/terms-of-service",
          privacyUrl: "/legal/privacy-policy",
        },
        user: { authProvider: "google", marketingEmailConsent: false, phoneNumber: "", city: "", learningGoal: "" },
      },
    });
    await page.goto(baseURL + "/home");
    await expect(page.getByRole("heading", { name: "Review your agreements" })).toBeVisible();
    await expect(page.getByText("Version: terms-fixture-v1")).toBeVisible();
    await expect(page.getByText("Version: privacy-fixture-v1")).toBeVisible();
    await expect(page.getByRole("button", { name: "Agree and continue" })).toBeDisabled();
    await page.getByLabel(/I agree to the Terms of Service/).check();
    await page.getByLabel(/I have read and acknowledge the Privacy Policy/).check();
    await expect(page.getByRole("button", { name: "Agree and continue" })).toBeEnabled();
  });

  test("Google profile completion requires a valid phone when chosen and allows skipping", async ({ page }) => {
    await mockAppApi(page, {
      authenticated: true,
      consentStatus: {
        requiresLegalAcceptance: false,
        requiresProfileCompletion: true,
        policies: {},
        user: { authProvider: "google", marketingEmailConsent: false, phoneNumber: "", city: "", learningGoal: "" },
      },
    });
    await page.goto(baseURL + "/home");
    await expect(page.getByRole("heading", { name: "Add your contact details" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Save details and continue" })).toBeDisabled();
    await page.getByLabel(/Contact number/).fill("9876543210");
    await expect(page.getByRole("button", { name: "Save details and continue" })).toBeEnabled();
    await expect(page.getByRole("button", { name: "Skip for now" })).toBeVisible();
  });
});

test.describe("canonical learner navigation", () => {
  test("[PRICING-MODAL-CONSISTENCY-001] upgrade modal shows complete plan features and AI usage limits", async ({ page }) => {
    const sharedFeatures = [
      "Access published courses",
      "Normal course search",
      "Basic learning progress tracking",
      "Build with AI",
      "Personalized learning roadmaps",
      "Project-based learning",
    ];
    await mockAppApi(page, {
      billingPlans: [
        {
          _id: "premium-plan", name: "Premium", price: 399, currency: "INR", billingInterval: "monthly", isActive: true,
          features: [...sharedFeatures, "Advanced AI learning assistant (summary, notes & lesson Q&A)", "Personalized study planning", "Priority learning recommendations"],
          limits: { ai_course_builds_per_month: 20, advanced_ai_questions_per_month: 500, advanced_ai_insights_per_month: 100, ai_quiz_generations_per_month: 200 },
        },
        {
          _id: "pro-plan", name: "Pro", price: 199, currency: "INR", billingInterval: "monthly", isActive: true,
          features: sharedFeatures,
          limits: { ai_course_builds_per_month: 5, advanced_ai_questions_per_month: 100, advanced_ai_insights_per_month: 30, ai_quiz_generations_per_month: 50 },
        },
        {
          _id: "free-plan", name: "Free", price: 0, currency: "INR", billingInterval: "monthly", isActive: true,
          features: sharedFeatures.slice(0, 3),
          limits: { ai_course_builds_per_month: 0, advanced_ai_questions_per_month: 0, advanced_ai_insights_per_month: 0, ai_quiz_generations_per_month: 20 },
        },
      ],
    });
    await page.goto(baseURL + "/home");
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("bfs:feature-gated", {
      detail: { feature: "advanced_ai_paths", currentPlan: "Pro" },
    })));

    const dialog = page.getByRole("dialog", { name: "Take your learning further." });
    await expect(dialog).toBeVisible();
    const proCard = dialog.getByRole("button", { name: "Select Pro plan" });
    await expect(proCard.getByText("AI usage limits", { exact: true })).toBeVisible();
    await expect(proCard.getByText("Advanced AI questions", { exact: true })).toBeVisible();
    await expect(proCard.getByText("100 / month", { exact: true })).toBeVisible();
    await expect(proCard.getByText("AI quiz generations", { exact: true })).toBeVisible();
    await expect(proCard.getByText("50 / month", { exact: true })).toBeVisible();
    await expect(proCard.getByText("YouTube discovery courses", { exact: true })).toBeVisible();
    await expect(proCard.getByText("Not configured", { exact: true })).toHaveCount(2);

    const premiumCard = dialog.getByRole("button", { name: "Select Premium plan" });
    await expect(premiumCard.getByText("Priority learning recommendations", { exact: true })).toBeVisible();
    await expect(dialog.getByText("+3 more features", { exact: true })).toHaveCount(0);
    // The modal and pricing page must be driven by the same API plan contract.
    for (const feature of sharedFeatures) {
      await expect(proCard.getByText(feature, { exact: true })).toBeVisible();
    }
    await expect(proCard.getByText("AI course builds", { exact: true })).toBeVisible();
    await expect(proCard.getByText("5 / month", { exact: true })).toBeVisible();
    await expect(proCard.getByText("AI quiz generations", { exact: true })).toBeVisible();
    await expect(premiumCard.getByText("AI course builds", { exact: true })).toBeVisible();
    await expect(premiumCard.getByText("20 / month", { exact: true })).toBeVisible();
    const freeCard = dialog.getByRole("button", { name: "Select Free plan" });
    await expect(freeCard.getByText("Not included", { exact: true })).toHaveCount(3);
    await expect(freeCard.getByText("forever", { exact: true })).toBeVisible();
  });

  test("unknown URLs show a real 404 with a Home destination", async ({ page }) => {
    await page.goto(baseURL + "/does-not-exist");
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Go to Home" })).toHaveAttribute("href", "/home");
  });

  test("legacy Explore route redirects to the canonical Explore route", async ({ page }) => {
    await page.goto(baseURL + "/courses");
    await expect(page).toHaveURL(/\/explore$/);
  });

  test("legacy My Courses route redirects signed-in learners to My Learning", async ({ page }) => {
    await mockAppApi(page, { authenticated: true });
    await page.goto(baseURL + "/my-courses");
    await expect(page).toHaveURL(/\/my-learning$/);
  });

  test("legacy Saved route redirects signed-in learners to Saved", async ({ page }) => {
    await mockAppApi(page, { authenticated: true });
    await page.goto(baseURL + "/saved");
    await expect(page).toHaveURL(/\/saved$/);
  });

  test("legacy Dashboard route redirects to Home", async ({ page }) => {
    await page.goto(baseURL + "/dashboard");
    await expect(page).toHaveURL(/\/home$/);
  });

  test("lesson player uses the shared authentication prompt", async ({ page }) => {
    await page.goto(baseURL + "/learn/course-fixture");
    await expect(page).toHaveURL(/\/learn\/course-fixture$/);
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: "Sign in to access your learning space" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: /Sign in/ })).toBeVisible();
    await expect(dialog.getByRole("button", { name: /Create a free account/ })).toBeVisible();
    await dialog.getByRole("button", { name: /Sign in/ }).click();
    await expect(page).toHaveURL(/\/login$/);
  });

  test("roadmap route renders its published course roadmap preview", async ({ page }) => {
    await mockAppApi(page);
    await page.goto(baseURL + "/courses/course-fixture/roadmap");
    await expect(page.getByRole("heading", { name: "Course fixture", exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "Course roadmap explorer" })).toBeVisible();
    await expect(page.getByRole("button", { name: "View course and enroll" })).toBeVisible();
  });

  test("Google sign-in explains missing backend configuration instead of silently disabling the button", async ({ page }) => {
    await mockAppApi(page);
    await page.goto(baseURL + "/login");
    await expect(page.getByRole("button", { name: "Continue with Google" })).toBeDisabled();
    await expect(page.getByRole("status").filter({ hasText: "Google sign-in is not configured on the backend" })).toBeVisible();
  });

  test("Google sign-in API failures offer a manual retry without repeated requests", async ({ page }) => {
    await mockAppApi(page);
    let configRequests = 0;
    await page.route("**/api/auth/google/config", async (route) => {
      configRequests += 1;
      await route.abort();
    });
    await page.goto(baseURL + "/login");
    await expect(page.getByRole("button", { name: "Retry Google sign-in setup" })).toBeEnabled();
    await expect(page.getByRole("status").filter({ hasText: "Could not load Google sign-in settings from the API" })).toBeVisible();
    await page.waitForTimeout(600);
    expect(configRequests).toBe(1);
  });

  test("public course details opens for a non-enrolled learner", async ({ page }) => {
    await mockAppApi(page, { course: courseFixture("course-fixture") });
    await page.goto(baseURL + "/courses/course-fixture");
    await expect(page.getByRole("heading", { name: "Course fixture" })).toBeVisible();
  });

  test("[EXP-COURSE-CARD-ACTION-001] saving from a catalogue card does not navigate or enroll", async ({ page }) => {
    const course = courseFixture("independent-card-actions", { title: "Independent Card Actions" });
    const mutations: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (request.method() !== "GET" && url.pathname.startsWith("/api/saved-courses")) {
        mutations.push(request.method() + " " + url.pathname);
      }
      if (request.method() === "POST" && url.pathname === "/api/enrollments/independent-card-actions") {
        mutations.push("UNEXPECTED ENROLLMENT");
      }
    });

    await mockAppApi(page, {
      authenticated: true,
      courseId: "independent-card-actions",
      course,
      catalogCourses: [course],
    });
    await page.goto(baseURL + "/explore");
    const card = page.locator(".bfs-course-card").filter({ hasText: "Independent Card Actions" }).first();
    const saveButton = card.getByRole("button", { name: "Save course" });
    await expect(saveButton).toHaveAttribute("aria-pressed", "false");
    await saveButton.click();

    await expect(card.getByRole("button", { name: "Remove course from saved courses" })).toHaveAttribute("aria-pressed", "true");
    await expect(page).toHaveURL(/\/explore(?:\?.*)?$/);
    expect(mutations).toEqual(["POST /api/saved-courses"]);
  });

  test("[EXP-COURSE-CARD-REVIEWS-001] zero-rating review links stay independent and display truthful empty state", async ({ page }) => {
    const course = courseFixture("zero-review-course", { title: "Zero Review Course", ratingCount: 0, ratingAverage: 0 });
    let enrollmentMutations = 0;
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (request.method() === "POST" && url.pathname === "/api/enrollments/zero-review-course") enrollmentMutations += 1;
    });

    await mockAppApi(page, { courseId: "zero-review-course", course, catalogCourses: [course] });
    await page.goto(baseURL + "/explore");
    const card = page.locator(".bfs-course-card").filter({ hasText: "Zero Review Course" }).first();
    const reviewsLink = card.getByRole("link", { name: "View course reviews. No ratings yet." });
    await expect(reviewsLink).toBeVisible();
    await expect(reviewsLink).toContainText("No ratings yet");
    await reviewsLink.click();

    await expect(page).toHaveURL(/\/courses\/zero-review-course\?tab=reviews#reviews$/);
    await expect(page.getByRole("heading", { name: "Ratings & Reviews" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "No published reviews yet" })).toBeVisible();
    await expect(page.getByText("0.0", { exact: true })).toHaveCount(0);
    expect(enrollmentMutations).toBe(0);
  });

  test("[EXP-COURSE-DETAILS-ROBUST-001] sparse course data and very long titles render without runtime errors", async ({ page }) => {
    const longTitle = "Foundations of Production-Grade Node.js APIs and Reliable Distributed Systems ".repeat(3).trim();
    const sparseCourse = {
      _id: "sparse-long-title-course",
      title: longTitle,
      isPublished: true,
      pricing: { mode: "free", price: 0, currency: "INR" },
      modules: [],
    } as unknown as ReturnType<typeof courseFixture>;
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await mockAppApi(page, { courseId: "sparse-long-title-course", course: sparseCourse });
    await page.goto(baseURL + "/courses/sparse-long-title-course");

    await expect(page.getByRole("heading", { name: longTitle })).toBeVisible();
    await expect(page.getByText("Curriculum content will be added soon.", { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign in to enroll" })).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test("free course offers individual enrollment and subscription options without extra green notices", async ({ page }) => {
    await mockAppApi(page, { course: courseFixture("course-fixture") });
    await page.goto(baseURL + "/courses/course-fixture");
    await expect(page.getByRole("heading", { name: "Course fixture" })).toBeVisible();
    await expect(page.getByRole("radio", { name: /Explore subscription plans/ })).toBeVisible();
    await expect(page.getByRole("radio", { name: /Enroll individually/ })).toBeVisible();
    await expect(page.getByText("Free", { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign in to enroll" })).toBeVisible();
    await expect(page.getByText("Course price", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Your current plan includes this course", { exact: true })).toHaveCount(0);
  });

  test("[DETAIL-PURCHASE-ORDER-FAILURE-001] checkout order failure is recoverable", async ({ page }) => {
    let orderRequests = 0;
    page.on("request", (request) => {
      if (request.url().endsWith("/api/payments/course/order") && request.method() === "POST") orderRequests += 1;
    });
    await mockAppApi(page, {
      authenticated: true,
      course: courseFixture("course-fixture", { pricing: { mode: "paid", price: 499, currency: "INR" } }),
      checkoutOrderFailure: true,
    });
    await page.goto(baseURL + "/courses/course-fixture");
    await expect(page.getByRole("heading", { name: "Course fixture" })).toBeVisible();
    await page.getByRole("radio", { name: /Buy individual course/ }).check();
    const buyButton = page.getByRole("button", { name: /Buy for/ }).last();
    await expect(buyButton).toBeEnabled();
    await buyButton.click();
    await expect(page.getByRole("alert")).toContainText("Checkout is temporarily unavailable. Please try again.");
    await expect(buyButton).toBeEnabled();
    await buyButton.click();
    await expect.poll(() => orderRequests).toBe(2);
    await expect(buyButton).toBeEnabled();
  });

  test("free course offers current-plan enrollment without a duplicate green notice", async ({ page }) => {
    await mockAppApi(page, {
      authenticated: true,
      hasPlanAccess: true,
      course: courseFixture("course-fixture"),
    });
    await page.goto(baseURL + "/courses/course-fixture");
    await expect(page.getByRole("radio", { name: /Continue with current plan/ })).toBeVisible();
    await expect(page.getByRole("radio", { name: /Enroll individually/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "Continue with current plan" }).first()).toBeVisible();
    await expect(page.getByText("Course price", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Your current plan includes this course", { exact: true })).toHaveCount(0);
  });

  test("[DETAIL-FREE-ENROLLMENT-ACCESS-001] free individual enrollment grants the learning hub without checkout", async ({ page }) => {
    const courseId = "free-enrollment-course";
    const course = courseFixture(courseId, {
      title: "Free Enrollment Access",
      pricing: { mode: "free", price: 0, currency: "INR" }
    });
    let enrollmentRequests = 0;
    let checkoutRequests = 0;
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname === "/api/enrollments/" + courseId && request.method() === "POST") enrollmentRequests += 1;
      if (url.pathname === "/api/payments/course/order" && request.method() === "POST") checkoutRequests += 1;
    });

    await mockAppApi(page, { authenticated: true, courseId, course });
    await page.route("**/api/enrollments/" + courseId, async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      return json(route, {
        enrollment: {
          _id: "free-enrollment-fixture",
          course: courseId,
          status: "active",
          accessSource: "individual"
        }
      });
    });

    await page.goto(baseURL + "/courses/" + courseId);
    await expect(page.getByRole("heading", { name: "Free Enrollment Access" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Enroll free" }).first()).toBeVisible();
    await page.getByRole("button", { name: "Enroll free" }).first().click();

    await expect(page.getByRole("heading", { name: "Your next lessons" })).toBeVisible();
    await expect(page).toHaveURL(/\/courses\/free-enrollment-course(?:\?.*)?$/);
    expect(enrollmentRequests).toBe(1);
    expect(checkoutRequests).toBe(0);
  });

  test("free course card opens course details before enrolling", async ({ page }) => {
    await mockAppApi(page, {
      authenticated: true,
      catalogCourses: [courseFixture("course-fixture")],
      course: courseFixture("course-fixture"),
    });
    let directEnrollmentRequests = 0;
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (request.method() === "POST" && url.pathname === "/api/enrollments/course-fixture") {
        directEnrollmentRequests += 1;
      }
    });

    await page.goto(baseURL + "/explore");
    const enrollButton = page.getByRole("button", { name: "Enroll in this free course" });
    await expect(enrollButton).toBeVisible();
    await enrollButton.click();

    await expect(page).toHaveURL(/\/courses\/course-fixture(?:\?.*)?$/);
    await expect(page.getByRole("heading", { name: "Course fixture" })).toBeVisible();
    expect(directEnrollmentRequests).toBe(0);
  });

  test("signed-in enrolled learner sees the course hub instead of enrollment sales controls", async ({ page }) => {
    await mockAppApi(page, {
      authenticated: true,
      enrolled: true,
      course: courseFixture("course-fixture", { pricing: { mode: "paid", price: 499, currency: "INR" } }),
    });
    // Keep the critical session/enrollment responses explicit for this state-transition smoke test.
    await page.route("**/api/auth/me", (route) => json(route, { user: learner }));
    await page.route("**/api/enrollments/course/course-fixture", (route) => json(route, { enrollment: { status: "active" } }));
    await page.route("**/api/progress/course-fixture", (route) => json(route, {
      progress: {
        _id: "progress-1", user: learner.id, course: "course-fixture",
        completedLessons: [], completedCount: 0, totalLessons: 1,
        lastLessonId: null, percentage: 0, lastAccessedAt: null,
      },
    }));
    await page.goto(baseURL + "/courses/course-fixture");
    await expect(page.getByRole("heading", { name: "Course fixture" })).toBeVisible();
    await expect(page.getByText(/Your learning progress/i)).toBeVisible();
    await expect(page.getByRole("button", { name: /Start learning|Continue Learning|Continue: Lesson one/i })).toBeVisible();
    await expect(page.getByText("Buy individual course")).toHaveCount(0);
  });

  test("missing progress does not prevent the roadmap from rendering", async ({ page }) => {
    await mockAppApi(page, { authenticated: true, missingProgress: true });
    await page.goto(baseURL + "/courses/course-fixture/roadmap");
    await expect(page.getByRole("heading", { name: "Course fixture", exact: true })).toBeVisible();
    await expect(page.getByText("No matching milestones")).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Course roadmap explorer" })).toBeVisible();
  });

  test("roadmap Continue action navigates to the canonical player route", async ({ page }) => {
    await mockAppApi(page, {
      authenticated: true,
      missingProgress: true,
      roadmapProgress: {
        completedLessonIds: [],
        percent: 0,
        stageProgress: [0],
        position: 0,
        lastActivityAt: null,
        paceHoursPerDay: 1,
      },
    });
    await page.goto(baseURL + "/courses/course-fixture/roadmap");
    const continueButton = page.getByRole("button", { name: "Continue learning", exact: true });
    await expect(continueButton).toBeVisible();
    await continueButton.click();
    await expect(page).toHaveURL(/\/learn\/course-fixture\/lesson-1$/);
  });

  test("course with no lessons shows a safe empty-roadmap state", async ({ page }) => {
    await mockAppApi(page, {
      course: courseFixture("course-fixture", { modules: [] }),
      roadmapStages: [],
    });
    await page.goto(baseURL + "/courses/course-fixture/roadmap");
    await expect(page.getByRole("heading", { name: "Course fixture", exact: true })).toBeVisible();
    await expect(page.getByText("No matching milestones")).toBeVisible();
  });

  test("missing course gets a safe unavailable message without exposing the server response", async ({ page }) => {
    await mockAppApi(page, { courseId: "missing-course", missingCourse: true });
    await page.goto(baseURL + "/courses/missing-course/roadmap");
    await expect(page.getByRole("heading", { name: "Roadmap unavailable" })).toBeVisible();
    await expect(page.getByText("This course is not available or may no longer be published.")).toBeVisible();
    await expect(page.getByText("The requested item could not be found.")).toHaveCount(0);
  });

  test("unknown route keeps the URL and never renders Home as a fallback", async ({ page }) => {
    await page.goto(baseURL + "/a-route-that-does-not-exist");
    await expect(page).toHaveURL(/a-route-that-does-not-exist$/);
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
    await expect(page.getByRole("heading", { name: /Welcome back|Your learning/i })).toHaveCount(0);
  });

  test("guest landing is shown at / and /home without loading learner-only data", async ({ page }) => {
    await mockAppApi(page);
    const learnerDataRequests: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (
        url.pathname === "/api/enrollments" ||
        url.pathname === "/api/achievements/me" ||
        (url.pathname === "/api/courses" && url.searchParams.get("limit") === "24") ||
        url.pathname.startsWith("/api/progress/")
      ) learnerDataRequests.push(url.pathname + url.search);
    });

    for (const path of ["/", "/home"]) {
      await page.goto(baseURL + path);
      await expect(page.getByRole("heading", { name: "Find your career path. Build skills with a clear learning roadmap." })).toBeVisible();
      await expect(page.getByRole("link", { name: "Explore courses", exact: true }).first()).toHaveAttribute("href", "/explore");
      await expect(page.getByRole("link", { name: "Create a free account", exact: true })).toHaveAttribute("href", "/register");
      await expect(page.getByRole("link", { name: "Pricing", exact: true }).first()).toHaveAttribute("href", "/pricing");
      await expect(page.getByRole("link", { name: "How it works", exact: true }).first()).toHaveAttribute("href", "/#how-it-works");
      await expect(page.getByRole("heading", { name: "A simple way to keep moving." })).toBeVisible();
      await expect(page.getByRole("link", { name: "Sign in", exact: true }).first()).toHaveAttribute("href", "/login");
      await expect(page.getByRole("heading", { name: "Your learning at a glance" })).toHaveCount(0);
      await expect(page.getByRole("heading", { name: "Badges" })).toHaveCount(0);
    }

    expect(learnerDataRequests).toEqual([]);
  });

  test("authenticated learners receive the personalized dashboard at /", async ({ page }) => {
    await mockAppApi(page, { authenticated: true });
    await page.goto(baseURL + "/");
    await expect(page.getByRole("heading", { name: "Welcome back, Learner" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Your learning at a glance" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Find your career path. Build skills with a clear learning roadmap." })).toHaveCount(0);
  });

  test("guest Explore, course details, login and registration routes remain public", async ({ page }) => {
    await mockAppApi(page);
    for (const path of ["/explore", "/courses/course-fixture", "/login", "/register"]) {
      await page.goto(baseURL + path);
      expect(new URL(page.url()).pathname).toBe(path);
      await expect(page.locator("h1").first()).toBeVisible();
    }
  });

  test("Home navigation is canonical", async ({ page }) => {
    await page.goto(baseURL + "/home");
    await expect(page).toHaveURL(/\/home$/);
  });
});


test.describe("learner control and state regression", () => {
  test("[EXP-SEARCH-001] search, filters and clear filters synchronize with the catalog request", async ({ page }) => {
    const catalogCourses = [
      courseFixture("linux-admin", { title: "Linux Admin Essentials", level: "Advanced", category: "Development", description: "Linux command line administration" }),
      courseFixture("python-data", { title: "Python Data Basics", level: "Beginner", category: "Data", description: "Beginner data workflows" }),
    ];
    const catalogQueries: URLSearchParams[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (request.method() === "GET" && url.pathname === "/api/courses") catalogQueries.push(url.searchParams);
    });

    await mockAppApi(page, { catalogCourses });
    await page.goto(baseURL + "/explore");
    await expect(page.getByRole("heading", { name: "Find a course" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Linux Admin Essentials" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Python Data Basics" })).toBeVisible();

    await page.getByRole("textbox", { name: "Search courses" }).fill("linux");
    await page.getByRole("textbox", { name: "Search courses" }).press("Enter");
    await expect(page).toHaveURL(/q=linux/);
    await expect(page.getByRole("heading", { name: "Courses for “linux”" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Linux Admin Essentials" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Python Data Basics" })).toHaveCount(0);
    await expect.poll(() => catalogQueries.some((query) => query.get("q") === "linux")).toBe(true);

    await page.getByRole("combobox", { name: "Filter by level" }).selectOption("Advanced");
    await expect(page).toHaveURL(/level=Advanced/);
    await page.getByRole("combobox", { name: "Filter by category" }).selectOption("Development");
    await expect(page).toHaveURL(/category=Development/);
    await expect.poll(() => catalogQueries.some((query) => query.get("q") === "linux" && query.get("level") === "Advanced" && query.get("category") === "Development")).toBe(true);

    await page.getByRole("button", { name: /Clear filters/ }).click();
    await expect(page).toHaveURL(/\/explore$/);
    await expect(page.getByRole("heading", { name: "All available courses" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Linux Admin Essentials" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Python Data Basics" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Filter by level" })).toHaveValue("all");
    await expect(page.getByRole("combobox", { name: "Filter by category" })).toHaveValue("all");
    await expect(page.getByRole("combobox", { name: "Sort courses" })).toHaveValue("best_match");
    await expect.poll(() => catalogQueries.some((query) => !query.has("q") && !query.has("level") && !query.has("category") && query.get("sort") === "best_match" && query.get("page") === "1")).toBe(true);
  });

  test("[EXP-SORT-LEGACY-001] legacy sort URLs migrate to canonical Explore modes", async ({ page }) => {
    await mockAppApi(page);
    await page.goto(baseURL + "/explore?sort=recent");
    await expect(page.getByRole("combobox", { name: "Sort courses" })).toHaveValue("newest");
    await expect(page).toHaveURL(/sort=newest/);

    await page.goto(baseURL + "/explore?sort=title");
    await expect(page.getByRole("combobox", { name: "Sort courses" })).toHaveValue("title");
    await expect(page).toHaveURL(/sort=title/);
  });

  test("[EXP-SORT-MODES-001] Explore exposes supported sorts and preserves sort in URL and API requests", async ({ page }) => {
    const catalogQueries: URLSearchParams[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (request.method() === "GET" && url.pathname === "/api/courses") catalogQueries.push(url.searchParams);
    });
    await mockAppApi(page);
    await page.goto(baseURL + "/explore");
    const sort = page.getByRole("combobox", { name: "Sort courses" });
    await expect(sort).toHaveValue("best_match");
    await expect(sort.locator("option")).toHaveText([
      "Best match", "Highest quality", "Most popular", "Highest rated", "Newest", "Title A–Z"
    ]);

    for (const value of ["quality", "popular", "highest_rated", "newest", "title", "best_match"]) {
      await sort.selectOption(value);
      if (value === "best_match") {
        await expect(page).not.toHaveURL(/sort=/);
      } else {
        await expect(page).toHaveURL(new RegExp("sort=" + value));
      }
      await expect(sort).toHaveValue(value);
      await expect.poll(() => catalogQueries.some((query) => query.get("sort") === value)).toBe(true);
    }
  });

  test("[BUILD-WITH-AI-FORM-001] course search opens the compact personalized course intake", async ({ page }) => {
    await mockAppApi(page, { authenticated: true });
    await page.goto(baseURL + "/explore");
    await expect(page.getByRole("heading", { name: "Find a course" })).toBeVisible();

    await page.getByRole("textbox", { name: "Search courses" }).fill("Data Science");
    await page.getByRole("button", { name: "Build with AI" }).click();

    const dialog = page.getByRole("dialog", { name: "Create your learning course" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("Roadmap Studio", { exact: true })).toBeVisible();
    await expect(dialog.getByRole("heading", { name: "Create your learning course" })).toBeVisible();
    await expect(dialog.getByLabel("What do you want to learn?")).toHaveValue("Data Science");

    await expect(dialog.getByRole("button", { name: /^Short course/ })).toHaveAttribute("aria-pressed", "false");
    await expect(dialog.getByRole("button", { name: /^Medium course/ })).toHaveAttribute("aria-pressed", "false");
    await expect(dialog.getByRole("button", { name: /^Complete course/ })).toHaveAttribute("aria-pressed", "true");
    await expect(dialog.getByText("A complete Data Science path targets 70–100 hours.")).toBeVisible();

    await expect(dialog.getByRole("button", { name: "New to this", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(dialog.getByRole("button", { name: /English/ })).toHaveAttribute("aria-pressed", "true");
    await expect(dialog.getByRole("button", { name: /Hindi/ })).toHaveAttribute("aria-pressed", "true");
    await expect(dialog.getByRole("button", { name: "Marathi", exact: true })).toHaveAttribute("aria-pressed", "false");

    // Study hours and a completion deadline are intentionally not learner inputs.
    await expect(dialog.getByLabel("Time per day")).toHaveCount(0);
    await expect(dialog.getByLabel("Target completion date")).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "Generate course", exact: true })).toBeEnabled();
  });

  test("[BUILD-WITH-AI-PROFILE-003] course depth and selected resource languages reach the roadmap profile", async ({ page }) => {
    let submittedProfile: Record<string, unknown> | null = null;
    await mockAppApi(page, { authenticated: true });
    await page.route("**/api/ai/roadmap", async (route) => {
      if (route.request().method() === "POST") {
        submittedProfile = route.request().postDataJSON() as Record<string, unknown>;
      }
      await json(route, {
        course: {
          _id: "generated-ai-course",
          id: "generated-ai-course",
          title: "Personalized Data Science Course",
          description: "A demo course generated from the compact intake.",
          level: "Intermediate",
          duration: "Self-paced",
          isPublished: false,
          modules: [],
        },
        personalization: {
          studyTimeMinutesPerDay: 60,
          estimatedStudyMinutes: 2400,
          courseDepth: "medium",
          courseDepthLabel: "Medium course",
          resourceLanguages: ["en", "hi", "mr", "gu"],
          goals: ["Build practical skills"],
          skippedSkills: [],
          rationale: [],
        },
      });
    });

    await page.goto(baseURL + "/explore");
    await page.getByRole("textbox", { name: "Search courses" }).fill("Data Science");
    await page.getByRole("button", { name: "Build with AI" }).click();
    const dialog = page.getByRole("dialog", { name: "Create your learning course" });
    await dialog.getByLabel("What do you want to learn?").fill("Data Science career");

    await dialog.getByRole("button", { name: /^Medium course/ }).click();
    await dialog.getByRole("button", { name: "Experienced", exact: true }).click();
    await dialog.getByRole("button", { name: "Marathi", exact: true }).click();
    await dialog.getByRole("button", { name: "Gujarati", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "Spanish", exact: true })).toHaveAttribute("aria-pressed", "false");
    await expect(dialog.getByText("4 of 4 languages selected.")).toBeVisible();
    await dialog.getByRole("button", { name: "Generate course", exact: true }).click();

    await expect.poll(() => submittedProfile).not.toBeNull();
    const intentProfile = submittedProfile?.intentProfile as Record<string, unknown>;
    const preferences = intentProfile?.preferences as Record<string, string>;
    expect(submittedProfile?.topic).toBe("Data Science career");
    expect(submittedProfile?.level).toBe("Advanced");
    expect(intentProfile).toMatchObject({
      topic: "Data Science career",
      scope: "narrow",
      goal: "job_ready",
      deadline: null,
      level: "Advanced",
    });
    expect(preferences).toMatchObject({
      courseDepth: "medium",
      courseDepthLabel: "Medium course",
      resourceLanguages: "en,hi,mr,gu",
      selfPaced: "true",
    });
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Personalized Data Science Course" })).toBeVisible();
  });

  test("[BUILD-WITH-AI-DEFAULTS-005] reopening the intake restores complete-course and bilingual defaults", async ({ page }) => {
    await mockAppApi(page, { authenticated: true });
    await page.goto(baseURL + "/explore");
    await page.getByRole("textbox", { name: "Search courses" }).fill("React and Node.js Full Stack");
    await page.getByRole("button", { name: "Build with AI" }).click();

    let dialog = page.getByRole("dialog", { name: "Create your learning course" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: /^Short course/ }).click();
    await dialog.getByRole("button", { name: "Experienced", exact: true }).click();
    await dialog.getByRole("button", { name: "Marathi", exact: true }).click();
    await dialog.getByRole("button", { name: "Close AI learning planner" }).click();
    await expect(dialog).toHaveCount(0);

    await page.getByRole("button", { name: "Build with AI" }).click();
    dialog = page.getByRole("dialog", { name: "Create your learning course" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: /^Complete course/ })).toHaveAttribute("aria-pressed", "true");
    await expect(dialog.getByRole("button", { name: "New to this", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(dialog.getByRole("button", { name: /English/ })).toHaveAttribute("aria-pressed", "true");
    await expect(dialog.getByRole("button", { name: /Hindi/ })).toHaveAttribute("aria-pressed", "true");
    await expect(dialog.getByRole("button", { name: "Marathi", exact: true })).toHaveAttribute("aria-pressed", "false");
  });

  test("[EXP-YOUTUBE-QUOTA-FALLBACK-001] quota exhaustion keeps local courses usable and shows a safe recovery message", async ({ page }) => {
    const localCourse = courseFixture("local-js-course", { title: "JavaScript Foundations", category: "Development" });
    await mockAppApi(page, {
      catalogCourses: [localCourse],
      catalogDiscovery: {
        mode: "youtube_fallback",
        query: "javascript",
        courseRecommendations: [],
        playlists: [],
        curatedResources: [],
        youtubeError: "YouTube API quota exceeded",
      },
    });

    await page.goto(baseURL + "/explore");
    await page.getByRole("textbox", { name: "Search courses" }).fill("javascript");
    await page.getByRole("textbox", { name: "Search courses" }).press("Enter");

    await expect(page.getByRole("heading", { name: "Courses for “javascript”" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "JavaScript Foundations" })).toBeVisible();
    await expect(page.getByText("YouTube is temporarily unavailable because its daily API quota has been reached. Your BuddyForStudy courses remain available.", { exact: true })).toBeVisible();
    await expect(page.getByText("No BuddyForStudy or YouTube results found")).toHaveCount(0);
  });

  test("[EXP-CATALOG-SORT-PAGE-001] quality sort applies across server pages during infinite scrolling", async ({ page }) => {
    const titles = ["Zeta Course", "Alpha Course", ...Array.from({ length: 12 }, (_, index) => "Course " + String(index + 3).padStart(2, "0"))];
    const catalogCourses = titles.map((title, index) => courseFixture("catalog-" + index, {
      title,
      category: "Development",
      level: "Beginner",
      ranking: {
        version: "course-ranking-v1",
        score: index === 1 ? 99 : index === 0 ? 20 : 70 - index,
        qualityScore: index === 1 ? 99 : index === 0 ? 20 : 70 - index,
        weights: { relevance: 35, catalogueCompleteness: 25, curriculumCoverage: 15, confidenceAdjustedRating: 15, popularity: 5, freshness: 5 },
        components: { relevance: 50, catalogueCompleteness: 75, curriculumCoverage: 70, confidenceAdjustedRating: 80, popularity: 20, freshness: 50 },
        rating: { score: 80, rawAverage: 4, count: 20, adjustedAverage: 3.9, confidence: 0.66, priorAverage: 3.5, priorStrength: 10 },
        enrollmentCount: index,
        reasonCodes: ["structured_curriculum"],
        reasons: ["Structured learning path"]
      }
    }));
    await mockAppApi(page, { catalogCourses });
    await page.goto(baseURL + "/explore");

    await expect(page.getByRole("heading", { name: "All available courses" })).toBeVisible();
    const grid = page.locator(".bfs-course-results-grid").last();
    await page.getByRole("combobox", { name: "Sort courses" }).selectOption("quality");
    await expect(grid.getByRole("heading").first()).toHaveText("Alpha Course");

    // The observer may prefetch page two before the explicit scroll because it
    // uses a generous root margin. Assert the global order after all pages load.
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(grid.getByRole("heading")).toHaveCount(14);
    await expect(grid.getByRole("heading").first()).toHaveText("Alpha Course");
    await expect(grid.getByRole("heading").last()).toHaveText("Zeta Course");
    await expect(grid.getByText("Why this course:")).toHaveCount(14);
    await expect(page.getByText("You’ve reached the end of the course catalogue.", { exact: true })).toBeVisible();
  });

  test("[EXP-CATALOG-LOADING-001] course catalogue shows loading skeletons until the request settles", async ({ page }) => {
    let releaseCatalog: (() => void) | undefined;
    const pendingCatalog = new Promise<void>((resolve) => { releaseCatalog = resolve; });
    const loadingCourse = courseFixture("catalog-loading", { title: "Loaded after skeleton" });
    await mockAppApi(page);
    await page.route("**/api/courses**", async (route) => {
      await pendingCatalog;
      return json(route, { courses: [loadingCourse], pagination: { page: 1, limit: 50, total: 1, pages: 1 } });
    });

    await page.goto(baseURL + "/explore");
    await expect(page.getByRole("heading", { name: "All available courses" })).toBeVisible();
    await expect.poll(() => releaseCatalog !== undefined).toBe(true);
    await expect(page.locator(".bfs-course-results-grid .animate-pulse").first()).toBeVisible();
    releaseCatalog?.();
    await expect(page.getByRole("heading", { name: "Loaded after skeleton" })).toBeVisible();
    await expect(page.locator(".bfs-course-results-grid .animate-pulse")).toHaveCount(0);
  });

  test("[EXP-CATALOG-RETRY-001] course catalogue failure can be retried without reloading the page", async ({ page }) => {
    let requests = 0;
    const retryCourse = courseFixture("catalog-retry", { title: "Recovered catalogue course" });
    await mockAppApi(page);
    await page.route("**/api/courses**", async (route) => {
      requests += 1;
      if (requests === 1) return route.abort("internetdisconnected");
      return json(route, { courses: [retryCourse], pagination: { page: 1, limit: 50, total: 1, pages: 1 } });
    });

    await page.goto(baseURL + "/explore");
    await expect(page.getByRole("alert")).toContainText("Check your internet connection and try again.");
    await expect(page.getByRole("button", { name: "Retry loading courses" })).toBeEnabled();
    await page.getByRole("button", { name: "Retry loading courses" }).click();

    await expect.poll(() => requests).toBe(2);
    await expect(page.getByRole("heading", { name: "Recovered catalogue course" })).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
  });

  test("[LEARN-TABS-001] My Learning uses saved status snapshots for all three tabs without per-course progress requests", async ({ page }) => {
    const inProgressCourse = courseFixture("node-api", { title: "Node API Foundations" });
    const notStartedCourse = courseFixture("sql-basics", { title: "SQL for Beginners", category: "Data" });
    const completedCourse = courseFixture("git-basics", { title: "Git Essentials" });
    const perCourseRequests: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (request.method() === "GET" && (url.pathname.startsWith("/api/progress/") || url.pathname.startsWith("/api/enrollments/course/"))) {
        perCourseRequests.push(url.pathname);
      }
    });

    await mockAppApi(page, {
      authenticated: true,
      learningEnrollments: [
        learningEnrollmentFixture(inProgressCourse, "in-progress", { completedCount: 0, totalLessons: 1, percentage: 0, nextLessonId: "lesson-1" }),
        learningEnrollmentFixture(notStartedCourse, "not-started", { completedCount: 0, totalLessons: 1, percentage: 0, nextLessonId: "lesson-1" }),
        learningEnrollmentFixture(completedCourse, "completed", { completedCount: 1, totalLessons: 1, percentage: 100, nextLessonId: null }),
      ],
    });
    await page.goto(baseURL + "/my-learning");
    await expect(page.getByRole("heading", { name: "My learning" })).toBeVisible();
    await expect(page.locator('[data-course-status="in-progress"]')).toHaveCount(1);
    await expect(page.locator('[data-course-status="in-progress"] .bfs-course-card__title')).toContainText("Node API Foundations");
    await expect(page.getByRole("link", { name: "Continue Node API Foundations" })).toHaveAttribute("href", "/learn/node-api/lesson-1");

    const statusNav = page.getByRole("navigation", { name: "Course status" });
    await statusNav.getByRole("button", { name: /Not started/ }).click();
    await expect(page.locator('[data-course-status="not-started"]')).toHaveCount(1);
    await expect(page.locator('[data-course-status="not-started"] .bfs-course-card__title')).toContainText("SQL for Beginners");

    await statusNav.getByRole("button", { name: /Completed/ }).click();
    await expect(page.locator('[data-course-status="completed"]')).toHaveCount(1);
    await expect(page.locator('[data-course-status="completed"] .bfs-course-card__title')).toContainText("Git Essentials");
    await expect(page.getByRole("link", { name: "Review Git Essentials" })).toHaveAttribute("href", "/learn/git-basics");

    expect(perCourseRequests, "My Learning should use the single batched enrollment response, not fetch progress once per course").toEqual([]);
  });

  test("[PLAYER-PROGRESS-RELOAD-001] progress denominator and percentage stay consistent after reload", async ({ page }) => {
    let progressReads = 0;
    const course = courseFixture("course-fixture", {
      modules: [{
        _id: "module-1",
        title: "Module one",
        lessons: [
          { _id: "lesson-1", title: "Lesson one", type: "tutorial", description: "", duration: "5 min" },
          { _id: "lesson-2", title: "Lesson two", type: "tutorial", description: "", duration: "7 min" },
        ],
      }],
    });
    await mockAppApi(page, { authenticated: true, enrolled: true, course });
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (request.method() === "GET" && url.pathname === "/api/progress/course-fixture") progressReads += 1;
    });

    await page.goto(baseURL + "/learn/course-fixture/lesson-1");
    await expect(page.getByText("0/2 lessons")).toBeVisible();
    await expect(page.locator("header").getByText("0%", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Mark complete" }).click();
    await expect(page.getByText("1/2 lessons")).toBeVisible();
    await expect(page.locator("header").getByText("50%", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Mark Lesson one incomplete" })).toBeVisible();
    expect(progressReads).toBe(1);

    await page.reload();
    await expect(page.getByText("1/2 lessons")).toBeVisible();
    await expect(page.locator("header").getByText("50%", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Mark Lesson one incomplete" })).toBeVisible();
    expect(progressReads).toBe(2);
  });

  test("[PLAYER-COMPLETE-001] completion updates the lesson action and sidebar immediately without a page refresh", async ({ page }) => {
    let completionRequests = 0;
    let progressReads = 0;
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (request.method() === "POST" && url.pathname === "/api/progress/course-fixture/items/lesson-1/complete") completionRequests += 1;
      if (request.method() === "GET" && url.pathname === "/api/progress/course-fixture") progressReads += 1;
    });
    await mockAppApi(page, { authenticated: true, enrolled: true });
    await page.goto(baseURL + "/learn/course-fixture/lesson-1");

    const completeButton = page.getByRole("button", { name: "Mark complete" });
    await expect(completeButton).toBeVisible();
    await expect.poll(() => progressReads).toBe(1);
    await completeButton.click();

    await expect(page.getByRole("button", { name: "Completed", exact: true })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Mark Lesson one incomplete" })).toBeVisible();
    expect(completionRequests).toBe(1);
    expect(progressReads).toBe(1);
  });

  test("[PLAYER-UNCOMPLETE-001] marking a completed lesson incomplete updates the UI without refreshing", async ({ page }) => {
    let completionRequests = 0;
    let uncompletionRequests = 0;
    let progressReads = 0;
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname === "/api/progress/course-fixture") progressReads += request.method() === "GET" ? 1 : 0;
      if (url.pathname === "/api/progress/course-fixture/items/lesson-1/complete" && request.method() === "POST") completionRequests += 1;
      if (url.pathname === "/api/progress/course-fixture/items/lesson-1/complete" && request.method() === "DELETE") uncompletionRequests += 1;
    });
    await mockAppApi(page, { authenticated: true, enrolled: true });
    await page.goto(baseURL + "/learn/course-fixture/lesson-1");

    await expect.poll(() => progressReads).toBe(1);
    await page.getByRole("button", { name: "Mark complete" }).click();
    const incompleteAction = page.getByRole("button", { name: "Mark Lesson one incomplete" });
    await expect(incompleteAction).toBeVisible();

    await incompleteAction.click();
    await expect(page.getByRole("button", { name: "Mark Lesson one complete" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Mark complete" })).toBeVisible();
    expect(completionRequests).toBe(1);
    expect(uncompletionRequests).toBe(1);
    expect(progressReads).toBe(1);
  });

  test("[PLAYER-QUIZ-SUBMIT-001] missing answers stay blocked and rapid duplicate submits grade only once", async ({ page }) => {
    let submissionRequests = 0;
    let finishSubmit = () => {};
    const submitGate = new Promise<void>((resolve) => { finishSubmit = resolve; });
    const quizCourse = courseFixture("course-fixture", {
      title: "Quiz submit fixture",
      modules: [{
        _id: "module-1",
        title: "Assessment module",
        lessons: [{
          _id: "lesson-1",
          title: "Quiz lesson",
          type: "quiz",
          description: "Choose an answer to submit the quiz.",
          duration: "5 min",
          quiz: { scope: "lesson", questionCount: 1, passingScore: 70 }
        }]
      }]
    });

    await mockAppApi(page, { authenticated: true, enrolled: true, course: quizCourse });
    await page.route("**/api/ai/quiz", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      return json(route, {
        quiz: {
          questions: [{
            id: "q1",
            question: "Which option is correct?",
            options: [{ id: "A", text: "Incorrect option" }, { id: "B", text: "Correct option" }]
          }],
          passingScore: 70
        }
      });
    });
    await page.route("**/api/ai/quiz/submit", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      submissionRequests += 1;
      await submitGate;
      return json(route, {
        score: 0,
        passed: false,
        results: [{ questionId: "q1", correctOptionId: "B", explanation: "Option B is correct." }]
      });
    });

    await page.goto(baseURL + "/learn/course-fixture/lesson-1");
    await expect(page.getByText("Which option is correct?")).toBeVisible();
    const submit = page.getByRole("button", { name: "Submit Quiz" });
    await expect(submit).toBeDisabled();
    expect(submissionRequests).toBe(0);

    await page.getByRole("button", { name: /Incorrect option/ }).click();
    await expect(submit).toBeEnabled();
    await page.evaluate(() => {
      const button = Array.from(document.querySelectorAll("button")).find((node) => node.textContent?.trim() === "Submit Quiz");
      if (!(button instanceof HTMLButtonElement)) throw new Error("Submit Quiz button is missing");
      button.click();
      button.click();
    });
    await expect.poll(() => submissionRequests).toBe(1);
    finishSubmit();
    await expect(page.getByText("Your score: 0%")).toBeVisible();
    expect(submissionRequests).toBe(1);
  });

  test("[PLAYER-QUIZ-COMPLETE-001] first quiz submission completes the lesson even when the learner fails", async ({ page }) => {
    let gradeRequests = 0;
    let completionRequests = 0;
    const quizCourse = courseFixture("course-fixture", {
      title: "Quiz completion fixture",
      modules: [{
        _id: "module-1",
        title: "Assessment module",
        lessons: [{
          _id: "lesson-1",
          title: "Quiz lesson",
          type: "quiz",
          description: "Choose an answer to test automatic lesson completion.",
          duration: "5 min",
          quiz: { scope: "lesson", questionCount: 1, passingScore: 70 }
        }]
      }]
    });

    await mockAppApi(page, { authenticated: true, enrolled: true, course: quizCourse });
    await page.route("**/api/ai/quiz", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      return json(route, {
        quiz: {
          quizBankId: "quiz-bank-1",
          questions: [{
            id: "q1",
            question: "Which option is correct?",
            options: [{ id: "A", text: "Incorrect option" }, { id: "B", text: "Correct option" }]
          }],
          passingScore: 70
        }
      });
    });
    await page.route("**/api/ai/practice-quiz/submit", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      gradeRequests += 1;
      return json(route, {
        score: 0,
        passed: false,
        results: [{ questionId: "q1", correctOptionId: "B", explanation: "Option B is correct." }]
      });
    });
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (request.method() === "POST" && url.pathname === "/api/progress/course-fixture/items/lesson-1/complete") completionRequests += 1;
    });

    await page.goto(baseURL + "/learn/course-fixture/lesson-1");
    await expect(page.getByText("Which option is correct?")).toBeVisible();
    await page.getByRole("button", { name: /Incorrect option/ }).click();
    await page.getByRole("button", { name: "Submit Quiz" }).click();

    await expect(page.getByText("Your score: 0%")).toBeVisible();
    await expect(page.getByRole("button", { name: "Finish Course" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Try Again" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Mark Quiz lesson incomplete" })).toBeVisible();
    expect(gradeRequests).toBe(1);
    expect(completionRequests).toBe(1);
  });

  test("[PLAYER-QUIZ-RECOVERY-001] a failed progress save preserves the grade and retry does not grade again", async ({ page }) => {
    let gradeRequests = 0;
    let completionRequests = 0;
    const quizCourse = courseFixture("course-fixture", {
      title: "Quiz recovery fixture",
      modules: [{
        _id: "module-1",
        title: "Assessment module",
        lessons: [{
          _id: "lesson-1",
          title: "Quiz lesson",
          type: "quiz",
          description: "A quiz whose progress save can be retried.",
          duration: "5 min",
          quiz: { scope: "lesson", questionCount: 1, passingScore: 70 }
        }]
      }]
    });

    await mockAppApi(page, { authenticated: true, enrolled: true, course: quizCourse });
    await page.route("**/api/ai/quiz", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      return json(route, {
        quiz: {
          quizBankId: "quiz-bank-1",
          questions: [{
            id: "q1",
            question: "Which option is correct?",
            options: [{ id: "A", text: "Incorrect option" }, { id: "B", text: "Correct option" }]
          }],
          passingScore: 70
        }
      });
    });
    await page.route("**/api/ai/practice-quiz/submit", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      gradeRequests += 1;
      return json(route, {
        score: 0,
        passed: false,
        results: [{ questionId: "q1", correctOptionId: "B", explanation: "Option B is correct." }]
      });
    });
    await page.route("**/api/progress/course-fixture/items/lesson-1/complete", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      completionRequests += 1;
      if (completionRequests === 1) {
        return json(route, { message: "Progress service is temporarily unavailable." }, 503);
      }
      return json(route, {
        progress: {
          _id: "progress-1",
          user: learner.id,
          course: "course-fixture",
          completedLessons: [{ lessonId: "lesson-1", type: "quiz", completedAt: new Date().toISOString() }],
          completedCount: 1,
          totalLessons: 1,
          percentage: 100,
          lastLessonId: "lesson-1",
          lastAccessedAt: new Date().toISOString()
        }
      });
    });

    await page.goto(baseURL + "/learn/course-fixture/lesson-1");
    await expect(page.getByText("Which option is correct?")).toBeVisible();
    await page.getByRole("button", { name: /Incorrect option/ }).click();
    await page.getByRole("button", { name: "Submit Quiz" }).click();

    await expect(page.getByText("Your score: 0%")).toBeVisible();
    await expect(page.getByRole("alert")).toContainText("Quiz graded, but lesson completion could not be saved");
    await expect(page.getByRole("button", { name: "Mark Quiz lesson complete" })).toBeVisible();
    expect(gradeRequests).toBe(1);
    expect(completionRequests).toBe(1);

    await page.getByRole("button", { name: "Mark Quiz lesson complete" }).click();
    await expect(page.getByRole("button", { name: "Mark Quiz lesson incomplete" })).toBeVisible();
    await expect(page.getByText("Your score: 0%")).toBeVisible();
    expect(gradeRequests).toBe(1);
    expect(completionRequests).toBe(2);
  });

  test("[PRICING-CURRENCY-CONSISTENCY-001] card, course details, and subscription plans preserve fractional currency amounts", async ({ page }) => {
    const courseId = "fractional-course";
    const amount = 99.5;
    const paidCourse = courseFixture(courseId, {
      title: "Fractional Price Course",
      pricing: { mode: "paid", price: amount, saleEnabled: false, currency: "INR" }
    });
    await mockAppApi(page, {
      courseId,
      catalogCourses: [paidCourse],
      course: paidCourse,
      billingPlans: [{
        _id: "fractional-plan",
        name: "Fractional plan",
        price: amount,
        currency: "INR",
        billingInterval: "monthly",
        features: ["Core access"]
      }]
    });

    await page.goto(baseURL + "/explore");
    const catalogGrid = page.locator(".bfs-course-results-grid").last();
    await expect(catalogGrid.getByRole("heading", { name: "Fractional Price Course" })).toBeVisible();
    await expect(catalogGrid.getByText("₹99.5", { exact: true })).toBeVisible();

    await page.goto(baseURL + "/courses/" + courseId);
    await expect(page.getByRole("heading", { name: "Fractional Price Course" })).toBeVisible();
    await expect(page.getByText("₹99.5", { exact: true }).first()).toBeVisible();

    await page.goto(baseURL + "/pricing");
    await expect(page.getByRole("heading", { name: "Fractional plan" })).toBeVisible();
    await expect(page.getByText("₹99.5", { exact: true }).first()).toBeVisible();
  });

  test("[PRICING-CTA-001] selecting a subscription card sends its exact plan ID to checkout", async ({ page }) => {
    let checkoutBody: Record<string, unknown> | null = null;
    await mockAppApi(page, {
      authenticated: true,
      billingPlans: [
        {
          _id: "plan-inr-yearly",
          name: "Annual INR",
          price: 499,
          currency: "INR",
          billingInterval: "yearly",
          sortOrder: 1,
          features: ["Annual access"]
        },
        {
          _id: "plan-usd-monthly",
          name: "Global USD Monthly",
          price: 9.99,
          currency: "USD",
          billingInterval: "monthly",
          sortOrder: 2,
          features: ["Global monthly access"]
        }
      ]
    });
    await page.route("**/api/payments/subscription/order", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      checkoutBody = route.request().postDataJSON() as Record<string, unknown>;
      return json(route, { message: "Synthetic checkout failure for CTA verification." }, 503);
    });

    await page.goto(baseURL + "/pricing");
    const selectedCard = page.locator(".bfs-plan-card").filter({ hasText: "Global USD Monthly" });
    await expect(selectedCard.getByRole("heading", { name: "Global USD Monthly" })).toBeVisible();
    await expect(selectedCard).toContainText("month");
    await selectedCard.getByRole("button", { name: /Choose plan/ }).click();

    await expect(page.getByRole("status")).toContainText("Synthetic checkout failure for CTA verification.");
    expect(checkoutBody).toEqual({ planId: "plan-usd-monthly" });
  });

  test("[PRICING-ORDER-001] subscription plan cards preserve admin-configured order across currencies and billing periods", async ({ page }) => {
    await mockAppApi(page, {
      billingPlans: [
        {
          _id: "plan-configured-first",
          name: "Configured First",
          price: 499,
          currency: "INR",
          billingInterval: "yearly",
          sortOrder: 1,
          features: ["Annual access"]
        },
        {
          _id: "plan-configured-second",
          name: "Configured Second",
          price: 9.99,
          currency: "USD",
          billingInterval: "monthly",
          sortOrder: 2,
          features: ["Monthly global access"]
        },
        {
          _id: "plan-configured-third",
          name: "Configured Third",
          price: 125,
          currency: "JPY",
          billingInterval: "quarterly",
          sortOrder: 3,
          features: ["Quarterly access"]
        }
      ]
    });

    await page.goto(baseURL + "/pricing");
    const planCards = page.locator(".bfs-plan-card");
    await expect(planCards).toHaveCount(3);
    await expect(planCards.nth(0).getByRole("heading", { name: "Configured First" })).toBeVisible();
    await expect(planCards.nth(1).getByRole("heading", { name: "Configured Second" })).toBeVisible();
    await expect(planCards.nth(2).getByRole("heading", { name: "Configured Third" })).toBeVisible();
    await expect(planCards.nth(0)).toContainText("year");
    await expect(planCards.nth(1)).toContainText("month");
    await expect(planCards.nth(2)).toContainText("quarter");
  });

  test("[DETAIL-REVIEWS-001] course reviews tab exposes a real empty state and refreshes its data", async ({ page }) => {
    let reviewReads = 0;
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (request.method() === "GET" && url.pathname === "/api/reviews/courses/course-fixture") reviewReads += 1;
    });
    await mockAppApi(page, { course: courseFixture("course-fixture") });
    await page.goto(baseURL + "/courses/course-fixture");
    await expect(page.getByRole("heading", { name: "Ratings & Reviews" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "No published reviews yet" })).toBeVisible();
    await page.getByRole("button", { name: "Refresh reviews" }).click();
    await expect.poll(() => reviewReads).toBeGreaterThan(1);
    await expect(page.getByRole("heading", { name: "No published reviews yet" })).toBeVisible();
  });

  test("[LEARN-SAVE-001] save and unsave actions stay synchronized with their API mutations", async ({ page }) => {
    const course = courseFixture("save-state-course", { title: "Save State Course" });
    const calls: Array<{ method: string; path: string }> = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname.startsWith("/api/saved-courses") && request.method() !== "GET") {
        calls.push({ method: request.method(), path: url.pathname });
      }
    });

    await mockAppApi(page, {
      authenticated: true,
      learningEnrollments: [learningEnrollmentFixture(course, "not-started")],
    });
    await page.goto(baseURL + "/my-learning?tab=not-started");
    const card = page.locator('[data-course-status="not-started"]');
    const saveButton = card.getByRole("button", { name: "Save course" });
    await expect(saveButton).toHaveAttribute("aria-pressed", "false");
    await saveButton.click();

    const removeButton = card.getByRole("button", { name: "Remove from saved courses" });
    await expect(removeButton).toHaveAttribute("aria-pressed", "true");
    await removeButton.click();
    await expect(card.getByRole("button", { name: "Save course" })).toHaveAttribute("aria-pressed", "false");
    expect(calls).toEqual([
      { method: "POST", path: "/api/saved-courses" },
      { method: "DELETE", path: "/api/saved-courses/save-state-course" },
    ]);
  });

  test("[LEARN-UNENROLL-001] cancel keeps enrollment, confirm removes it, and Undo restores it", async ({ page }) => {
    const course = courseFixture("unenroll-state-course", { title: "Unenroll State Course" });
    const mutations: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname === "/api/enrollments/unenroll-state-course" && ["POST", "DELETE"].includes(request.method())) {
        mutations.push(request.method());
      }
    });

    await mockAppApi(page, {
      authenticated: true,
      learningEnrollments: [learningEnrollmentFixture(course, "not-started")],
    });
    await page.goto(baseURL + "/my-learning?tab=not-started");
    const card = page.locator('[data-course-status="not-started"]');
    await expect(card).toBeVisible();

    const actions = card.locator('summary[aria-label="Course actions for Unenroll State Course"]');
    await actions.click();
    await card.getByRole("button", { name: "Unenroll", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Unenroll from this course?" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(card).toBeVisible();
    expect(mutations).toEqual([]);

    await actions.click();
    await card.getByRole("button", { name: "Unenroll", exact: true }).click();
    const confirmDialog = page.getByRole("dialog", { name: "Unenroll from this course?" });
    await confirmDialog.getByRole("button", { name: "Unenroll", exact: true }).click();
    await expect(page.locator('[data-course-status="not-started"]')).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: "Unenrolled from Unenroll State Course." })).toBeVisible();
    await expect(mutations).toEqual(["DELETE"]);

    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(page.locator('[data-course-status="not-started"]')).toContainText("Unenroll State Course");
    expect(mutations).toEqual(["DELETE", "POST"]);
  });

  test("[A11Y-UNENROLL-DIALOG-FOCUS-001] unenroll dialog traps focus, closes on Escape, and restores focus", async ({ page }) => {
    const course = courseFixture("unenroll-focus-course", { title: "Unenroll Focus Course" });
    await mockAppApi(page, {
      authenticated: true,
      learningEnrollments: [learningEnrollmentFixture(course, "not-started")],
    });
    await page.goto(baseURL + "/my-learning?tab=not-started");
    const card = page.locator('[data-course-status="not-started"]');
    const actions = card.locator('summary[aria-label="Course actions for Unenroll Focus Course"]');
    await actions.click();
    const unenrollTrigger = card.getByRole("button", { name: "Unenroll", exact: true });
    await unenrollTrigger.click();

    const dialog = page.getByRole("dialog", { name: "Unenroll from this course?" });
    const close = dialog.getByRole("button", { name: "Close dialog" });
    await expect(close).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(dialog.getByRole("button", { name: "Unenroll", exact: true })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(close).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(actions).toBeFocused();
  });

  test("[DETAIL-REVIEW-FAILURE-001] failed review submission preserves input and permits retry", async ({ page }) => {
    let submissions = 0;
    page.on("request", (request) => {
      if (request.url().endsWith("/api/reviews/courses/course-fixture") && request.method() === "POST") submissions += 1;
    });
    await mockAppApi(page, { authenticated: true, enrolled: true, hasPlanAccess: true, reviewMutationFailure: true });
    await page.goto(baseURL + "/courses/course-fixture?tab=reviews");
    await expect(page.getByRole("heading", { name: "Ratings & Reviews" })).toBeVisible();
    await page.getByRole("button", { name: "Rate 4 out of 5 stars" }).click();
    const comment = page.getByLabel("Your comment (optional)");
    await comment.fill("I want to keep this review if the service is temporarily down.");
    await page.getByRole("button", { name: "Submit review", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("Review service is temporarily unavailable.");
    await expect(comment).toHaveValue("I want to keep this review if the service is temporarily down.");
    await expect(page.getByRole("button", { name: "Submit review", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "Submit review", exact: true }).click();
    await expect.poll(() => submissions).toBe(2);
  });
  test("[DETAIL-REVIEW-SUBMIT-001] enrolled learners can submit a rating and comment", async ({ page }) => {
    let submittedReview: { rating?: number; comment?: string } | null = null;
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname === "/api/reviews/courses/course-fixture" && request.method() === "POST") {
        submittedReview = request.postDataJSON() as { rating?: number; comment?: string };
      }
    });

    await mockAppApi(page, {
      authenticated: true,
      enrolled: true,
      hasPlanAccess: true,
      course: courseFixture("course-fixture"),
    });
    await page.goto(baseURL + "/courses/course-fixture?tab=reviews");
    await expect(page.getByRole("heading", { name: "Ratings & Reviews" })).toBeVisible();
    await page.getByRole("button", { name: "Rate 4 out of 5 stars" }).click();
    await page.getByLabel("Your comment (optional)").fill("Clear explanations and useful practice.");
    await page.getByRole("button", { name: "Submit review", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Your review has been saved." })).toBeVisible();
    expect(submittedReview).toEqual({
      rating: 4,
      comment: "Clear explanations and useful practice.",
    });
  });
  test("[DETAIL-REVIEW-UPDATE-001] editing a learner review updates the existing review", async ({ page }) => {
    let updateRequests = 0;
    let updatePayload: { rating?: number; comment?: string } | null = null;
    let reviewRecord: Record<string, unknown> = {
      _id: "existing-review-fixture",
      rating: 3,
      comment: "The original course feedback.",
      moderationStatus: "approved",
      user: { _id: learner.id, id: learner.id, name: learner.name },
      createdAt: "2026-10-20T10:00:00.000Z",
    };

    await mockAppApi(page, {
      authenticated: true,
      enrolled: true,
      hasPlanAccess: true,
      course: courseFixture("course-fixture"),
    });
    await page.route("**/api/reviews/courses/course-fixture", async (route) => {
      if (route.request().method() === "GET") {
        const rating = Number(reviewRecord.rating || 0);
        return json(route, {
          reviews: [reviewRecord],
          stats: { count: 1, average: rating, distribution: { [String(rating)]: 1 } },
        });
      }
      if (route.request().method() === "POST") {
        updateRequests += 1;
        updatePayload = route.request().postDataJSON() as { rating?: number; comment?: string };
        reviewRecord = {
          ...reviewRecord,
          rating: updatePayload.rating,
          comment: updatePayload.comment,
        };
        return json(route, { review: reviewRecord });
      }
      return route.continue();
    });

    await page.goto(baseURL + "/courses/course-fixture?tab=reviews");
    await expect(page.getByRole("heading", { name: "Ratings & Reviews" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Update review", exact: true }).first()).toBeVisible();
    const comment = page.getByLabel("Your comment (optional)");
    await expect(comment).toHaveValue("The original course feedback.");
    await page.getByRole("button", { name: "Rate 5 out of 5 stars" }).first().click();
    await comment.fill("The updated course feedback is clearer and more useful.");
    await page.getByRole("button", { name: "Update review", exact: true }).first().click();

    await expect(page.getByRole("status").filter({ hasText: "Your review has been saved." }).first()).toBeVisible();
    await expect(comment).toHaveValue("The updated course feedback is clearer and more useful.");
    expect(updateRequests).toBe(1);
    expect(updatePayload).toEqual({
      rating: 5,
      comment: "The updated course feedback is clearer and more useful.",
    });
  });

  test("[LEARN-SAVE-FAILURE-001] failed save restores the previous state and exposes a retryable error", async ({ page }) => {
    const course = courseFixture("save-failure-course", { title: "Save Failure Course" });
    let saveAttempts = 0;
    page.on("request", (request) => {
      if (request.url().includes("/api/saved-courses") && request.method() === "POST") saveAttempts += 1;
    });

    await mockAppApi(page, {
      authenticated: true,
      savedMutationFailure: "save",
      learningEnrollments: [learningEnrollmentFixture(course, "not-started")],
    });
    await page.goto(baseURL + "/my-learning?tab=not-started");
    const card = page.locator('[data-course-status="not-started"]');
    const saveButton = card.getByRole("button", { name: "Save course" });
    await saveButton.click();

    await expect(card.getByRole("alert")).toContainText("Saving courses is temporarily unavailable.");
    await expect(card.getByRole("button", { name: "Save course" })).toHaveAttribute("aria-pressed", "false");
    await expect(card.getByRole("button", { name: "Remove from saved courses" })).toHaveCount(0);
    await expect(card.getByRole("button", { name: "Save course" })).toBeEnabled();
    expect(saveAttempts).toBe(1);
  });

  test("[PLAYER-CURATION-FEEDBACK-001] duplicate feedback clicks are ignored and failed feedback can be retried", async ({ page }) => {
    const course = courseFixture("course-fixture", {
      modules: [{
        _id: "module-1",
        title: "Module one",
        lessons: [{
          _id: "lesson-1",
          title: "Lesson one",
          type: "tutorial",
          description: "",
          duration: "5 min",
          tutorial: {
            videos: [{
              videoId: "video-1",
              title: "Video one",
              url: "https://www.youtube.com/watch?v=video-1",
              durationSeconds: 300
            }]
          }
        }]
      }]
    });
    const feedbackPayloads: Array<Record<string, unknown>> = [];
    let finishFirstRequest = () => {};
    const firstRequestGate = new Promise<void>((resolve) => { finishFirstRequest = resolve; });
    await mockAppApi(page, { authenticated: true, enrolled: true, course });
    await page.route("**/api/ai/curation-feedback", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      feedbackPayloads.push(route.request().postDataJSON() as Record<string, unknown>);
      if (feedbackPayloads.length === 1) {
        await firstRequestGate;
        return json(route, { message: "Feedback service is temporarily unavailable." }, 503);
      }
      return json(route, { recorded: true, id: "feedback-1" });
    });

    await page.goto(baseURL + "/learn/course-fixture/lesson-1");
    const helpful = page.getByRole("button", { name: "Helpful", exact: true });
    await expect(helpful).toBeVisible();
    await expect(page.getByRole("button", { name: "Not sure", exact: true })).toBeVisible();
    await page.evaluate(() => {
      const button = Array.from(document.querySelectorAll("button")).find((node) => node.textContent?.trim() === "Helpful");
      if (!(button instanceof HTMLButtonElement)) throw new Error("Helpful feedback button is missing");
      button.click();
      button.click();
    });
    await expect.poll(() => feedbackPayloads.length).toBe(1);
    finishFirstRequest();

    await expect(page.getByRole("alert")).toContainText("Feedback could not be sent");
    await page.getByRole("button", { name: "Retry feedback" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Thanks for your feedback." })).toBeVisible();
    expect(feedbackPayloads).toHaveLength(2);
    expect(feedbackPayloads[0].submissionId).toBe(feedbackPayloads[1].submissionId);
    await expect(helpful).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Outdated", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Wrong level", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Not sure", exact: true })).toHaveCount(0);
  });

  test("[PLAYER-NOTES-001] timestamped notes validate timestamps and persist across reload", async ({ page }) => {
    await mockAppApi(page, { authenticated: true, enrolled: true });
    await page.goto(baseURL + "/learn/course-fixture/lesson-1");
    await page.getByRole("tab", { name: "Notes" }).click();

    const noteEditor = page.getByPlaceholder("Write a note for this moment in the lecture...");
    await noteEditor.fill("Remember the core concept and revisit the example.");
    await page.getByRole("button", { name: "Save note" }).click();
    await expect(page.getByText("Enter a timestamp such as 01:25 or 1:02:15.")).toBeVisible();
    await expect(page.getByText("No notes yet")).toBeVisible();

    await page.getByLabel("Video timestamp").fill("604801");
    await page.getByRole("button", { name: "Save note" }).click();
    await expect(page.getByText("Enter a timestamp such as 01:25 or 1:02:15.")).toBeVisible();
    await expect(page.getByText("No notes yet")).toBeVisible();

    await page.getByLabel("Video timestamp").fill("01:25");
    await page.getByRole("button", { name: "Save note" }).click();
    await expect(page.getByText("Timestamped note saved.")).toBeVisible();
    await expect(page.getByText("Remember the core concept and revisit the example.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Jump to 01:25" })).toBeVisible();

    await page.reload();
    await page.getByRole("tab", { name: "Notes" }).click();
    await expect(page.getByText("Remember the core concept and revisit the example.")).toBeVisible();
    await page.getByRole("button", { name: "Delete note" }).click();
    await expect(page.getByText("No notes yet")).toBeVisible();
    await expect(page.getByText("Note removed.")).toBeVisible();
  });

  test("[ROADMAP-LIFECYCLE-001] saved roadmap supports continue, completion, quiz submission and deletion", async ({ page }) => {
    const roadmap = {
      _id: "roadmap-fixture",
      query: "Node.js backend",
      canonicalTopic: "Node.js backend",
      level: "Beginner",
      status: "active",
      course: {
        title: "Node.js backend roadmap",
        description: "Build and verify backend skills.",
        modules: [{
          title: "HTTP basics",
          lessons: [{ id: "lesson-1", lessonId: "lesson-1", title: "HTTP APIs", type: "tutorial", order: 1 }],
          quiz: {
            title: "HTTP quiz",
            questions: [{
              question: "Which protocol powers web APIs?",
              options: ["HTTP", "CSV"],
              answer: 0,
              explanation: "HTTP is used for web APIs."
            }]
          }
        }]
      },
      lessons: [{ lessonId: "lesson-1", title: "HTTP APIs", type: "tutorial", moduleTitle: "HTTP basics", order: 1 }],
      completedLessonIds: [],
      quizAttempts: [],
      progress: { completedCount: 0, totalLessons: 1, percentage: 0 }
    };
    let deleted = false;
    const snapshot = () => JSON.parse(JSON.stringify(roadmap));
    await mockAppApi(page, { authenticated: true, enrolled: true });
    await page.route("**/api/roadmaps/**", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname === "/api/roadmaps/roadmap-fixture" && request.method() === "GET") {
        return json(route, deleted ? { roadmap: null } : { roadmap: snapshot() }, deleted ? 404 : 200);
      }
      if (url.pathname === "/api/roadmaps/roadmap-fixture/lessons/lesson-1/complete" && request.method() === "POST") {
        if (!roadmap.completedLessonIds.includes("lesson-1")) roadmap.completedLessonIds.push("lesson-1");
        roadmap.status = "completed";
        roadmap.completedAt = new Date().toISOString();
        roadmap.progress = { completedCount: 1, totalLessons: 1, percentage: 100 };
        return json(route, { roadmap: snapshot() });
      }
      if (url.pathname === "/api/roadmaps/roadmap-fixture/quizzes/0/submit" && request.method() === "POST") {
        const body = request.postDataJSON() as { answers: number[] };
        const score = body.answers[0] === 0 ? 1 : 0;
        roadmap.quizAttempts.push({ moduleIndex: 0, score, total: 1, attemptedAt: new Date().toISOString() });
        return json(route, { roadmap: snapshot() });
      }
      if (url.pathname === "/api/roadmaps/roadmap-fixture/quizzes/0/generate" && request.method() === "POST") {
        return json(route, { roadmap: snapshot() });
      }
      if (url.pathname === "/api/roadmaps/roadmap-fixture" && request.method() === "DELETE") {
        deleted = true;
        return json(route, { deleted: true });
      }
      return route.fallback();
    });

    await page.goto(baseURL + "/roadmaps/roadmap-fixture");
    await expect(page.getByRole("heading", { name: "Node.js backend roadmap" })).toBeVisible();
    await expect(page.getByText("0 of 1 lessons completed")).toBeVisible();
    await page.getByRole("button", { name: "Continue: HTTP APIs" }).click();
    await expect(page.locator("#roadmap-lesson-lesson-1")).toBeFocused();

    await page.getByRole("button", { name: "Mark complete" }).click();
    await expect(page.getByText("1 of 1 lessons completed")).toBeVisible();
    await expect(page.getByRole("button", { name: "Review roadmap" })).toBeVisible();

    await page.getByRole("radio", { name: "HTTP" }).check();
    await page.getByRole("button", { name: "Submit quiz" }).click();
    await expect(page.getByRole("status")).toContainText("Quiz submitted: 1 of 1 correct.");
    await expect(page.getByText("HTTP is used for web APIs.")).toBeVisible();

    await page.getByRole("button", { name: "Delete roadmap" }).click();
    await expect(page.getByText("Delete this saved roadmap and its progress?")).toBeVisible();
    await page.getByRole("button", { name: "Confirm delete" }).click();
    await expect(page).toHaveURL(baseURL + "/my-learning");
    expect(deleted).toBe(true);
  });

  test("[PLAYER-DEEP-LINK-001] direct lesson URLs load and invalid lesson IDs offer recovery", async ({ page }) => {
    const course = courseFixture("course-fixture", {
      modules: [{
        _id: "module-1",
        title: "Module one",
        lessons: [
          { _id: "lesson-1", title: "Lesson one", type: "tutorial", description: "", duration: "5 min" },
          { _id: "lesson-2", title: "Lesson two", type: "tutorial", description: "", duration: "7 min" },
        ],
      }],
    });
    await mockAppApi(page, { authenticated: true, enrolled: true, course });

    await page.goto(baseURL + "/learn/course-fixture/lesson-2");
    await expect(page.getByRole("heading", { name: "Lesson two", exact: true })).toBeVisible();

    await page.goto(baseURL + "/learn/course-fixture/invalid-lesson");
    await expect(page.getByRole("status")).toHaveText("This lesson could not be found or is no longer available.");
    await page.getByRole("button", { name: "Go to first lesson" }).click();
    await expect(page).toHaveURL(baseURL + "/learn/course-fixture/lesson-1");
    await expect(page.getByRole("heading", { name: "Lesson one", exact: true })).toBeVisible();
  });

  test("[ROUTE-HISTORY-001] browser back, forward and refresh preserve deep-linked lesson state", async ({ page }) => {
    const course = courseFixture("course-fixture", {
      modules: [{
        _id: "module-1",
        title: "Module one",
        lessons: [
          { _id: "lesson-1", title: "Lesson one", type: "tutorial", description: "", duration: "5 min" },
          { _id: "lesson-2", title: "Lesson two", type: "tutorial", description: "", duration: "7 min" },
        ],
      }],
    });
    await mockAppApi(page, { authenticated: true, enrolled: true, course });
    await page.goto(baseURL + "/learn/course-fixture/lesson-1");
    await expect(page.getByRole("heading", { name: "Lesson one", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page).toHaveURL(/\/learn\/course-fixture\/lesson-2$/);
    await expect(page.getByRole("heading", { name: "Lesson two", exact: true })).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(/\/learn\/course-fixture\/lesson-1$/);
    await expect(page.getByRole("heading", { name: "Lesson one", exact: true })).toBeVisible();

    await page.goForward();
    await expect(page).toHaveURL(/\/learn\/course-fixture\/lesson-2$/);
    await expect(page.getByRole("heading", { name: "Lesson two", exact: true })).toBeVisible();

    await page.reload();
    await expect(page).toHaveURL(/\/learn\/course-fixture\/lesson-2$/);
    await expect(page.getByRole("heading", { name: "Lesson two", exact: true })).toBeVisible();
  });

  test("[PLAYER-LESSON-NAV-001] previous and next follow curriculum order and update the canonical URL", async ({ page }) => {
    const course = courseFixture("course-fixture", {
      modules: [{
        _id: "module-1",
        title: "Module one",
        lessons: [
          { _id: "lesson-1", title: "Lesson one", type: "tutorial", description: "", duration: "5 min" },
          { _id: "lesson-2", title: "Lesson two", type: "tutorial", description: "", duration: "7 min" },
        ],
      }],
    });
    await mockAppApi(page, { authenticated: true, enrolled: true, course });
    await page.goto(baseURL + "/learn/course-fixture/lesson-1");
    await expect(page.getByRole("heading", { name: "Lesson one", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Previous", exact: true })).toBeDisabled();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page).toHaveURL(/\/learn\/course-fixture\/lesson-2$/);
    await expect(page.getByRole("heading", { name: "Lesson two", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Previous", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "Previous", exact: true }).click();
    await expect(page).toHaveURL(/\/learn\/course-fixture\/lesson-1$/);
    await expect(page.getByRole("heading", { name: "Lesson one", exact: true })).toBeVisible();
  });

  test("[PLAYER-PRACTICE-QUIZ-PENDING-001] pending-review questions show a recoverable state", async ({ page }) => {
    await mockAppApi(page, { authenticated: true, enrolled: true });
    await page.route("**/api/ai/practice-quiz", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      return json(route, {
        pendingReview: true,
        message: "AI practice questions are waiting for administrator approval."
      });
    });

    await page.goto(baseURL + "/learn/course-fixture/lesson-1");
    await page.getByRole("tab", { name: "Quiz" }).click();
    await expect(page.getByRole("alert")).toContainText("waiting for administrator approval");
    await expect(page.getByRole("button", { name: "Generate Practice Quiz" })).toBeEnabled();
  });

  test("[PLAYER-PRACTICE-QUIZ-EMPTY-001] empty quiz responses show a recoverable state", async ({ page }) => {
    await mockAppApi(page, { authenticated: true, enrolled: true });
    await page.route("**/api/ai/practice-quiz", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      return json(route, {
        quiz: { questions: [] },
        message: "No quiz questions are available for this action yet."
      });
    });

    await page.goto(baseURL + "/learn/course-fixture/lesson-1");
    await page.getByRole("tab", { name: "Quiz" }).click();
    await expect(page.getByRole("alert")).toContainText("No quiz questions are available for this action yet.");
    await expect(page.getByRole("button", { name: "Generate Practice Quiz" })).toBeEnabled();
  });

  test("[PLAYER-PRACTICE-QUIZ-FAILURE-001] quiz generation failure is announced and can be retried", async ({ page }) => {
    let attempts = 0;
    page.on("request", (request) => {
      if (request.url().includes("/api/ai/practice-quiz") && request.method() === "POST") attempts += 1;
    });
    await mockAppApi(page, { authenticated: true, enrolled: true, practiceQuizFailure: true });
    await page.goto(baseURL + "/learn/course-fixture/lesson-1");
    await page.getByRole("tab", { name: "Quiz" }).click();
    await expect(page.getByRole("alert")).toContainText("Practice quiz generation is temporarily unavailable.");
    const retry = page.getByRole("button", { name: "Generate Practice Quiz" });
    await expect(retry).toBeEnabled();
    await retry.click();
    await expect.poll(() => attempts).toBeGreaterThanOrEqual(2);
    await expect(page.getByRole("alert")).toContainText("Practice quiz generation is temporarily unavailable.");
  });
  test("[PLAYER-NOTES-FILTER-001] note filters and sort controls remain usable when there are no matching notes", async ({ page }) => {
    await mockAppApi(page, { authenticated: true, enrolled: true });
    await page.goto(baseURL + "/learn/course-fixture/lesson-1");
    await page.getByRole("tab", { name: "Notes" }).click();
    await expect(page.getByLabel("Filter notes by lecture")).toHaveValue("all");
    await page.getByLabel("Filter notes by lecture").selectOption("lesson-1");
    await page.getByLabel("Sort notes").selectOption("oldest");
    await expect(page.getByLabel("Filter notes by lecture")).toHaveValue("lesson-1");
    await expect(page.getByLabel("Sort notes")).toHaveValue("oldest");
    await expect(page.getByText("No notes yet")).toBeVisible();
  });
});

test.describe("public platform pages and footer", () => {
  test("public pages render the marketing footer and their main content", async ({ page }) => {
    const pages = [
      { path: "/about", heading: "Make your next learning step feel clear.", canonical: "https://buddyforstudy.example/about" },
      { path: "/contact", heading: "We want your learning experience to work for you.", canonical: "https://buddyforstudy.example/contact" },
      { path: "/faq", heading: "Frequently asked questions", canonical: "https://buddyforstudy.example/faq" },
    ];

    for (const item of pages) {
      await page.goto(baseURL + item.path);
      await expect(page.locator("main.bfs-public-page")).toBeVisible();
      await expect(page.getByRole("heading", { name: item.heading })).toBeVisible();
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", item.canonical);
      await expect(page.locator("footer.bfs-marketing-footer")).toBeVisible();
      await expect(page.getByRole("heading", { name: "BuddyForStudy", exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Discover", exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Plans & support", exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Policies", exact: true })).toBeVisible();
    }
  });

  test("Help Centre supports quick links, topic filtering and FAQ search", async ({ page }) => {
    await page.route("**/api/public/faqs", (route) => json(route, {
      faqs: [
        {
          id: "faq-courses",
          question: "Where can I find courses?",
          answer: "Open Explore to browse the courses currently available.",
          category: "courses-learning",
          displayOrder: 10,
          featured: true,
        },
        {
          id: "faq-plans",
          question: "How do I find plans and prices?",
          answer: "Visit the Pricing page to review the available plans.",
          category: "plans-payments",
          displayOrder: 20,
        },
      ],
      categories: [
        { value: "getting-started", label: "Getting started" },
        { value: "accounts", label: "Accounts" },
        { value: "courses-learning", label: "Courses & learning" },
        { value: "plans-payments", label: "Plans & payments" },
        { value: "technical-support", label: "Technical support" },
        { value: "privacy-safety", label: "Privacy & safety" },
        { value: "other", label: "Other" },
      ],
    }));
    await page.goto(baseURL + "/faq");

    await expect(page.getByRole("heading", { name: "What would you like to do?" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Discover courses/ })).toHaveAttribute("href", "/explore");
    await expect(page.getByRole("heading", { name: "Choose a help topic" })).toBeVisible();

    await page.getByRole("button", { name: /Plans & payments/ }).click();
    await expect(page.getByText("How do I find plans and prices?")).toBeVisible();
    await expect(page.getByText("Where can I find courses?")).toHaveCount(0);

    await page.getByRole("button", { name: /All topics/ }).click();
    await page.getByLabel("Search frequently asked questions").fill("courses");
    await expect(page.getByText("Where can I find courses?")).toBeVisible();
    await expect(page.getByText("How do I find plans and prices?")).toHaveCount(0);
    await page.getByText("Where can I find courses?").click();
    await expect(page.getByText("Open Explore to browse the courses currently available.")).toBeVisible();
  });

  test("public aliases redirect to canonical information pages", async ({ page }) => {
    const aliases = [
      { path: "/about-us", canonical: "/about", canonicalUrl: "https://buddyforstudy.example/about" },
      { path: "/contact-us", canonical: "/contact", canonicalUrl: "https://buddyforstudy.example/contact" },
      { path: "/help", canonical: "/faq", canonicalUrl: "https://buddyforstudy.example/faq" },
    ];
    for (const item of aliases) {
      await page.goto(baseURL + item.path);
      await expect(page).toHaveURL(new RegExp(item.canonical + "$"));
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", item.canonicalUrl);
    }
  });

  test("canonical metadata is not emitted for authentication or private learning routes", async ({ page }) => {
    await mockAppApi(page, { authenticated: true });
    await page.goto(baseURL + "/settings");
    await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
    await page.goto(baseURL + "/learn/course-fixture/lesson-1");
    await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
  });

  test("footer navigation points to supported destinations", async ({ page }) => {
    await page.route("**/api/public/social-links", (route) => json(route, {
      links: { github: "https://social.example.test/buddyforstudy" },
    }));
    await page.goto(baseURL + "/about");
    const footer = page.locator("footer.bfs-marketing-footer");
    await expect(footer.getByRole("link", { name: /Explore courses/ })).toHaveAttribute("href", "/explore");
    await expect(footer.getByRole("link", { name: "Learning roadmaps" })).toHaveAttribute("href", "/explore?build=1");
    await expect(footer.getByRole("link", { name: "Plans & pricing" })).toHaveAttribute("href", "/pricing");
    await expect(footer.getByRole("link", { name: "Create an account" })).toHaveAttribute("href", "/register");
    await expect(footer.getByRole("link", { name: "About us" })).toHaveAttribute("href", "/about");
    await expect(footer.getByRole("link", { name: "Contact us" }).first()).toHaveAttribute("href", "/contact");
    await expect(footer.getByRole("link", { name: "Help centre & FAQs" })).toHaveAttribute("href", "/faq");
    await expect(footer.getByRole("link", { name: "All policies & accessibility" })).toHaveAttribute("href", "/legal");
    await expect(footer.getByRole("link", { name: "Privacy policy" })).toHaveAttribute("href", "/legal/privacy-policy");
    await expect(footer.getByRole("link", { name: "Terms of service" })).toHaveAttribute("href", "/legal/terms-of-service");
    await expect(footer.getByRole("link", { name: "Cookie policy" })).toHaveAttribute("href", "/legal/cookie-policy");

    const social = footer.locator(".bfs-footer-socials a");
    await expect(social).toHaveCount(1);
    await expect(social.first()).toHaveAttribute("href", "https://social.example.test/buddyforstudy");
    await expect(social.first()).toHaveAttribute("target", "_blank");
    await expect(social.first()).toHaveAttribute("rel", "noopener noreferrer");
  });

  test("footer uses the full platform layout for signed-in learners", async ({ page }) => {
    await mockAppApi(page, { authenticated: true });
    await page.goto(baseURL + "/home");
    await expect(page.locator("footer.bfs-marketing-footer.bfs-marketing-footer--signed-in")).toBeVisible();
    await expect(page.locator("footer.bfs-marketing-footer")).toHaveCount(1);
    await expect(page.locator("footer.bfs-marketing-footer").getByRole("link", { name: "My learning" })).toBeVisible();
  });

  test("footer is excluded from focused learning experiences", async ({ page }) => {
    await mockAppApi(page, { authenticated: true });
    await page.goto(baseURL + "/learn/course-fixture");
    await expect(page.locator("footer")).toHaveCount(0);
    await page.goto(baseURL + "/courses/course-fixture/roadmap");
    await expect(page.locator("footer")).toHaveCount(0);
  });

  test("public footer layouts do not overflow at mobile viewport width", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    for (const path of ["/about", "/contact", "/faq"]) {
      await page.goto(baseURL + path);
      const dimensions = await page.evaluate(() => ({
        viewport: document.documentElement.clientWidth,
        page: document.documentElement.scrollWidth,
      }));
      expect(dimensions.page, `Horizontal overflow at ${path}: ${JSON.stringify(dimensions)}`).toBeLessThanOrEqual(dimensions.viewport);
    }
  });
});



test.describe("push notification prompt", () => {
  test("offers an in-app opt-in after app entry without opening the browser prompt automatically", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("bfs-cookie-consent-v1", JSON.stringify({
        version: "cookie-choice-v1",
        preferences: { necessary: true, analytics: false, marketing: false },
      }));
    });
    await page.addInitScript(() => {
      Object.defineProperty(window, "Notification", {
        configurable: true,
        value: {
          permission: "default",
          requestPermission: async () => {
            const state = window as unknown as { __nativePermissionPromptCalls?: number };
            state.__nativePermissionPromptCalls = (state.__nativePermissionPromptCalls || 0) + 1;
            return "default";
          },
        },
      });
    });

    await mockAppApi(page, { authenticated: true, pushAvailable: true });
    await page.goto(baseURL + "/home");

    await expect(page.getByRole("heading", { name: "Enable all notifications" })).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __nativePermissionPromptCalls?: number }).__nativePermissionPromptCalls || 0)).toBe(0);

    await page.getByRole("button", { name: "Not now", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Enable all notifications" })).toHaveCount(0);

    await page.reload();
    await expect(page.getByRole("heading", { name: "Keep your learning moving" })).toHaveCount(0);
  });


  test("shows recovery instructions when browser push permission has been blocked", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("bfs-cookie-consent-v1", JSON.stringify({
        version: "cookie-choice-v1",
        preferences: { necessary: true, analytics: false, marketing: false },
      }));
    });
    await page.addInitScript(() => {
      Object.defineProperty(window, "Notification", {
        configurable: true,
        value: {
          permission: "denied",
          requestPermission: async () => {
            const state = window as unknown as { __nativePermissionPromptCalls?: number };
            state.__nativePermissionPromptCalls = (state.__nativePermissionPromptCalls || 0) + 1;
            return "denied";
          },
        },
      });
    });

    await mockAppApi(page, { authenticated: true, pushAvailable: true });
    await page.goto(baseURL + "/home");

    await expect(page.getByRole("heading", { name: "Notifications are blocked in your browser" })).toBeVisible();
    await expect(page.getByText(/change Notifications from Block to Allow/i)).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __nativePermissionPromptCalls?: number }).__nativePermissionPromptCalls || 0)).toBe(0);

    await page.getByRole("button", { name: "Check permission again" }).click();
    await expect(page.getByRole("heading", { name: "Notifications are blocked in your browser" })).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __nativePermissionPromptCalls?: number }).__nativePermissionPromptCalls || 0)).toBe(0);

    await page.getByRole("button", { name: "Not now", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Notifications are blocked in your browser" })).toHaveCount(0);

    // A fresh app entry asks again; a browser-level denial is not hidden for seven days.
    await page.reload();
    await expect(page.getByRole("heading", { name: "Notifications are blocked in your browser" })).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __nativePermissionPromptCalls?: number }).__nativePermissionPromptCalls || 0)).toBe(0);
  });
});


test.describe("Google Sign-In popup compatibility", () => {
  test("uses the popup callback flow and keeps FedCM button UX disabled", async ({ page }) => {
    await mockAppApi(page);

    await page.route("**/api/auth/google/config", async (route) => json(route, {
      enabled: true,
      clientId: "test-web-client.apps.googleusercontent.com",
    }));

    await page.route("https://accounts.google.com/gsi/client", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/javascript",
        body: `
          window.google = {
            accounts: {
              id: {
                initialize(config) {
                  window.__bfsGoogleInitConfig = {
                    client_id: config.client_id,
                    ux_mode: config.ux_mode,
                    use_fedcm_for_button: config.use_fedcm_for_button
                  };
                },
                renderButton(container) {
                  const button = document.createElement("button");
                  button.type = "button";
                  button.textContent = "Mock Continue with Google";
                  container.appendChild(button);
                }
              }
            }
          };
        `,
      });
    });

    await page.goto(baseURL + "/login");

    await expect.poll(() => page.evaluate(() => {
      return (window as Window & {
        __bfsGoogleInitConfig?: {
          client_id?: string;
          ux_mode?: string;
          use_fedcm_for_button?: boolean;
        };
      }).__bfsGoogleInitConfig || null;
    })).toEqual({
      client_id: "test-web-client.apps.googleusercontent.com",
      ux_mode: "popup",
      use_fedcm_for_button: false,
    });
    await expect(page.getByRole("button", { name: "Mock Continue with Google" })).toBeVisible();
  });
});

test.describe("learner responsive viewport regressions", () => {
  test("[RESP-LEARNER-OVERFLOW-001] primary learner routes fit supported viewport widths", async ({ page }) => {
    await mockAppApi(page, {
      authenticated: true,
      learningEnrollments: [learningEnrollmentFixture(courseFixture("course-fixture"), "in-progress")],
    });

    const viewports = [360, 390, 768, 1024, 1440];
    const routes = [
      "/home",
      "/explore",
      "/courses/course-fixture",
      "/my-learning",
      "/learn/course-fixture",
      "/pricing",
      "/billing",
      "/profile",
      "/settings",
      "/notifications",
    ];

    for (const width of viewports) {
      await page.setViewportSize({ width, height: 900 });
      for (const path of routes) {
        await page.goto(baseURL + path);
        await expect(page.locator("body")).toBeVisible();
        const dimensions = await page.evaluate(() => ({
          viewport: document.documentElement.clientWidth,
          document: document.documentElement.scrollWidth,
          body: document.body.scrollWidth,
        }));
        expect(
          Math.max(dimensions.document, dimensions.body),
          `Horizontal overflow at ${path}, viewport ${width}px: ${JSON.stringify(dimensions)}`,
        ).toBeLessThanOrEqual(dimensions.viewport);
      }
    }
  });
});

test.describe("session recovery", () => {
  test("[A11Y-ACCOUNT-MENU-KEYBOARD-001] account menu supports arrow keys, Home, End and Escape focus restoration", async ({ page }) => {
    await mockAppApi(page, { authenticated: true });
    await page.goto(baseURL + "/home");
    const trigger = page.getByRole("button", { name: "Open account menu for Learner" });
    await trigger.click();
    const menu = page.getByRole("menu", { name: "Account menu" });
    const profileItem = menu.getByRole("menuitem", { name: "Profile" });
    const settingsItem = menu.getByRole("menuitem", { name: "Settings" });
    const signOutItem = menu.getByRole("menuitem", { name: "Sign out" });

    await expect(profileItem).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(settingsItem).toBeFocused();
    await page.keyboard.press("End");
    await expect(signOutItem).toBeFocused();
    await page.keyboard.press("Home");
    await expect(profileItem).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });

  test("[NAV-SIGNOUT-FAILURE-001] sign out clears local credentials when server logout fails", async ({ page }) => {
    let logoutRequests = 0;
    await mockAppApi(page, { authenticated: true });
    await page.route("**/api/auth/logout", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      logoutRequests += 1;
      return json(route, { message: "Logout service is temporarily unavailable." }, 503);
    });

    await page.goto(baseURL + "/home");
    const accountButton = page.getByRole("button", { name: /Open account menu for Learner/ });
    await expect(accountButton).toBeVisible();
    await accountButton.click();
    const menu = page.getByRole("menu", { name: "Account menu" });
    await expect(menu.getByRole("menuitem", { name: "Sign out" })).toBeVisible();
    await menu.getByRole("menuitem", { name: "Sign out" }).click();

    await expect.poll(() => page.evaluate(() => window.location.pathname)).toBe("/");
    await expect(page.getByRole("navigation", { name: "Primary navigation" }).getByRole("link", { name: "Sign in", exact: true })).toBeVisible();
    expect(logoutRequests).toBe(1);
    const token = await page.evaluate(() => localStorage.getItem("bfs_token"));
    expect(token).toBeNull();
  });
});


test.describe("route loading and recoverable failure states", () => {
  test("[ROUTE-HOME-ERROR-RETRY-001] Home shows a recoverable fatal state when every primary source fails", async ({ page }) => {
    let failedRequests = 0;
    await mockAppApi(page, { authenticated: true });
    await page.route("**/api/**", async (route) => {
      const pathname = new URL(route.request().url()).pathname;
      if (["/api/enrollments", "/api/courses", "/api/achievements/me"].includes(pathname) && failedRequests < 3) {
        failedRequests += 1;
        return json(route, { message: "Learning service unavailable" }, 503);
      }
      if (pathname === "/api/enrollments") return json(route, { enrollments: [] });
      if (pathname === "/api/courses") return json(route, { courses: [] });
      if (pathname === "/api/achievements/me") return json(route, { stats: null });
      return route.fallback();
    });

    await page.goto(baseURL + "/home");
    await expect(page.getByRole("heading", { name: "Your Home didn’t load" })).toBeVisible();
    await expect(page.getByRole("alert")).toContainText("We couldn’t load your learning home");
    await expect(page.getByText("No course in progress yet")).toHaveCount(0);

    await page.getByRole("button", { name: /retry/i }).click();
    await expect(page.getByRole("heading", { name: "Welcome back, Learner" })).toBeVisible();
    expect(failedRequests).toBe(3);
  });

  test("[ROUTE-SAVED-COURSES-ERROR-RETRY-001] saved courses API failure has a retry state distinct from no saved courses", async ({ page }) => {
    let attempts = 0;
    await mockAppApi(page, { authenticated: true });
    await page.route("**/api/saved-courses", async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      attempts += 1;
      if (attempts === 1) return json(route, { message: "Saved courses service unavailable" }, 503);
      return json(route, { savedCourses: [] });
    });

    await page.goto(baseURL + "/saved");
    await expect(page.getByRole("heading", { name: "Couldn’t load saved courses" })).toBeVisible();
    await expect(page.getByRole("alert")).toContainText("Saved courses service unavailable");
    await expect(page.getByRole("heading", { name: "No saved courses" })).toHaveCount(0);

    await page.getByRole("button", { name: /retry/i }).click();
    await expect(page.getByRole("heading", { name: "No saved courses" })).toBeVisible();
    expect(attempts).toBe(2);
  });
});


test("[ROUTE-BILLING-ERROR-RETRY-001] billing failure never renders empty transaction totals as a successful response", async ({ page }) => {
  let attempts = 0;
  await mockAppApi(page, { authenticated: true });
  await page.route("**/api/billing/payments", async (route) => {
    attempts += 1;
    if (attempts === 1) return json(route, { message: "Billing service unavailable" }, 503);
    return json(route, { payments: [] });
  });

  await page.goto(baseURL + "/billing");
  await expect(page.getByRole("heading", { name: "Couldn’t load billing information" })).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("Billing service unavailable");
  await expect(page.getByText("No transactions yet")).toHaveCount(0);

  await page.getByRole("button", { name: /retry/i }).click();
  await expect(page.getByRole("heading", { name: "Purchases & payments" })).toBeVisible();
  expect(attempts).toBe(2);
});


test.describe("interactive control accessibility smoke audit", () => {
  test("[A11Y-CONTROLS-NAMES-001] primary public and learner routes expose named controls and valid link targets", async ({ page }) => {
    await mockAppApi(page, {
      authenticated: true,
      learningEnrollments: [learningEnrollmentFixture(courseFixture("course-fixture"), "in-progress")],
    });

    const paths = [
      "/",
      "/about",
      "/contact",
      "/faq",
      "/login",
      "/register",
      "/forgot-password",
      "/home",
      "/explore",
      "/my-learning",
      "/saved",
      "/profile",
      "/settings",
      "/billing",
      "/notifications",
      "/pricing",
    ];
    const violations: string[] = [];

    for (const path of paths) {
      await page.goto(baseURL + path);
      await expect(page.locator("main, [role=main]").first()).toBeVisible();

      const controls = await page.locator("button, a[href]").evaluateAll((elements) => elements.map((element) => {
        const node = element as HTMLElement;
        const label = [
          node.getAttribute("aria-label"),
          node.getAttribute("title"),
          node.innerText,
          node.querySelector("img[alt]")?.getAttribute("alt"),
        ].filter(Boolean).join(" ").replace(/\\s+/g, " ").trim();
        const href = node instanceof HTMLAnchorElement ? node.getAttribute("href") : null;
        return {
          tag: node.tagName.toLowerCase(),
          label,
          href,
          visible: Boolean(node.getClientRects().length),
        };
      }));

      for (const control of controls.filter((item) => item.visible)) {
        if (!control.label) violations.push(path + ": unnamed " + control.tag + (control.href ? " link " + control.href : " button"));
        if (control.href !== null && (control.href === "#" || /^javascript:/i.test(control.href))) {
          violations.push(path + ": unsafe/placeholder link target " + control.href);
        }
      }
    }

    expect(violations, violations.join("\\n")).toEqual([]);
  });
});


test.describe("form accessibility smoke audit", () => {
  test("[A11Y-FORM-LABELS-001] visible form controls have programmatic labels on authentication and account routes", async ({ page }) => {
    await mockAppApi(page, { authenticated: true });
    const paths = ["/login", "/register", "/forgot-password", "/profile", "/settings"];
    const violations: string[] = [];

    for (const path of paths) {
      await page.goto(baseURL + path);
      const fields = await page.locator("input:not([type=hidden]), select, textarea").evaluateAll((elements) => elements
        .filter((element) => {
          const node = element as HTMLElement;
          return Boolean(node.getClientRects().length) && !(node as HTMLInputElement).disabled;
        })
        .map((element) => {
          const node = element as HTMLInputElement;
          const labelledBy = node.getAttribute("aria-labelledby");
          const labelledText = labelledBy
            ? labelledBy.split(/\\s+/).map((id) => document.getElementById(id)?.textContent || "").join(" ")
            : "";
          const wrappingLabel = node.closest("label")?.textContent || "";
          const explicitLabels = Array.from(node.labels || []).map((label) => label.textContent || "").join(" ");
          return {
            name: node.getAttribute("aria-label") || labelledText || explicitLabels || wrappingLabel,
            type: node.type || node.tagName.toLowerCase(),
            required: node.required,
            placeholder: node.placeholder || "",
          };
        }));

      for (const field of fields) {
        if (!field.name.trim()) violations.push(path + ": " + field.type + " has no programmatic label (placeholder: " + field.placeholder + ")");
      }
    }

    expect(violations, violations.join("\\n")).toEqual([]);
  });
});


test("[A11Y-REDUCED-MOTION-001] application motion respects the operating system reduced-motion preference", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await mockAppApi(page, { authenticated: true });
  await page.goto(baseURL + "/home");

  const motion = await page.evaluate(() => {
    const probe = document.createElement("div");
    probe.className = "animate-spin transition-all";
    document.body.appendChild(probe);
    const style = window.getComputedStyle(probe);
    const result = {
      animationDuration: style.animationDuration,
      transitionDuration: style.transitionDuration,
      scrollBehavior: window.getComputedStyle(document.documentElement).scrollBehavior,
    };
    probe.remove();
    return result;
  });

  const maxSeconds = (value: string) => Math.max(...value.split(",").map((part) => {
    const duration = Number.parseFloat(part);
    return part.trim().endsWith("ms") ? duration / 1000 : duration;
  }));
  expect(maxSeconds(motion.animationDuration)).toBeLessThanOrEqual(0.00001);
  expect(maxSeconds(motion.transitionDuration)).toBeLessThanOrEqual(0.00001);
  expect(motion.scrollBehavior).toBe("auto");
});


test("[A11Y-SEMANTICS-001] primary routes expose a main landmark, a page heading and alt attributes", async ({ page }) => {
  await mockAppApi(page, { authenticated: true, unauthenticatedPaths: ["/login", "/register"] });
  const paths = ["/", "/about", "/contact", "/faq", "/login", "/register", "/forgot-password", "/home", "/explore", "/my-learning", "/saved", "/profile", "/settings", "/billing", "/notifications", "/pricing"];
  const violations: string[] = [];

  for (const path of paths) {
    await page.goto(baseURL + path);
    await expect(page.locator("h1").first()).toBeVisible();
    const audit = await page.evaluate(() => {
      const mains = Array.from(document.querySelectorAll("main, [role=main]")).filter((element) => element.getClientRects().length);
      const pageHeadings = Array.from(document.querySelectorAll("h1")).filter((heading) => heading.getClientRects().length);
      const missingImageAlt = Array.from(document.querySelectorAll("img"))
        .filter((image) => image.getClientRects().length && !image.hasAttribute("alt"))
        .map((image) => image.getAttribute("src") || "image without source");
      return { mainCount: mains.length, pageHeadingCount: pageHeadings.length, missingImageAlt };
    });
    if (!audit.mainCount) violations.push(path + ": missing main landmark");
    if (!audit.pageHeadingCount) violations.push(path + ": missing page-level h1");
    if (audit.missingImageAlt.length) violations.push(path + ": images missing alt attributes: " + audit.missingImageAlt.join(", "));
  }

  expect(violations, violations.join("\\n")).toEqual([]);
});



test("[A11Y-KEYBOARD-FOCUS-001] keyboard navigation exposes a visible focus indicator on public and learner routes", async ({ page }) => {
  await mockAppApi(page, { authenticated: true });
  const paths = ["/about", "/home", "/settings"];
  const failures: string[] = [];

  for (const path of paths) {
    await page.goto(baseURL + path);
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    await page.keyboard.press("Tab");

    const focus = await page.evaluate(() => {
      const active = document.activeElement;
      if (!(active instanceof HTMLElement)) return null;
      const style = window.getComputedStyle(active);
      return {
        tag: active.tagName.toLowerCase(),
        focusVisible: active.matches(":focus-visible"),
        outlineWidth: Number.parseFloat(style.outlineWidth) || 0,
        outlineStyle: style.outlineStyle,
        hasFocusShadow: style.boxShadow !== "none",
        text: (active.innerText || active.getAttribute("aria-label") || active.getAttribute("title") || "").trim().slice(0, 80),
      };
    });

    if (!focus) {
      failures.push(path + ": Tab did not focus an element");
      continue;
    }
    if (!focus.focusVisible || (focus.outlineWidth <= 0 && !focus.hasFocusShadow)) {
      failures.push(path + ": no visible keyboard focus indicator on " + focus.tag + " " + focus.text);
    }
  }

  expect(failures, failures.join("\n")).toEqual([]);
});


const eligibleTrialOfferFixture = {
  available: true,
  offer: {
    campaignId: "campaign-fixture",
    title: "Enjoy 14 days of Premium",
    description: "Explore premium learning resources and build momentum with a guided learning experience.",
    startsAt: "2026-11-01T00:00:00.000Z",
    endsAt: "2026-12-01T00:00:00.000Z",
    durationDays: 14,
    trialPlan: {
      id: "trial-plan-fixture",
      name: "Premium Trial",
      description: "More room to learn and practise.",
      features: ["Premium courses", "Guided roadmaps", "AI learning tools"],
      limits: { monthlyRoadmaps: 20 },
    },
    conversion: {
      requiresSeparateConsent: true,
      plan: { id: "paid-plan-fixture", name: "Premium Monthly", price: 299, currency: "INR", billingInterval: "monthly" },
    },
    payment: { paymentMethodRequired: false, paymentOrderCreated: false, autopayAuthorized: false },
  },
  eligibility: { eligible: true, reasonCodes: [], reasons: [] },
};

test.describe("self-serve trial offer", () => {
  test("Not now dismisses without claiming and suppresses the same offer for 24 hours", async ({ page }) => {
    const claimRequests: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && new URL(request.url()).pathname.endsWith("/claim")) claimRequests.push(request.url());
    });
    await mockAppApi(page, { authenticated: true, trialOffer: eligibleTrialOfferFixture });
    await page.goto(baseURL + "/home");
    const dialog = page.getByRole("dialog", { name: "Enjoy 14 days of Premium" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("No payment method required")).toBeVisible();
    await expect(dialog.getByText(/does not create a payment order or authorize recurring payments/i)).toBeVisible();
    await dialog.getByRole("button", { name: "Not now", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(claimRequests).toHaveLength(0);
    await page.reload();
    await expect(page.getByRole("dialog", { name: "Enjoy 14 days of Premium" })).toHaveCount(0);
  });

  test("claim activates the trial, sends an idempotency key, and does not prompt again", async ({ page }) => {
    const claimKeys: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && new URL(request.url()).pathname.endsWith("/claim")) {
        claimKeys.push(request.headers()["idempotency-key"] || "");
      }
    });
    await mockAppApi(page, { authenticated: true, trialOffer: eligibleTrialOfferFixture });
    await page.goto(baseURL + "/home");
    const dialog = page.getByRole("dialog", { name: "Enjoy 14 days of Premium" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Claim free trial", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Your trial is active" })).toBeVisible();
    await expect(page.getByText(/No payment method or recurring authorization was created/i)).toBeVisible();
    await expect.poll(() => claimKeys.length).toBe(1);
    expect(claimKeys[0]).toMatch(/^[A-Za-z0-9][A-Za-z0-9._:-]{15,119}$/);
    await page.getByRole("button", { name: "Continue learning", exact: true }).click();
    await page.reload();
    await expect(page.getByRole("dialog", { name: "Enjoy 14 days of Premium" })).toHaveCount(0);
  });

  test("automatic trial popup is limited to the learner dashboard", async ({ page }) => {
    const offerRequests: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "GET" && new URL(request.url()).pathname === "/api/trials/offer") {
        offerRequests.push(new URL(request.url()).pathname);
      }
    });
    await mockAppApi(page, { authenticated: true, trialOffer: eligibleTrialOfferFixture });
    await page.goto(baseURL + "/explore");
    await expect(page.getByRole("dialog", { name: "Enjoy 14 days of Premium" })).toHaveCount(0);
    expect(offerRequests).toHaveLength(0);

    await page.goto(baseURL + "/home");
    await expect(page.getByRole("dialog", { name: "Enjoy 14 days of Premium" })).toBeVisible();
    expect(offerRequests.length).toBeGreaterThan(0);
  });

  test("trial dialog traps keyboard focus and restores the element that opened it", async ({ page }) => {
    await mockAppApi(page, {
      authenticated: true,
      trialOffer: eligibleTrialOfferFixture,
      trialOfferDelayMs: 600,
    });
    await page.goto(baseURL + "/home");
    await page.evaluate(() => {
      const trigger = document.createElement("button");
      trigger.type = "button";
      trigger.id = "trial-offer-focus-origin";
      trigger.textContent = "Focus origin";
      document.body.appendChild(trigger);
      trigger.focus();
    });
    const trigger = page.locator("#trial-offer-focus-origin");
    await expect(trigger).toBeFocused();

    const dialog = page.getByRole("dialog", { name: "Enjoy 14 days of Premium" });
    await expect(dialog).toBeVisible();
    const claimButton = dialog.getByRole("button", { name: "Claim free trial", exact: true });
    await expect(claimButton).toBeFocused();

    await page.keyboard.press("Shift+Tab");
    await expect(dialog.getByRole("button", { name: "Not now", exact: true })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(claimButton).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(dialog.getByRole("button", { name: "Close trial offer" })).toBeFocused();

    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });

  test("trial popup waits for another modal to close instead of covering it", async ({ page }) => {
    await page.addInitScript(() => {
      document.addEventListener("DOMContentLoaded", () => {
        const blocker = document.createElement("div");
        blocker.id = "existing-modal-blocker";
        blocker.setAttribute("role", "dialog");
        blocker.setAttribute("aria-modal", "true");
        blocker.setAttribute("aria-label", "Existing modal");
        document.body.appendChild(blocker);
      });
    });
    await mockAppApi(page, { authenticated: true, trialOffer: eligibleTrialOfferFixture });
    await page.goto(baseURL + "/home");
    const trialDialog = page.getByRole("dialog", { name: "Enjoy 14 days of Premium" });
    await expect(page.getByRole("dialog", { name: "Existing modal" })).toBeAttached();
    await expect(trialDialog).toHaveCount(0);
    await page.waitForTimeout(1800);
    await expect(trialDialog).toHaveCount(0);

    await page.locator("#existing-modal-blocker").evaluate((element) => element.remove());
    await expect(trialDialog).toBeVisible({ timeout: 5000 });
  });

  test("Billing allows a dismissed learner to reopen the same trial offer and refreshes after claim", async ({ page }) => {
    await mockAppApi(page, { authenticated: true, trialOffer: eligibleTrialOfferFixture });
    await page.goto(baseURL + "/home");
    const dialog = page.getByRole("dialog", { name: "Enjoy 14 days of Premium" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Not now", exact: true }).click();
    await expect(dialog).toHaveCount(0);

    await page.goto(baseURL + "/billing");
    await expect(page.getByRole("heading", { name: "Enjoy 14 days of Premium" })).toBeVisible();
    const reopenButton = page.getByRole("button", { name: "View trial offer", exact: true });
    await expect(reopenButton).toBeVisible();
    await reopenButton.click();
    await expect(dialog).toBeVisible();

    await dialog.getByRole("button", { name: "Claim free trial", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Your trial is active" })).toBeVisible();
    await expect(reopenButton).toHaveCount(0);
  });
});

test.describe("learner WCAG 2.2 AA accessibility scans", () => {
  test("public and authenticated learner workspaces have no WCAG A/AA violations", async ({ page }) => {
    await mockAppApi(page, {
      authenticated: true,
      learningEnrollments: [learningEnrollmentFixture(courseFixture("course-fixture"), "in-progress")],
    });

    const routes = [
      "/about",
      "/home",
      "/explore",
      "/courses/course-fixture",
      "/my-learning",
      "/saved",
      "/pricing",
      "/billing",
      "/profile",
      "/settings",
      "/notifications",
    ];
    const violations: Array<Record<string, unknown>> = [];

    for (const path of routes) {
      await page.goto(baseURL + path);
      await expect(page.locator("body")).toBeVisible();
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();

      if (results.violations.length) {
        violations.push({
          path,
          violations: results.violations.map((violation) => ({
            id: violation.id,
            impact: violation.impact,
            help: violation.help,
            nodes: violation.nodes.map((node) => ({
              target: node.target,
              html: node.html,
              checks: node.any.map((check) => ({ id: check.id, message: check.message, data: check.data })),
              summary: node.failureSummary,
            })),
          })),
        });
      }
    }

    expect(violations, JSON.stringify(violations, null, 2)).toEqual([]);
  });
});


test.describe("guest enrollment authentication choice", () => {
  test("guest enrollment offers login or free registration and preserves course intent for login", async ({ page }) => {
    await mockAppApi(page);
    await page.goto(baseURL + "/courses/course-fixture");
    await page.getByRole("radio", { name: /Enroll individually/ }).check();
    await page.getByRole("button", { name: "Sign in to enroll", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Sign in to enroll" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Course fixture");
    await expect(dialog.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Create a free account" })).toBeVisible();
    await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(/login$/);
    await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
    const state = await page.evaluate(() => (window.history.state as { usr?: unknown } | null)?.usr);
    expect(state).toMatchObject({
      from: { pathname: "/courses/course-fixture" },
      resumeIntent: { type: "enroll", courseId: "course-fixture", accessPreference: "individual" },
    });
  });

  test("guest enrollment preserves course intent when choosing account creation and switching auth methods", async ({ page }) => {
    await mockAppApi(page);
    await page.goto(baseURL + "/courses/course-fixture");
    await page.getByRole("radio", { name: /Enroll individually/ }).check();
    await page.getByRole("button", { name: "Sign in to enroll", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Sign in to enroll" });
    await dialog.getByRole("button", { name: "Create a free account" }).click();
    await expect(page).toHaveURL(/register$/);
    await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
    const registerState = await page.evaluate(() => (window.history.state as { usr?: unknown } | null)?.usr);
    expect(registerState).toMatchObject({
      from: { pathname: "/courses/course-fixture" },
      resumeIntent: { type: "enroll", courseId: "course-fixture", accessPreference: "individual" },
    });
    await page.getByRole("main").getByRole("link", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(/login$/);
    const loginState = await page.evaluate(() => (window.history.state as { usr?: unknown } | null)?.usr);
    expect(loginState).toMatchObject({
      from: { pathname: "/courses/course-fixture" },
      resumeIntent: { type: "enroll", courseId: "course-fixture", accessPreference: "individual" },
    });
  });

  test("closing guest enrollment options cancels without navigating or creating an enrollment", async ({ page }) => {
    await mockAppApi(page);
    const resume = await mockEnrollmentResumeAuth(page);
    await page.goto(baseURL + "/courses/course-fixture");
    await page.getByRole("radio", { name: /Enroll individually/ }).check();
    await page.getByRole("button", { name: "Sign in to enroll", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Sign in to enroll" })).toBeVisible();
    await page.getByRole("button", { name: "Close sign-in options" }).click();

    await expect(page.getByRole("dialog", { name: "Sign in to enroll" })).toHaveCount(0);
    await expect(page).toHaveURL((url) => url.pathname === "/courses/course-fixture");
    expect(resume.enrollmentPosts()).toBe(0);
    await expect(page.getByRole("main").getByRole("button", { name: "Sign in to enroll", exact: true }).last()).toBeVisible();
  });

  test("enrollment choice dialog can be dismissed with Escape", async ({ page }) => {
    await mockAppApi(page);
    await page.goto(baseURL + "/courses/course-fixture");
    await page.getByRole("radio", { name: /Enroll individually/ }).check();
    await page.getByRole("button", { name: "Sign in to enroll", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Sign in to enroll" });
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("main").getByRole("button", { name: "Sign in to enroll", exact: true }).last()).toBeVisible();
  });
});


test.describe("authenticated enrollment intent resumption", () => {
  test("reloading the login page preserves the pending course enrollment intent", async ({ page }) => {
    await mockAppApi(page);
    const resume = await mockEnrollmentResumeAuth(page);
    await page.goto(baseURL + "/courses/course-fixture");
    await page.getByRole("radio", { name: /Enroll individually/ }).check();
    await page.getByRole("button", { name: "Sign in to enroll", exact: true }).click();
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL((url) => url.pathname === "/login");

    await page.reload();
    await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
    await page.getByRole("textbox", { name: "Email" }).fill(learner.email);
    await page.getByRole("textbox", { name: "Password", exact: true }).fill("correct-horse-battery");
    await page.getByRole("button", { name: "Sign In", exact: true }).click();

    await expect(page).toHaveURL((url) => url.pathname === "/courses/course-fixture");
    await expect.poll(resume.enrollmentPosts).toBe(1);
  });

  test("login failure can be retried without losing the selected course intent", async ({ page }) => {
    await mockAppApi(page);
    const resume = await mockEnrollmentResumeAuth(page, { loginFailsOnce: true });
    await page.goto(baseURL + "/courses/course-fixture");
    await page.getByRole("radio", { name: /Enroll individually/ }).check();
    await page.getByRole("button", { name: "Sign in to enroll", exact: true }).click();
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByRole("textbox", { name: "Email" }).fill(learner.email);
    await page.getByRole("textbox", { name: "Password", exact: true }).fill("incorrect-password");
    await page.getByRole("button", { name: "Sign In", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("Invalid email or password");
    await expect(page).toHaveURL((url) => url.pathname === "/login");
    expect(resume.enrollmentPosts()).toBe(0);

    await page.getByRole("textbox", { name: "Password", exact: true }).fill("correct-horse-battery");
    await page.getByRole("button", { name: "Sign In", exact: true }).click();
    await expect(page).toHaveURL((url) => url.pathname === "/courses/course-fixture");
    await expect.poll(resume.enrollmentPosts).toBe(1);
  });

  test("invalid email verification keeps the course intent and never enrolls before verification succeeds", async ({ page }) => {
    await mockAppApi(page);
    const resume = await mockEnrollmentResumeAuth(page, {
      loginRequiresEmailVerification: true,
      verifyEmailFailsOnce: true,
    });
    await page.goto(baseURL + "/courses/course-fixture");
    await page.getByRole("radio", { name: /Enroll individually/ }).check();
    await page.getByRole("button", { name: "Sign in to enroll", exact: true }).click();
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByRole("textbox", { name: "Email" }).fill(learner.email);
    await page.getByRole("textbox", { name: "Password", exact: true }).fill("correct-horse-battery");
    await page.getByRole("button", { name: "Sign In", exact: true }).click();
    await page.getByRole("link", { name: "Verify your email" }).click();
    await expect(page).toHaveURL((url) => url.pathname === "/verify-email");

    await page.getByPlaceholder("000000").fill("000001");
    await page.getByRole("button", { name: "Verify Email" }).click();
    await expect(page.getByText("The verification code is invalid or expired.")).toBeVisible();
    expect(resume.enrollmentPosts()).toBe(0);
    await expect(page).toHaveURL((url) => url.pathname === "/verify-email");

    await page.getByPlaceholder("000000").fill("123456");
    await page.getByRole("button", { name: "Verify Email" }).click();
    await expect(page).toHaveURL((url) => url.pathname === "/courses/course-fixture");
    await expect.poll(resume.enrollmentPosts).toBe(1);
  });

  test("an existing enrollment is detected after login and is never posted again", async ({ page }) => {
    await mockAppApi(page);
    const resume = await mockEnrollmentResumeAuth(page, { alreadyEnrolled: true });
    await page.goto(baseURL + "/courses/course-fixture");
    await page.getByRole("radio", { name: /Enroll individually/ }).check();
    await page.getByRole("button", { name: "Sign in to enroll", exact: true }).click();
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByRole("textbox", { name: "Email" }).fill(learner.email);
    await page.getByRole("textbox", { name: "Password", exact: true }).fill("correct-horse-battery");
    await page.getByRole("button", { name: "Sign In", exact: true }).click();

    await expect(page).toHaveURL((url) => url.pathname === "/courses/course-fixture");
    await expect(page.getByText("Your learning progress", { exact: true })).toBeVisible();
    expect(resume.enrollmentPosts()).toBe(0);
  });

  test("completes a free individual enrollment once after password login and does not replay after refresh", async ({ page }) => {
    await mockAppApi(page);
    const resume = await mockEnrollmentResumeAuth(page);
    await page.goto(baseURL + "/courses/course-fixture");
    await page.getByRole("radio", { name: /Enroll individually/ }).check();
    await page.getByRole("button", { name: "Sign in to enroll", exact: true }).click();
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByRole("textbox", { name: "Email" }).fill(learner.email);
    await page.getByRole("textbox", { name: "Password", exact: true }).fill("correct-horse-battery");
    await page.getByRole("button", { name: "Sign In", exact: true }).click();

    await expect(page).toHaveURL(/\/courses\/course-fixture$/);
    await expect.poll(resume.enrollmentPosts).toBe(1);
    await expect(page.getByText("Your learning progress", { exact: true })).toBeVisible();
    const state = await page.evaluate(() => (window.history.state as { usr?: unknown } | null)?.usr);
    expect(state).toBeNull();

    await page.reload();
    await expect(page).toHaveURL(/\/courses\/course-fixture$/);
    await expect.poll(resume.enrollmentPosts).toBe(1);
  });

  test("keeps the selected course through email verification reached from an unverified login", async ({ page }) => {
    await mockAppApi(page);
    const resume = await mockEnrollmentResumeAuth(page, { loginRequiresEmailVerification: true });
    await page.goto(baseURL + "/courses/course-fixture");
    await page.getByRole("radio", { name: /Enroll individually/ }).check();
    await page.getByRole("button", { name: "Sign in to enroll", exact: true }).click();
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByRole("textbox", { name: "Email" }).fill(learner.email);
    await page.getByRole("textbox", { name: "Password", exact: true }).fill("correct-horse-battery");
    await page.getByRole("button", { name: "Sign In", exact: true }).click();

    await expect(page.getByRole("link", { name: "Verify your email" })).toBeVisible();
    await page.getByRole("link", { name: "Verify your email" }).click();
    await expect(page).toHaveURL((url) => url.pathname === "/verify-email");
    const verificationState = await page.evaluate(() => (window.history.state as { usr?: unknown } | null)?.usr);
    expect(verificationState).toMatchObject({
      from: { pathname: "/courses/course-fixture" },
      resumeIntent: { type: "enroll", courseId: "course-fixture", accessPreference: "individual" },
      email: learner.email,
    });

    await page.getByPlaceholder("000000").fill("123456");
    await page.getByRole("button", { name: "Verify Email" }).click();
    await expect(page).toHaveURL((url) => url.pathname === "/courses/course-fixture");
    await expect.poll(resume.enrollmentPosts).toBe(1);

    await page.reload();
    await expect(page).toHaveURL((url) => url.pathname === "/courses/course-fixture");
    await expect.poll(resume.enrollmentPosts).toBe(1);
  });

  test("keeps the intended course through login OTP verification before enrolling", async ({ page }) => {
    await mockAppApi(page);
    const resume = await mockEnrollmentResumeAuth(page, { loginRequiresOtp: true });
    await page.goto(baseURL + "/courses/course-fixture");
    await page.getByRole("radio", { name: /Enroll individually/ }).check();
    await page.getByRole("button", { name: "Sign in to enroll", exact: true }).click();
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByRole("textbox", { name: "Email" }).fill(learner.email);
    await page.getByRole("textbox", { name: "Password", exact: true }).fill("correct-horse-battery");
    await page.getByRole("button", { name: "Sign In", exact: true }).click();
    await expect(page).toHaveURL(/\/verify-login$/);
    await page.getByPlaceholder("000000").fill("123456");
    await page.getByRole("button", { name: "Verify & Sign In" }).click();

    await expect(page).toHaveURL(/\/courses\/course-fixture$/);
    await expect.poll(resume.enrollmentPosts).toBe(1);
  });

  test("keeps the intended course through registration email verification before enrolling", async ({ page }) => {
    await mockAppApi(page);
    const resume = await mockEnrollmentResumeAuth(page);
    await page.goto(baseURL + "/courses/course-fixture");
    await page.getByRole("radio", { name: /Enroll individually/ }).check();
    await page.getByRole("button", { name: "Sign in to enroll", exact: true }).click();
    await page.getByRole("button", { name: "Create a free account" }).click();
    await page.getByLabel("Full Name").fill("New Learner");
    await page.getByRole("textbox", { name: "Email" }).fill(learner.email);
    await page.getByRole("textbox", { name: "Password", exact: true }).fill("correct-horse-battery");
    await page.getByRole("textbox", { name: "Confirm Password", exact: true }).fill("correct-horse-battery");
    await page.getByRole("button", { name: "Create Account" }).click();
    await expect(page).toHaveURL(/\/verify-email$/);
    await page.getByPlaceholder("000000").fill("123456");
    await page.getByRole("button", { name: "Verify Email" }).click();

    await expect(page).toHaveURL(/\/courses\/course-fixture$/);
    await expect.poll(resume.enrollmentPosts).toBe(1);
  });

  test("resumes enrollment after Google sign-in without detouring through profile", async ({ page }) => {
    await mockAppApi(page);
    const resume = await mockEnrollmentResumeAuth(page);
    await page.route("**/api/auth/google/config", async (route) => json(route, {
      enabled: true,
      clientId: "test-web-client.apps.googleusercontent.com",
    }));
    await page.route("https://accounts.google.com/gsi/client", async (route) => route.fulfill({
      status: 200,
      contentType: "application/javascript",
      body: `
        window.google = {
          accounts: {
            id: {
              initialize(config) { window.__bfsGoogleResumeCallback = config.callback; },
              renderButton(container) {
                const button = document.createElement("button");
                button.type = "button";
                button.textContent = "Mock Continue with Google";
                button.addEventListener("click", () => window.__bfsGoogleResumeCallback?.({ credential: "google-resume-token" }));
                container.appendChild(button);
              }
            }
          }
        };
      `,
    }));

    await page.goto(baseURL + "/courses/course-fixture");
    await page.getByRole("radio", { name: /Enroll individually/ }).check();
    await page.getByRole("button", { name: "Sign in to enroll", exact: true }).click();
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByRole("button", { name: "Mock Continue with Google" }).click();

    await expect(page).toHaveURL(/\/courses\/course-fixture$/);
    await expect.poll(resume.enrollmentPosts).toBe(1);
  });

  test("returns to the selected paid course but waits for an explicit Buy action before checkout", async ({ page }) => {
    await mockAppApi(page, {
      course: courseFixture("course-fixture", { pricing: { mode: "paid", price: 499, currency: "INR" } }),
    });
    const resume = await mockEnrollmentResumeAuth(page);
    await page.goto(baseURL + "/courses/course-fixture");
    await page.getByRole("radio", { name: /Buy individual course/ }).check();
    await page.getByRole("main").getByRole("button", { name: "Sign in to buy", exact: true }).last().click();
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByRole("textbox", { name: "Email" }).fill(learner.email);
    await page.getByRole("textbox", { name: "Password", exact: true }).fill("correct-horse-battery");
    await page.getByRole("button", { name: "Sign In", exact: true }).click();

    await expect(page).toHaveURL(/\/courses\/course-fixture$/);
    await expect(page.getByRole("radio", { name: /Buy individual course/ })).toBeChecked();
    await expect(page.getByRole("status").filter({ hasText: "No payment has been started" })).toBeVisible();
    expect(resume.checkoutPosts()).toBe(0);
    await page.getByRole("main").getByRole("button", { name: /Buy for/ }).click();
    await expect.poll(resume.checkoutPosts).toBe(1);
  });
});


test.describe("Explore result restoration", () => {
  test("restores cached results and scroll when returning from course details", async ({ page }) => {
    const catalogCourses = Array.from({ length: 30 }, (_, index) => courseFixture(
      "restore-" + index,
      { title: "Restoration Course " + String(index + 1).padStart(2, "0"), level: "Advanced", category: "Development" }
    ));
    let catalogueRequests = 0;
    await mockAppApi(page, { catalogCourses });
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/api/courses") catalogueRequests += 1;
    });
    await page.goto(baseURL + "/explore");
    await expect(page.getByRole("heading", { name: "Restoration Course 01" })).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const previousScroll = await page.evaluate(() => window.scrollY);
    await page.getByRole("link", { name: /Open course details for Restoration Course/ }).last().evaluate((link) => (link as HTMLAnchorElement).click());
    await expect(page).toHaveURL(/\/courses\/restore-\d+$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/explore$/);
    await expect(page.getByRole("heading", { name: "Restoration Course 01" })).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThanOrEqual(Math.max(0, previousScroll - 4));
    expect(catalogueRequests).toBeGreaterThanOrEqual(2);
  });

  test("persists the latest Explore snapshot on reload and restores cached results and scroll before revalidation", async ({ page }) => {
    const catalogCourses = Array.from({ length: 30 }, (_, index) => courseFixture(
      "reload-restore-" + index,
      { title: "Reload Restoration Course " + String(index + 1).padStart(2, "0"), level: "Advanced", category: "Development" }
    ));
    const refreshedCourse = courseFixture("reload-refreshed", {
      title: "Freshly revalidated after reload",
      level: "Advanced",
      category: "Development",
    });

    // Disable the browser's native scroll restoration so this test verifies the
    // application's own session snapshot rather than browser-managed scroll state.
    await page.addInitScript(() => { history.scrollRestoration = "manual"; });
    await mockAppApi(page, { catalogCourses });
    await page.goto(baseURL + "/explore?q=Reload");
    await expect(page.getByRole("heading", { name: "Reload Restoration Course 01" })).toBeVisible();

    await page.evaluate(() => window.scrollTo(0, 420));
    const previousScroll = await page.evaluate(() => window.scrollY);
    expect(previousScroll).toBeGreaterThan(0);

    let releaseRefresh: () => void = () => undefined;
    const refreshGate = new Promise<void>((resolve) => { releaseRefresh = resolve; });
    let refreshRequests = 0;
    await page.route("**/api/courses**", async (route) => {
      refreshRequests += 1;
      await refreshGate;
      return json(route, { courses: [refreshedCourse] });
    });

    await page.reload();
    await expect.poll(() => refreshRequests).toBeGreaterThanOrEqual(1);
    await expect(page.getByRole("heading", { name: "Reload Restoration Course 01" })).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThanOrEqual(Math.max(0, previousScroll - 4));
    await expect(page.getByRole("heading", { name: "Freshly revalidated after reload" })).toHaveCount(0);

    releaseRefresh();
    await expect(page.getByRole("heading", { name: "Freshly revalidated after reload" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Reload Restoration Course 01" })).toHaveCount(0);
  });

  test("renders cached Explore results immediately while Back navigation revalidation is pending", async ({ page }) => {
    const catalogCourses = Array.from({ length: 14 }, (_, index) => courseFixture(
      "cache-" + index,
      { title: "Cached Course " + String(index + 1).padStart(2, "0"), level: "Beginner", category: "Development" }
    ));
    const refreshedCourse = courseFixture("cache-refreshed", {
      title: "Freshly revalidated catalogue result",
      level: "Beginner",
      category: "Development",
    });
    await mockAppApi(page, { catalogCourses });
    await page.goto(baseURL + "/explore?q=Cached");
    await expect(page.getByRole("heading", { name: "Cached Course 01" })).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 420));
    await page.getByRole("link", { name: "Open course details for Cached Course 01" }).click();
    await expect(page).toHaveURL(/\/courses\/cache-0$/);

    let releaseRefresh: () => void = () => undefined;
    const refreshGate = new Promise<void>((resolve) => { releaseRefresh = resolve; });
    let refreshRequests = 0;
    await page.route("**/api/courses**", async (route) => {
      refreshRequests += 1;
      await refreshGate;
      return json(route, { courses: [refreshedCourse] });
    });

    await page.goBack();
    await expect(page).toHaveURL(/\/explore\?q=Cached$/);
    await expect.poll(() => refreshRequests).toBeGreaterThanOrEqual(1);
    await expect(page.getByRole("heading", { name: "Cached Course 01" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Freshly revalidated catalogue result" })).toHaveCount(0);

    releaseRefresh();
    await expect(page.getByRole("heading", { name: "Freshly revalidated catalogue result" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Cached Course 01" })).toHaveCount(0);
  });

  test("keeps cached Explore results visible when catalogue revalidation fails after returning from details", async ({ page }) => {
    const catalogCourse = courseFixture("preserved-on-error", {
      title: "Previously loaded Explore result",
      level: "Intermediate",
      category: "Development",
    });
    await mockAppApi(page, { catalogCourses: [catalogCourse] });
    await page.goto(baseURL + "/explore?q=Previously");
    await expect(page.getByRole("heading", { name: "Previously loaded Explore result" })).toBeVisible();

    await page.getByRole("link", { name: "Open course details for Previously loaded Explore result" }).click();
    await expect(page).toHaveURL(/\/courses\/preserved-on-error$/);

    let releaseFailure: () => void = () => undefined;
    const failureGate = new Promise<void>((resolve) => { releaseFailure = resolve; });
    let failedRevalidationRequests = 0;
    await page.route("**/api/courses**", async (route) => {
      if (new URL(route.request().url()).pathname !== "/api/courses") return route.continue();
      failedRevalidationRequests += 1;
      await failureGate;
      await route.abort("internetdisconnected");
    });
    await page.goBack();

    await expect(page).toHaveURL(/\/explore\?q=Previously$/);
    await expect.poll(() => failedRevalidationRequests).toBeGreaterThanOrEqual(1);
    await expect(page.getByRole("heading", { name: "Previously loaded Explore result" })).toBeVisible();
    releaseFailure();
    await expect(page.getByRole("alert")).toContainText("Course catalogue unavailable");
    await expect(page.getByRole("heading", { name: "Previously loaded Explore result" })).toBeVisible();
  });

  test("ignores expired Explore snapshots and loads the fresh catalogue", async ({ page }) => {
    const freshCourse = courseFixture("fresh-after-expiry", {
      title: "Fresh course after snapshot expiry",
      level: "Beginner",
      category: "Development",
    });
    await mockAppApi(page, { catalogCourses: [freshCourse] });
    await page.goto(baseURL + "/explore?q=Expiry");
    await expect(page.getByRole("heading", { name: "Fresh course after snapshot expiry" })).toBeVisible();
    await page.getByRole("link", { name: "Open course details for Fresh course after snapshot expiry" }).click();
    await expect(page).toHaveURL(/\/courses\/fresh-after-expiry$/);
    await page.goBack();
    await expect(page.getByRole("heading", { name: "Fresh course after snapshot expiry" })).toBeVisible();

    await page.addInitScript(() => {
      const keys = Array.from({ length: window.sessionStorage.length }, (_, index) => window.sessionStorage.key(index))
        .filter((key): key is string => Boolean(key && key.startsWith("bfs-explore-snapshot:v2:")));
      const matchingKeys = keys.filter((key) => {
        try {
          const snapshot = JSON.parse(window.sessionStorage.getItem(key) || "null");
          return snapshot?.pathname === "/explore" && snapshot?.search === window.location.search;
        } catch { return false; }
      });
      for (const storageKey of matchingKeys) {
        const snapshot = JSON.parse(window.sessionStorage.getItem(storageKey) || "null");
        snapshot.savedAt = Date.now() - 6 * 60 * 1000;
        snapshot.courses = snapshot.courses.map((course: { title?: string }) => ({ ...course, title: "Expired snapshot must not render" }));
        window.sessionStorage.setItem(storageKey, JSON.stringify(snapshot));
      }
      window.sessionStorage.setItem("bfs-test-expired-snapshot-injected", String(matchingKeys.length));
    });

    let releaseFreshResponse: () => void = () => undefined;
    const freshResponseGate = new Promise<void>((resolve) => { releaseFreshResponse = resolve; });
    let refreshRequests = 0;
    await page.route("**/api/courses**", async (route) => {
      refreshRequests += 1;
      await freshResponseGate;
      return json(route, { courses: [freshCourse] });
    });

    await page.reload();
    await expect.poll(() => refreshRequests).toBe(1);
    await expect.poll(() => page.evaluate(() => Number(window.sessionStorage.getItem("bfs-test-expired-snapshot-injected") || "0"))).toBeGreaterThan(0);
    await expect(page.getByRole("heading", { name: "Expired snapshot must not render" })).toHaveCount(0);
    await expect(page.getByRole("group", { name: "Loading courses" })).toBeVisible();
    releaseFreshResponse();
    await expect(page.getByRole("heading", { name: "Fresh course after snapshot expiry" })).toBeVisible();
  });

  test("ignores malformed Explore snapshots without breaking catalogue loading", async ({ page }) => {
    const freshCourse = courseFixture("fresh-after-malformed", {
      title: "Catalogue recovered from malformed snapshot",
      level: "Beginner",
      category: "Development",
    });
    await mockAppApi(page, { catalogCourses: [freshCourse] });
    await page.goto(baseURL + "/explore?q=Malformed");
    await expect(page.getByRole("heading", { name: "Catalogue recovered from malformed snapshot" })).toBeVisible();
    await page.getByRole("link", { name: "Open course details for Catalogue recovered from malformed snapshot" }).click();
    await expect(page).toHaveURL(/\/courses\/fresh-after-malformed$/);
    await page.goBack();
    await expect(page.getByRole("heading", { name: "Catalogue recovered from malformed snapshot" })).toBeVisible();

    await page.addInitScript(() => {
      const keys = Array.from({ length: window.sessionStorage.length }, (_, index) => window.sessionStorage.key(index))
        .filter((key): key is string => Boolean(key && key.startsWith("bfs-explore-snapshot:v2:")));
      const matchingKeys = keys.filter((key) => {
        try {
          const snapshot = JSON.parse(window.sessionStorage.getItem(key) || "null");
          return snapshot?.pathname === "/explore" && snapshot?.search === window.location.search;
        } catch { return false; }
      });
      matchingKeys.forEach((key) => window.sessionStorage.setItem(key, "{ malformed Explore snapshot"));
      window.sessionStorage.setItem("bfs-test-malformed-snapshot-injected", String(matchingKeys.length));
    });

    await page.reload();
    await expect.poll(() => page.evaluate(() => Number(window.sessionStorage.getItem("bfs-test-malformed-snapshot-injected") || "0"))).toBeGreaterThan(0);
    await expect(page.getByRole("heading", { name: "Catalogue recovered from malformed snapshot" })).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
  });
});

test.describe("Explore canonical URL state", () => {
  test("changing filters after loading more courses resets the Explore result set", async ({ page }) => {
    const advancedCourses = Array.from({ length: 14 }, (_, index) => courseFixture(
      "page-reset-advanced-" + index,
      { title: "Advanced Development " + String(index + 1).padStart(2, "0"), level: "Advanced", category: "Development" }
    ));
    const beginnerCourses = Array.from({ length: 13 }, (_, index) => courseFixture(
      "page-reset-beginner-" + index,
      { title: "Beginner Data " + String(index + 1).padStart(2, "0"), level: "Beginner", category: "Data" }
    ));
    await mockAppApi(page, { catalogCourses: [...advancedCourses, ...beginnerCourses] });
    await page.goto(baseURL + "/explore");
    await expect(page.getByRole("heading", { name: "Advanced Development 01" })).toBeVisible();

    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(page.getByRole("heading", { name: "Advanced Development 14" })).toBeVisible();

    await page.getByRole("combobox", { name: "Filter by level" }).selectOption("Beginner");
    await expect(page).toHaveURL(/level=Beginner/);
    await expect(page).not.toHaveURL(/page=/);
    await expect(page.getByRole("heading", { name: "Beginner Data 01" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Advanced Development 01" })).toHaveCount(0);
  });

  test("deep links restore search, filters and sorting after reload", async ({ page }) => {
    const catalogCourses = Array.from({ length: 14 }, (_, index) => courseFixture(
      "deep-link-" + index,
      { title: "Linux Course " + String(index + 1).padStart(2, "0"), level: "Advanced", category: "Development" }
    ));
    await mockAppApi(page, { catalogCourses });
    await page.goto(baseURL + "/explore?q=Linux&level=Advanced&category=Development&sort=quality");

    await expect(page.getByRole("textbox", { name: "Search courses" })).toHaveValue("Linux");
    await expect(page.getByRole("combobox", { name: "Filter by level" })).toHaveValue("Advanced");
    await expect(page.getByRole("combobox", { name: "Filter by category" })).toHaveValue("Development");
    await expect(page.getByRole("combobox", { name: "Sort courses" })).toHaveValue("quality");
    await expect(page.getByRole("heading", { name: "Linux Course 01" })).toBeVisible();

    await page.reload();
    await expect(page.getByRole("textbox", { name: "Search courses" })).toHaveValue("Linux");
    await expect(page.getByRole("combobox", { name: "Filter by level" })).toHaveValue("Advanced");
    await expect(page.getByRole("combobox", { name: "Filter by category" })).toHaveValue("Development");
    await expect(page.getByRole("combobox", { name: "Sort courses" })).toHaveValue("quality");
    await expect(page.getByRole("heading", { name: "Linux Course 01" })).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(page.getByRole("heading", { name: "Linux Course 14" })).toBeVisible();
  });

  test("search, filters and sorting restore every state through Back and Forward", async ({ page }) => {
    const catalogCourses = Array.from({ length: 14 }, (_, index) => courseFixture(
      "history-" + index,
      { title: "Linux Course " + String(index + 1).padStart(2, "0"), level: "Advanced", category: "Development" }
    ));
    await mockAppApi(page, { catalogCourses });
    await page.goto(baseURL + "/explore");

    await page.getByRole("textbox", { name: "Search courses" }).fill("Linux");
    await page.getByRole("textbox", { name: "Search courses" }).press("Enter");
    await expect(page).toHaveURL(/q=Linux/);
    await expect(page.getByRole("textbox", { name: "Search courses" })).toHaveValue("Linux");

    await page.getByRole("combobox", { name: "Filter by level" }).selectOption("Advanced");
    await expect(page).toHaveURL(/level=Advanced/);
    await expect(page.getByRole("combobox", { name: "Filter by level" })).toHaveValue("Advanced");

    await page.getByRole("combobox", { name: "Filter by category" }).selectOption("Development");
    await expect(page).toHaveURL(/category=Development/);
    await expect(page.getByRole("combobox", { name: "Filter by category" })).toHaveValue("Development");

    await page.getByRole("combobox", { name: "Sort courses" }).selectOption("highest_rated");
    await expect(page).toHaveURL(/sort=highest_rated/);
    await expect(page.getByRole("combobox", { name: "Sort courses" })).toHaveValue("highest_rated");
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(page.getByRole("heading", { name: "Linux Course 14" })).toBeVisible();

    await page.goBack();
    await expect(page).not.toHaveURL(/sort=highest_rated/);
    await expect(page.getByRole("combobox", { name: "Sort courses" })).toHaveValue("best_match");
    await expect(page.getByRole("combobox", { name: "Filter by category" })).toHaveValue("Development");
    await expect(page.getByRole("combobox", { name: "Filter by level" })).toHaveValue("Advanced");
    await expect(page.getByRole("textbox", { name: "Search courses" })).toHaveValue("Linux");

    await page.goBack();
    await expect(page).not.toHaveURL(/category=Development/);
    await expect(page.getByRole("combobox", { name: "Filter by category" })).toHaveValue("all");

    await page.goBack();
    await expect(page).not.toHaveURL(/level=Advanced/);
    await expect(page.getByRole("combobox", { name: "Filter by level" })).toHaveValue("all");

    await page.goBack();
    await expect(page).toHaveURL(/\/explore$/);
    await expect(page.getByRole("textbox", { name: "Search courses" })).toHaveValue("");

    await page.goForward();
    await expect(page).toHaveURL(/q=Linux/);
    await expect(page.getByRole("textbox", { name: "Search courses" })).toHaveValue("Linux");
    await page.goForward();
    await expect(page.getByRole("combobox", { name: "Filter by level" })).toHaveValue("Advanced");
    await page.goForward();
    await expect(page.getByRole("combobox", { name: "Filter by category" })).toHaveValue("Development");
    await page.goForward();
    await expect(page.getByRole("combobox", { name: "Sort courses" })).toHaveValue("highest_rated");
  });

});


test.describe("post-auth learner landing", () => {
  test("sends a learner with no course enrollments to Explore after password login", async ({ page }) => {
    await mockAppApi(page);
    await mockEnrollmentResumeAuth(page);
    await page.goto(baseURL + "/login");

    await page.getByRole("textbox", { name: "Email" }).fill(learner.email);
    await page.getByRole("textbox", { name: "Password", exact: true }).fill("correct-horse-battery");
    await page.getByRole("button", { name: "Sign In", exact: true }).click();

    await expect(page).toHaveURL((url) => url.pathname === "/explore");
    await expect(page.getByRole("heading", { name: "Find a course" })).toBeVisible();
  });

  test("sends a newly registered learner with no course enrollments to Explore", async ({ page }) => {
    await mockAppApi(page);
    await mockEnrollmentResumeAuth(page);
    await page.goto(baseURL + "/register");

    await page.getByLabel("Full Name").fill("New Learner");
    await page.getByRole("textbox", { name: "Email" }).fill(learner.email);
    await page.getByRole("textbox", { name: "Password", exact: true }).fill("correct-horse-battery");
    await page.getByRole("textbox", { name: "Confirm Password", exact: true }).fill("correct-horse-battery");
    await page.getByRole("button", { name: "Create Account" }).click();

    await expect(page).toHaveURL((url) => url.pathname === "/verify-email");
    await page.getByPlaceholder("000000").fill("123456");
    await page.getByRole("button", { name: "Verify Email" }).click();

    await expect(page).toHaveURL((url) => url.pathname === "/explore");
    await expect(page.getByRole("heading", { name: "Find a course" })).toBeVisible();
  });

  test("sends a learner with an active enrollment to Home after login", async ({ page }) => {
    const course = courseFixture("course-fixture");
    await mockAppApi(page, {
      learningEnrollments: [learningEnrollmentFixture(course, "in-progress")],
    });
    await mockEnrollmentResumeAuth(page);
    await page.goto(baseURL + "/login");

    await page.getByRole("textbox", { name: "Email" }).fill(learner.email);
    await page.getByRole("textbox", { name: "Password", exact: true }).fill("correct-horse-battery");
    await page.getByRole("button", { name: "Sign In", exact: true }).click();

    await expect(page).toHaveURL((url) => url.pathname === "/home");
    await expect(page.getByRole("heading", { name: /Welcome back/ })).toBeVisible();
  });

  test("treats a completed enrollment as an enrolled learner and opens Home", async ({ page }) => {
    const course = courseFixture("course-fixture");
    await mockAppApi(page, {
      learningEnrollments: [learningEnrollmentFixture(course, "completed")],
    });
    await mockEnrollmentResumeAuth(page);
    await page.goto(baseURL + "/login");

    await page.getByRole("textbox", { name: "Email" }).fill(learner.email);
    await page.getByRole("textbox", { name: "Password", exact: true }).fill("correct-horse-battery");
    await page.getByRole("button", { name: "Sign In", exact: true }).click();

    await expect(page).toHaveURL((url) => url.pathname === "/home");
    await expect(page.getByRole("heading", { name: /Welcome back/ })).toBeVisible();
  });
});
