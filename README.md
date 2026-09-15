# Saikiran M — Portfolio

A single-page portfolio site built from your resume. Plain HTML/CSS/JS — no build step, no dependencies, so it deploys anywhere for free in minutes.

## Files
- `index.html` — page content
- `style.css` — design system
- `script.js` — small interactive touches (nav state, the network diagram in the hero)
- `assets/Saikiran_M_Resume.pdf` — downloadable resume (linked from the nav bar)
- `chat.html` / `chat.css` / `chat.js` — **ChittiBabu**, the daily-work assistant (see below)

## ChittiBabu — your daily assistant

Open `chat.html` (linked from the nav as *Assistant*). It works two ways:

- **Your own key (default).** Stored in `localStorage` and sent straight from the browser to the provider
  you pick. Needs no backend at all.
- **The deployment's key (hosted mode).** If `api/chat.js` has a key configured, visitors need none of
  their own. A personal key always takes precedence over the hosted one, so bringing your own never spends
  the site's quota.

**Providers** — grab a key here if you're supplying your own:

| Provider | Get a key | Key looks like | Models listed from |
| --- | --- | --- | --- |
| **Claude** (Anthropic) | [console.anthropic.com/settings/keys](https://console.anthropic.com/settings/keys) | `sk-ant-…` | `api.anthropic.com/v1/models` |
| **Grok** (xAI) | [console.x.ai](https://console.x.ai/) → *API Keys* | `xai-…` | `api.x.ai/v1/models` |
| **Groq** | [console.groq.com/keys](https://console.groq.com/keys) | `gsk_…` | `api.groq.com/openai/v1/models` |

**Grok vs Groq — not the same thing.** *Grok* is xAI's model family ([console.x.ai](https://console.x.ai/));
*Groq* is a separate company running open models on fast hardware ([console.groq.com](https://console.groq.com/keys)).
Their keys are not interchangeable, and the Settings sheet warns you if it spots one pasted into the other's
field.

**First run**
1. Open `chat.html` → **Settings** (bottom-left).
2. Pick **Claude** or **Grok**, paste that provider's key, hit **Load models**, then **Save**.
   The list is fetched live from the provider, so retired IDs never go stale. You can keep a key for each
   provider and switch between them — the sidebar badge shows which one is live.

**What it does**
- Chat with Claude about anything, with your open tasks and recent notes passed in as context.
- Type tasks straight into the conversation — `add task: submit report friday` or `/task buy groceries tomorrow`.
  Dates like *tomorrow*, *friday* and *in 3 days* are understood.
- `/tasks`, `/done 2`, `/note …`, `/plan` (drafts your day around open tasks), `/new`, `/help`.
- Everything persists in the browser: chat history, tasks with due dates, and notes.
- **Export everything** in Settings dumps the whole workspace as JSON.

**Caveat worth knowing:** with your own key, anyone with access to your browser profile can read it from
`localStorage` — fine on your own machine, not on a shared one. That's exactly why the hosted path exists.

## Hosted mode — visitors use ChittiBabu without a key

`api/chat.js` is a Vercel **Edge Function** that keeps the key server-side. It pipes the provider's SSE
stream through untouched, so the browser parses exactly the same events it does when calling a provider
directly. `chat.js` probes `GET /api/chat` on load: if a key is configured it upgrades to hosted mode,
picks a model itself, and the key field becomes optional.

**Turn it on** — Vercel → your project → *Settings → Environment Variables*, add any **one** of these, then
redeploy (or just push):

| Variable | Effect |
| --- | --- |
| `ANTHROPIC_API_KEY` | visitors can use Claude |
| `XAI_API_KEY` | visitors can use Grok |
| `GROQ_API_KEY` | visitors can use Groq |
| `CHITTIBABU_ACCESS_CODE` | optional — visitors must enter this code once before the site's key is used |
| `CHITTIBABU_MODEL` | optional — pin a model (e.g. a cheap one) instead of letting it pick the newest |
| `CHITTIBABU_MAX_TOKENS` | optional — output cap per reply (default `1024`, max `4096`) |

Until one of the three key variables is set, `/api/chat` reports no providers and the app quietly stays
bring-your-own-key — so nothing changes until you decide it should.

**Endpoints:** `GET /api/chat` is the capability probe, `GET /api/chat?models=1&provider=…` proxies the
model list, `POST /api/chat` streams a completion.

**Be honest about the cost.** A public endpoint can be spent by strangers — there's no login. What's built
in: a per-reply output cap, a 20-message / 12,000-character request limit, request bodies rebuilt
server-side so malformed input is dropped, and a per-IP throttle of 20 requests / 10 minutes. That throttle
lives in memory, so it only covers one warm instance — **it's a speed bump, not a wall.** The real
protection is a hard spending limit set at the provider, plus `CHITTIBABU_ACCESS_CODE` if you don't want it
open to the world. Watch usage at [console.anthropic.com](https://console.anthropic.com),
[console.x.ai](https://console.x.ai) or [console.groq.com](https://console.groq.com).

**Local development:** `npx vercel dev` serves the static files *and* `/api/chat` locally, reading
`.env.local` (gitignored). With a plain static server like `python -m http.server`, `/api/chat` 404s, the
probe fails silently and the app falls back to personal keys.

**On browser access:** Anthropic blocks cross-origin calls unless the request carries the
`anthropic-dangerous-direct-browser-access: true` header, which `chat.js` sends for Claude. xAI needs no
such opt-in — `api.x.ai` and `api.groq.com` answer CORS preflights directly, so Grok and Groq work the
same way with a plain `Authorization: Bearer` header. Both are OpenAI-compatible, so they share one entry
shape via the `openAiCompatible()` helper in `chat.js` — a fourth provider of that kind is a five-line
addition, while a non-compatible one supplies its own `headers`, `body`, `delta` and `failure` functions.

## Before you deploy — 2 quick edits
Open `index.html` and search for:
1. `#github-link` and `#linkedin-link` in the Contact section — replace the `href="#"` with your actual GitHub and LinkedIn URLs.
2. Optionally personalize the two project descriptions (Phantom Guard, Face Mask Detection) with more specific detail once you have write-ups ready.

## Deploy to Vercel for free (no command line needed)

**Option A — via GitHub (recommended, gives you auto-deploys on every future edit)**
1. Go to [github.com](https://github.com) → New repository → name it e.g. `portfolio` → Create.
2. Upload these files to the repo (GitHub's web UI has an "Add file → Upload files" button — drag the whole folder contents in) → Commit.
3. Go to [vercel.com](https://vercel.com) → Sign up / log in with your GitHub account (free, no card required).
4. Click **Add New → Project**, select your `portfolio` repo, leave all settings as default (it's a static site, no framework/build command needed) → **Deploy**.
5. In about a minute you'll get a live URL like `https://portfolio-yourname.vercel.app`. Every time you push a change to GitHub, Vercel redeploys automatically.

**Option B — instant deploy without GitHub (Vercel CLI)**
If you have Node.js installed on your computer:
```bash
npm install -g vercel
cd portfolio        # this folder
vercel               # follow the prompts, choose defaults
vercel --prod        # promote to your permanent production URL
```
This also gives you a free `*.vercel.app` URL, no GitHub required.

## Custom domain (optional, still free)
Once deployed, Vercel's project dashboard has a **Domains** tab where you can add your own domain (you'd still need to buy the domain itself elsewhere — Vercel's hosting stays free either way).
