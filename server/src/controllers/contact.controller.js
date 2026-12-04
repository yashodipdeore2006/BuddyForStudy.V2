import { failure, success } from "../utils/response.js";
import { contactSubmissionSchema, sendContactSubmission } from "../services/contactSubmission.service.js";

export function createContactController({
  send = sendContactSubmission,
  logger = console,
} = {}) {
  return async function submitContactMessage(req, res) {
    const parsed = contactSubmissionSchema.safeParse(req.body);
    if (!parsed.success) {
      return failure(
        res,
        "Please review the required fields and make sure the information is valid.",
        400,
        parsed.error.flatten().fieldErrors,
      );
    }

    if (parsed.data.website) {
      return failure(res, "We couldn't process that request. Please review the form and try again.", 400);
    }

    try {
      await send(parsed.data);
      return success(res, { submitted: true }, "Your message has been sent to the BuddyForStudy team.", 201);
    } catch (error) {
      const status = Number(error?.status);
      if (status === 503) {
        return failure(
          res,
          "The contact form is temporarily unavailable. Please use the published support email or Help Centre.",
          503,
        );
      }

      logger.error?.("[contact] message delivery failed", {
        requestId: req.id || "unknown",
        errorName: error?.name || "Error",
        code: typeof error?.code === "string" ? error.code.slice(0, 80) : undefined,
      });
      return failure(
        res,
        "We couldn't send your message. Please try again or use the published support email.",
        502,
      );
    }
  };
}

export const submitContactMessage = createContactController();
