import { Router } from "express";
import rateLimit from "express-rate-limit";
import { MongoRateLimitStore } from "../config/mongoRateLimitStore.js";
import { submitContactMessage } from "../controllers/contact.controller.js";

export const CONTACT_RATE_LIMIT_POLICY = Object.freeze({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many contact requests. Please try again later.",
  },
});

export function createContactLimiter({ store = new MongoRateLimitStore("public-contact") } = {}) {
  return rateLimit({ ...CONTACT_RATE_LIMIT_POLICY, store });
}

const router = Router();
router.post("/", createContactLimiter(), submitContactMessage);

export default router;
