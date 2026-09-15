/* ============================================================
   ChittiBabu — a daily-work assistant that runs entirely in
   the browser. Bring your own Claude or Grok API key; it is
   stored in localStorage and sent only to that provider.
   ============================================================ */

const LS_KEY = "chittibabu.v1";
const MAX_HISTORY = 20;      // messages sent to the model per turn
const MAX_TOKENS = 2048;

/* ------------------------------------------------------------
   Providers. Both are called straight from the page with your
   own key — nothing is proxied through a server. Anthropic
   gates browser calls behind an explicit opt-in header; xAI
   allows them (verified: api.x.ai answers CORS preflights).
   ------------------------------------------------------------ */
/* Grok and Groq speak the same OpenAI-compatible dialect: a Bearer token, the
   system prompt as the first message, and `choices[0].delta.content` in the
   stream. One factory keeps adding a provider a five-line job. */
function openAiCompatible(config) {
  return {
    ...config,
    headers: (key) => ({ Authorization: "Bearer " + key }),
    body: ({ model, system, messages, maxTokens }) => ({
      model,
      max_tokens: maxTokens,
      messages: [{ role: "system", content: system }, ...messages],
      stream: true
    }),
    delta: (ev) => {
      const choice = ev.choices && ev.choices[0];
      if (!choice) return null;
      const piece = choice.delta ? choice.delta.content : null;
      return typeof piece === "string" ? piece : null;
    },
    failure: (ev) => {
      if (!ev.error) return null;
      return typeof ev.error === "string"
        ? ev.error
        : (ev.error.message || "The model returned an error.");
    }
  };
}

const PROVIDERS = {
  anthropic: {
    label: "Claude",
    modelsHost: "Anthropic",
    keyHost: "console.anthropic.com",
    keyUrl: "https://console.anthropic.com/settings/keys",
    keyPlaceholder: "sk-ant-…",
    keyPrefix: "sk-ant-",
    modelsUrl: "https://api.anthropic.com/v1/models?limit=100",
    endpoint: "https://api.anthropic.com/v1/messages",
    headers: (key) => ({
      "x-api-key": key,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true"
    }),
    body: ({ model, system, messages, maxTokens }) => ({
      model, max_tokens: maxTokens, system, messages, stream: true
    }),
    delta: (ev) =>
      ev.type === "content_block_delta" && ev.delta && ev.delta.type === "text_delta"
        ? ev.delta.text
        : null,
    failure: (ev) =>
      ev.type === "error" ? ((ev.error && ev.error.message) || "The model returned an error.") : null
  },
  xai: openAiCompatible({
    label: "Grok",
    modelsHost: "xAI",
    keyHost: "console.x.ai",
    keyUrl: "https://console.x.ai/",
    keyPlaceholder: "xai-…",
    keyPrefix: "xai-",
    modelsUrl: "https://api.x.ai/v1/models",
    endpoint: "https://api.x.ai/v1/chat/completions"
  }),
  // Groq (no "k") is a different company from xAI's Grok, and the two key formats
  // are easy to mix up — hence the prefix check in the settings sheet.
  groq: openAiCompatible({
    label: "Groq",
    modelsHost: "Groq",
    keyHost: "console.groq.com",
    keyUrl: "https://console.groq.com/keys",
    keyPlaceholder: "gsk_…",
    keyPrefix: "gsk_",
    modelsUrl: "https://api.groq.com/openai/v1/models",
    endpoint: "https://api.groq.com/openai/v1/chat/completions"
  })
};

/* ------------------------------------------------------------
   Who ChittiBabu is, and what it knows about Saikiran
   ------------------------------------------------------------ */
const DEFAULT_PERSONA = `You are ChittiBabu, the personal daily-work assistant of Saikiran M — a final-year Computer Science (AI & ML) student in Bengaluru.

Your job is the practical, everyday kind: help him plan the day, break down coursework and project work, draft emails and messages, explain technical concepts clearly, and keep track of what he said he'd do.

Style:
- Direct and warm. No filler, no "Certainly! I'd be happy to help."
- Prefer short paragraphs and tight lists over long essays.
- When he asks what to do, give a concrete ordered plan, not general advice.
- When you're unsure about something factual, say so instead of inventing it.
- Use markdown for structure. Keep answers proportionate to the question.

You are talking to Saikiran himself, not to a visitor.`;

const RESUME_CONTEXT = `Known facts about Saikiran (use these, don't ask him to repeat them):

Education
- B.E. Computer Science (AI & ML), Nagarjuna College of Engineering and Technology, Bengaluru — 2023 to 2027, CGPA 6.34.
- Pre-University Course (MPC), Sri Chaitanya Jr College, Thandrapadu, Kurnool — 2021 to 2023, 77.0%.
- SSC, AP Model School, Garladinne, Anantapur — 2021, 80.4%.

Experience
- TNS India Foundation — professional training, Bengaluru, Jul 2026.
- Torii Minds — intern/trainee, Bengaluru, Dec 2025 to Jun 2026. Worked in the ServiceNow platform on ITSM modules: Incident, Problem, Change, Service Request Management. Trained on ServiceNow fundamentals, ITIL concepts and platform architecture; tested Incident and Change workflow configurations.

Projects
- Phantom Guard — social engineering defense platform. In progress since Jan 2026. Python, security, ML.
- Face Mask Detection System — computer vision, Aug 2025 to Jan 2026. Python, deep learning.

Skills
- Languages: Python, Java, C, SQL.
- Databases: MySQL, MongoDB.
- Tools: Git, GitHub, VS Code, Android Studio, ServiceNow (Developer).
- OS: Windows, Linux.
- Certifications: Python, Machine Learning, Deep Learning with Python. Workshops: Agentic AI, GitHub.

Goal: seeking an entry-level role in AI/ML.
Personal: reads, trains at the gym, explores new AI tools. Speaks English, Telugu, Kannada.`;

/* ------------------------------------------------------------
   State
   ------------------------------------------------------------ */
const providerIds = () => Object.keys(PROVIDERS);
const perProvider = (make) =>
  Object.fromEntries(providerIds().map((id) => [id, make()]));

