# YouTube AI Prompt Search

A Chrome extension that injects a natural-language search bar into YouTube. Type a prompt like *"funny cat videos"*, *"best React tutorials"*, or *"AI news today"* and get ranked video results — title, thumbnail, channel, duration, publish date, and view count — without leaving the page.

## Table of Contents

- [Project Overview](#project-overview)
- [Local Development](#local-development)
- [Environment Variables](#environment-variables)
- [AWS Deployment Guide](#aws-deployment-guide)
- [Chrome Extension Packaging](#chrome-extension-packaging)
- [Chrome Web Store Submission](#chrome-web-store-submission)
- [Maintenance](#maintenance)
- [Architectural Decisions & Assumptions](#architectural-decisions--assumptions)

---

## Project Overview

### What it does

The extension polls the YouTube masthead for its search bar and injects an "AI Search" input next to it. Submitting a prompt sends it to a small backend, which calls the YouTube Data API v3 on the user's behalf and returns enriched, ranked results rendered as a dropdown panel.

### Architecture

```
┌─────────────────────┐        chrome.runtime          ┌──────────────────────┐        HTTPS         ┌───────────────────────┐
│  content.js          │  ───────────────────────────▶ │  background.js        │ ──────────────────▶ │  Express backend       │
│  (injected UI on     │  sendMessage({type:'SEARCH'})  │  (MV3 service worker, │   POST /api/search   │  (holds the YouTube    │
│  youtube.com)        │ ◀───────────────────────────── │  owns all network I/O)│ ◀────────────────── │  API key server-side)  │
└─────────────────────┘        { ok, data | error }     └──────────────────────┘                       └──────────┬────────────┘
                                                                                                                    │ HTTPS
                                                                                                                    ▼
                                                                                                          YouTube Data API v3
```

- **`content.js`** only manipulates the DOM and talks to `background.js` via `chrome.runtime.sendMessage`. It never calls `fetch` directly.
- **`background.js`** (MV3 service worker) is the only part of the extension with network access. Keeping fetch here — rather than in the content script — means requests aren't subject to the host page's Content Security Policy, and `host_permissions` stays scoped to one file.
- **Express backend** is a thin, validated proxy in front of the YouTube Data API. The API key never reaches the browser. It also enriches search results with real duration/view-count data (a second `videos.list` call) and applies a short-lived cache to conserve API quota.

### Technologies used

| Layer | Technology |
|---|---|
| Extension | Manifest V3, vanilla JS, `chrome.storage`, `chrome.runtime` messaging |
| Backend | Node.js (ES modules), Express 4 |
| Security | Helmet, strict CORS allowlist, `express-rate-limit`, input validation |
| External API | YouTube Data API v3 (`search.list`, `videos.list`) |
| Deployment | AWS Elastic Beanstalk (see [AWS Deployment Guide](#aws-deployment-guide)) |

---

## Local Development

### Prerequisites

- Node.js ≥ 20 and npm
- Google Cloud project with the **YouTube Data API v3** enabled and an API key
- Google Chrome

### 1. Install and configure the backend

```bash
cd backend
npm install
cp .env.example .env
```

Edit `backend/.env` and set `YOUTUBE_API_KEY` to your key. Leave `ALLOWED_ORIGINS` for now — you'll fill it in after loading the extension (step 3).

### 2. Start the backend

```bash
npm run dev     # auto-restarts on file changes (Node's --watch)
# or
npm start
```

You should see `Backend listening on port 3000 [development]`. Verify it's alive:

```bash
curl http://localhost:3000/api/health
# {"status":"ok"}
```

### 3. Load the extension in Chrome

1. Go to `chrome://extensions`.
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select the `extension/` folder.
4. Chrome assigns the extension an ID (shown on its card, e.g. `abcdefghijklmnopabcdefghijklmnop`). Copy it.

### 4. Connect the two

- In `backend/.env`, set `ALLOWED_ORIGINS=chrome-extension://<the-id-you-copied>` and restart the backend.
- `extension/background.js` already points `API_BASE_URL` at `http://localhost:3000` for local development — no change needed there.

### 5. Test it

Open [youtube.com](https://youtube.com), find the **AI Search** bar next to YouTube's native search, type a prompt, and press Enter. Watch the backend terminal and the extension's service worker console (`chrome://extensions` → your extension → **service worker** link) for logs.

### Running the linter

```bash
cd backend
npm run lint
```

---

## Environment Variables

All backend configuration lives in `backend/.env` (never committed — see `.gitignore`). Reference: `backend/.env.example`.

| Variable | Required | Default | Description |
|---|---|---|---|
| `YOUTUBE_API_KEY` | Yes | — | YouTube Data API v3 key from Google Cloud Console |
| `PORT` | No | `3000` | Port the Express server listens on |
| `NODE_ENV` | No | `development` | `production` enables trust-proxy and combined access logs |
| `ALLOWED_ORIGINS` | Yes | — | Comma-separated list of allowed `chrome-extension://<id>` origins |
| `YOUTUBE_REQUEST_TIMEOUT_MS` | No | `8000` | Timeout for upstream YouTube API calls |
| `RATE_LIMIT_WINDOW_MS` | No | `60000` | Rate-limit window, in ms |
| `RATE_LIMIT_MAX_REQUESTS` | No | `30` | Max requests per IP per window |
| `SEARCH_CACHE_TTL_MS` | No | `600000` | How long identical searches are cached in memory (10 min default) |

The server fails fast at startup with a clear error if `YOUTUBE_API_KEY` is missing — this is intentional so a misconfiguration is caught in CI/deploy rather than surfacing as a mysterious 500 later.

---

## AWS Deployment Guide

### Why Elastic Beanstalk (and not ECS Fargate or Lambda)

This backend is a single stateless Express endpoint with light, bursty traffic (one Chrome extension's users). Considered options:

- **ECS Fargate** — needs a VPC, task definitions, an ECR image push pipeline, and typically an ALB. That's a lot of moving parts and a higher baseline cost (~$30+/mo) for one route. Overkill here.
- **Lambda + API Gateway** — cheapest at very low volume, but requires wrapping Express in an adapter (`serverless-http`), adds cold-start latency (worse UX for an interactive search box), and complicates the in-memory rate limiter/cache (no shared state across invocations).
- **Elastic Beanstalk** *(chosen)* — deploys the existing `backend/` folder with **zero code changes**: EB detects the Node.js app, runs `npm install` and `npm start`, and gives you health checks, rolling deploys, and log aggregation out of the box, all driven from the AWS Console (which matches "full Console access" as the operating mode). Cost for a single small instance is a few dollars a month (or free-tier eligible for 12 months on a new account).

If traffic later grows well beyond a personal extension's needs, migrating this same Express app to Fargate is straightforward — nothing here is EB-specific.

### Prerequisites

- AWS account with Console access
- The YouTube API key from Google Cloud Console
- (Optional, for HTTPS with a custom domain) a domain registered in or transferable to Route 53

### Step 1 — Prepare the deployable bundle

Elastic Beanstalk's Node.js platform expects a zip of your backend folder (not the whole repo):

```bash
cd backend
zip -r ../backend-deploy.zip . -x "node_modules/*" -x ".env"
```

EB runs `npm install` itself during deployment, and `.env` must never be bundled — secrets are injected as environment properties instead (Step 3).

### Step 2 — Create the application and environment

In the AWS Console:

1. Go to **Elastic Beanstalk → Create application**.
2. **Application name**: `yt-prompt-search-backend`.
3. **Platform**: `Node.js` (pick the latest 20.x runtime branch).
4. **Application code**: Upload your code → upload `backend-deploy.zip`.
5. **Presets**: choose **Load balanced, auto scaling** (not "Single instance") — this provisions an Application Load Balancer, which you need for HTTPS termination in Step 4.
6. Click **Create environment** and wait for it to go green (a few minutes).

### Step 3 — Configure environment variables

**Elastic Beanstalk → your environment → Configuration → Software → Edit → Environment properties.** Add each variable from the [Environment Variables](#environment-variables) table (`YOUTUBE_API_KEY`, `ALLOWED_ORIGINS`, `NODE_ENV=production`, etc.). Save — EB redeploys automatically.

> **Secrets Manager (optional hardening):** for a key you rotate often, store it in AWS Secrets Manager instead and have the app read it at boot via the AWS SDK, rather than as a plain EB environment property. For a single API key on a personal project, an EB environment property is a reasonable, simpler default — it's encrypted at rest and never appears in your source tree.

### Step 4 — Enable HTTPS

A Chrome extension calling an `http://` backend is bad practice and will draw scrutiny in Web Store review even though it isn't blocked as page mixed-content. To get a free TLS certificate:

1. **AWS Certificate Manager (ACM)** → Request a public certificate for `api.yourdomain.com` (or use a subdomain you control). Validate via DNS (ACM gives you a CNAME record to add).
2. **Route 53** (if your domain is hosted there): add the validation CNAME, then once issued, add an **A record (alias)** for `api.yourdomain.com` pointing at your EB environment's load balancer.
3. **EB Console → Configuration → Load balancer** → add a listener on port 443 using the ACM certificate.
4. Confirm `https://api.yourdomain.com/api/health` returns `{"status":"ok"}`.

If you don't own a domain, EB's default `*.elasticbeanstalk.com` URL is HTTP-only on a load-balanced environment without extra listener config — a custom domain + ACM cert is the standard path to HTTPS, so budget for a cheap domain if you plan to publish.

### Step 5 — Point the extension at production

1. `extension/background.js` — change `API_BASE_URL` to `https://api.yourdomain.com`.
2. `extension/manifest.json` — replace the placeholder in `host_permissions` (`https://your-backend-domain.example.com/*`) with your real domain, and remove the `http://localhost:3000/*` dev entry before publishing.
3. Repackage the extension (see [Chrome Extension Packaging](#chrome-extension-packaging)).

### Step 6 — Verify production

```bash
curl https://api.yourdomain.com/api/health
curl -X POST https://api.yourdomain.com/api/search \
  -H "Content-Type: application/json" \
  -H "Origin: chrome-extension://<your-published-extension-id>" \
  -d '{"prompt":"funny cat videos"}'
```

The second call should succeed only with the extension's real origin — anything else gets a 403 `ORIGIN_NOT_ALLOWED`, confirming the CORS allowlist is active in production.

### IAM permissions needed

If you deploy via the Console with your own admin/power-user account, no extra IAM setup is required. If you instead automate deploys (e.g. `eb deploy` from the EB CLI or a CI pipeline), the deploying principal needs the AWS-managed policy **`AWSElasticBeanstalkFullAccess`** (or a scoped-down equivalent covering `elasticbeanstalk:*`, `ec2:*` read/describe, `s3:PutObject` on the EB artifact bucket, and `cloudformation:*` for the underlying stack).

### Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| EB environment health goes red after deploy | App crashed on boot — almost always a missing env var | **Logs → Request Logs → Last 100 lines**; look for `Missing required environment variable` |
| Extension gets `ORIGIN_NOT_ALLOWED` | `ALLOWED_ORIGINS` doesn't include the extension's real ID | Confirm the ID at `chrome://extensions`, update the EB environment property |
| Extension gets `NETWORK_ERROR` | `host_permissions` in `manifest.json` doesn't match the backend URL, or the URL is still `localhost` | Update both `manifest.json` and `background.js`, reload the unpacked extension |
| 503 `QUOTA_EXCEEDED` in normal use | YouTube Data API's default 10,000 units/day quota exhausted (`search.list` costs 100 units/call — ~100 searches/day free) | Request a quota increase in Google Cloud Console, or rely more on `SEARCH_CACHE_TTL_MS` |

---

## Chrome Extension Packaging

### Generating a production build

This extension has no build step (no bundler/transpiler) — `extension/` is loaded as-is. "Building for production" means: pointing it at your production backend and zipping it.

1. Confirm `extension/background.js`'s `API_BASE_URL` points at your HTTPS production domain.
2. Confirm `extension/manifest.json`'s `host_permissions` matches that same domain, and the `localhost` dev entry is removed.
3. Bump `"version"` in `manifest.json` (Chrome enforces strictly increasing versions per Web Store listing — see [Versioning](#versioning) below).

### Creating the ZIP

From the `extension/` folder itself (not the repo root — the ZIP's top level must contain `manifest.json` directly):

```bash
cd extension
zip -r ../yt-prompt-search-extension.zip . -x ".DS_Store"
```

### Manifest validation

Before uploading, sanity-check the manifest:

```bash
python3 -c "import json; json.load(open('extension/manifest.json')); print('valid JSON')"
```

Also confirm in `chrome://extensions` (Developer mode, Load unpacked) that the freshly zipped-then-reunzipped folder loads without warnings — this catches path typos in `icons`/`content_scripts` before you spend a review cycle on them.

### Versioning

Use semantic versioning in `manifest.json`'s `"version"` field (`MAJOR.MINOR.PATCH`). Chrome Web Store rejects an upload whose version is not strictly greater than the currently published one. Bump:

- **PATCH** for bug fixes (e.g. `1.1.0` → `1.1.1`)
- **MINOR** for new features (e.g. new search filters)
- **MAJOR** for breaking changes to stored data or manifest permissions

---

## Chrome Web Store Submission

### Developer account prerequisites

- A Google account enrolled as a [Chrome Web Store developer](https://chrome.google.com/webstore/devconsole) (one-time $5 registration fee).
- A privacy policy URL (required — see below) if the extension handles any user data. This extension stores search history locally via `chrome.storage.local` and sends prompts to your backend, so a privacy policy is required.

### Privacy policy

Host a simple page (a GitHub Pages page or a page on your own domain works) stating:
- What data is collected: the user's typed search prompt (sent to your backend, forwarded to the YouTube Data API; not sold or shared with third parties) and recent search history (stored locally in the browser only, via `chrome.storage.local`).
- That no personally identifying information is collected or stored server-side (the backend is stateless — it doesn't persist prompts beyond the in-memory cache TTL).
- Contact information for privacy questions.

Link this URL in the Web Store listing's **Privacy practices** tab.

### Screenshots and promotional images

Required for the listing:
- **At least one screenshot**, 1280×800 or 640×400 PNG/JPEG, showing the AI Search bar and a results dropdown on youtube.com.
- **Small promo tile**, 440×280 (optional but recommended — shown in search/category listings).
- **Marquee promo tile**, 1400×560 (optional — only used if Google features the extension).

Capture these against a real YouTube page with realistic (non-Lorem-Ipsum) search results so reviewers and users see the actual feature.

### Extension description

Write a short (≤132 char) summary and a longer description. Example:

> **Short**: Search YouTube with natural-language prompts, right from the YouTube search bar.
>
> **Long**: YouTube AI Prompt Search adds a second search bar to YouTube that understands descriptive prompts like "funny cat videos" or "best React tutorials for beginners." Results show thumbnails, channel names, duration, publish date, and view count — no extra tabs needed. Your search history is kept locally on your device.

### Permissions justification

The Web Store review form asks you to justify each permission. With this extension's minimal permission set:

| Permission | Justification |
|---|---|
| `storage` | Stores the user's last 5 search prompts locally on-device, to show as quick suggestions. No data leaves the device for this feature. |
| `host_permissions` (your backend domain) | The extension's background service worker sends the user's typed prompt to this backend, which proxies it to the YouTube Data API and returns video results. The backend does not store prompts beyond a short in-memory cache used to reduce API quota usage. |
| Content script on `youtube.com` | Injects the AI Search UI element into the YouTube page. Does not read or transmit any other page content. |

Note there is **no** `activeTab`, `tabs`, `<all_urls>`, or broad host permission — the original project had an unused `activeTab` permission that has been removed, since the content script is statically declared in the manifest and doesn't need it.

### Creating the listing and uploading

1. [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole) → **New item**.
2. Upload `yt-prompt-search-extension.zip`.
3. Fill in: description, category (**Productivity** or **Search Tools**), language, screenshots, privacy policy URL, and permissions justifications above.
4. Under **Distribution**, choose visibility (public, unlisted, or private/trusted testers) and eligible countries.
5. Submit for review.

### Review process and timeline

Most extensions are reviewed within a few business days; extensions requesting sensitive permissions or using remote code can take longer. This extension's minimal permission footprint should place it on the faster path.

### Common rejection reasons (and how this project avoids them)

| Rejection reason | How this project avoids it |
|---|---|
| Requesting broader permissions than the feature needs | Reduced to `storage` + one explicit backend host — no `activeTab`, `tabs`, or wildcard hosts |
| Obfuscated or remotely-loaded code | All code ships in the package; no `eval`, no remote script loading (disallowed by MV3 anyway) |
| Missing/invalid privacy policy despite handling user data | Documented above — required before submission since prompts leave the device |
| Misleading functionality claims | Description matches actual behavior (keyword/prompt search via the YouTube Data API) — earlier code fabricated a "transcript relevance score" via `Math.random()`; this has been removed (see [Architectural Decisions](#architectural-decisions--assumptions)) |
| Single-purpose policy violation | The extension does exactly one thing: search YouTube by prompt. Avoid bundling unrelated features in future updates |

### Publishing updates

1. Make your code changes, bump `version` in `manifest.json`.
2. Re-zip and re-verify locally (Load unpacked) before uploading.
3. Developer Dashboard → your item → **Package** → upload the new ZIP → submit.
4. Updates to existing published items are typically reviewed faster than new listings, but can still take up to a few days — don't ship time-sensitive fixes assuming instant rollout. Emergency fixes should still go through the same review; there is no bypass.

### Version management

Keep a simple changelog (e.g. `CHANGELOG.md`) noting what changed per version — this is not required by the Store but makes debugging a user's bug report against "which version are they on" much faster.

---

## Maintenance

### Updating the YouTube API key

1. Google Cloud Console → **APIs & Services → Credentials** → regenerate or create a new key restricted to the YouTube Data API v3.
2. Elastic Beanstalk Console → your environment → **Configuration → Software → Environment properties** → update `YOUTUBE_API_KEY`. EB redeploys automatically with the new value.
3. No extension changes or re-publish needed — the key never touches the client.

**Rotate immediately if a key has ever been committed to source control or shared in plaintext** (e.g. pasted into a chat, ticket, or doc) — treat it as compromised even if you don't have evidence of misuse yet.

### Monitoring

- **EB Console → Monitoring** tab: CPU, latency, and request-count graphs out of the box.
- **CloudWatch Logs**: EB ships application logs (the `morgan` access log plus `console.error` output) to CloudWatch automatically once log streaming is enabled (**Configuration → Software → Enable log streaming to CloudWatch Logs**). Set a metric filter/alarm on 5xx rate or on the string `QUOTA_EXCEEDED` to catch quota exhaustion early.
- **Google Cloud Console → APIs & Services → YouTube Data API v3 → Quotas**: watch daily unit usage; the search endpoint costs 100 units per call, so the default 10,000/day quota caps you at ~100 uncached searches/day (the backend's `SEARCH_CACHE_TTL_MS` cache reduces this in practice for popular repeated prompts).

### Deployment updates

Re-zip and upload through the EB Console (Step 1–2 of the [AWS Deployment Guide](#aws-deployment-guide)), or use the EB CLI (`eb deploy`) once configured, for a faster loop during active iteration.

### Version releases

Follow [Versioning](#versioning) for the extension and keep backend and extension changes in sync when an update changes the request/response contract between them (e.g. adding a new field to `/api/search`'s response) — old installed extensions may still be running against a newer backend for a few days during Web Store review, so keep backend response changes backward-compatible (add fields, don't remove/rename ones older clients rely on) unless bundled with a hard version gate.

---

## Architectural Decisions & Assumptions

Documented here since they materially changed behavior from the original code and aren't obvious from reading a diff:

1. **Removed the fake "AI relevance score."** The original backend generated `relevanceScore: Math.random()` and a hardcoded `matchedTranscriptSnippet` string — there was no actual transcript fetching or NLP matching happening, despite the UI presenting it as if there were. Building genuine transcript-based semantic search (fetching captions, embedding them, ranking against the prompt) is a substantial feature in its own right and out of scope for a security/quality audit. Rather than ship a backend that fabricates confidence data, it was replaced with **honest metadata enrichment**: real duration, view count, and publish date via a second `videos.list` call, ranked by YouTube's own relevance ordering for the query. If real transcript-based ranking is wanted later, it's a clean addition to `youtube.service.js` without touching the rest of the stack.
2. **Moved network requests from the content script to the background service worker.** The original `content.js` called `fetch()` directly from the page context. Content-script network calls can be constrained by the host page's CSP in some Chrome versions/edge cases; centralizing all `fetch` calls in `background.js` avoids that entirely and keeps `host_permissions` scoped to exactly one file.
3. **Removed the `activeTab` permission.** It was unused — the content script is statically injected via the declarative `content_scripts` manifest entry, which doesn't require `activeTab` (that permission exists for scripts injected programmatically on user action, e.g. via a toolbar-button click).
4. **No toolbar popup was added.** The task brief asked to "improve the popup UI," but the existing extension has no `action` popup — its UI is the panel injected into the YouTube page itself. That in-page panel was treated as "the UI" for the purposes of the audit (loading/empty/error states, keyboard nav, history, theming) rather than adding a second, redundant entry point in the toolbar, per the instruction to improve rather than rewrite/expand the existing architecture.
5. **In-memory rate limiting and caching, not Redis/DynamoDB.** At this project's scale (one extension's traffic, single EB instance), an external cache/store adds operational cost and complexity without a corresponding benefit. If the backend is ever scaled to multiple instances behind the load balancer, the rate limiter and cache should move to a shared store (e.g. ElastiCache) since in-memory state doesn't coordinate across instances — this is called out as a code comment in `rateLimiter.js`.
6. **Elastic Beanstalk over Lambda/Fargate.** See [Why Elastic Beanstalk](#why-elastic-beanstalk-and-not-ecs-fargate-or-lambda) above.
7. **Assumed** the `.env` API key present in this repo during the audit (`AIzaSyAG6y...`) should be treated as compromised, since it was stored in plaintext in the working directory. **Action needed from you:** regenerate this key in Google Cloud Console and update `.env` and your EB environment property before any production use.
# master
