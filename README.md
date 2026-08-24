# Saikiran M — Portfolio

A single-page portfolio site built from your resume. Plain HTML/CSS/JS — no build step, no dependencies, so it deploys anywhere for free in minutes.

## Files
- `index.html` — page content
- `style.css` — design system
- `script.js` — small interactive touches (nav state, the network diagram in the hero)
- `assets/Saikiran_M_Resume.pdf` — downloadable resume (linked from the nav bar)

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