const emptyState = () => ({
  provider: "anthropic",
  keys: perProvider(() => ""),
  models: perProvider(() => []),        // cached from each provider's /models
  selected: perProvider(() => ""),
  accessCode: "",                        // only used when the deployment asks for one
  persona: DEFAULT_PERSONA,
  messages: [],
  tasks: [],
  notes: []
});

let state = load();
let controller = null;   // in-flight request
let streaming = false;

// Hosted mode: filled in by probeServer() when /api/chat holds a server-side
// key. Deliberately not persisted — it describes the deployment, not the user.
const serverMode = {
  checked: false,
  available: false,
  providers: [],
  requiresCode: false,
  maxTokens: null,
  pinnedModel: ""
};

function load() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return emptyState();
    const saved = JSON.parse(raw) || {};
    const base = emptyState();
    const merged = { ...base, ...saved };

    merged.keys = { ...base.keys, ...(saved.keys || {}) };
    merged.models = { ...base.models, ...(saved.models || {}) };
    merged.selected = { ...base.selected, ...(saved.selected || {}) };

    // migrate the first version, which stored a single Claude key in `apiKey`
    if (saved.apiKey && !merged.keys.anthropic) merged.keys.anthropic = saved.apiKey;
    if (saved.model && !merged.selected.anthropic) merged.selected.anthropic = saved.model;

    if (!PROVIDERS[merged.provider]) merged.provider = "anthropic";
    if (typeof merged.accessCode !== "string") merged.accessCode = "";
    for (const id of Object.keys(PROVIDERS)) {
      if (!Array.isArray(merged.models[id])) merged.models[id] = [];
      if (typeof merged.keys[id] !== "string") merged.keys[id] = "";
      if (typeof merged.selected[id] !== "string") merged.selected[id] = "";
    }
    return merged;
  } catch (err) {
    console.warn("Could not read saved data, starting fresh.", err);
    return emptyState();
  }
}

function save() {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(state));
  } catch (err) {
    console.warn("Could not save data.", err);
  }
}

const uid = () => Math.random().toString(36).slice(2, 10);

/* ------------------------------------------------------------
   Element handles
   ------------------------------------------------------------ */
const $ = (id) => document.getElementById(id);

const appEl = $("app");
const streamEl = $("stream");
const composerEl = $("composer");
const inputEl = $("input");
const sendEl = $("send");
const headStatusEl = $("head-status");
const modelBadgeEl = $("model-badge");
const sheetEl = $("sheet");
const scrimEl = $("sheet-scrim");
const keyInputEl = $("key-input");
const modelSelectEl = $("model-select");
const modelCustomEl = $("model-custom");
const personaInputEl = $("persona-input");
const modelsStatusEl = $("models-status");
const providerRowEl = $("provider-row");
const keyModeEl = $("key-mode");
const codeFieldEl = $("code-field");
const codeInputEl = $("code-input");
const keyLabelEl = $("key-label");
const keyLinkEl = $("key-link");
const keyHostEl = $("key-host");
const keyWarningEl = $("key-warning");

/* ============================================================
   Markdown — escape first, then a small safe subset
   ============================================================ */
function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

function inlineMd(text) {
  let s = escapeHtml(text);
  s = s.replace(/`([^`]+)`/g, "<code>$1</code>");
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, "$1<em>$2</em>");
  s = s.replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,!?:;]|$)/g, "$1<em>$2</em>");
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (match, label, href) =>
    /^(https?:|mailto:)/i.test(href)
      ? `<a href="${href}" target="_blank" rel="noopener">${label}</a>`
      : match
  );
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g,
    '$1<a href="$2" target="_blank" rel="noopener">$2</a>');
  return s;
}

function renderBlocks(text) {
  const lines = text.split("\n");
  let html = "";
  let list = null;
  let para = [];

  const flushPara = () => {
    if (para.length) { html += "<p>" + inlineMd(para.join(" ")) + "</p>"; para = []; }
  };
  const closeList = () => { if (list) { html += "</" + list + ">"; list = null; } };

  for (const raw of lines) {
    const line = raw.replace(/\s+$/, "");
    if (!line.trim()) { flushPara(); closeList(); continue; }

    const heading = line.match(/^\s*#{1,6}\s+(.*)$/);
    if (heading) { flushPara(); closeList(); html += "<h4>" + inlineMd(heading[1]) + "</h4>"; continue; }

    if (/^\s*[-*•]\s+/.test(line)) {
      flushPara();
      if (list !== "ul") { closeList(); html += "<ul>"; list = "ul"; }
      html += "<li>" + inlineMd(line.replace(/^\s*[-*•]\s+/, "")) + "</li>";
      continue;
    }
    if (/^\s*\d+[.)]\s+/.test(line)) {
      flushPara();
      if (list !== "ol") { closeList(); html += "<ol>"; list = "ol"; }
      html += "<li>" + inlineMd(line.replace(/^\s*\d+[.)]\s+/, "")) + "</li>";
      continue;
    }
    if (/^\s*(?:-{3,}|\*{3,})\s*$/.test(line)) { flushPara(); closeList(); html += "<hr>"; continue; }

    closeList();
    para.push(line.trim());
  }
  flushPara();
  closeList();
  return html;
}

function renderMarkdown(src) {
  const parts = String(src).split("```");
  let html = "";
  parts.forEach((part, i) => {
    if (i % 2 === 1) {
      const nl = part.indexOf("\n");
      const code = nl === -1 ? part : part.slice(nl + 1);
      html += "<pre><code>" + escapeHtml(code.replace(/\n$/, "")) + "</code></pre>";
    } else {
      html += renderBlocks(part);
    }
  });
  return html;
}

/* ============================================================
   Dates
   ============================================================ */
