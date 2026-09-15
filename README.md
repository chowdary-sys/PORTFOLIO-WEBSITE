# Saikiran M — Portfolio

A single-page portfolio site built from your resume. Plain HTML/CSS/JS — no build step, no dependencies, so it deploys anywhere for free in minutes.

## Files
- `index.html` — page content
- `style.css` — design system
- `script.js` — small interactive touches (nav state, the network diagram in the hero)
- `assets/Saikiran_M_Resume.pdf` — downloadable resume (linked from the nav bar)
- `chat.html` / `chat.css` / `chat.js` — **ChittiBabu**, the daily-work assistant (see below)

## ChittiBabu — your daily assistant

Open `chat.html` (linked from the nav as *Assistant*). It's a chat app that runs entirely in your
browser with no backend: your API key is stored in `localStorage` and sent only to whichever provider
you pick.

**Providers** — both are called straight from the page with your own key. Grab one here:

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

**Caveat worth knowing:** this is bring-your-own-key. Anyone with access to your browser profile can read
the key from `localStorage`, so don't use it on a shared machine. If you ever want ChittiBabu visible to
visitors, the key has to move server-side (a Vercel serverless function) — swap the `fetch` in `chat.js`
for a call to your own `/api/chat`, and the rest of the app works unchanged.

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
