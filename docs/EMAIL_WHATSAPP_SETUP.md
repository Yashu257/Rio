# RIO — Email & WhatsApp Setup (as built, 2026-11-19)

Both integrations are **fully implemented and protocol-verified against
local stub servers**, and both are **BLOCKED for live use on Karna's
accounts** — no configuration exists yet, and RIO says so honestly
instead of pretending to send. Nothing in this document is a mock.

## Shared approval policy
Drafting is free. **Sending always requires the owner's explicit approval**
of that specific draft (Level-2). Statuses are reported precisely:
Draft -> Awaiting Approval -> Accepted by provider (with provider message
id) -> Delivered/Read/Bounced/Failed **only when a signed webhook says so**.
An HTTP 200 from a provider is never reported as "delivered".

## Email — two transports (EMAIL_PROVIDER=smtp | resend)
Env (.env): EMAIL_PROVIDER, EMAIL_FROM, and either
SMTP_HOST, SMTP_PORT, SMTP_USERNAME, SMTP_PASSWORD (raw SMTP client with
STARTTLS/implicit TLS, AUTH LOGIN, MIME + attachment rules), or
RESEND_API_KEY (+ RESEND_WEBHOOK_SECRET for delivery webhooks, Svix
signature-verified and deduplicated).
Endpoints: POST /api/email/draft | /send | /reject, GET /api/email/history,
POST /api/webhooks/resend (public, fail-closed without a valid signature).
To go live: fill the vars above in .env, restart the backend, name an
authorized test recipient, approve a test draft. Receiving status updates
additionally needs JARVIS_PUBLIC_URL pointing at a public HTTPS deployment
with the Resend webhook registered to /api/webhooks/resend.

## WhatsApp — official Cloud API only (no unofficial automation)
Env (.env): WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_APP_SECRET,
WHATSAPP_VERIFY_TOKEN, WHATSAPP_BUSINESS_ACCOUNT_ID (from Karna's Meta app /
WhatsApp Business account).
Endpoints: POST /api/whatsapp/draft | /send | /reject, GET
/api/whatsapp/history, GET+POST /api/webhooks/whatsapp (Meta verification
handshake + HMAC-SHA256 signature check + event dedupe). Recipients must be
full E.164 digit strings; RIO never guesses a number from a name.
To go live: create/choose the Meta app, add the five vars to .env, restart,
register the webhook URL (public HTTPS) in the Meta app, name an authorized
test recipient, approve a test draft. Delivery/read receipts arrive via the
webhook and are mapped onto the draft's status.

## Current state (verified 2026-11-19)
GET /api/config/status -> email: provider null, smtp false, resend false;
whatsapp: all false. Test sends fail honestly with "not configured"
errors; nothing has ever been sent to anyone from this system.