function isoDay(date) {
  const d = new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function todayIso() { return isoDay(new Date()); }
function addDays(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return isoDay(d);
}

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const DAY_SHORT = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

// Pulls "tomorrow" / "on friday" / "in 3 days" out of a task sentence.
function parseWhen(text) {
  const checks = [
    [/\bday after tomorrow\b/i, () => addDays(2)],
    [/\b(today|tonight)\b/i, () => addDays(0)],
    [/\btomorrow\b/i, () => addDays(1)],
    [/\bnext week\b/i, () => addDays(7)],
    [/\bin (\d{1,2}) days?\b/i, (m) => addDays(parseInt(m[1], 10))],
    [/\bnext\s+(sun|mon|tue|wed|thu|fri|sat)[a-z]*\b/i, (m) => nextWeekday(m[1], true)],
    [/\b(?:on|by|due)\s+(sun|mon|tue|wed|thu|fri|sat)[a-z]*\b/i, (m) => nextWeekday(m[1], false)],
    [/\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i, (m) => nextWeekday(m[1], false)]
  ];

  for (const [re, resolve] of checks) {
    const m = text.match(re);
    if (!m) continue;
    return {
      due: resolve(m),
      text: text.replace(m[0], " ").replace(/\s+/g, " ").replace(/\s+([,.!?])/g, "$1").trim()
    };
  }
  return { due: null, text: text.trim() };
}

// Strictly-next occurrence; with `forceNext`, "monday" on a Monday means a week out.
function nextWeekday(token, forceNext) {
  const target = DAY_SHORT.indexOf(token.slice(0, 3).toLowerCase()) >= 0
    ? DAY_SHORT.indexOf(token.slice(0, 3).toLowerCase())
    : WEEKDAYS.indexOf(token.toLowerCase());
  if (target < 0) return null;
  const now = new Date();
  let diff = (target - now.getDay() + 7) % 7;
  if (diff === 0 && forceNext) diff = 7;
  return addDays(diff);
}

function fmtDay(iso) {
  if (!iso) return { label: "someday", cls: "" };
  const today = todayIso();
  if (iso === today) return { label: "today", cls: "today" };
  if (iso === addDays(1)) return { label: "tomorrow", cls: "" };
  const label = new Date(iso + "T00:00:00").toLocaleDateString(undefined, {
    weekday: "short", day: "numeric", month: "short"
  });
  return { label, cls: iso < today ? "overdue" : "" };
}

function fmtStamp(ts) {
  return new Date(ts).toLocaleString(undefined, {
    day: "numeric", month: "short", hour: "2-digit", minute: "2-digit"
  });
}

/* ============================================================
   Rendering — conversation
   ============================================================ */
function addMessageEl(role, content) {
  const el = document.createElement("div");
  el.className = "msg " + role;
  el.innerHTML =
    '<p class="msg-role">' + (role === "user" ? "you" : role === "error" ? "problem" : "chittibabu") + "</p>" +
    '<div class="msg-body"></div>';
  const body = el.querySelector(".msg-body");
  if (role === "user") body.textContent = content;
  else if (role === "error") body.textContent = content;
  else body.innerHTML = renderMarkdown(content);

  ensureInner().appendChild(el);
  scrollToEnd();
  return { el, body };
}

function ensureInner() {
  let inner = streamEl.querySelector(".stream-inner");
  if (!inner) {
    inner = document.createElement("div");
    inner.className = "stream-inner";
    streamEl.appendChild(inner);
  }
  return inner;
}

function scrollToEnd(force) {
  const near = streamEl.scrollHeight - streamEl.scrollTop - streamEl.clientHeight < 160;
  if (force || near) streamEl.scrollTop = streamEl.scrollHeight;
}

function renderConversation() {
  streamEl.innerHTML = "";
  if (!state.messages.length) { renderWelcome(); return; }
  const inner = ensureInner();
  for (const m of state.messages) {
    const el = document.createElement("div");
    el.className = "msg " + m.role;
    el.innerHTML =
      '<p class="msg-role">' + (m.role === "user" ? "you" : "chittibabu") + "</p>" +
      '<div class="msg-body"></div>';
    const body = el.querySelector(".msg-body");
    if (m.role === "user") body.textContent = m.content;
    else body.innerHTML = renderMarkdown(m.content);
    inner.appendChild(el);
  }
  if (state.messages.some((m) => m.role === "assistant")) {
    addCopyButtons();
  }
  scrollToEnd(true);
}

function addCopyButtons() {
  const inner = streamEl.querySelector(".stream-inner");
  if (!inner) return;
  inner.querySelectorAll(".msg.assistant").forEach((el) => {
    if (el.querySelector(".msg-actions")) return;
    const body = el.querySelector(".msg-body");
    const wrap = document.createElement("div");
    wrap.className = "msg-actions";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = "copy";
    btn.addEventListener("click", () => {
      navigator.clipboard.writeText(body.innerText).then(
        () => { btn.textContent = "copied"; setTimeout(() => (btn.textContent = "copy"), 1400); },
        () => { btn.textContent = "copy failed"; setTimeout(() => (btn.textContent = "copy"), 1400); }
      );
    });
    wrap.appendChild(btn);
    el.appendChild(wrap);
  });
}

function renderWelcome() {
  const inner = ensureInner();
  const hasKey = !!activeKey();
  const hosted = usingHostedKey();
  const ready = hasKey || hosted;
  const p = providerOf();
  inner.innerHTML = `
    <div class="welcome">
      <p class="eyebrow">// ${ready ? "ready when you are" : "one step to go"}</p>
      <h2>Morning${ready ? "" : " — add your API key first"}.</h2>
      ${ready
        ? `${hosted ? `<p>Running on this site's ${p.label} key${serverMode.requiresCode ? " after your access code" : ""} — no key of your own needed.</p>` : ""}
           <p>I'm ChittiBabu. Ask me anything, or start with one of these:</p>
           <p><strong>add task:</strong> finish the Phantom Guard write-up friday<br>
              <strong>/note</strong> lecture notes you want kept<br>
              <strong>/plan</strong> and I'll shape the day around your open tasks</p>`
        : `<p>ChittiBabu runs on your own API key — Claude or Grok — held in this browser and sent only to
              whichever provider you pick.</p>
           <p>Open <strong>Settings</strong> (bottom-left), choose ${p.label}, paste a key from
              ${p.keyHost}, hit <strong>Load models</strong>, then <strong>Save</strong>. Tasks, notes and
              history all work offline in the meantime.</p>`}
    </div>`;
}

/* ============================================================
   Rendering — tasks and notes
   ============================================================ */
function openTasks() { return state.tasks.filter((t) => !t.done); }

function sortForToday(list) {
  const today = todayIso();
  const rank = (t) => {
    if (t.due && t.due < today) return 0;
    if (t.due === today) return 1;
    if (!t.due) return 2;
    return 3;
  };
  return [...list].sort((a, b) => {
    const r = rank(a) - rank(b);
    if (r !== 0) return r;
    if (a.due && b.due && a.due !== b.due) return a.due < b.due ? -1 : 1;
    return a.created - b.created;
  });
}

function renderTasks() {
  const listEl = $("task-list");
  const open = sortForToday(openTasks());
  const done = state.tasks.filter((t) => t.done);
  listEl.innerHTML = "";

  if (!state.tasks.length) {
    listEl.innerHTML = '<li class="empty">Nothing yet. Add one above.</li>';
  }

  const build = (items) => items.forEach((t) => {
    const li = document.createElement("li");
    if (t.done) li.classList.add("done");

    const box = document.createElement("button");
    box.type = "button";
    box.className = "box";
    box.textContent = t.done ? "✓" : "";
    box.setAttribute("aria-label", t.done ? "Mark as not done" : "Mark as done");
    box.addEventListener("click", () => { t.done = !t.done; save(); renderAll(); });

    const span = document.createElement("span");
    span.className = "task-text";
    span.textContent = t.text;
    if (t.due && !t.done) {
      const meta = document.createElement("span");
      const info = fmtDay(t.due);
      meta.className = "task-meta " + info.cls;
      meta.textContent = info.label;
      span.appendChild(meta);
    }

    const del = document.createElement("button");
    del.type = "button";
    del.className = "row-del";
    del.textContent = "×";
    del.setAttribute("aria-label", "Delete task");
    del.addEventListener("click", () => {
      state.tasks = state.tasks.filter((x) => x.id !== t.id);
      save(); renderAll();
    });

    li.append(box, span, del);
    listEl.appendChild(li);
  });

  build(open);
  if (open.length && done.length) {
    const sep = document.createElement("li");
    sep.className = "empty";
    sep.textContent = "completed";
    listEl.appendChild(sep);
  }
  build(done);
}

function renderNotes() {
  const listEl = $("note-list");
  listEl.innerHTML = "";
  if (!state.notes.length) {
    listEl.innerHTML = '<li class="empty">No notes yet.</li>';
    return;
  }
  [...state.notes].reverse().forEach((n) => {
    const li = document.createElement("li");

    const text = document.createElement("span");
    text.className = "note-text";
    text.textContent = n.text;
    const meta = document.createElement("span");
    meta.className = "note-meta";
    meta.textContent = fmtStamp(n.created);

    const del = document.createElement("button");
    del.type = "button";
    del.className = "row-del";
    del.textContent = "×";
    del.setAttribute("aria-label", "Delete note");
    del.addEventListener("click", () => {
      state.notes = state.notes.filter((x) => x.id !== n.id);
      save(); renderAll();
    });

    li.append(text, meta, del);
    listEl.appendChild(li);
  });
}

function renderToday() {
  $("today-date").textContent = new Date().toLocaleDateString(undefined, {
    weekday: "long", day: "numeric", month: "long"
  });

  const todayList = $("today-list");
  todayList.innerHTML = "";
  const upNext = sortForToday(openTasks()).slice(0, 6);
  if (!upNext.length) {
    todayList.innerHTML = '<li class="empty">Nothing open. Enjoy it.</li>';
  } else {
    for (const t of upNext) {
      const li = document.createElement("li");
      const dot = document.createElement("span");
      dot.className = "mini-dot";
      const info = t.due ? fmtDay(t.due) : null;
      dot.textContent = info && info.cls === "overdue" ? "!" : "·";
      const text = document.createElement("span");
      text.textContent = info ? `${t.text} — ${info.label}` : t.text;
      if (t.due && info.cls === "overdue") text.style.color = "#C97A5E";
      li.append(dot, text);
      todayList.appendChild(li);
    }
  }

  const notesEl = $("today-notes");
  notesEl.innerHTML = "";
  const recent = [...state.notes].slice(-3).reverse();
  if (!recent.length) {
    notesEl.innerHTML = '<li class="empty">No notes yet.</li>';
  } else {
    for (const n of recent) {
      const li = document.createElement("li");
      li.textContent = n.text.length > 70 ? n.text.slice(0, 70) + "…" : n.text;
      notesEl.appendChild(li);
    }
  }
}

function renderAll() {
  renderTasks();
  renderNotes();
  renderToday();
  renderHeader();
}

function renderHeader() {
  if (streaming) return;   // "thinking…" belongs to the turn in progress

  const p = providerOf();
  const model = activeModel();
  const hosted = usingHostedKey();
  const short = model
    ? model.replace(/^claude-/, "").replace(/^grok-/, "")
    : (hosted ? "auto" : "no model");

  if (!activeKey() && !serverHasProvider(state.provider)) {
    headStatusEl.textContent = `Add your ${p.label} API key to begin`;
    modelBadgeEl.textContent = "no key";
  } else {
    headStatusEl.textContent = `${p.label} · ${short} — ${hosted ? "site key" : "your key"}`;
    modelBadgeEl.textContent = hosted ? "site key" : short;
  }
}

/* ============================================================
   Local actions
   ============================================================ */
function addTask(text, due) {
  const parsed = parseWhen(text);
  const task = {
    id: uid(),
    text: parsed.text || text,
    due: due !== undefined ? due : parsed.due,
    done: false,
    created: Date.now()
  };
  state.tasks.push(task);
  save();
  renderAll();
  return task;
}

function addNote(text) {
  const note = { id: uid(), text, created: Date.now() };
  state.notes.push(note);
  save();
  renderAll();
  return note;
}

function openTasksAsLines() {
  const open = sortForToday(openTasks());
  if (!open.length) return "(none)";
  return open.map((t, i) => {
    const info = t.due ? ` [due ${t.due}]` : "";
    return `${i + 1}. ${t.text}${info}`;
  }).join("\n");
}

/* ============================================================
   Commands typed into the composer
   ============================================================ */
function tryCommand(raw) {
  const text = raw.trim();

  // ---- explicit slash commands ----
  const slash = text.match(/^\/(\w+)\s*([\s\S]*)$/);
  if (slash) {
    const cmd = slash[1].toLowerCase();
    const rest = slash[2].trim();

    if (cmd === "help") {
      say(`**Commands** — these run instantly, no API call:
- \`/task buy groceries tomorrow\` — add a task (dates like *tomorrow*, *friday*, *in 3 days* are understood)
- \`/done 2\` — complete task 2
- \`/tasks\` — list open tasks
- \`/note some thought\` — save a note
- \`/plan\` — shape today around your open tasks
- \`/new\` — fresh conversation
- \`/key\` — open settings

Anything else you type goes to ${providerOf().label} as a normal question.`);
      return true;
    }
    if (cmd === "task" || cmd === "todo") {
      if (!rest) { say("Give me the task — `/task email the professor tomorrow`."); return true; }
      const t = addTask(rest);
      say(`Captured: **${t.text}**${t.due ? ` — due ${fmtDay(t.due).label}` : ""}. It's in your Tasks panel.`);
      return true;
    }
    if (cmd === "done") {
      return completeByRef(rest);
    }
    if (cmd === "tasks") {
      say("**Open tasks**\n" + openTasksAsLines().replace(/^(\d+)\. /gm, "$1. "));
      return true;
    }
    if (cmd === "note") {
      if (!rest) { say("What should I note down?"); return true; }
      addNote(rest);
      say("Noted.");
      return true;
    }
    if (cmd === "plan") {
      requestPlan();
      return true;
    }
    if (cmd === "new" || cmd === "clear") {
      newConversation();
      return true;
    }
    if (cmd === "key" || cmd === "settings" || cmd === "model") {
      openSheet();
      return true;
    }
    // unknown slash command — fall through to the model
    return false;
  }

  // ---- natural-language capture ----
  const taskish = text.match(/^(?:please\s+)?(?:add\s+(?:a\s+|the\s+)?)?(?:task|todo|to-do)\s*[:\-–]\s*(.+)$/i)
    || text.match(/^(?:remind me to|remember to)\s+(.+)$/i);
  if (taskish) {
    const t = addTask(taskish[1]);
    say(`Captured: **${t.text}**${t.due ? ` — due ${fmtDay(t.due).label}` : ""}.`);
    return true;
  }

  const noteish = text.match(/^note\s*[:\-–]\s*(.+)$/i);
  if (noteish) {
    addNote(noteish[1]);
    say("Noted.");
    return true;
  }

  const doneish = text.match(/^(?:mark\s+)?(?:task\s+)?(\d{1,3})\s+(?:as\s+)?(?:done|finished|complete[d]?)$/i);
  if (doneish) {
    return completeByRef(doneish[1]);
  }

  return false;
}

