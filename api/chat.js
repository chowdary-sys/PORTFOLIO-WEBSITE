/* ============================================================
   ChittiBabu — server-side proxy (Vercel Edge Function)

   Why this exists: on a public site the API key cannot live in the
   browser, or anyone could read it. Here the key stays in the
   deployment's environment and the browser only ever talks to
   /api/chat.

   The provider's SSE stream is piped through byte-for-byte, so the
   frontend parses exactly the same events it does when it calls a
   provider directly with a personal key. No protocol translation.

   Endpoints:
     GET  /api/chat                                → what this deployment offers
     GET  /api/chat?models=1&provider=anthropic     → that provider's model list
     POST /api/chat                                → streamed chat completion

   Environment variables (set in Vercel → Settings → Environment Variables):
     ANTHROPIC_API_KEY / XAI_API_KEY / GROQ_API_KEY   at least one enables hosted mode
     CHITTIBABU_ACCESS_CODE    optional passphrase visitors must enter
     CHITTIBABU_MAX_TOKENS     optional output cap per reply (default 1024)
   ============================================================ */

export const config = { runtime: "edge" };

const DEFAULT_MAX_TOKENS = 1024;
const MAX_MESSAGES = 20;             // oldest turns are dropped
const MAX_TOTAL_CHARS = 12000;       // whole conversation, per request
const MAX_SYSTEM_CHARS = 8000;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX = 20;                 // requests per IP per window

/* ------------------------------------------------------------
   Providers. `openAi()` covers the OpenAI-compatible pair; Claude
   shapes its request differently.
   ------------------------------------------------------------ */
function openAi(endpoint, modelsUrl, label, envKey) {
  return {
    label,
    envKey,
    endpoint,
    modelsUrl,
    headers: (key) => ({ "content-type": "application/json", Authorization: "Bearer " + key }),
    body: ({ model, system, messages, maxTokens }) => ({
      model,
      max_tokens: maxTokens,
      messages: [{ role: "system", content: system }, ...messages],
      stream: true
    })
  };
}

const PROVIDERS = {
  anthropic: {
    label: "Claude",
    envKey: "ANTHROPIC_API_KEY",
    endpoint: "https://api.anthropic.com/v1/messages",
    modelsUrl: "https://api.anthropic.com/v1/models?limit=100",
    // No anthropic-dangerous-direct-browser-access here: that opt-in only
    // exists for calls originating in a browser. This is server-to-server.
    headers: (key) => ({
      "content-type": "application/json",
      "x-api-key": key,
      "anthropic-version": "2023-06-01"
    }),
    body: ({ model, system, messages, maxTokens }) => ({
      model, max_tokens: maxTokens, system, messages, stream: true
    })
  },
  xai: openAi(
    "https://api.x.ai/v1/chat/completions",
    "https://api.x.ai/v1/models",
    "Grok",
    "XAI_API_KEY"
  ),
  groq: openAi(
    "https://api.groq.com/openai/v1/chat/completions",
    "https://api.groq.com/openai/v1/models",
    "Groq",
    "GROQ_API_KEY"
  )
};

const maxTokensCap = () => {
  const n = parseInt(process.env.CHITTIBABU_MAX_TOKENS || "", 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 4096) : DEFAULT_MAX_TOKENS;
};

const configured = () =>
  Object.entries(PROVIDERS)
    .filter(([, p]) => Boolean(process.env[p.envKey]))
    .map(([id, p]) => ({ id, label: p.label }));

/* ------------------------------------------------------------
   Per-IP throttle. Module scope survives between requests on a warm
   instance but is NOT shared across instances, so this is a speed
   bump, not a wall. The real limits are the token cap, the access
   code, and spending limits set at the provider.
   ------------------------------------------------------------ */
const buckets = new Map();

