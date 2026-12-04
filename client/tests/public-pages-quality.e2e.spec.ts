import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const baseURL = process.env.E2E_BASE_URL ?? "http://127.0.0.1:4173";

function escapeHtmlAttributeText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
const publicPages = [
  { name: "Homepage", path: "/", title: "Free Personalized Learning Roadmaps & Courses | BuddyForStudy", description: "Stop collecting tutorials. Build a personalized learning roadmap with structured stages, curated long-form YouTube courses and timestamped notes. Free to start with BuddyForStudy." },
  { name: "About", path: "/about", title: "About BuddyForStudy | AI-Powered Career Learning", description: "career exploration, structured skill roadmaps, curated courses, and learning progress" },
  { name: "Contact", path: "/contact", title: "Contact BuddyForStudy | Support & Help", description: "Get help with your BuddyForStudy learning roadmap, account, course access or technical issue. Suggest a long-form YouTube course, share product feedback, or discuss an educator and partner collaboration." },
  { name: "Help Centre", path: "/faq", title: "BuddyForStudy Help Centre | FAQs", description: "career roadmaps, curated courses, learning progress, plans, payments" },
];

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("bfs-cookie-consent-v1", JSON.stringify({
      version: "cookie-choice-v1",
      preferences: { necessary: true, analytics: false, marketing: false },
      updatedAt: new Date().toISOString(),
    }));
  });
  await page.route("**/api/auth/google/config", (route) => route.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify({ success: true, enabled: false, clientId: "" }),
  }));
  await page.route("**/api/public/site-settings", (route) => route.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify({ settings: { contact: { supportEmail: "support@example.test" } } }),
  }));
  await page.route("**/api/public/faqs", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify({ faqs: [], categories: [] }),
  }));
});

for (const route of publicPages) {
  test(route.name + " serves route-specific crawler metadata", async ({ page }) => {
    const routeIndexPath = route.path === "/" ? "/index.html" : route.path + "/index.html";
    const canonicalUrl = "https://buddyforstudy.example" + route.path;
    const response = await page.request.get(baseURL + routeIndexPath);
    expect(response.ok()).toBeTruthy();
    const html = await response.text();
    expect(html).toContain("<title>" + escapeHtmlAttributeText(route.title) + "</title>");
    expect(html.toLowerCase()).toContain(route.description.toLowerCase());
    expect(html).toContain('rel="canonical" href="' + canonicalUrl + '"');
    expect(html).toContain('property="og:url" content="' + canonicalUrl + '"');
    expect(html).toContain('name="twitter:card" content="summary"');
    expect(html).toContain('name="robots" content="index,follow,max-image-preview:large"');

    await page.goto(baseURL + route.path, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page).toHaveTitle(route.title);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "index,follow,max-image-preview:large");
  });

  test(route.name + " meets automated WCAG 2.1 AA accessibility checks", async ({ page }) => {
    await page.goto(baseURL + route.path, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    const summary = results.violations.map((violation) =>
      violation.id + " (" + violation.impact + "): " + violation.help + " — " +
      violation.nodes.map((node) => node.target.join(" ")).join(", ")
    );
    expect(results.violations, summary.join("\n")).toEqual([]);
  });
}

test("Contact intent routing reveals the matching fields and submits a real form response", async ({ page }) => {
  await page.route("**/api/public/contact", (route) => route.fulfill({
    status: 201,
    contentType: "application/json",
    body: JSON.stringify({ success: true, submitted: true }),
  }));
  await page.goto(baseURL + "/contact", { waitUntil: "domcontentloaded" });

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("We’re here to help you keep learning.");
  const courseIntent = page.getByRole("button", { name: /Suggest a course or track/ });
  await courseIntent.click();
  await expect(courseIntent).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("Technology or learning track")).toBeVisible();
  await expect(page.getByLabel("YouTube course or playlist URL")).toBeVisible();

  await page.getByLabel("Your name").fill("Asha Learner");
  await page.getByLabel("Email address").fill("asha@example.test");
  await page.getByLabel("Subject").fill("Java Full Stack playlist suggestion");
  await page.getByLabel("Technology or learning track").fill("Java Full Stack");
  await page.getByLabel("YouTube course or playlist URL").fill("https://www.youtube.com/playlist?list=PLexample");
  await page.getByRole("textbox", { name: "Message" }).fill("Please consider adding this structured Java Full Stack course to the learning catalogue.");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByRole("status")).toContainText("Your message has been sent.");
});