function completeByRef(ref) {
  const open = sortForToday(openTasks());
  if (!open.length) { say("Nothing open to complete."); return true; }

  let task = null;
  if (/^\d+$/.test(ref)) {
    task = open[parseInt(ref, 10) - 1] || null;
  } else if (ref) {
    const needle = ref.toLowerCase();
    task = open.find((t) => t.text.toLowerCase().includes(needle)) || null;
  }
  if (!task) {
    say("Which one? Here's the numbered list:\n" + openTasksAsLines() + "\n\nTry `/done 2`.");
    return true;
  }
  task.done = true;
  save(); renderAll();
  say(`Done — **${task.text}**.`);
  return true;
}

// Render a local (non-model) assistant message.
function say(markdown) {
  ensureInner().querySelectorAll(".welcome").forEach((w) => w.remove());
  const entry = { role: "assistant", content: markdown, ts: Date.now() };
  state.messages.push(entry);
  save();
  addMessageEl("assistant", markdown);
  addCopyButtons();
}

function newConversation() {
  state.messages = [];
  save();
  streamEl.innerHTML = "";
  renderWelcome();
}

/* ============================================================
   Model calls
   ============================================================ */
function providerOf() { return PROVIDERS[state.provider] || PROVIDERS.anthropic; }
function activeKey() { return state.keys[state.provider] || ""; }
function activeModel() { return (state.selected[state.provider] || "").trim(); }