function rateLimit(ip) {
  const now = Date.now();
  const hits = (buckets.get(ip) || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (hits.length >= RATE_MAX) {
    return RATE_WINDOW_MS - (now - hits[0]);
  }
  hits.push(now);
  buckets.set(ip, hits);
  if (buckets.size > 2000) {
    for (const [key, times] of buckets) {
      if (!times.some((t) => now - t < RATE_WINDOW_MS)) buckets.delete(key);
    }
  }
  return 0;
}

const clientIp = (request) =>
  (request.headers.get("x-forwarded-for") || "").split(",")[0].trim() ||
  request.headers.get("x-real-ip") ||
  "unknown";

/* ------------------------------------------------------------
   Helpers
   ------------------------------------------------------------ */
function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" }
  });
}

const clamp = (n, lo, hi) => Math.min(Math.max(n, lo), hi);

/** Rebuild a clean, alternating conversation. Anything malformed is dropped
 *  rather than forwarded — this endpoint is reachable by anyone. */
function sanitizeMessages(raw) {
  if (!Array.isArray(raw)) return null;
  const out = [];
  let chars = 0;

  for (const item of raw.slice(-MAX_MESSAGES)) {
    if (!item || typeof item !== "object") continue;
    const role = item.role === "assistant" ? "assistant"
      : item.role === "user" ? "user"
      : null;
    if (!role) continue;

    const content = typeof item.content === "string" ? item.content.slice(0, MAX_TOTAL_CHARS) : "";
    if (!content.trim()) continue;
    chars += content.length;
    if (chars > MAX_TOTAL_CHARS) break;

    const last = out[out.length - 1];
    if (last && last.role === role) last.content += "\n\n" + content;   // keep roles alternating
    else out.push({ role, content });
  }

  while (out.length && out[0].role !== "user") out.shift();
  while (out.length && out[out.length - 1].role !== "user") out.pop();
  return out.length ? out : null;
}

/** Pull the provider's own error text out, without echoing whatever else the
 *  body might contain. */
function upstreamError(label, status, raw) {
  let detail = "";
  try {
    const parsed = JSON.parse(raw);
    const err = parsed.error;
    detail = typeof err === "string" ? err : (err && err.message) || parsed.message || "";
  } catch {
    detail = String(raw || "").slice(0, 200);
  }
  if (/api key|unauthor|authentication/i.test(detail)) {
    return { error: `${label} rejected this deployment's API key. Check the environment variable in Vercel.`, kind: "upstream", status };
  }
  if (status === 404) {
    return { error: `${label} doesn't recognise that model (404). Pick another in Settings. ${detail}`.trim(), kind: "upstream", status };
  }
  if (status === 429) {
    return { error: `${label} rate-limited this deployment or it's out of credit (429). ${detail}`.trim(), kind: "upstream", status };
  }
  return { error: `${label} returned ${status}. ${detail}`.trim(), kind: "upstream", status };
}

/* ------------------------------------------------------------
   Model resolution. A hosted visitor has no key and may never
   load the model list (transient failure, provider outage), so
   the server picks a model when the client didn't name one.
   ------------------------------------------------------------ */
let modelCache = { key: null, at: 0, ids: [] };

async function newestModel(provider, key) {
  const now = Date.now();
  if (modelCache.key === provider.envKey && now - modelCache.at < 10 * 60 * 1000 && modelCache.ids.length) {
    return modelCache.ids[0];
  }
  const res = await fetch(provider.modelsUrl, { headers: provider.headers(key) });
  if (!res.ok) return "";
  const data = await res.json();
  const ids = (data.data || data.models || [])
    .map((m) => ({ id: m.id, created: typeof m.created === "number" ? String(m.created) : (m.created_at || "") }))
    .sort((a, b) => String(b.created).localeCompare(String(a.created)))
    .map((m) => m.id);
  if (!ids.length) return "";
  modelCache = { key: provider.envKey, at: now, ids };
  return ids[0];
}

/* ------------------------------------------------------------
   GET — capability probe and model list
   ------------------------------------------------------------ */