test("Changing contact intent clears fields from the previous request type", async ({ page }) => {
  let submittedPayload: Record<string, unknown> | null = null;
  await page.route("**/api/public/contact", async (route) => {
    submittedPayload = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ success: true, submitted: true }),
    });
  });
  await page.goto(baseURL + "/contact", { waitUntil: "domcontentloaded" });

  await page.getByRole("button", { name: /Suggest a course or track/ }).click();
  await page.getByLabel("Technology or learning track").fill("Java Full Stack");
  await page.getByLabel("YouTube course or playlist URL").fill("https://www.youtube.com/playlist?list=PLexample");

  await page.getByRole("button", { name: /Educator & partner enquiries/ }).click();
  await expect(page.getByLabel("Organisation or project (optional)")).toBeVisible();
  await page.getByLabel("Your name").fill("Asha Learner");
  await page.getByLabel("Email address").fill("asha@example.test");
  await page.getByLabel("Organisation or project (optional)").fill("Asha Learning");
  await page.getByRole("textbox", { name: "Message" }).fill("I would like to discuss a possible educator content collaboration with BuddyForStudy.");
  await page.getByRole("button", { name: "Send message" }).click();

  await expect(page.getByRole("status")).toContainText("Your message has been sent.");
  expect(submittedPayload).toMatchObject({
    intent: "partnership",
    courseUrl: "",
    track: "",
    organizationName: "Asha Learning",
    issueType: "",
  });
});

test("Contact page shows a delivery error instead of a false success state", async ({ page }) => {
  await page.route("**/api/public/contact", (route) => route.fulfill({
    status: 503,
    contentType: "application/json",
    body: JSON.stringify({
      success: false,
      message: "The contact form is temporarily unavailable. Please use the published support email or Help Centre.",
    }),
  }));
  await page.goto(baseURL + "/contact", { waitUntil: "domcontentloaded" });
  await page.getByLabel("Your name").fill("Asha Learner");
  await page.getByLabel("Email address").fill("asha@example.test");
  await page.getByRole("textbox", { name: "Message" }).fill("I need help accessing my saved learning roadmap after signing in.");
  await page.getByRole("button", { name: "Send message" }).click();

  await expect(page.getByRole("alert")).toContainText("temporarily unavailable");
  await expect(page.getByText("Your message has been sent.")).toHaveCount(0);
});

test("Help Centre topic filters and search are keyboard operable", async ({ page }) => {
  await page.goto(baseURL + "/faq", { waitUntil: "domcontentloaded" });
  const topic = page.getByRole("button", { name: /Courses & learning/ });
  await topic.focus();
  await page.keyboard.press("Space");
  await expect(topic).toHaveAttribute("aria-pressed", "true");
  const search = page.getByRole("searchbox", { name: "Search frequently asked questions" });
  await search.focus();
  await search.fill("courses");
  await expect(search).toHaveValue("courses");
  await expect(page.getByText(/answer/i).first()).toBeVisible();
});

test("Google Search Console verification artifacts are served from the public origin", async ({ page }) => {
  const homepageResponse = await page.request.get(baseURL + "/");
  expect(homepageResponse.ok()).toBeTruthy();
  const homepage = await homepageResponse.text();
  expect(homepage).toContain('name="google-site-verification" content="YUDG8DYjMkIs8FZVIStx7gHVytPwvvtujxRccUGklXc"');

  const fileResponse = await page.request.get(baseURL + "/googlee5d053a421eb0750.html");
  expect(fileResponse.ok()).toBeTruthy();
  expect((await fileResponse.text()).trim()).toBe("google-site-verification: googlee5d053a421eb0750.html");
});

test("robots and sitemap publish public URLs and exclude private route families", async ({ page }) => {
  const robotsResponse = await page.request.get(baseURL + "/robots.txt");
  const sitemapResponse = await page.request.get(baseURL + "/sitemap.xml");
  expect(robotsResponse.ok()).toBeTruthy();
  expect(sitemapResponse.ok()).toBeTruthy();
  const robots = await robotsResponse.text();
  const sitemap = await sitemapResponse.text();
  expect(robots).toContain("Sitemap: https://buddyforstudy.example/sitemap.xml");
  for (const path of ["/admin", "/login", "/home", "/billing", "/my-learning", "/learn/", "/playlists/", "/roadmaps/"]) {
    expect(robots).toContain("Disallow: " + path);
    expect(sitemap).not.toContain("buddyforstudy.example" + path);
  }
  for (const path of ["/", "/about", "/contact", "/faq", "/explore", "/pricing", "/legal"]) {
    expect(sitemap).toContain("https://buddyforstudy.example" + path);
  }
});

test("private routes receive noindex and do not retain public canonical URLs", async ({ page }) => {
  await page.goto(baseURL + "/login", { waitUntil: "domcontentloaded" });
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex,nofollow");
  await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
});