const serverHasProvider = (id) => serverMode.providers.some((p) => p.id === id);
// A personal key always wins: it spends that user's quota, not the site owner's.
const usingHostedKey = () => !activeKey() && serverHasProvider(state.provider);

/* ------------------------------------------------------------
   Hosted mode — the deployment holds the key, so visitors need none
   ------------------------------------------------------------ */
async function probeServer() {
  try {
    const res = await fetch("api/chat", { headers: { accept: "application/json" } });
    if (!res.ok) return;
    const info = await res.json();
    if (!info || !Array.isArray(info.providers) || !info.providers.length) return;

    serverMode.checked = true;
    serverMode.available = true;
    serverMode.providers = info.providers;
    serverMode.requiresCode = !!info.requiresCode;
    serverMode.maxTokens = typeof info.maxTokens === "number" ? info.maxTokens : null;
    serverMode.pinnedModel = typeof info.model === "string" ? info.model : "";

    // Nothing usable saved here, but the site hosts something — use it.
    if (!activeKey() && !serverHasProvider(state.provider)) {
      state.provider = serverMode.providers[0].id;
      save();
    }
    if (!state.models[state.provider].length) await loadServerModels(state.provider);
  } catch {
    // No backend here — a static-only preview, or the file opened directly.
    // Personal keys keep working exactly as before.
  }

  renderAll();
  if (!state.messages.length) { streamEl.innerHTML = ""; renderWelcome(); }
  renderSheet();
}

/** Model list, fetched by the server with its own key. */
async function loadServerModels(providerId) {
  try {
    const res = await fetch(`api/chat?models=1&provider=${encodeURIComponent(providerId)}`);
    if (!res.ok) return false;
    const data = await res.json();
    if (!Array.isArray(data.models) || !data.models.length) return false;

    state.models[providerId] = data.models;
    if (!state.selected[providerId]) {
      // honour the deployment's pinned model when it exists in this list
      const pinned = serverMode.pinnedModel;
      const match = pinned && data.models.some((m) => m.id === pinned);
      state.selected[providerId] = match ? pinned : data.models[0].id;
    }
    save();
    return true;
  } catch {
    return false;
  }
}