async function handleGet(url) {
  if (url.searchParams.get("models")) {
    const id = url.searchParams.get("provider");
    const provider = PROVIDERS[id];
    const key = provider && process.env[provider.envKey];
    if (!key) {
      return json({ error: "That provider isn't configured on this deployment.", kind: "bad_request" }, 404);
    }

    let res;
    try {
      res = await fetch(provider.modelsUrl, { headers: provider.headers(key) });
    } catch (err) {
      return json({ error: `Couldn't reach ${provider.label}: ${err.message}`, kind: "upstream" }, 502);
    }
    if (!res.ok) {
      return json(upstreamError(provider.label, res.status, await res.text()), 502);
    }

    const data = await res.json();
    const models = (data.data || data.models || [])
      .map((m) => ({
        id: m.id,
        label: m.display_name || m.name || m.id,
        created: typeof m.created === "number" ? String(m.created) : (m.created_at || "")
      }))
      .sort((a, b) => String(b.created).localeCompare(String(a.created)));

    return json({ models });
  }

  return json({
    ok: true,
    providers: configured(),
    // Optional pin, so a public deployment can force a cheaper model.
    model: process.env.CHITTIBABU_MODEL || "",
    requiresCode: Boolean(process.env.CHITTIBABU_ACCESS_CODE),
    maxTokens: maxTokensCap(),
    rateLimit: { windowSeconds: RATE_WINDOW_MS / 1000, requests: RATE_MAX }
  });
}

/* ------------------------------------------------------------
   POST — streamed chat completion
   ------------------------------------------------------------ */
async function handlePost(request) {
  const wait = rateLimit(clientIp(request));
  if (wait > 0) {
    return json({
      error: `Too many requests from this address — try again in ${Math.ceil(wait / 1000)} seconds.`,
      kind: "rate_limited"
    }, 429);
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return json({ error: "Malformed request body.", kind: "bad_request" }, 400);
  }

  const provider = PROVIDERS[payload && payload.provider];
  if (!provider) {
    return json({ error: "Unknown provider.", kind: "bad_request" }, 400);
  }

  const key = process.env[provider.envKey];
  if (!key) {
    return json({
      error: `${provider.label} isn't configured on this deployment. Add ${provider.envKey} in Vercel, or use your own key in Settings.`,
      kind: "bad_request"
    }, 409);
  }

  const requiredCode = process.env.CHITTIBABU_ACCESS_CODE;
  if (requiredCode) {
    const supplied = request.headers.get("x-chittibabu-code") || payload.code || "";
    if (supplied !== requiredCode) {
      return json({ error: "This assistant needs an access code.", kind: "code_required" }, 401);
    }
  }

  const messages = sanitizeMessages(payload.messages);
  if (!messages) {
    return json({ error: "No usable messages were sent.", kind: "bad_request" }, 400);
  }

  let model = String(payload.model || process.env.CHITTIBABU_MODEL || "").trim();
  if (!model) {
    try {
      model = await newestModel(provider, key);
    } catch {
      model = "";
    }
    if (!model) {
      return json({
        error: `Couldn't work out which ${provider.label} model to use. Pick one in Settings, or set CHITTIBABU_MODEL in Vercel.`,
        kind: "upstream"
      }, 502);
    }
  }

  const maxTokens = clamp(Number(payload.maxTokens) || DEFAULT_MAX_TOKENS, 1, maxTokensCap());
  const system = String(payload.system || "").slice(0, MAX_SYSTEM_CHARS);

  let upstream;
  try {
    upstream = await fetch(provider.endpoint, {
      method: "POST",
      headers: provider.headers(key),
      body: JSON.stringify(provider.body({ model, system, messages, maxTokens }))
    });
  } catch (err) {
    return json({ error: `Couldn't reach ${provider.label}: ${err.message}`, kind: "upstream" }, 502);
  }

  if (!upstream.ok) {
    const body = upstreamError(provider.label, upstream.status, await upstream.text());
    return json(body, upstream.status === 429 ? 429 : 502);
  }

  // Hand the provider's stream straight to the browser.
  return new Response(upstream.body, {
    status: 200,
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "x-accel-buffering": "no"
    }
  });
}

export default async function handler(request) {
  if (request.method === "GET") return handleGet(new URL(request.url));
  if (request.method === "POST") return handlePost(request);
  return json({ error: "Method not allowed.", kind: "bad_request" }, 405);
}
