import { apiFetch } from "@/lib/api";
import { getAuthDestination, type AuthNavigationState } from "@/lib/authNavigation";
import { routes } from "@/lib/routes";

type EnrollmentSummary = { status?: unknown };

/**
 * Only active or completed course enrollments qualify a learner for Home.
 * Cancelled, pending, missing, or malformed records do not count.
 */
export function hasLearningEnrollment(value: unknown): boolean {
  const enrollments = Array.isArray(value)
    ? value
    : value && typeof value === "object" &&
        Array.isArray((value as { enrollments?: unknown }).enrollments)
      ? (value as { enrollments: unknown[] }).enrollments
      : [];

  return enrollments.some((item) => {
    if (!item || typeof item !== "object") return false;
    const status = String((item as EnrollmentSummary).status ?? "").trim().toLowerCase();
    return status === "active" || status === "completed";
  });
}

/**
 * Resolve the first page after authentication.
 * Explicit protected destinations and one-shot resume intents retain priority.
 * For ordinary logins/registrations, use the user's actual enrollments.
 * If enrollment lookup is temporarily unavailable, prefer Home so an existing
 * learner is not incorrectly treated as a new learner.
 */
export async function resolvePostAuthDestination(
  authFlow: AuthNavigationState,
  role?: string,
): Promise<{ to: string; state?: { resumeIntent?: AuthNavigationState["resumeIntent"]; resumeContext?: AuthNavigationState["resumeContext"] } }> {
  if (role === "admin") return { to: routes.adminHome() };

  if (authFlow.from || authFlow.resumeIntent || authFlow.resumeContext) {
    return getAuthDestination(authFlow, routes.explore());
  }

  try {
    const response = await apiFetch("/api/enrollments");
    return { to: hasLearningEnrollment(response) ? routes.home() : routes.explore() };
  } catch {
    return { to: routes.home() };
  }
}