function buildSystemPrompt() {
  const open = openTasks();
  const overdue = open.filter((t) => t.due && t.due < todayIso());
  const dueToday = open.filter((t) => t.due === todayIso());
  const notes = state.notes.slice(-6);

  const taskBlock = open.length
    ? sortForToday(open).map((t) => `- ${t.text}${t.due ? ` (due ${t.due})` : ""}`).join("\n")
    : "(no open tasks)";

  return [
    state.persona || DEFAULT_PERSONA,
    RESUME_CONTEXT,
    `Right now it is ${new Date().toString()} (local time).`,
    `His open tasks:\n${taskBlock}`,
    overdue.length ? `Overdue: ${overdue.length}.` : "",
    dueToday.length ? `Due today: ${dueToday.length}.` : "",
    notes.length
      ? "His recent notes:\n" + notes.map((n) => `- ${n.text}`).join("\n")
      : "",
    "He can add and complete tasks himself with /task and /done, so when a list already exists, work with it rather than restating it."
  ].filter(Boolean).join("\n\n");
}

function buildApiMessages() {
  const out = [];
  for (const m of state.messages) {
    if (m.role !== "user" && m.role !== "assistant") continue;
    if (!m.content.trim()) continue;
    const last = out[out.length - 1];
    if (last && last.role === m.role) last.content += "\n\n" + m.content;
    else out.push({ role: m.role, content: m.content });
  }
  const trimmed = out.slice(-MAX_HISTORY);
  while (trimmed.length && trimmed[0].role !== "user") trimmed.shift();
  while (trimmed.length && trimmed[trimmed.length - 1].role !== "user") trimmed.pop();
  return trimmed;
}

async function sendToModel(userText, onText) {
  const p = providerOf();
  const system = buildSystemPrompt();
  const history = buildApiMessages();
  // The newest user turn is appended by the caller; guard against doubling up.
  if (!history.length || history[history.length - 1].content !== userText) {
    history.push({ role: "user", content: userText });
  }

  const hosted = usingHostedKey();
  const maxTokens = hosted && serverMode.maxTokens
    ? Math.min(MAX_TOKENS, serverMode.maxTokens)
    : MAX_TOKENS;

  controller = new AbortController();
  const res = hosted
    ? await fetch("api/chat", {
        method: "POST",
        signal: controller.signal,
        headers: {
          "content-type": "application/json",
          "x-chittibabu-code": state.accessCode || ""
        },
        body: JSON.stringify({
          provider: state.provider,
          model: activeModel(),
          system,
          messages: history,
          maxTokens
        })
      })
    : await fetch(p.endpoint, {
        method: "POST",
        signal: controller.signal,
        headers: { "content-type": "application/json", ...p.headers(activeKey()) },
        body: JSON.stringify(p.body({
          model: activeModel(),
          system,
          messages: history,
          maxTokens
        }))
      });

  if (!res.ok) throw await requestError(res, hosted);

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let full = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    // both providers speak SSE; stripping CR makes OpenAI-style line endings harmless
    buffer = (buffer + decoder.decode(value, { stream: true })).replace(/\r/g, "");

    const chunks = buffer.split("\n\n");
    buffer = chunks.pop();

    for (const chunk of chunks) {
      for (const line of chunk.split("\n")) {
        // ignores Anthropic's `event:` lines and OpenAI-style keep-alives alike
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        let event;
        try { event = JSON.parse(payload); } catch { continue; }

        const problem = p.failure(event);
        if (problem) throw new Error(problem);

        const piece = p.delta(event);
        if (piece) { full += piece; onText(full); }
      }
    }
  }
  return full;
}

// Failures from /api/chat come back as { error, kind } rather than a provider body.
async function requestError(res, hosted) {
  if (!hosted) return new Error(await describeError(res, state.provider));

  let message = `The assistant's server returned ${res.status}.`;
  let kind = "";
  try {
    const body = await res.json();
    if (body && typeof body.error === "string") message = body.error;
    kind = (body && body.kind) || "";
  } catch {
    // keep the generic message
  }
  const err = new Error(message);
  if (kind === "code_required") err.codeRequired = true;
  return err;
}

async function describeError(res, providerId) {
  const p = PROVIDERS[providerId] || PROVIDERS.anthropic;

  // Anthropic nests the message as { error: { message } }, xAI returns { error: "…" }.
  let detail = "";
  try {
    const body = await res.json();
    if (typeof body.error === "string") detail = body.error;
    else if (body.error && body.error.message) detail = body.error.message;
    else if (typeof body.message === "string") detail = body.message;
    else detail = JSON.stringify(body);
  } catch {
    try { detail = await res.text(); } catch { detail = ""; }
  }

  const keyProblem = res.status === 401 || res.status === 403 || /api key|unauthor|authentication|invalid.*key/i.test(detail);
  if (keyProblem) {
    const where = /console\.(x\.ai|anthropic\.com)/.test(detail) ? "" : ` Get or replace one at ${p.keyHost}.`;
    return `${p.label} rejected that API key.${detail ? " " + detail : ""}${where}`;
  }
  if (res.status === 404) return `Model not found (404). Click “Load models” in Settings and pick one from the list. ${detail}`;
  if (res.status === 429) return `Rate limited or out of credit (429). ${detail || "Try again in a moment."}`;
  if (res.status === 529 || res.status >= 500) return `${p.label} is having trouble (${res.status}). Try again shortly.`;
  return `Request failed (${res.status}). ${detail || "No further detail."}`;
}

/* ============================================================
   Sending a turn
   ============================================================ */
composerEl.addEventListener("submit", (e) => {
  e.preventDefault();
  submit();
});

function submit() {
  if (streaming) { stopStreaming(); return; }
  const text = inputEl.value.trim();
  if (!text) return;

  inputEl.value = "";
  resizeInput();

  state.messages.push({ role: "user", content: text, ts: Date.now() });
  save();
  ensureInner().querySelectorAll(".welcome").forEach((w) => w.remove());
  addMessageEl("user", text);

  // Local commands answer instantly — only open-ended input reaches Claude.
  if (tryCommand(text)) return;

  runTurn(text);
}

