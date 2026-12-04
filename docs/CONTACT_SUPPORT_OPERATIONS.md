# Contact form operations

This runbook covers the public `/contact` page and its email-delivery dependency. The form uses the platform's existing site-settings and SMTP configuration; it does not introduce a separate support mailbox or a separate mail provider.

## Public contact details

1. Sign in with an administrator account that has the `site_settings.manage` permission.
2. Open **Admin → Site identity & footer** at `/admin/site-settings`.
3. Set **Support email** to a monitored, verified BuddyForStudy mailbox.
4. Add a support phone number, business hours, office address and social profile URLs only when they are official and intended for public display.
5. Save the changes with a meaningful audit reason.
6. Open `/contact` in a signed-out/private browser session and confirm the published details match the settings.

The contact form's recipient is read from the saved `SiteSettings.contact.supportEmail` record. The browser-displayed email and backend delivery recipient must therefore be the same verified mailbox. An email configured only in a frontend build variable is not a substitute for the persisted site setting.

## Required API mail configuration

Configure these variables on the backend service only:

| Variable | Requirement |
|---|---|
| `SMTP_HOST` | Provider hostname, not a URL or localhost |
| `SMTP_PORT` | Explicit provider-supported SMTP submission port |
| `SMTP_SECURE` | `true` for implicit TLS; `false` for STARTTLS where the provider supports it |
| `SMTP_USER` | SMTP authentication username |
| `SMTP_PASS` | Provider credential or app password |
| `MAIL_FROM` | Verified sender address; may fall back to `SMTP_USER` |

The contact mailer requires TLS and uses the saved support email as the recipient. It sets the visitor's email as `Reply-To`, so a support agent can reply directly without trusting a visitor-supplied `From` header. Never place SMTP credentials in a `VITE_*` variable, browser source, repository file, ticket, or chat message.

**Render Free limitation:** outbound SMTP on ports 25, 465 and 587 is blocked on Render Free web services. Do not assume a provider's alternate port is reachable. Check the provider's supported submission ports and test from the deployed service. A STARTTLS port such as 2525 may be an option only when the selected provider and hosting plan both support it. If the provider only supports blocked ports, use compatible paid compute or implement and verify an HTTPS email-provider adapter; this repository's contact delivery currently uses SMTP.

## Submission behavior and safeguards

- Endpoint: `POST /api/public/contact`
- Rate limit: 5 submissions per IP per hour, using the shared Mongo-backed rate-limit store.
- Validation: strict Zod schema; intent-specific fields are checked server-side.
- Spam control: honeypot field named `website`.
- URL handling: course suggestions must use HTTPS YouTube URLs; external organisation and portfolio links must use HTTPS.
- Delivery: the API returns HTTP 201 with `submitted: true` only after the SMTP server accepts the message for the configured support recipient.
- Failure responses: invalid input returns 400, excessive requests return 429, missing mail configuration returns 503, and delivery failures return 502. The frontend displays the server error and must not show a sent confirmation for these responses.

The page does not promise a fixed response-time SLA. It currently says response times vary by request and volume. Publish a numerical response target only after the support team has agreed to and can consistently meet it.

## Release smoke test

Run the repository checks before a release:

```bash
cd server
npm test
npm run validate:production-config

cd ../client
npm run lint
npm run typecheck
npm run test:unit
npm run build
```

The production config preflight validates SMTP values syntactically; it does not prove that a provider accepts credentials or that outbound SMTP is reachable.

After deploying a staging candidate:

1. Verify the public support email is saved in **Admin → Site identity & footer**.
2. Submit one request for each intent: support, course suggestion, partnership, and feedback/bug.
3. Confirm that each email arrives in the intended monitored inbox, with the request type and relevant fields rendered correctly.
4. Reply to one submission and confirm it reaches the sender address.
5. Temporarily simulate a failed delivery in staging and verify the page displays an error rather than a success message.
6. Submit more than five requests from a controlled test client within one hour and confirm rate limiting returns 429.
7. Confirm the page remains keyboard operable and passes the project's axe-based WCAG 2.1 AA browser checks.

Do not send test messages to real users or use production to test rate-limit thresholds. Avoid including passwords, OTPs, full payment-card details, security codes or other credentials in contact submissions. Follow the published Privacy Policy and internal retention policy when handling support messages.

## Troubleshooting

| Symptom | Checks |
|---|---|
| Send button is disabled | Confirm the public Site Settings API returns a valid support email and has finished loading. |
| API returns 503 | Confirm `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` and the persisted support email are configured. |
| API returns 502 | Check provider credentials, sender verification, TLS/port settings, provider acceptance and backend logs by request ID. |
| API returns 429 | Wait for the one-hour window to expire; inspect the shared rate-limit store and client IP/proxy configuration. |
| Email arrives but replies fail | Confirm the recipient agent replies to the message's `Reply-To` address and that the visitor address is valid. |
| Social links are missing | Add valid HTTPS profile URLs under **Admin → Site identity & footer**; empty or invalid values are intentionally hidden. |