async function runTurn(userText) {
  const p = providerOf();
  if (!activeKey() && !serverHasProvider(state.provider)) {
    addMessageEl("error", serverMode.available
      ? `This site doesn't host ${p.label}, and you haven't saved your own key for it. Open Settings to switch to a provider this site runs, or paste a key of your own.`
      : `I need a ${p.label} API key first — open Settings (bottom-left) and paste one. Tasks, notes and /commands work right now without it.`);
    openSheet();
    return;
  }
  // In hosted mode the server can choose a model, so a missing selection isn't fatal.
  if (!activeModel() && !usingHostedKey()) {
    addMessageEl("error", "No model selected. Open Settings, click “Load models”, and pick one.");
    openSheet();
    return;
  }

  setStreaming(true);
  streamEl.querySelectorAll(".welcome").forEach((w) => w.remove());
  const { el, body } = addMessageEl("assistant", "");
  const caret = document.createElement("span");
  caret.className = "caret";
  body.appendChild(caret);
  let firstChunk = true;

  try {
    const full = await sendToModel(userText, (partial) => {
      if (firstChunk) { body.innerHTML = ""; firstChunk = false; }
      body.innerHTML = renderMarkdown(partial);
      body.appendChild(caret);
      scrollToEnd();
    });

    caret.remove();
    const answer = full.trim() || "(empty response)";
    body.innerHTML = renderMarkdown(answer);
    state.messages.push({ role: "assistant", content: answer, ts: Date.now() });
    save();
    addCopyButtons();

    if (!full.trim()) {
      el.classList.add("error");
      body.textContent = "The model returned nothing. Try sending that again.";
    }
  } catch (err) {
    caret.remove();
    el.remove();
    if (err && err.name === "AbortError") {
      addMessageEl("assistant", "_Stopped._");
    } else {
      addMessageEl("error", (err && err.message) || "Something went wrong.");
      if (err && err.codeRequired) openSheet();
    }
  } finally {
    setStreaming(false);
    scrollToEnd();
  }
}

function stopStreaming() {
  if (controller) controller.abort();
}

function setStreaming(on) {
  streaming = on;
  sendEl.classList.toggle("is-stop", on);
  sendEl.textContent = on ? "■" : "↑";
  sendEl.setAttribute("aria-label", on ? "Stop" : "Send");
  if (on) headStatusEl.textContent = "thinking…";
  else renderHeader();
}

function requestPlan() {
  const open = openTasks();
  if (!open.length && !state.notes.length) {
    say("Nothing on the list yet. Add a few with `/task …` and I'll shape the day around them.");
    return;
  }
  const prompt = "Draft my day. Use my open tasks and recent notes, order things sensibly, and keep it short — a tight ordered plan with rough time blocks and one line on why the order is what it is.";
  state.messages.push({ role: "user", content: prompt, ts: Date.now() });
  save();
  ensureInner().querySelectorAll(".welcome").forEach((w) => w.remove());
  addMessageEl("user", prompt);
  runTurn(prompt);
}

/* ============================================================
   Composer ergonomics
   ============================================================ */
function resizeInput() {
  inputEl.style.height = "auto";
  inputEl.style.height = Math.min(inputEl.scrollHeight, 190) + "px";
}
inputEl.addEventListener("input", resizeInput);
inputEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    submit();
  }
});

document.getElementById("quick-row").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-fill]");
  if (!btn) return;
  const value = btn.dataset.fill;
  inputEl.value = value;
  resizeInput();
  inputEl.focus();
  if (!value.endsWith(" ")) submit();
  else resizeInput();
});

$("btn-plan").addEventListener("click", requestPlan);
$("btn-new").addEventListener("click", newConversation);
$("btn-clear-done").addEventListener("click", () => {
  state.tasks = state.tasks.filter((t) => !t.done);
  save(); renderAll();
});

$("task-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const field = $("task-input");
  const value = field.value.trim();
  if (!value) return;
  addTask(value);
  field.value = "";
});
$("note-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const field = $("note-input");
  const value = field.value.trim();
  if (!value) return;
  addNote(value);
  field.value = "";
});

document.querySelector(".side-tabs").addEventListener("click", (e) => {
  const tab = e.target.closest(".side-tab");
  if (!tab) return;
  document.querySelectorAll(".side-tab").forEach((t) => t.classList.toggle("is-active", t === tab));
  document.querySelectorAll(".side-panel").forEach((p) => {
    p.classList.toggle("is-active", p.id === tab.dataset.panel);
  });
});

/* sidebar collapse / mobile drawer */
$("side-toggle").addEventListener("click", () => appEl.classList.toggle("side-collapsed"));
$("head-menu").addEventListener("click", () => appEl.classList.toggle("side-open"));
streamEl.addEventListener("click", () => {
  if (window.innerWidth <= 860) appEl.classList.remove("side-open");
});

/* ============================================================
   Settings sheet
   ============================================================ */
// Whose key is currently sitting in the input. Switching provider stashes the
// typed value first, so a pasted key is never lost on the way to Save.
let sheetProvider = "anthropic";

function openSheet() {
  sheetProvider = state.provider;
  renderSheet();
  sheetEl.hidden = false;
  scrimEl.hidden = false;
  keyInputEl.focus();
}

function renderSheet() {
  const p = PROVIDERS[sheetProvider];

  document.querySelectorAll(".provider-btn").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.provider === sheetProvider);
  });

  keyLabelEl.textContent = `${p.label} API key`;
  keyInputEl.value = state.keys[sheetProvider] || "";
  keyInputEl.placeholder = p.keyPlaceholder;
  keyLinkEl.href = p.keyUrl;
  keyLinkEl.textContent = `Get a ${p.label} API key ↗`;
  keyHostEl.textContent = p.keyHost;
  showKeyWarning(keyShapeWarning(keyInputEl.value, sheetProvider));

  // Hosted mode makes the key field optional, and says which key gets spent.
  const hosted = serverHasProvider(sheetProvider);
  keyModeEl.hidden = !hosted;
  keyModeEl.textContent = hosted
    ? (state.keys[sheetProvider]
        ? `This site also provides its own ${p.label} key. Yours takes precedence while it's saved here.`
        : `Leave this blank — this site supplies its own ${p.label} key, so visitors don't need one.`)
    : "";

  codeFieldEl.hidden = !serverMode.requiresCode;
  codeInputEl.value = state.accessCode || "";

  personaInputEl.value = state.persona || DEFAULT_PERSONA;
  modelCustomEl.value = "";
  modelCustomEl.placeholder = "…or type a model ID manually";
  modelsStatusEl.textContent =
    `Models are fetched live from ${p.modelsHost}, so retired IDs never go stale.`;

  fillModelSelect();

  // fetch the list once per provider — after that the cache is used
  if (!state.models[sheetProvider].length &&
      (state.keys[sheetProvider] || serverHasProvider(sheetProvider))) {
    loadModels(true);
  }
}

// Catches the classic mix-up: a Groq key (gsk_…) pasted into the Grok field, or
// the reverse. Keys are not interchangeable across providers.
function keyShapeWarning(key, providerId) {
  const value = (key || "").trim();
  if (!value) return "";
  const p = PROVIDERS[providerId];
  if (p.keyPrefix && value.startsWith(p.keyPrefix)) return "";
  const other = providerIds()
    .filter((id) => id !== providerId)
    .find((id) => PROVIDERS[id].keyPrefix && value.startsWith(PROVIDERS[id].keyPrefix));
  if (!other) return "";
  const mine = p.keyPrefix ? ` (they start with ${p.keyPrefix})` : "";
  return `That looks like a ${PROVIDERS[other].label} key${mine ? ", not a " + p.label + " one" : ""}. ` +
    `${p.label} keys aren't interchangeable with ${PROVIDERS[other].label} keys — switch the provider above, or paste the right key.`;
}

function showKeyWarning(message) {
  keyWarningEl.textContent = message;
  keyWarningEl.hidden = !message;
}

function fillModelSelect() {
  const list = state.models[sheetProvider] || [];
  modelSelectEl.innerHTML = "";

  if (!list.length) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = "— click “Load models” —";
    modelSelectEl.appendChild(opt);
    return;
  }

  for (const m of list) {
    const opt = document.createElement("option");
    opt.value = m.id;
    opt.textContent = m.label && m.label !== m.id ? `${m.label} — ${m.id}` : m.id;
    modelSelectEl.appendChild(opt);
  }

  modelSelectEl.value = state.selected[sheetProvider] || list[0].id;
  // a saved model may have been retired since — fall back to the newest
  if (!modelSelectEl.value) modelSelectEl.value = list[0].id;
}
function closeSheet() {
  sheetEl.hidden = true;
  scrimEl.hidden = true;
}
$("btn-settings").addEventListener("click", openSheet);
$("btn-settings-2").addEventListener("click", openSheet);
$("sheet-close").addEventListener("click", closeSheet);
scrimEl.addEventListener("click", closeSheet);
providerRowEl.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-provider]");
  if (!btn || btn.dataset.provider === sheetProvider) return;
  state.keys[sheetProvider] = keyInputEl.value.trim();   // keep the unsaved key
  sheetProvider = btn.dataset.provider;
  renderSheet();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !sheetEl.hidden) closeSheet();
});

$("key-reveal").addEventListener("click", () => {
  keyInputEl.type = keyInputEl.type === "password" ? "text" : "password";
});

keyInputEl.addEventListener("input", () => {
  showKeyWarning(keyShapeWarning(keyInputEl.value, sheetProvider));
});

$("btn-load-models").addEventListener("click", () => loadModels(false));

async function loadModels(silent) {
  const p = PROVIDERS[sheetProvider];
  const key = keyInputEl.value.trim() || state.keys[sheetProvider];
  const hosted = !key && serverHasProvider(sheetProvider);

  if (!key && !hosted) {
    modelsStatusEl.textContent = "Paste a key first, then load the list.";
    return;
  }

  if (hosted) {
    modelsStatusEl.textContent = `Loading ${p.label} models from this site…`;
    const loaded = await loadServerModels(sheetProvider);
    fillModelSelect();
    modelsStatusEl.textContent = loaded
      ? `${state.models[sheetProvider].length} ${p.label} models loaded from this site's key.`
      : `Couldn't load the list — type a model ID manually below.`;
    renderHeader();
    return;
  }

  modelsStatusEl.textContent = `Loading ${p.label} models…`;
  try {
    const res = await fetch(p.modelsUrl, {
      headers: { "content-type": "application/json", ...p.headers(key) }
    });
    if (!res.ok) throw new Error(await describeError(res, sheetProvider));

    const data = await res.json();
    const models = (data.data || data.models || [])
      .map((m) => ({
        id: m.id,
        label: m.display_name || m.name || m.id,
        // Anthropic sends an ISO created_at, xAI a unix timestamp
        created: typeof m.created === "number" ? String(m.created) : (m.created_at || "")
      }))
      .sort((a, b) => String(b.created).localeCompare(String(a.created)));

    if (!models.length) {
      modelsStatusEl.textContent = "No models came back. Type a model ID manually below.";
      return;
    }

    state.models[sheetProvider] = models;
    save();
    fillModelSelect();
    modelsStatusEl.textContent = `${models.length} ${p.label} models loaded. Newest first.`;
    if (!silent) renderHeader();
  } catch (err) {
    modelsStatusEl.textContent = "Couldn't load the list — type a model ID manually below. (" +
      ((err && err.message) || "unknown error") + ")";
  }
}

$("btn-save").addEventListener("click", () => {
  state.keys[sheetProvider] = keyInputEl.value.trim();
  state.accessCode = codeInputEl.value.trim();
  state.persona = personaInputEl.value.trim() || DEFAULT_PERSONA;

  const custom = modelCustomEl.value.trim();
  if (custom) state.selected[sheetProvider] = custom;
  else if (modelSelectEl.value) state.selected[sheetProvider] = modelSelectEl.value;

  // whichever provider you last edited is the one you meant to switch to
  state.provider = sheetProvider;
  save();
  closeSheet();
  renderAll();
  if (!state.messages.length) { streamEl.innerHTML = ""; renderWelcome(); }
});

$("btn-export").addEventListener("click", () => {
  const payload = {
    exportedAt: new Date().toISOString(),
    messages: state.messages,
    tasks: state.tasks,
    notes: state.notes,
    persona: state.persona
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `chittibabu-${todayIso()}.json`;
  a.click();
  URL.revokeObjectURL(url);
});

$("btn-wipe").addEventListener("click", () => {
  if (!confirm("Delete all chats, tasks and notes stored in this browser? This cannot be undone.")) return;
  localStorage.removeItem(LS_KEY);
  state = emptyState();
  sheetProvider = "anthropic";
  modelCustomEl.value = "";
  closeSheet();
  renderAll();
  renderConversation();
});

/* ============================================================
   Boot
   ============================================================ */
renderAll();
renderConversation();
resizeInput();
inputEl.focus();
probeServer();   // upgrades to hosted mode when the deployment supplies a key
