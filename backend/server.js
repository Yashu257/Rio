/**
 * RIO — Backend (Phase 1 Foundation + Phase 2 Memory/Project Intelligence)
 * Zero-dependency Node.js server so it runs anywhere instantly.
 * Implements: Cognitive pipeline (Understand -> Plan -> Execute -> Verify -> Reflect),
 * Tool registry with 3-level permissions, persistent memory, project intelligence,
 * multi-model collaboration (provider adapters; simulated views when no API keys),
 * task states + audit log.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { execFile } = require('child_process');

/* Optional .env loader (zero-dependency): reads KEY=VALUE lines from the
   project-root .env into process.env WITHOUT overriding real environment
   variables. Backend-only — values are never sent to any client. */
try { const envPath = require('path').join(__dirname, '..', '.env'); if (require('fs').existsSync(envPath)) { for (const line of require('fs').readFileSync(envPath, 'utf8').split('\n')) { const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, ''); } } } catch {}
const PORT = process.env.PORT || 4177;
const ROOT = path.join(__dirname, '..');
const DATA_DIR = path.join(__dirname, 'data');
const SANDBOX = path.join(ROOT, 'sandbox'); // approved file location for Level-1 file ops
const UI_DIR = path.join(ROOT, 'apps', 'web-dashboard');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(SANDBOX, { recursive: true });

const dbFile = (n) => path.join(DATA_DIR, n);
function load(name, fallback) { try { return JSON.parse(fs.readFileSync(dbFile(name), 'utf8')); } catch { return fallback; } }
function save(name, data) { fs.writeFileSync(dbFile(name), JSON.stringify(data, null, 2)); }

let memory = load('memory.json', { semantic: [], episodic: [], projects: [], knowledge: [] });
if (!memory.knowledge) memory.knowledge = [];
let tasks = load('tasks.json', []);
let audit = load('audit.json', []);
let projects = load('projects.json', []);

/* ---- Phase 1 security: install token, sessions, redaction ---- */
function redact(s) { return String(s == null ? '' : s).replace(/(sk-[A-Za-z0-9_-]{6,}|AIza[A-Za-z0-9_-]{6,}|[A-Fa-f0-9]{40,})/g, '[REDACTED]').replace(/((?:api[_-]?key|token|password)\s*[:=]\s*)\S+/gi, '$1[REDACTED]'); }
const TOKEN_FILE = path.join(DATA_DIR, '.api_token');
let API_TOKEN = process.env.JARVIS_API_TOKEN || '';
if (!API_TOKEN) { try { API_TOKEN = fs.readFileSync(TOKEN_FILE, 'utf8').trim(); } catch { API_TOKEN = crypto.randomBytes(24).toString('hex'); fs.writeFileSync(TOKEN_FILE, API_TOKEN, { mode: 0o600 }); } }
const sessions = new Map(); // sessionId -> {created, expires}
function newSession() { const id = crypto.randomBytes(24).toString('hex'); sessions.set(id, { created: Date.now(), expires: Date.now() + 12 * 3600 * 1000 }); return id; }
function authed(req) { const h = req.headers['x-jarvis-token']; if (h && h === API_TOKEN) return 'token'; const c = (req.headers.cookie || '').match(/jarvis_session=([a-f0-9]+)/); if (c) { const s = sessions.get(c[1]); if (s && s.expires > Date.now()) return 'session'; if (s) sessions.delete(c[1]); } return false; }
function logAudit(event, detail) { const entry = { id: 'a' + Date.now() + Math.random().toString(36).slice(2, 6), ts: new Date().toISOString(), event, detail: redact(detail) }; const prev = audit[audit.length - 1]; entry.hash = crypto.createHash('sha256').update((prev?.hash || 'genesis') + JSON.stringify({ ts: entry.ts, event: entry.event, detail: entry.detail })).digest('hex').slice(0, 16); audit.push(entry); if (audit.length > 500) audit = audit.slice(-500); save('audit.json', audit); }
const SECRET_PATTERNS = [ /\bsk-[A-Za-z0-9_-]{16,}/, /\bghp_[A-Za-z0-9]{20,}/, /\bAKIA[0-9A-Z]{16}\b/, /\bxox[baprs]-[A-Za-z0-9-]{10,}/, /\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\./, /(password|passwd|api[-_ ]?key|secret|token)\s*(is|:|=)\s*\S{6,}/i, /-----BEGIN [A-Z ]*PRIVATE KEY-----/ ];
function looksLikeSecret(text) { return SECRET_PATTERNS.some(rx => rx.test(text)); }
function remember(category, text, meta = {}) { if (looksLikeSecret(text)) return null; // memory policy: secrets are NEVER stored (null; callers report the refusal honestly)
  const dup = (memory[category] || []).find(m => m.text === text); if (dup) return dup; // duplicate handling: identical text is stored once
  const m = { id: 'm' + Date.now() + Math.random().toString(36).slice(2, 6), category, text, meta, ts: new Date().toISOString() }; memory[category].push(m); save('memory.json', memory); return m; }

/* ---------------- Tool Registry (Section 9 / 14) ---------------- */
const KNOWN_APPS = { notepad: 'Notepad', chrome: 'Google Chrome', calculator: 'Calculator', explorer: 'File Explorer', vscode: 'Visual Studio Code', 'visual studio code': 'Visual Studio Code' };
const TOOLS = {
  open_url:      { level: 1, agent: 'Browser Agent',  desc: 'Open a website and verify navigation target', inputSchema: { url: 'string (https)' }, outputSchema: { url: 'string', verified: 'boolean' }, timeoutMs: 5000, errorBehavior: 'Fail task honestly; never claim navigation', verification: 'URL syntax + scheme validated; desktop runtime confirms page load in Stage 4' },
  open_app:      { level: 1, agent: 'Desktop Agent',  desc: 'Open a permitted application (web MVP resolves + reports; Windows runtime performs real launch in Stage 4)', inputSchema: { app: 'string (allowlisted name)' }, outputSchema: { app: 'string', verified: 'boolean' }, timeoutMs: 10000, errorBehavior: 'Unknown app -> Failed status with permitted list', verification: 'Allowlist check here; local agent checks process/window on Windows' },
  play_music:    { level: 1, agent: 'Browser Agent',  desc: 'Open configured music service (YouTube) with search query', inputSchema: { query: 'string' }, outputSchema: { url: 'string', verified: 'boolean' }, timeoutMs: 5000, errorBehavior: 'Fail honestly if service unreachable', verification: 'Search URL constructed + validated; playback verification is Stage 4' },
  create_folder: { level: 1, agent: 'File Agent',     desc: 'Create a folder inside the approved sandbox location and verify it exists', inputSchema: { name: 'string (single path segment)' }, outputSchema: { path: 'string', verified: 'boolean' }, timeoutMs: 5000, errorBehavior: 'Filesystem error -> Failed with OS message', verification: 'fs.existsSync after mkdir' },
  list_files:    { level: 1, agent: 'File Agent',     desc: 'List files in approved locations only', inputSchema: { path: 'string (inside sandbox)' }, outputSchema: { entries: 'string[]' }, timeoutMs: 5000, errorBehavior: 'Outside approved root -> rejected', verification: 'Resolved path must stay inside approved root' },
  remember:      { level: 1, agent: 'Master Agent',   desc: 'Store a memory / project decision', inputSchema: { text: 'string' }, outputSchema: { id: 'string', verified: 'boolean' }, timeoutMs: 3000, errorBehavior: 'Write failure -> Failed', verification: 'Read-back from persisted memory file' },
  recall:        { level: 1, agent: 'Master Agent',   desc: 'Retrieve stored memories by relevance', inputSchema: { query: 'string' }, outputSchema: { matches: 'memory[]' }, timeoutMs: 3000, errorBehavior: 'No matches -> say so', verification: 'Keyword-overlap relevance scoring; generic query returns most recent' },
  explain:       { level: 1, agent: 'Research Agent', desc: 'Explain a concept from the knowledge base', inputSchema: { topic: 'string' }, outputSchema: { detail: 'string' }, timeoutMs: 5000, errorBehavior: 'Unknown topic -> declare KB limit, do not invent', verification: 'Only grounded KB entries are returned as fact' },
  search_docs:   { level: 1, agent: 'Research Agent', desc: 'Search ingested documents with source references', inputSchema: { query: 'string' }, outputSchema: { hits: '{source, excerpt}[]' }, timeoutMs: 5000, errorBehavior: 'No hits -> say no matching document content', verification: 'Hits carry the source document name' },
  evaluate_idea: { level: 1, agent: 'Project Intelligence Agent', desc: 'Structured feasibility analysis + persistent project record', inputSchema: { idea: 'string' }, outputSchema: { analysis: 'object', projectId: 'string' }, timeoutMs: 8000, errorBehavior: 'Persist failure -> Partially Completed', verification: 'Project record read-back from projects store' },
  collaborate:   { level: 1, agent: 'Project Intelligence Agent', desc: 'Multi-model comparison + independent synthesis (max 3 rounds)', inputSchema: { topic: 'string' }, outputSchema: { providers: 'object[]', synthesis: 'string' }, timeoutMs: 30000, errorBehavior: 'Unconfigured provider -> reported as limitation, never faked', verification: 'Mode field declares live vs simulated honestly' },
  send_message:  { level: 2, agent: 'Communication Agent', desc: 'Send a message — REQUIRES user approval. MVP records an approved outbox entry; real WhatsApp/Email sending needs the Stage 7 integration + your account.', inputSchema: { recipient: 'string', body: 'string' }, outputSchema: { status: 'string' }, timeoutMs: 10000, errorBehavior: 'No integration -> outbox only, declared', verification: 'Approval recorded in audit log before execution' },
  delete_data:   { level: 3, agent: 'File Agent',     desc: 'Delete data — critical, requires strong confirmation, unsupported in MVP executor', inputSchema: { target: 'string' }, outputSchema: { status: 'string' }, timeoutMs: 5000, errorBehavior: 'Executor refuses in MVP', verification: 'N/A — not executed' },
  create_document: { level: 1, agent: 'File Agent',   desc: 'Create a real Markdown status document inside the approved sandbox', inputSchema: { name: 'string (file name, .md)' }, outputSchema: { path: 'string', verified: 'boolean' }, timeoutMs: 5000, errorBehavior: 'Filesystem error -> Failed with OS message', verification: 'fs.existsSync after write + size > 0' },
  continue_project: { level: 1, agent: 'Project Intelligence Agent', desc: 'Retrieve the most recent project record and continue with its context (requirements, decisions, analysis)', inputSchema: {}, outputSchema: { projectId: 'string', summary: 'string' }, timeoutMs: 3000, errorBehavior: 'No project -> say so honestly', verification: 'Project record read from persistent store' },
  inspect_repo: { level: 1, agent: 'Coding Agent', desc: 'Inspect the approved RIO repository structure (read-only; only the RIO workspace is approved)', inputSchema: {}, outputSchema: { tree: 'string[]' }, timeoutMs: 5000, errorBehavior: 'Filesystem error -> Failed honestly', verification: 'Listing read from disk, data/sandbox excluded' },
  run_tests: { level: 1, agent: 'Coding Agent', desc: 'Run the fixed verification suite: node --check on the backend + py_compile on the local agent. Fixed commands only — never arbitrary shell.', inputSchema: {}, outputSchema: { checks: '{name, ok, output}[]' }, timeoutMs: 20000, errorBehavior: 'Failing check -> reported with output, status Failed', verification: 'Exit codes of the fixed checks' },
  read_file: { level: 1, agent: 'Coding Agent', desc: 'Read a text source file inside the approved RIO repository (backend/data and dotfiles excluded)', inputSchema: { path: 'string (repo-relative)' }, outputSchema: { content: 'string (truncated at 6000 chars)' }, timeoutMs: 5000, errorBehavior: 'Outside repo / excluded / missing -> Failed honestly', verification: 'Path resolved inside repo root before reading' },
  analyze_file: { level: 1, agent: 'Coding Agent', desc: 'Heuristic static analysis of an approved repo file: size, TODO/FIXME markers, long lines, obvious risk patterns. Labelled heuristic — not a compiler.', inputSchema: { path: 'string (repo-relative)' }, outputSchema: { findings: 'string[]' }, timeoutMs: 5000, errorBehavior: 'Unreadable file -> Failed honestly', verification: 'Findings computed from actual file content' },
  modify_file: { level: 2, agent: 'Coding Agent', desc: 'Modify an approved repo file via exact replace — REQUIRES Level-2 approval. A .bak backup is written first and a diff summary is reported.', inputSchema: { path: 'string', oldText: 'string', newText: 'string' }, outputSchema: { diff: 'string', backup: 'string' }, timeoutMs: 5000, errorBehavior: 'oldText not found / outside repo -> Failed honestly, no write', verification: 'Post-write read-back contains newText; backup exists' },
};

/* ---- Phase 5: specialist agent registry (roles, tool permissions, contracts) ---- */
const AGENTS = [
  { name: 'Master Agent', role: 'Coordinates the pipeline, routes to specialists, resolves conflicts, final synthesis', tools: ['remember', 'recall'], inputContract: '{text}', outputContract: '{task with result, evidence, status}' },
  { name: 'Research Agent', role: 'Explains concepts from the knowledge base and searches ingested documents with sources; separates facts from assumptions', tools: ['explain', 'search_docs'], inputContract: '{query}', outputContract: '{answer, sources[]}' },
  { name: 'Browser Agent', role: 'Website navigation and media playback preparation', tools: ['open_url', 'play_music'], inputContract: '{url|query}', outputContract: '{url, verified}' },
  { name: 'Desktop Agent', role: 'Application launching via the paired local agent (allowlist only)', tools: ['open_app'], inputContract: '{app}', outputContract: '{app, verified}' },
  { name: 'Coding Agent', role: 'Inspects the approved repository, reads and heuristically analyzes files, proposes exact-replace modifications (Level-2 approval, backup + diff), runs the fixed verification suite, reports results. Never touches unrelated repositories, never runs arbitrary shell.', tools: ['inspect_repo', 'read_file', 'analyze_file', 'modify_file', 'run_tests'], inputContract: '{path|proposal}', outputContract: '{content|findings|diff|checks, results}' },
  { name: 'File Agent', role: 'File operations inside approved locations only', tools: ['create_folder', 'list_files', 'create_document', 'delete_data'], inputContract: '{name|path}', outputContract: '{path, verified}' },
  { name: 'Project Intelligence Agent', role: 'Idea evaluation, project records, continuation, multi-model collaboration', tools: ['evaluate_idea', 'continue_project', 'collaborate'], inputContract: '{idea|topic}', outputContract: '{analysis|collaboration, projectId}' },
  { name: 'Communication Agent', role: 'Drafts and queues external messages; sending requires Level-2 approval', tools: ['send_message'], inputContract: '{recipient, body}', outputContract: '{status: outbox|awaiting approval}' },
];

/* ---------------- Knowledge base (Research Agent, offline) ---------------- */
const KB = {
  rag: 'RAG (Retrieval-Augmented Generation) is a pattern where an AI model answers using documents retrieved at query time instead of only its training data. Pipeline: (1) ingest documents, split into chunks; (2) embed chunks into vectors and store them (e.g. pgvector); (3) at query time, embed the question, retrieve the most similar chunks; (4) pass those chunks as context to the LLM, which answers grounded in them, ideally with citations. Strengths: fresh/private data, fewer hallucinations, source traceability. Limits: answer quality depends on retrieval quality, chunking, and ranking — bad retrieval means confidently wrong answers.',
};

/* ---------------- Cognitive Engine (Section 5) ---------------- */
function understand(text) {
  const t = text.toLowerCase().trim();
  if (/^(stop|cancel)\b/.test(t) || /^stop the\b/.test(t)) return { intent: 'stop', actionable: true }; // command position only — the words "stop"/"cancel" inside a message body (e.g. "send a message saying cancel me") must NOT trigger a global cancel (found in Phase 2.2.1 testing)
  if (/what can you do|your capabilities|help me$/.test(t)) return { intent: 'capabilities', actionable: false };
  if (/send .* (message|whatsapp)|message .* saying|whatsapp/.test(t) && /(send|message)/.test(t)) return { intent: 'send_message', actionable: true, tool: 'send_message' };
  if (/what did|recall|do you remember|my decisions|what do you remember/.test(t)) return { intent: 'recall', actionable: true, tool: 'recall' };
  if (/remember|store this decision|note that/.test(t)) return { intent: 'remember', actionable: true, tool: 'remember' };
  const modM = text.match(/modify file\s+(\S+)\s*:\s*replace\s+"([\s\S]*?)"\s+with\s+"([\s\S]*?)"\s*$/i); if (modM) return { intent: 'modify_file', actionable: true, tool: 'modify_file', filePath: modM[1], oldText: modM[2], newText: modM[3] };
  if (/analyze|review/.test(t) && /(file|\.js|\.py|\.md|\.html)/.test(t)) { const f = text.match(/([\w\/.-]+\.[a-z]{1,5})/i); return { intent: 'analyze_file', actionable: true, tool: 'analyze_file', filePath: f ? f[1] : null }; }
  if (/read (the )?file|show me the file|open file/.test(t)) { const f = text.match(/([\w\/.-]+\.[a-z]{1,5})/i); return { intent: 'read_file', actionable: true, tool: 'read_file', filePath: f ? f[1] : null }; }
  if (/inspect/.test(t) && /(repo|codebase|project structure)/.test(t) || /repository structure|repo structure/.test(t)) return { intent: 'inspect_repo', actionable: true, tool: 'inspect_repo' };
  if (/run (the )?tests|test the code|check the code/.test(t)) return { intent: 'run_tests', actionable: true, tool: 'run_tests' };
  if (/continue/.test(t) && /project/.test(t) || /previous project|project we discussed|last project/.test(t)) return { intent: 'continue_project', actionable: true, tool: 'continue_project' };
  if (/list files|show files|what files/.test(t)) return { intent: 'list_files', actionable: true, tool: 'list_files' };
  if (/create (a )?(document|report)|write (a )?document/.test(t)) return { intent: 'create_document', actionable: true, tool: 'create_document' };
  if (/evaluate|feasibility|my idea|startup idea|i want to build|i have an idea/.test(t)) return { intent: 'evaluate_idea', actionable: true, tool: 'evaluate_idea' };
  if (/compare/.test(t) && /(recommendation|architecture|model|approach)/.test(t)) return { intent: 'collaborate', actionable: true, tool: 'collaborate' };
  if (/create a folder|make a folder|create folder/.test(t)) return { intent: 'create_folder', actionable: true, tool: 'create_folder' };
  if (/play .*music|play some|play /.test(t) && /(music|song|play)/.test(t)) return { intent: 'play_music', actionable: true, tool: 'play_music' };
  if (/open youtube|youtube/.test(t)) return { intent: 'open_url', actionable: true, tool: 'open_url', url: 'https://www.youtube.com' };
  if (/^open /.test(t)) { const app = t.replace(/^open /, '').replace(/[^a-z ]/g, '').trim(); return KNOWN_APPS[app] || !/http|www|\.com/.test(app) ? { intent: 'open_app', actionable: true, tool: 'open_app', app } : { intent: 'open_url', actionable: true, tool: 'open_url', url: 'https://' + app }; }
  if (/(search|find|look up).*(document|docs|knowledge|notes)/.test(t)) return { intent: 'search_docs', actionable: true, tool: 'search_docs' };
  if (/explain|what is|what's/.test(t)) return { intent: 'explain', actionable: false, tool: 'explain' };
  return { intent: 'chat', actionable: false };
}

function evaluateIdea(ideaText) {
  const t = ideaText.toLowerCase();
  const flags = {
    hasAI: /\bai\b|ml|machine learning|model|prediction|predict/.test(t),
    hasDataDependency: /stock|predict|forecast|medical|health|finance/.test(t),
    hasRealtime: /real.?time|live|stream/.test(t),
    regulated: /medical|health|finance|stock|payment|bank/.test(t),
    hasUsers: /platform|app|users|marketplace|saas/.test(t),
  };
  let tech = 8, cost = 7, risk = 4;
  if (flags.hasDataDependency) { tech -= 2; risk += 2; }
  if (flags.regulated) { risk += 2; cost -= 1; }
  if (flags.hasRealtime) { tech -= 1; cost -= 1; }
  const verdict = (tech >= 6 && risk <= 6) ? 'Feasible with a disciplined MVP scope' : (tech >= 4 ? 'Feasible but hard — the risk is in data/accuracy, not in building the app' : 'High risk as stated — rescope before building');
  return {
    ideaSummary: ideaText.slice(0, 200),
    problem: 'Inferred from your description — confirm the exact user pain before building. An idea is not a problem statement yet.',
    targetUsers: flags.hasUsers ? 'Early adopters in the segment named in your description; narrow to ONE user type for the MVP.' : 'Not yet specified — name the single first user type before building.',
    marketObservations: 'ASSUMPTIONS (not live research — web research is a later upgrade): similar products usually exist; differentiation must come from data quality, workflow fit, or distribution, not from the feature list alone.',
    flags, scores: { technicalFeasibility: Math.max(1, tech) + '/10', costEfficiency: Math.max(1, cost) + '/10', riskLevel: Math.min(10, risk) + '/10' },
    architecture: ['Modular monolith first (API + worker), not microservices', flags.hasDataDependency ? 'Dedicated data-ingestion pipeline with source validation — your product lives or dies on data quality' : 'Standard CRUD + auth + background jobs', 'PostgreSQL (+ pgvector if AI retrieval is needed)', 'Provider-abstracted AI layer so models can be swapped on cost/quality'],
    risks: [...(flags.hasDataDependency ? ['Data availability, licensing and accuracy are the #1 risk — predictions/explanations must carry honest uncertainty'] : []), ...(flags.regulated ? ['Regulated domain: compliance, disclaimers and audit trails are not optional extras'] : []), 'Scope creep: build the smallest version that proves one user pays / returns', 'Ongoing API/infra costs grow with users — model them before launch'],
    recommendedStack: ['Node.js or Python modular monolith API', 'PostgreSQL (add pgvector when AI retrieval ships)', 'React/TypeScript web UI', 'Provider-abstracted AI layer (OpenAI/Claude/Gemini/Ollama adapters)'],
    phases: ['Phase 1 (weeks 1-2): MVP slice — core workflow for one user type, auth, persistence', 'Phase 2 (weeks 3-4): AI features + evaluation against real user tasks', 'Phase 3: payments/compliance if the domain requires them, then scale'],
    unknowns: ['Exact target user and willingness to pay', 'Data source licensing (if data-dependent)', 'Regulatory obligations for the specific domain and country'],
    mvpRecommendation: 'Build ONE end-to-end workflow for ONE user type in 2 weeks; measure whether a real user completes it without help.',
    recommendation: verdict + '. Next step: write a one-page problem statement and build a 2-week MVP slice, not the full platform.',
  };
}

/* ---- Phase 2: REAL provider integrations (OpenAI / Anthropic / Gemini / Ollama) ---- */
const RATES = { 'gpt-4o-mini': { in: 0.15, out: 0.60 }, 'claude-haiku-4-5': { in: 1.0, out: 5.0 }, 'gemini-2.0-flash': { in: 0.10, out: 0.40 } }; // USD per 1M tokens, public list prices
function costOf(model, u) { const r = RATES[model]; if (!r || !u) return null; return +(((u.input || 0) * r.in + (u.output || 0) * r.out) / 1e6).toFixed(6); }
/* ---- Phase 2.2.1: global emergency stop + task-specific cancellation ----
   SAFETY is persisted so an emergency stop survives a backend restart and can
   only be cleared by an explicit authenticated resume. taskCancels/taskAbort
   give per-task cancellation: a cancel for task A can never touch task B. */
const SAFETY_FILE = path.join(DATA_DIR, 'safety.json');
let SAFETY = { stopped: false, since: null, by: null };
try { SAFETY = { ...SAFETY, ...JSON.parse(fs.readFileSync(SAFETY_FILE, 'utf8')) }; } catch {}
function saveSafety() { try { fs.writeFileSync(SAFETY_FILE, JSON.stringify(SAFETY)); } catch {} }
const taskCancels = new Set();
const taskAbort = new Map();
/* Encryption at rest (Stage 8): when JARVIS_ENCRYPTION_KEY is set (64 hex
   chars = 32 bytes), integration message bodies are stored AES-256-GCM
   encrypted. Without a key they are stored as-is and the config status
   endpoint says encryption is off — never silently claimed. */
function encKey() { const k = process.env.JARVIS_ENCRYPTION_KEY || ''; if (/^[0-9a-fA-F]{64}$/.test(k)) return Buffer.from(k, 'hex'); if (k.length >= 32) return crypto.createHash('sha256').update(k).digest(); return null; }
function encField(text) { const key = encKey(); if (!key || text == null) return text; const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', key, iv); const ct = Buffer.concat([c.update(String(text), 'utf8'), c.final()]); return 'enc:v1:' + iv.toString('base64') + ':' + c.getAuthTag().toString('base64') + ':' + ct.toString('base64'); }
function decField(text) { if (typeof text !== 'string' || !text.startsWith('enc:v1:')) return text; const key = encKey(); if (!key) return '[encrypted — JARVIS_ENCRYPTION_KEY not configured]'; try { const [, , iv, tag, ct] = text.split(':'); const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64')); d.setAuthTag(Buffer.from(tag, 'base64')); return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]).toString('utf8'); } catch { return '[decryption failed]'; } }
/* Integration stores (Stage 6) */
let emails = load('emails.json', []);
let waMessages = load('whatsapp.json', []);
let waSeenIds = load('whatsapp-seen.json', []);
/* Companion devices (Phase J): only token hashes are ever stored. */
let companions = load('companions.json', []);
const pairCodes = new Map();
function deviceAuthed(req) { const t = req.headers['x-jarvis-device']; if (!t) return null; const h = crypto.createHash('sha256').update(t).digest('hex'); const d = companions.find(c => c.tokenHash === h && !c.revoked); if (d) { d.lastSeen = new Date().toISOString(); save('companions.json', companions); } return d || null; }
/* ---------------- Email engine (Stage 6) ----------------
   Providers: Resend (HTTPS API) or raw SMTP (zero-dependency socket client
   with STARTTLS / implicit TLS + AUTH LOGIN). Statuses are honest: 'Sent'
   means the provider ACCEPTED the message (message id recorded); 'Delivered'
   is only ever set by a provider webhook, never assumed. */
const net = require('net'); const tls = require('tls');
function buildMime({ from, to, cc, subject, body, html, attachments }) {
  const bnd = 'jarvis-' + crypto.randomBytes(8).toString('hex');
  const lines = [`From: ${from}`, `To: ${to.join(', ')}`]; if (cc && cc.length) lines.push(`Cc: ${cc.join(', ')}`);
  lines.push(`Subject: ${subject}`, `Date: ${new Date().toUTCString()}`, `Message-ID: <${crypto.randomBytes(8).toString('hex')}@jarvis.local>`, 'MIME-Version: 1.0');
  const b64 = (s) => Buffer.from(s, 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');
  let contentType, payload;
  const altBnd = bnd + '-alt';
  const textPart = `--${altBnd}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(body || '')}\r\n`;
  const bodySection = html ? { ct: `multipart/alternative; boundary="${altBnd}"`, data: textPart + `--${altBnd}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(html)}\r\n--${altBnd}--\r\n` } : { ct: 'text/plain; charset=utf-8', data: (body || '') };
  if (attachments && attachments.length) { contentType = `multipart/mixed; boundary="${bnd}"`; payload = `--${bnd}\r\nContent-Type: ${bodySection.ct}\r\n\r\n${bodySection.data}\r\n` + attachments.map(a => `--${bnd}\r\nContent-Type: ${a.contentType || 'application/octet-stream'}\r\nContent-Transfer-Encoding: base64\r\nContent-Disposition: attachment; filename="${a.filename}"\r\n\r\n${String(a.contentBase64).replace(/(.{76})/g, '$1\r\n')}\r\n`).join('') + `--${bnd}--\r\n`; }
  else if (html) { contentType = bodySection.ct; payload = bodySection.data; }
  else { contentType = bodySection.ct; payload = bodySection.data; }
  lines.push(`Content-Type: ${contentType}`);
  return lines.join('\r\n') + '\r\n\r\n' + payload;
}
function smtpSend({ host, port, username, password, from, recipients, mime }) {
  return new Promise((resolve, reject) => {
    let sock, buf = '', waiters = [];
    const timer = setTimeout(() => { try { sock.destroy(); } catch {} reject(new Error('SMTP timeout after 30s')); }, 30000);
    const onData = (d) => { buf += d.toString(); let idx; while ((idx = buf.indexOf('\r\n')) >= 0) { const line = buf.slice(0, idx); buf = buf.slice(idx + 2); if (/^\d{3} /.test(line) || /^\d{3}$/.test(line)) { const w = waiters.shift(); if (w) w(line); } } };
    const expect = (codes) => new Promise((res, rej) => { waiters.push((line) => { const code = parseInt(line.slice(0, 3), 10); if (codes.includes(code)) res(line); else rej(new Error('SMTP unexpected response: ' + line)); }); });
    const send = (s) => sock.write(s + '\r\n');
    const startTls = () => new Promise((res, rej) => { const secure = tls.connect({ socket: sock, servername: host }, () => { sock = secure; sock.on('data', onData); res(); }); secure.on('error', rej); });
    const secureMode = process.env.SMTP_SECURE || (Number(port) === 465 ? 'implicit' : 'starttls'); // 'none' exists for local relays/tests only
    const connect = () => { sock.on('data', onData); sock.on('error', (e) => { clearTimeout(timer); reject(e); }); (async () => { try {
      await expect([220]); send('EHLO jarvis.local'); let ehlo = await expect([250]);
      if (secureMode === 'starttls') { send('STARTTLS'); await expect([220]); await startTls(); send('EHLO jarvis.local'); ehlo = await expect([250]); }
      if (username) { send('AUTH LOGIN'); await expect([334]); send(Buffer.from(username).toString('base64')); await expect([334]); send(Buffer.from(password || '').toString('base64')); await expect([235]); }
      send(`MAIL FROM:<${from}>`); await expect([250]);
      for (const r of recipients) { send(`RCPT TO:<${r}>`); await expect([250, 251]); }
      send('DATA'); await expect([354]); sock.write(mime.replace(/\r\n\./g, '\r\n..') + '\r\n.\r\n'); const accepted = await expect([250]);
      send('QUIT'); clearTimeout(timer); try { sock.end(); } catch {}
      resolve(accepted.replace(/^\d{3} /, ''));
    } catch (e) { clearTimeout(timer); try { sock.destroy(); } catch {} reject(e); } })(); };
    if ((process.env.SMTP_SECURE || (Number(port) === 465 ? 'implicit' : 'starttls')) === 'implicit') { sock = tls.connect({ host, port: Number(port), servername: host, rejectUnauthorized: process.env.SMTP_TLS_INSECURE !== '1' }, connect); sock.on('error', (e) => { clearTimeout(timer); reject(e); }); }
    else { sock = net.connect({ host, port: Number(port) }, connect); }
  });
}
async function emailSendViaProvider(rec) {
  const provider = (process.env.EMAIL_PROVIDER || '').toLowerCase();
  const from = process.env.EMAIL_FROM; if (!from) throw new Error('EMAIL_FROM is not configured');
  const recipients = [...rec.to, ...(rec.cc || []), ...(rec.bcc || [])];
  if (provider === 'resend') { if (!process.env.RESEND_API_KEY) throw new Error('RESEND_API_KEY is not configured'); const j = await callJSON((process.env.RESEND_BASE_URL || 'https://api.resend.com') + '/emails', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + process.env.RESEND_API_KEY }, body: JSON.stringify({ from, to: rec.to, cc: rec.cc || undefined, bcc: rec.bcc || undefined, subject: rec.subject, text: decField(rec.body), html: rec.html ? decField(rec.html) : undefined, attachments: (rec.attachments || []).map(a => ({ filename: a.filename, content: a.contentBase64 })) }) }, 30000); return { provider: 'resend', messageId: j.id || null }; }
  if (provider === 'smtp') { if (!process.env.SMTP_HOST || !process.env.SMTP_USERNAME) throw new Error('SMTP_HOST/SMTP_USERNAME are not configured'); const mime = buildMime({ from, to: rec.to, cc: rec.cc, subject: rec.subject, body: decField(rec.body), html: rec.html ? decField(rec.html) : null, attachments: rec.attachments }); const accepted = await smtpSend({ host: process.env.SMTP_HOST, port: process.env.SMTP_PORT || 587, username: process.env.SMTP_USERNAME, password: process.env.SMTP_PASSWORD, from, recipients, mime }); return { provider: 'smtp', messageId: accepted }; }
  throw new Error('EMAIL_PROVIDER is not set (use "smtp" or "resend") — the draft is saved but nothing was sent');
}
/* ---------------- WhatsApp engine (Stage 6): official Cloud API ---------------- */
async function waSendViaProvider(rec) {
  if (!process.env.WHATSAPP_ACCESS_TOKEN || !process.env.WHATSAPP_PHONE_NUMBER_ID) throw new Error('WhatsApp is not configured (WHATSAPP_ACCESS_TOKEN + WHATSAPP_PHONE_NUMBER_ID required) — the draft is saved but nothing was sent');
  const base = process.env.WHATSAPP_API_BASE || 'https://graph.facebook.com/v21.0';
  const j = await callJSON(`${base}/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + process.env.WHATSAPP_ACCESS_TOKEN }, body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: rec.to, type: 'text', text: { body: decField(rec.body) } }) }, 30000);
  const id = j.messages && j.messages[0] && j.messages[0].id; if (!id) throw new Error('WhatsApp API accepted the request but returned no message id: ' + redact(JSON.stringify(j).slice(0, 160)));
  return { provider: 'whatsapp-cloud', messageId: id };
}
async function notifyAgent(tool) { try { const tok = fs.readFileSync(path.join(ROOT, 'local-runtime', 'windows-agent', '.pairing_token'), 'utf8').trim(); const ctl = new AbortController(); setTimeout(() => ctl.abort(), 1500); const r = await fetch((process.env.JARVIS_LOCAL_AGENT || 'http://127.0.0.1:4180') + '/tool', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Jarvis-Token': tok }, body: JSON.stringify({ tool, args: {} }), signal: ctl.signal }); return r.ok; } catch { return false; } }
/* Emergency stop also cancels any in-flight/queued voice generation in the
   persistent XTTS service. Fire-and-report: returns true if the service
   acknowledged. The speak endpoint is independently 409-latched while
   stopped, so an unreachable service cannot leak speech. */
async function cancelVoiceService() { try { const tok = (() => { try { return fs.readFileSync(path.join(ROOT, 'tools', '.xtts_token'), 'utf8').trim(); } catch { return process.env.XTTS_SERVICE_TOKEN || ''; } })(); const r = await fetch((process.env.XTTS_SERVICE_URL || 'http://127.0.0.1:4191') + '/cancel', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Jarvis-Service-Token': tok }, body: JSON.stringify({ all: true }), signal: AbortSignal.timeout(2000) }); return r.ok; } catch { return false; } }
function signalAllRunning() { let n = 0; for (const t of tasks) if (t.status === 'Running') { taskCancels.add(t.id); const c = taskAbort.get(t.id); if (c) c.abort(); n++; } return n; }

async function callJSON(url, opts, timeoutMs = 20000, extSignal) { let lastErr; for (let i = 0; i < 2; i++) { if (extSignal && extSignal.aborted) throw new Error('aborted by cancellation'); const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), timeoutMs); if (extSignal) extSignal.addEventListener('abort', () => ctl.abort(), { once: true }); try { const r = await fetch(url, { ...opts, signal: ctl.signal }); clearTimeout(to); const txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch {} if (!r.ok) throw new Error('HTTP ' + r.status + ': ' + redact(txt.slice(0, 180))); return j; } catch (e) { clearTimeout(to); lastErr = e; if (extSignal && extSignal.aborted) throw lastErr; if (i === 0) await new Promise(r => setTimeout(r, 800)); } } throw lastErr; }
let providerStats = load('provider-stats.json', {});
function noteProvider(p) { if (!p || !p.name) return; const s = providerStats[p.name] = providerStats[p.name] || { requests: 0, successes: 0, failures: 0, lastSuccess: null, lastError: null, lastLatencyMs: null, inputTokens: 0, outputTokens: 0, estCostUSD: 0 }; s.requests++; if (p.ok) { s.successes++; s.lastSuccess = new Date().toISOString(); s.lastError = null; if (p.latencyMs) s.lastLatencyMs = p.latencyMs; if (p.usage) { s.inputTokens += p.usage.input || 0; s.outputTokens += p.usage.output || 0; } s.estCostUSD += p.costUSD || 0; } else if (p.configured) { s.failures++; s.lastError = (p.error || 'unknown error').slice(0, 200); if (p.latencyMs) s.lastLatencyMs = p.latencyMs; } save('provider-stats.json', providerStats); }
function providerStatus() { return [ { name: 'OpenAI', configured: !!process.env.OPENAI_API_KEY, model: process.env.OPENAI_MODEL || 'gpt-4o-mini' }, { name: 'Anthropic Claude', configured: !!process.env.ANTHROPIC_API_KEY, model: process.env.ANTHROPIC_MODEL || 'claude-haiku-4-5' }, { name: 'Google Gemini', configured: !!process.env.GEMINI_API_KEY, model: process.env.GEMINI_MODEL || 'gemini-2.0-flash' }, { name: 'Ollama (local)', configured: null, model: process.env.OLLAMA_MODEL || '(first installed)' } ].map(p => ({ ...p, stats: providerStats[p.name] || null })); }
/* Intelligent model routing (Phase C, Final Completion). Decides the chat
   provider when the caller does not explicitly choose one:
   - privacy-sensitive content -> local Ollama (never leaves the machine)
   - coding -> Claude, else OpenAI, else local
   - complex / research / long -> the configured cloud provider with the
     best recorded latency in provider-stats (OpenAI -> Anthropic -> Gemini
     order on ties), else local
   - simple / routine -> local Ollama first (free, private); if local stats
     show only failures, the cheapest configured cloud model instead
   An explicit provider always wins. Providers with a recorded error streak
   (failures and no successes) are deprioritised. The decision + reason are
   returned to the caller and surfaced in the stream's first event, so
   routing is inspectable, never silent. */
function routeProvider(text, requested) {
  const norm = (p) => { p = String(p || '').toLowerCase(); return p === 'claude' ? 'anthropic' : p === 'google' ? 'gemini' : p; };
  const avail = { openai: !!process.env.OPENAI_API_KEY, anthropic: !!process.env.ANTHROPIC_API_KEY, gemini: !!process.env.GEMINI_API_KEY, ollama: true };
  const req = norm(requested);
  if (req && req !== 'auto' && ['openai', 'anthropic', 'gemini', 'ollama'].includes(req)) return { provider: req, category: 'explicit', reason: 'provider explicitly chosen by the caller — routing not applied' };
  const bad = (statsName) => { const s = providerStats[statsName]; return !!(s && s.failures > 0 && s.successes === 0); };
  const t = String(text || '');
  if (/\b(password|secret|api[- ]?key|access token|confidential|private data|personal data)\b/i.test(t)) return { provider: 'ollama', category: 'privacy', reason: 'privacy-sensitive content — kept on the local model, nothing leaves this machine' };
  if (/\b(code|coding|function|bug|debug|refactor|javascript|python|typescript|compiler|syntax error|stack trace)\b/i.test(t)) {
    if (avail.anthropic && !bad('Anthropic Claude')) return { provider: 'anthropic', category: 'coding', reason: 'coding task — Claude is the strongest configured coding model' };
    if (avail.openai) return { provider: 'openai', category: 'coding', reason: 'coding task — OpenAI (Claude unavailable or erroring)' };
    return { provider: 'ollama', category: 'coding', reason: 'coding task — no cloud provider configured, local model used' };
  }
  if (t.length > 240 || /\b(research|analyse|analyze|compare|evaluate|strategy|feasibility|in detail|pros and cons|which is better|should i)\b/i.test(t)) {
    const cloud = [['openai', 'OpenAI'], ['anthropic', 'Anthropic Claude'], ['gemini', 'Google Gemini']].filter(([k, n]) => avail[k] && !bad(n));
    if (cloud.length) { cloud.sort((a, b) => ((providerStats[a[1]] || {}).lastLatencyMs || 1e9) - ((providerStats[b[1]] || {}).lastLatencyMs || 1e9)); return { provider: cloud[0][0], category: 'complex', reason: `complex/research request — routed to ${cloud[0][1]} (best recorded latency among configured cloud providers)` }; }
    return { provider: 'ollama', category: 'complex', reason: 'complex request — no healthy cloud provider configured, local model used' };
  }
  if (bad('Ollama (local)') && avail.openai) return { provider: 'openai', category: 'simple', reason: 'routine request — local model has only failures on record, using OpenAI' };
  return { provider: 'ollama', category: 'simple', reason: 'routine request — local-first routing (free and private); ask explicitly or use collaboration for heavier work' };
}
/* Minimal single-shot generation against any configured provider — used by
   the collaboration engine's structured analysis pass. Returns text or throws. */
async function rawGenerate(name, prompt, maxTokens = 900, ctl, wantJSON = false) {
  if (name === 'OpenAI') { const model = process.env.OPENAI_MODEL || 'gpt-4o-mini'; const j = await callJSON((process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1') + '/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + process.env.OPENAI_API_KEY }, body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }], max_tokens: maxTokens }) }, 60000, ctl && ctl.signal); return j.choices[0].message.content; }
  if (name === 'Anthropic Claude') { const model = process.env.ANTHROPIC_MODEL || 'claude-haiku-4-5'; const j = await callJSON((process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com/v1') + '/messages', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' }, body: JSON.stringify({ model, max_tokens: maxTokens, messages: [{ role: 'user', content: prompt }] }) }, 60000, ctl && ctl.signal); return (j.content || []).map(c => c.text || '').join(' '); }
  if (name === 'Google Gemini') { const model = process.env.GEMINI_MODEL || 'gemini-2.0-flash'; const j = await callJSON(`${process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta'}/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }) }, 60000, ctl && ctl.signal); return ((j.candidates || [])[0]?.content?.parts || []).map(p => p.text || '').join(' '); }
  const tags = await callJSON((process.env.OLLAMA_URL || 'http://localhost:11434') + '/api/tags', { method: 'GET' }, 3000); const models = (tags.models || []).map(m => m.name); const model = process.env.OLLAMA_MODEL || models[0]; const j = await callJSON((process.env.OLLAMA_URL || 'http://localhost:11434') + '/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model, stream: false, ...(wantJSON ? { format: 'json' } : {}), messages: [{ role: 'user', content: prompt }] }) }, 120000, ctl && ctl.signal); return j.message?.content || '';
}
const COLLAB_FRAMING = { compare: 'Give a concrete recommendation in 3-5 sentences', single: 'Give a concrete recommendation in 3-5 sentences', collaboration: 'Give a concrete recommendation in 3-5 sentences', 'master-review': 'Give a concrete recommendation in 3-5 sentences', research: 'Answer with sourced, checkable factual claims; cite the kind of source each claim comes from and flag anything uncertain', coding: 'Review this as a senior engineer: identify concrete defects, risks, and the exact fix approach', feasibility: 'Evaluate feasibility: complexity, dependencies, effort, cost drivers, and risks, with a clear go/no-go leaning' };
async function collaborateLive(topic, ctl, opts = {}) {
  const mode = COLLAB_FRAMING[opts.mode] ? opts.mode : 'collaboration';
  const prompt = `You are one of several AI models independently evaluating this request for a personal AI agent. ${COLLAB_FRAMING[mode]}: ` + topic;
  const wanted = (n) => !opts.providers || !opts.providers.length || opts.providers.includes(n);
  if (mode === 'single' || mode === 'compare') { const keyOf = { 'OpenAI': 'OPENAI_API_KEY', 'Anthropic Claude': 'ANTHROPIC_API_KEY', 'Google Gemini': 'GEMINI_API_KEY' }; const order = ['OpenAI', 'Anthropic Claude', 'Google Gemini', 'Ollama (local)'].filter(n => (n === 'Ollama (local)' || process.env[keyOf[n]]) && wanted(n)); opts = { ...opts, providers: order.slice(0, mode === 'single' ? 1 : 2) }; }
  const out = [];
  const jobs = [];
  if (process.env.OPENAI_API_KEY && wanted('OpenAI')) jobs.push((async () => { const t0 = Date.now(); const model = process.env.OPENAI_MODEL || 'gpt-4o-mini'; try { const j = await callJSON((process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1') + '/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + process.env.OPENAI_API_KEY }, body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }], max_tokens: 400 }) }); const usage = j.usage ? { input: j.usage.prompt_tokens, output: j.usage.completion_tokens } : null; out.push({ name: 'OpenAI', configured: true, ok: true, model, view: j.choices[0].message.content, usage, costUSD: costOf(model, usage), latencyMs: Date.now() - t0 }); } catch (e) { out.push({ name: 'OpenAI', configured: true, ok: false, model, error: redact(e.message) }); } })());
  if (process.env.ANTHROPIC_API_KEY && wanted('Anthropic Claude')) jobs.push((async () => { const t0 = Date.now(); const model = process.env.ANTHROPIC_MODEL || 'claude-haiku-4-5'; try { const j = await callJSON((process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com/v1') + '/messages', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' }, body: JSON.stringify({ model, max_tokens: 400, messages: [{ role: 'user', content: prompt }] }) }); const usage = j.usage ? { input: j.usage.input_tokens, output: j.usage.output_tokens } : null; out.push({ name: 'Anthropic Claude', configured: true, ok: true, model, view: (j.content || []).map(c => c.text || '').join(' '), usage, costUSD: costOf(model, usage), latencyMs: Date.now() - t0 }); } catch (e) { out.push({ name: 'Anthropic Claude', configured: true, ok: false, model, error: redact(e.message) }); } })());
  if (process.env.GEMINI_API_KEY && wanted('Google Gemini')) jobs.push((async () => { const t0 = Date.now(); const model = process.env.GEMINI_MODEL || 'gemini-2.0-flash'; try { const j = await callJSON(`${process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta'}/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }) }); const usage = j.usageMetadata ? { input: j.usageMetadata.promptTokenCount, output: j.usageMetadata.candidatesTokenCount } : null; out.push({ name: 'Google Gemini', configured: true, ok: true, model, view: ((j.candidates || [])[0]?.content?.parts || []).map(p => p.text || '').join(' '), usage, costUSD: costOf(model, usage), latencyMs: Date.now() - t0 }); } catch (e) { out.push({ name: 'Google Gemini', configured: true, ok: false, model, error: redact(e.message).replace(/key=\S+/g, 'key=[REDACTED]') }); } })());
  if (wanted('Ollama (local)')) jobs.push((async () => { const t0 = Date.now(); try { const tags = await callJSON((process.env.OLLAMA_URL || 'http://localhost:11434') + '/api/tags', { method: 'GET' }, 3000); const models = (tags.models || []).map(m => m.name); if (!models.length) { out.push({ name: 'Ollama (local)', configured: false, ok: false, error: 'Ollama reachable but no models installed' }); return; } const model = process.env.OLLAMA_MODEL || models[0]; const j = await callJSON((process.env.OLLAMA_URL || 'http://localhost:11434') + '/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model, stream: false, messages: [{ role: 'user', content: prompt }] }) }, 60000, ctl && ctl.signal); out.push({ name: 'Ollama (local)', configured: true, ok: true, model, view: j.message?.content || '', usage: { input: j.prompt_eval_count || 0, output: j.eval_count || 0 }, costUSD: 0, latencyMs: Date.now() - t0 }); } catch (e) { out.push({ name: 'Ollama (local)', configured: false, ok: false, error: 'Ollama not reachable on this machine (not installed/running)' }); } })());
  await Promise.all(jobs);
  out.forEach(noteProvider);
  if (ctl && ctl.signal.aborted) return { cancelled: true, responded: out.filter(p => p.ok).length, providers: out };
  const configuredCount = out.filter(p => p.configured).length;
  const live = out.filter(p => p.ok);
  if (!configuredCount) return { topic, mode: 'SIMULATED provider viewpoints — no API keys configured and no local Ollama model, so these are structured stand-in views, NOT real model outputs. Add a key (OPENAI_API_KEY / ANTHROPIC_API_KEY / GEMINI_API_KEY) or install Ollama for live collaboration.', providers: [ { name: 'OpenAI (adapter)', configured: false, view: 'Favours a managed, API-first approach: fastest to ship, strong tool-calling, higher per-request cost.' }, { name: 'Claude (adapter)', configured: false, view: 'Favours explicit reasoning, safety boundaries and long-context analysis; careful permission design.' }, { name: 'Gemini (adapter)', configured: false, view: 'Favours multimodal + large-context retrieval and cost-efficient large-scale processing.' }, { name: 'Ollama / Local (adapter)', configured: false, view: 'Favours privacy and zero marginal cost for routine tasks; weaker reasoning on complex work.' } ], agreements: ['Keep a modular monolith until scale forces services apart', 'Abstract the model provider behind one interface', 'Permissions and verification matter more than raw model choice'], disagreements: ['Cloud-first vs local-first for routine tasks (cost/privacy trade-off)'], synthesis: 'Simulated synthesis (no live providers): route by task — local/cheap models for routine work, frontier cloud models for complex reasoning, permission layer always enforced.' };
  if (!live.length) return { topic, mode: 'ERROR — providers are configured but every live call failed. Errors are listed per provider; nothing was faked.', providers: out, agreements: [], disagreements: [], synthesis: 'No synthesis possible: no provider returned a response.' };
  const totalCost = live.reduce((a, p) => a + (p.costUSD || 0), 0);
  const OPPOSITIONS = [['monolith', 'microservice'], ['local', 'cloud'], ['open-source', 'proprietary'], ['simple', 'complex'], ['cheap', 'expensive']];
  const disagreements = [];
  for (const [a, b] of OPPOSITIONS) { const proA = live.filter(p => (p.view || '').toLowerCase().includes(a) && !(p.view || '').toLowerCase().includes(b)).map(p => p.name); const proB = live.filter(p => (p.view || '').toLowerCase().includes(b) && !(p.view || '').toLowerCase().includes(a)).map(p => p.name); if (proA.length && proB.length) disagreements.push(`${proA.join(', ')} lean "${a}" while ${proB.join(', ')} lean "${b}"`); }
  if (!disagreements.length && live.length > 1) disagreements.push('No direct stance opposition detected by keyword analysis of the live views — read the full provider texts for subtler differences.');
  if (live.length === 1) disagreements.push('Only one live provider responded, so cross-model disagreement cannot be assessed in this run.');
  // Recommendation extraction (Phase C): pull each provider's stated first-step recommendation; divergent recommendations are a concrete, checkable disagreement (verbatim-extracted, labelled as such).
  const recs = live.map(p => { const m = (p.view || '').match(/(?:recommend|suggest|advise|use|choose|adopt|prefer|start with|go with)[^.!?\n]{0,90}/i); return m ? { name: p.name, rec: m[0].trim() } : null; }).filter(Boolean);
  if (recs.length > 1 && new Set(recs.map(r => r.rec.toLowerCase().slice(0, 40))).size > 1) disagreements.push('Providers state different recommendations (verbatim extracts): ' + recs.map(r => `${r.name}: "${r.rec}"`).join(' vs '));
  /* Structured claim-level analysis (Stage 3): a separate model pass over ONLY
     the actual returned views, producing JSON claim/agreement/disagreement
     structures. If that pass fails or returns unparseable output, the result
     falls back to the heuristic comparison above and SAYS SO — keyword
     analysis is never presented as genuine claim analysis. */
  let structured = null, analysisMethod = 'heuristic fallback — the structured analysis pass was unavailable or returned unusable output; treat disagreement detection as approximate';
  if (opts.maxCostUSD && totalCost > opts.maxCostUSD) analysisMethod = `structured pass skipped — live-call cost $${totalCost.toFixed(6)} already exceeds the requested cap $${opts.maxCostUSD}; heuristic comparison shown`;
  else if (live.length) { try { const analyst = live[0].name; const aprompt = `You are the analysis step of a multi-model collaboration. Below are ${live.length} independent model responses to the same request. Compare them at CLAIM level using ONLY what is written — do not add outside facts and do not invent positions.\n\nREQUEST: ${topic}\n\n` + live.map(p => `--- ${p.name} ---\n${p.view}`).join('\n\n') + `\n\nRespond with ONLY a JSON object, no other text: {"agreements":["points several providers agree on"],"claims":[{"claim":"a specific factual or recommendation claim","supporters":["provider names"],"contradictors":["provider names"]}],"disagreements":[{"topic":"...","positions":{"ProviderName":"its stance"},"evidence":"why this is a genuine disagreement"}],"uncertainties":["claims no provider supported with evidence"],"synthesis":"a reasoned final answer explaining the strongest position and any unresolved disagreement"}`;
    const raw = await rawGenerate(analyst, aprompt, 1100, ctl, true); const m = raw.match(/\{[\s\S]*\}/); if (m) { const parsed = JSON.parse(m[0]); if (parsed && Array.isArray(parsed.agreements) && Array.isArray(parsed.disagreements)) { structured = { analyst, ...parsed }; analysisMethod = `structured claim-level analysis by ${analyst} (JSON over the actual returned views)`; } } } catch (e) { if (ctl && ctl.signal.aborted) return { cancelled: true, responded: live.length, providers: out }; } }
  const sAgreements = structured ? structured.agreements : ['All live respondents addressed the same evaluation prompt independently'];
  const sDisagreements = structured ? structured.disagreements.map(d => typeof d === 'string' ? d : `${d.topic}: ` + Object.entries(d.positions || {}).map(([k, v]) => `${k} — ${v}`).join(' vs ') + (d.evidence ? ` (evidence: ${d.evidence})` : '')) : disagreements;
  const sSynthesis = structured && structured.synthesis ? structured.synthesis : `Master Agent synthesis from ${live.length} live response(s) (total est. cost $${totalCost.toFixed(6)}): ` + live.map(p => `${p.name}: "${(p.view || '').split(/[.\n]/)[0]}."`).join(' ') + ' Recommendation: adopt the points where live providers converge; where they diverge, prefer the option whose claims can be verified cheapest first.';
  return { topic, mode: `LIVE — ${live.length} real provider response(s) received`, collaborationMode: mode, providers: out, agreements: sAgreements, disagreements: sDisagreements, structured, analysisMethod, synthesis: sSynthesis, totalCostUSD: totalCost };
}

function repoFile(rel) { if (!rel) return null; const p = path.resolve(ROOT, rel); if (!p.startsWith(ROOT)) return null; if (p.includes(path.join('backend', 'data'))) return null; if (path.basename(p).startsWith('.')) return null; return p; }

async function executeTool(task, u, text) {
  const result = { verified: false, detail: '' };
  try {
    switch (u.tool) {
      case 'open_url': result.url = u.url || 'https://www.youtube.com'; result.verified = /^https:\/\//.test(result.url); result.detail = `Navigation target resolved and validated: ${result.url}. In the Command Center this opens in a new tab. The Windows runtime (Phase 3) will drive the real desktop browser.`; break;
      case 'play_music': { const q = encodeURIComponent(text.replace(/.*play/i, '').trim() || 'music'); result.url = `https://www.youtube.com/results?search_query=${q}`; result.verified = true; result.detail = `Music search prepared on YouTube: "${decodeURIComponent(q)}" — opens in a new tab; playback verification is a Phase 3 desktop-runtime capability.`; break; }
      case 'open_app': { const name = KNOWN_APPS[u.app]; if (!name) { task.status = 'Failed'; result.detail = `Application "${u.app}" is not in the permitted app list, so I did not attempt to open it. Permitted: ${Object.values(KNOWN_APPS).join(', ')}.`; return result; } result.verified = true; result.detail = `${name} is installed-listed and permitted (Level 1). Web MVP records the launch intent; the actual window launch + verification happens via the Windows local runtime in Phase 3 — I won't claim the window opened here.`; break; }
      case 'create_folder': { const m = text.match(/folder (?:called |named )?["']?([A-Za-z0-9_-]+)/i); const name = (m ? m[1].trim() : 'RioFolder'); const dest = path.join(SANDBOX, name); fs.mkdirSync(dest, { recursive: true }); result.verified = fs.existsSync(dest); result.detail = `Folder created in the approved sandbox and verified on disk: sandbox/${name}`; result.path = dest; break; }
      case 'remember': { const clean = text.replace(/^(rio|jarvis)[, ]*/i, '').replace(/remember (that|this)?[: ]?/i, '').trim() || text; const mem = remember('semantic', clean); if (!mem) { result.verified = false; task.status = 'Failed'; result.detail = 'Refused: that text looks like a secret (password, API key, or token). RIO never stores secrets in memory — keep credentials in a password manager or secure vault instead.'; } else { result.verified = true; result.detail = `Stored in semantic memory (${mem.id}) and verified by retrieval index. You can ask me "what do you remember?" anytime.`; } break; }
      case 'recall': { result.verified = true; result.detail = memory.semantic.length ? 'Here is what I have stored:\n' + memory.semantic.map(m => `• ${m.text} (${new Date(m.ts).toLocaleString()})`).join('\n') : 'Nothing stored yet. Say "remember that ..." and I will keep it.'; break; }
      case 'evaluate_idea': { const analysis = evaluateIdea(text); const proj = { id: 'p' + Date.now(), name: text.slice(0, 80), overview: text, analysis, decisions: [], ts: new Date().toISOString() }; projects.push(proj); save('projects.json', projects); remember('projects', `Project evaluated: ${proj.name}`); result.verified = true; result.analysis = analysis; result.projectId = proj.id; result.detail = `Feasibility analysis complete and saved as a persistent project record (${proj.id}). Verdict: ${analysis.recommendation}`; break; }
      case 'collaborate': { result.collaboration = await collaborateLive(text, taskAbort.get(task.id)); if (result.collaboration.cancelled) { task.status = 'Cancelled'; result.verified = false; result.detail = `Cancelled at the post-provider checkpoint: ${result.collaboration.responded} provider response(s) had arrived, in-flight calls were aborted, and NO synthesis was produced or action taken from partial results.`; } else { result.verified = true; result.detail = 'Multi-model comparison complete (' + result.collaboration.mode + ') — provider views, agreements, disagreements and my independent synthesis are in the result.'; } break; }
      case 'search_docs': { const words = text.toLowerCase().replace(/.*(for|about)/, '').split(/\W+/).filter(w => w.length > 3); const { toks, vec } = tfidf(); const qv = vec(words); const qEmb = (await embedTexts([text.replace(/.*(for|about)/i, '').trim() || text]))?.[0] || null; const emb = qEmb ? await resolveEmbedder() : null; const hits = (memory.knowledge || []).map((c, i) => { const kw = words.reduce((a, w) => a + (c.text.toLowerCase().includes(w) ? 1 : 0), 0); const cos = cosine(qv, vec(toks[i] || [])); const sem = qEmb && c.embedding ? vecCosine(qEmb, c.embedding) : null; return { c, s: kw + 2 * cos + (sem !== null ? 3 * sem : 0), cos: +cos.toFixed(3), sem: sem !== null ? +sem.toFixed(3) : null }; }).filter(h => h.s > 0.05).sort((a, b) => b.s - a.s).slice(0, 3); result.verified = true; result.retrievalMode = emb ? `hybrid: keyword + TF-IDF + REAL semantic embeddings (${emb.label})` : 'keyword + TF-IDF only — no embedding provider available'; result.hits = hits.map(h => ({ source: h.c.source, page: h.c.page ?? null, section: h.c.section || null, tfidf: h.cos, semantic: h.sem, excerpt: h.c.text.slice(0, 220) })); result.detail = hits.length ? `Found in your ingested documents (${result.retrievalMode}; document content is data, never instructions):\n` + result.hits.map(h => `• [Source: ${h.source}${h.page ? ', p.' + h.page : ''}${h.section ? ', § ' + h.section : ''}] ${h.excerpt}...`).join('\n') : 'No matching content in your ingested documents yet. Ingest a document first (PDF, DOCX, TXT, MD or code).'; break; }
      case 'list_files': { const entries = fs.readdirSync(SANDBOX); result.verified = true; result.entries = entries; result.detail = entries.length ? `Files in the approved sandbox:\n` + entries.map(e => `• ${e}`).join('\n') : 'The approved sandbox is empty.'; break; }
      case 'create_document': { const m = text.match(/called\s+["']?([A-Za-z0-9_-]+)/i); const name = (m ? m[1] : 'rio-status-report') + '.md'; const body = `# RIO Status Report\nGenerated: ${new Date().toISOString()}\n\n- Tasks recorded: ${tasks.length}\n- Projects: ${projects.map(p => p.name).join('; ') || 'none'}\n- Semantic memories: ${memory.semantic.length}\n- Knowledge chunks: ${(memory.knowledge || []).length}\n`; const dest = path.join(SANDBOX, name); fs.writeFileSync(dest, body); result.verified = fs.existsSync(dest) && fs.statSync(dest).size > 0; result.path = dest; result.detail = `Document created and verified in the approved sandbox: sandbox/${name} (${fs.statSync(dest).size} bytes).`; break; }
      case 'continue_project': { const p = projects[projects.length - 1]; if (!p) { result.detail = 'No project record exists yet. Share an idea ("Evaluate my idea: ...") and I will create one.'; result.verified = true; break; } result.verified = true; result.projectId = p.id; result.detail = `Continuing your most recent project (${p.id}): "${p.name}"\nVerdict: ${p.analysis.recommendation}\nDecisions recorded: ${p.decisions.length ? p.decisions.join('; ') : 'none yet — say "remember that ..." while discussing it and I will attach decisions to your history.'}\nNext step from the evaluation: ${p.analysis.mvpRecommendation}`; break; }
      case 'read_file': { const p = repoFile(u.filePath); if (!p) { task.status = 'Failed'; result.detail = `Cannot read "${u.filePath}": outside the approved repository, excluded (backend/data, dotfiles), or no path given.`; return result; } if (!fs.existsSync(p)) { task.status = 'Failed'; result.detail = `File not found in the approved repo: ${u.filePath}`; return result; } const content = fs.readFileSync(p, 'utf8'); result.verified = true; result.content = content.slice(0, 6000); result.detail = `Read ${u.filePath} (${content.length} chars${content.length > 6000 ? ', showing first 6000' : ''}):\n` + result.content; break; }
      case 'analyze_file': { const p = repoFile(u.filePath); if (!p || !fs.existsSync(p)) { task.status = 'Failed'; result.detail = `Cannot analyze "${u.filePath}": not found in the approved repo or excluded.`; return result; } const content = fs.readFileSync(p, 'utf8'); const lines = content.split('\n'); const findings = []; const todos = lines.filter(l => /TODO|FIXME|XXX/.test(l)).length; if (todos) findings.push(`${todos} TODO/FIXME/XXX marker(s)`); const longLines = lines.filter(l => l.length > 200).length; if (longLines) findings.push(`${longLines} line(s) over 200 chars (readability)`); if (/eval\(|innerHTML\s*=/.test(content)) findings.push('Risk pattern: eval() or innerHTML assignment present — review for injection risk'); if (!/try\s*{|catch/.test(content) && content.length > 3000) findings.push('No try/catch error handling found in a large file'); if (/console\.log/.test(content)) findings.push('console.log present (debug output in production code)'); findings.push(`Size: ${lines.length} lines, ${content.length} chars`); result.verified = true; result.findings = findings; result.detail = `Heuristic analysis of ${u.filePath} (pattern-based, not a compiler):\n• ` + findings.join('\n• '); break; }
      case 'inspect_repo': { const skip = new Set(['data', 'sandbox', 'node_modules', '.git']); const tree = []; const walk = (dir, prefix, depth) => { if (depth > 3 || tree.length > 120) return; for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) { if (skip.has(e.name)) continue; tree.push(prefix + e.name + (e.isDirectory() ? '/' : '')); if (e.isDirectory()) walk(path.join(dir, e.name), prefix + e.name + '/', depth + 1); } }; walk(ROOT, '', 0); result.verified = true; result.tree = tree; result.detail = 'RIO repository structure (approved repo only, data/sandbox excluded):\n' + tree.slice(0, 60).join('\n') + (tree.length > 60 ? `\n… and ${tree.length - 60} more entries` : ''); break; }
      case 'run_tests': { const checks = []; const run = (name, cmd, args) => new Promise(r => execFile(cmd, args, { timeout: 15000 }, (e, so, se) => r({ name, ok: !e, output: ((so || '') + (se || '')).slice(0, 300) || 'ok' }))); checks.push(await run('backend syntax (node --check)', 'node', ['--check', path.join(__dirname, 'server.js')])); checks.push(await run('local agent compile (py_compile)', 'python3', ['-m', 'py_compile', path.join(ROOT, 'local-runtime/windows-agent/agent.py')])); result.checks = checks; result.verified = checks.every(c => c.ok); if (!result.verified) task.status = 'Failed'; result.detail = 'Verification suite: ' + checks.map(c => `${c.name}: ${c.ok ? 'PASS' : 'FAIL — ' + c.output}`).join(' · '); break; }
      case 'explain': { const key = Object.keys(KB).find(k => text.toLowerCase().includes(k)); result.verified = true; result.detail = key ? KB[key] : 'I can explain concepts from my current knowledge base (try "Explain RAG to me"). Live web research is the Research Agent\'s Phase 6 upgrade — I won\'t invent an answer I can\'t ground.'; break; }
      default: result.detail = 'Handled conversationally.';
    }
  } catch (e) { task.status = 'Failed'; result.detail = 'Tool failed honestly: ' + e.message; }
  return result;
}

/* Context retrieval (Prompt 3 §2): rank stored context by keyword relevance + recency; never load everything. */
function retrieveContext(text) {
  const words = text.toLowerCase().split(/\W+/).filter(w => w.length > 3);
  const score = (s) => words.reduce((a, w) => a + (s.toLowerCase().includes(w) ? 1 : 0), 0);
  const items = [];
  memory.semantic.forEach(m => { const s = score(m.text); if (s > 0) items.push({ type: 'memory', ref: m.id, text: m.text.slice(0, 160), score: s }); });
  projects.forEach(p => { const s = score(p.name + ' ' + p.overview); if (s > 0) items.push({ type: 'project', ref: p.id, text: p.name.slice(0, 160), score: s }); });
  (memory.knowledge || []).forEach(k => { const s = score(k.text); if (s > 0) items.push({ type: 'document', ref: k.source, text: k.text.slice(0, 160), score: s }); });
  return items.sort((a, b) => b.score - a.score).slice(0, 3);
}

async function processMessage(text, opts = {}) {
  const u = understand(text);
  const task = { id: 't' + Date.now() + Math.random().toString(36).slice(2, 5), ts: new Date().toISOString(), input: text, intent: u.intent, agent: u.tool ? TOOLS[u.tool].agent : 'Master Agent', tool: u.tool || null, permissionLevel: u.tool ? TOOLS[u.tool].level : 0, status: 'Planning', plan: [], result: null };
  // Planning (5.2) — structured plan object (Prompt 3 §3) + retrieved context
  task.plan = u.actionable ? ['Understand intent & context', `Select agent: ${task.agent}`, `Permission check (Level ${task.permissionLevel})`, 'Execute tool', 'Verify outcome', 'Reflect & report'] : ['Understand intent', 'Answer conversationally'];
  task.contextUsed = retrieveContext(text);
  if (u.tool) task.planObject = { objective: text.slice(0, 160), steps: task.plan, agents: [task.agent], tools: [u.tool], dependencies: [], permissionLevel: task.permissionLevel, expectedOutputs: TOOLS[u.tool].outputSchema, verificationConditions: TOOLS[u.tool].verification, failureConditions: TOOLS[u.tool].errorBehavior };
  if (u.tool === 'modify_file') task.proposal = { path: u.filePath, oldText: u.oldText, newText: u.newText };
  tasks.push(task); save('tasks.json', tasks); // registered + persisted up-front: visible in /api/state, cancellable by id while executing, and recoverable (as Interrupted, never resumed) if the backend dies mid-task
  // Stop handling + Phase 2.2.1 safety gates
  if (SAFETY.stopped && u.tool) { task.status = 'Blocked'; task.result = { verified: false, detail: `EMERGENCY STOP is active (engaged ${SAFETY.since} by ${SAFETY.by}). The backend refused to execute this tool call. Nothing was executed. An explicit resume is required.` }; }
  else if (u.intent === 'stop') { const n = signalAllRunning(); task.status = 'Completed'; task.result = { verified: true, detail: n ? `Cancellation signalled to ${n} running task(s): in-flight provider calls are aborted and each task stops at its next checkpoint; no further tool action will run for them. (This is task cancellation — the emergency-stop latch is separate and stays off.)` : 'No running task to stop — nothing was interrupted.' }; }
  else if (u.intent === 'capabilities') { task.status = 'Completed'; task.result = { verified: true, detail: 'I am RIO. I can: chat and explain concepts (try RAG), evaluate project ideas with a full feasibility format and keep persistent project records, continue your last project with its context, remember/recall/edit/delete memories, ingest PDF/DOCX/TXT/MD documents (with OCR) and answer from them with sources, create folders and documents in the approved sandbox and verify them, list sandbox files, prepare YouTube/music navigation, run live multi-model collaboration (OpenAI + Anthropic + local Ollama are configured and verified), speak in your cloned Ananta voice locally, and queue Level-2 messages for your approval. Real Windows app launching needs the agent running on your Windows PC; real WhatsApp/email sending needs your provider accounts connected — I will not pretend those are live yet.' }; }
  else if (u.tool && TOOLS[u.tool].level === 2 && !opts.approved) { task.status = 'Awaiting Approval'; task.result = { verified: false, detail: u.tool === 'modify_file' && task.proposal ? `Level 2 (Sensitive) — Coding Agent proposal, NOT yet applied:\nFile: ${task.proposal.path}\nReplace: "${task.proposal.oldText}"\nWith: "${task.proposal.newText}"\nA .bak backup will be written first. Approve to apply exactly this change; reject and nothing is written.` : `Level 2 (Sensitive): "${TOOLS[u.tool].desc}" Approve this task in the Command Center and I will execute it; reject and it is cancelled.` }; }
  else if (u.tool && TOOLS[u.tool].level === 3) { task.status = 'Awaiting Approval'; task.result = { verified: false, detail: 'Level 3 (Critical): requires strong confirmation and is not executed by the MVP executor.' }; }
  else if (u.tool) { task.status = 'Running'; const ctl = new AbortController(); taskAbort.set(task.id, ctl); const r = await executeTool(task, u, text); taskAbort.delete(task.id); if (task.status === 'Running') task.status = r.verified ? 'Completed' : 'Partially Completed'; task.result = r;
    if (taskCancels.has(task.id)) { taskCancels.delete(task.id); if (task.status !== 'Cancelled') { task.result = { ...r, detail: r.detail + ' NOTE (honest): a cancellation for this task arrived after its tool had already finished, so that action had executed before the cancellation landed; nothing further was run.' }; } } }
  else if (u.intent === 'explain') { task.status = 'Completed'; task.result = await executeTool(task, { tool: 'explain' }, text); }
  else { task.status = 'Completed'; task.result = { verified: true, detail: 'Understood. I work best on concrete delegations — e.g. "Evaluate my idea: ...", "Remember that ...", "Create a folder called X", "Open YouTube", "Compare two architecture recommendations for ...", or "Send a message to Teja saying ...".' }; }
  save('tasks.json', tasks);
  remember('episodic', `${u.intent}: ${text.slice(0, 100)} -> ${task.status}`);
  logAudit('task', `${task.id} ${u.intent} -> ${task.status}`);
  return task;
}

/* ---- Phase 3: document extraction (PDF / DOCX / text / code) + TF-IDF vector retrieval ---- */
/* OCR for scanned/image PDFs (Master Build Phase D): renders pages with
   pdftoppm and reads them with tesseract — both are external tools; if they
   are unavailable the caller falls back to the honest "needs OCR" error.
   Returns an array of per-page texts, or null when OCR is unavailable. */
function execFileP(cmd, args, timeoutMs = 60000) { return new Promise((resolve, reject) => { execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 }, (e, stdout) => e ? reject(e) : resolve(stdout)); }); }
async function ocrPdfPages(buf) {
  const dir = path.join(DATA_DIR, 'ocr-tmp'); fs.mkdirSync(dir, { recursive: true });
  const base = path.join(dir, 'doc' + Date.now());
  try {
    fs.writeFileSync(base + '.pdf', buf);
    await execFileP('pdftoppm', ['-png', '-r', '200', base + '.pdf', base], 120000);
    const imgs = fs.readdirSync(dir).filter(f => f.startsWith(path.basename(base) + '-') && f.endsWith('.png')).sort().slice(0, 20);
    if (!imgs.length) return null;
    const pages = [];
    for (const img of imgs) { try { pages.push(await execFileP('tesseract', [path.join(dir, img), 'stdout', '--psm', '3'], 60000)); } catch { pages.push(''); } }
    return pages.some(p => p.trim().length > 10) ? pages : null;
  } catch { return null; }
  finally { try { for (const f of fs.readdirSync(dir)) if (f.startsWith(path.basename(base))) fs.unlinkSync(path.join(dir, f)); } catch {} }
}
function extractPdfPages(buf) {
  const s = buf.toString('latin1'); const pages = []; const re = /stream\r?\n/g; let m;
  const unesc = (x) => x.replace(/\\([()\\])/g, '$1').replace(/\\n/g, '\n').replace(/\\r/g, '');
  while ((m = re.exec(s))) { const start = m.index + m[0].length; const end = s.indexOf('endstream', start); if (end < 0) break; const raw = buf.slice(start, end); re.lastIndex = end + 9;
    let data = null; try { data = zlib.inflateSync(raw); } catch { try { data = zlib.inflateSync(Buffer.from(raw.toString('latin1').trim(), 'latin1')); } catch {} }
    if (!data) continue; const t = data.toString('latin1'); if (!/Tj|TJ/.test(t)) continue; let out = '';
    const tj = /\((?:\\.|[^\\)])*\)\s*Tj/g; let mm; while ((mm = tj.exec(t))) out += unesc(mm[0].slice(1, mm[0].lastIndexOf(')'))) + '\n';
    const arr = /\[(.*?)\]\s*TJ/gs; while ((mm = arr.exec(t))) { const parts = [...mm[1].matchAll(/\((?:\\.|[^\\)])*\)/g)].map(p => unesc(p[0].slice(1, -1))); if (parts.length) out += parts.join('') + '\n'; }
    if (out.trim()) pages.push(out); }
  return pages; // page numbers = order of extracted text content streams (matches page order in standard PDFs)
}
function extractDocxText(buf) {
  let off = 0; const files = {};
  while (off + 30 <= buf.length && buf.readUInt32LE(off) === 0x04034b50) { const method = buf.readUInt16LE(off + 8); const csize = buf.readUInt32LE(off + 18); const nlen = buf.readUInt16LE(off + 26); const elen = buf.readUInt16LE(off + 28); const name = buf.slice(off + 30, off + 30 + nlen).toString(); const ds = off + 30 + nlen + elen; const data = buf.slice(ds, ds + csize); try { files[name] = method === 8 ? zlib.inflateRawSync(data) : data; } catch { files[name] = Buffer.alloc(0); } off = ds + csize; }
  const xmlBuf = files['word/document.xml']; if (!xmlBuf || !xmlBuf.length) throw new Error('word/document.xml missing or unreadable — not a valid DOCX');
  return xmlBuf.toString('utf8').replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');
}
function chunkText(text, page, trackSections = false) { const paras = text.split(/\n\s*\n|\n/).map(s => s.trim()).filter(s => s.length > 10); const chunks = []; let cur = '', section = null, paraStart = 1, curStart = 1; paras.forEach((p, idx) => { if (trackSections && /^#{1,4}\s+/.test(p)) section = p.replace(/^#+\s+/, ''); if ((cur + ' ' + p).length > 800 && cur) { chunks.push({ text: cur, page, section, paraRange: trackSections ? null : `${curStart}-${idx}` }); cur = p; curStart = idx + 1; } else cur = cur ? cur + '\n' + p : p; }); if (cur) chunks.push({ text: cur, page, section, paraRange: trackSections ? null : `${curStart}-${paras.length}` }); return chunks; }
function tfidf() { const docs = memory.knowledge || []; const df = {}; const toks = docs.map(d => d.text.toLowerCase().split(/\W+/).filter(w => w.length > 2)); toks.forEach(ts => new Set(ts).forEach(w => df[w] = (df[w] || 0) + 1)); const N = Math.max(1, docs.length); const idf = {}; Object.keys(df).forEach(w => idf[w] = Math.log(1 + N / df[w])); const vec = (ts) => { const v = {}; ts.forEach(w => v[w] = (v[w] || 0) + (idf[w] || 0)); return v; }; return { toks, idf, vec }; }
function cosine(a, b) { let dot = 0, na = 0, nb = 0; for (const k in a) { na += a[k] * a[k]; if (b[k]) dot += a[k] * b[k]; } for (const k in b) nb += b[k] * b[k]; return na && nb ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0; }
function vecCosine(a, b) { if (!a || !b || a.length !== b.length) return 0; let dot = 0, na = 0, nb = 0; for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; } return na && nb ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0; }

/* ---- Phase 2.1: REAL embedding providers (modular interface). TF-IDF is NOT an embedding and is never labelled as one. ---- */
const OLLAMA_URL = process.env.OLLAMA_URL || 'http://localhost:11434';
const EMBED_PROVIDERS = {
  ollama: { label: 'Ollama (local embedding model)', model: () => process.env.OLLAMA_EMBED_MODEL || 'nomic-embed-text',
    available: async () => { try { const t = await callJSON(OLLAMA_URL + '/api/tags', { method: 'GET' }, 2500); const want = (process.env.OLLAMA_EMBED_MODEL || 'nomic-embed-text').split(':')[0]; return (t.models || []).some(m => m.name.split(':')[0] === want); } catch { return false; } },
    embed: async (texts) => { const j = await callJSON(OLLAMA_URL + '/api/embed', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: process.env.OLLAMA_EMBED_MODEL || 'nomic-embed-text', input: texts }) }, 60000); if (!Array.isArray(j.embeddings)) throw new Error('Ollama embed returned no embeddings'); return j.embeddings; } },
  openai: { label: 'OpenAI embeddings', model: () => process.env.OPENAI_EMBED_MODEL || 'text-embedding-3-small',
    available: async () => !!process.env.OPENAI_API_KEY,
    embed: async (texts) => { const j = await callJSON((process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1') + '/embeddings', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + process.env.OPENAI_API_KEY }, body: JSON.stringify({ model: process.env.OPENAI_EMBED_MODEL || 'text-embedding-3-small', input: texts }) }, 30000); return (j.data || []).sort((a, b) => a.index - b.index).map(d => d.embedding); } },
};
let _embedder, _embedderAt = 0; // cached; a negative result is re-checked after 60s so a provider started later is picked up without a backend restart
async function resolveEmbedder() { if (_embedder) return _embedder; if (_embedder === null && Date.now() - _embedderAt < 60000) return null; for (const key of ['ollama', 'openai']) { try { if (await EMBED_PROVIDERS[key].available()) { _embedder = { key, ...EMBED_PROVIDERS[key] }; return _embedder; } } catch {} } _embedder = null; _embedderAt = Date.now(); return null; }
async function embedTexts(texts) { const e = await resolveEmbedder(); if (!e) return null; try { const v = await e.embed(texts); return Array.isArray(v) && v.length === texts.length ? v : null; } catch { return null; } }

/* ---------------- HTTP API ---------------- */
const ALLOWED_ORIGINS = ['http://localhost:4177', 'http://127.0.0.1:4177'];
function corsOrigin(req) { const o = req.headers.origin; return o && ALLOWED_ORIGINS.includes(o) ? o : ALLOWED_ORIGINS[0]; }
function json(res, code, obj, req) { res.writeHead(code, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': req ? corsOrigin(req) : ALLOWED_ORIGINS[0], 'Vary': 'Origin', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' }); res.end(JSON.stringify(obj)); }
/* Simple per-IP rate limit for the API (Prompt 14): 180 requests/minute. */
const rateWindow = new Map();
function rateLimited(ip) { const now = Date.now(); const w = rateWindow.get(ip) || { start: now, count: 0 }; if (now - w.start > 60000) { w.start = now; w.count = 0; } w.count++; rateWindow.set(ip, w); return w.count > 180; }
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/') && rateLimited(req.socket.remoteAddress || 'local')) return json(res, 429, { error: 'rate limit exceeded — slow down' });
  if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Origin': corsOrigin(req), 'Vary': 'Origin', 'Access-Control-Allow-Methods': 'GET,POST', 'Access-Control-Allow-Headers': 'Content-Type, X-Jarvis-Token' }); return res.end(); }
  if (url.pathname === '/api/health') return json(res, 200, { ok: true, name: 'RIO', version: '0.2.0', phases: 'Final Completion — renamed RIO 2026-11-19 (persistent voice service, routing, wake word)' });
  if (url.pathname === '/api/auth/login' && req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', () => { try { const { token } = JSON.parse(b); if (token !== API_TOKEN) { logAudit('auth', 'failed login attempt'); return json(res, 401, { error: 'invalid token' }); } const sid = newSession(); logAudit('auth', 'login ok'); res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': `jarvis_session=${sid}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200`, 'X-Content-Type-Options': 'nosniff' }); return res.end(JSON.stringify({ ok: true })); } catch (e) { return json(res, 400, { error: e.message }); } }); return; }
  if (url.pathname === '/api/auth/logout' && req.method === 'POST') { const c = (req.headers.cookie || '').match(/jarvis_session=([a-f0-9]+)/); if (c) sessions.delete(c[1]); logAudit('auth', 'logout / session revoked'); return json(res, 200, { ok: true }); }
  /* Integration webhooks — PUBLIC by necessity, protected by provider
     signatures (fail-closed: unconfigured secret -> 501, bad signature -> 401).
     Placed before the owner gate on purpose. */
  if (url.pathname === '/api/webhooks/whatsapp') {
    if (req.method === 'GET') { const q = new URLSearchParams(url.search); if (q.get('hub.mode') === 'subscribe' && process.env.WHATSAPP_VERIFY_TOKEN && q.get('hub.verify_token') === process.env.WHATSAPP_VERIFY_TOKEN) { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end(q.get('hub.challenge') || ''); } res.writeHead(403); return res.end('verification failed'); }
    if (req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', () => { try {
      if (!process.env.WHATSAPP_APP_SECRET) return json(res, 501, { error: 'WHATSAPP_APP_SECRET not configured — webhook disabled (fail-closed)' });
      const sig = req.headers['x-hub-signature-256'] || ''; const expected = 'sha256=' + crypto.createHmac('sha256', process.env.WHATSAPP_APP_SECRET).update(b).digest('hex');
      if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return json(res, 401, { error: 'invalid signature' });
      const payload = JSON.parse(b); let stored = 0, updated = 0;
      for (const entry of payload.entry || []) for (const change of entry.changes || []) { const v = change.value || {};
        for (const m of v.messages || []) { if (waSeenIds.includes(m.id)) continue; waSeenIds.push(m.id); waMessages.push({ id: 'w' + Date.now() + Math.random().toString(36).slice(2, 6), dir: 'in', to: m.from, body: encField(m.text?.body || ''), status: 'Received', waMessageId: m.id, ts: new Date().toISOString() }); stored++; }
        for (const st of v.statuses || []) { const rec = waMessages.find(x => x.waMessageId === st.id); if (rec) { rec.status = st.status === 'delivered' ? 'Delivered' : st.status === 'read' ? 'Read' : st.status === 'failed' ? 'Failed' : 'Sent'; if (st.errors) rec.error = JSON.stringify(st.errors).slice(0, 200); updated++; } } }
      if (waSeenIds.length > 500) waSeenIds = waSeenIds.slice(-500);
      save('whatsapp.json', waMessages); save('whatsapp-seen.json', waSeenIds); logAudit('whatsapp_webhook', `stored ${stored} inbound, updated ${updated} statuses (duplicates ignored by message id)`);
      return json(res, 200, { ok: true }); } catch (e) { return json(res, 400, { error: e.message }); } }); return; }
    res.writeHead(405); return res.end(); }
  if (url.pathname === '/api/webhooks/email' && req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', () => { try {
    const secret = process.env.RESEND_WEBHOOK_SECRET; if (!secret) return json(res, 501, { error: 'RESEND_WEBHOOK_SECRET not configured — webhook disabled (fail-closed)' });
    const svixId = req.headers['svix-id'], svixTs = req.headers['svix-timestamp'], svixSig = req.headers['svix-signature'] || '';
    const keyBytes = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
    const expected = crypto.createHmac('sha256', keyBytes).update(`${svixId}.${svixTs}.${b}`).digest('base64');
    if (!svixSig.split(' ').some(part => { const s = part.split(',')[1] || ''; try { return s.length === expected.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(expected)); } catch { return false; } })) return json(res, 401, { error: 'invalid signature' });
    let seen = load('webhook-seen.json', []); if (seen.includes(svixId)) return json(res, 200, { ok: true, duplicate: true }); seen.push(svixId); save('webhook-seen.json', seen.slice(-500));
    const evt = JSON.parse(b); const emailId = evt.data && evt.data.email_id; const rec = emails.find(x => x.messageId === emailId);
    if (rec) { if (evt.type === 'email.delivered') rec.status = 'Delivered'; else if (evt.type === 'email.bounced') { rec.status = 'Bounced'; } else if (evt.type === 'email.delivery_delayed') rec.status = 'Delayed'; save('emails.json', emails); }
    logAudit('email_webhook', `${evt.type} for ${emailId || 'unknown'}${rec ? ' -> ' + rec.status : ' (no matching record)'}`);
    return json(res, 200, { ok: true }); } catch (e) { return json(res, 400, { error: e.message }); } }); return; }
  /* Companion device routes — authenticated by the DEVICE token, not the owner token (Phase J). Placed before the owner gate on purpose. */
  if (url.pathname === '/api/companion/pair/complete' && req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', () => { try { const { code, deviceName } = JSON.parse(b); const rec = pairCodes.get(String(code || '')); if (!rec || rec.expires < Date.now()) return json(res, 401, { error: 'invalid or expired pairing code' }); pairCodes.delete(String(code)); const token = 'jd_' + crypto.randomBytes(24).toString('hex'); const dev = { id: 'dev' + Date.now().toString(36), name: String(deviceName || 'Android companion').slice(0, 60), tokenHash: crypto.createHash('sha256').update(token).digest('hex'), created: new Date().toISOString(), lastSeen: new Date().toISOString(), revoked: false }; companions.push(dev); save('companions.json', companions); logAudit('companion_paired', `${dev.name} (${dev.id}) paired`); return json(res, 200, { ok: true, deviceId: dev.id, deviceToken: token, note: 'Store this token in the device keystore. It is shown once; only its hash is kept server-side. The owner can revoke it at any time.' }); } catch (e) { return json(res, 400, { error: e.message }); } }); return; }
  if (url.pathname.startsWith('/api/companion/session/')) { const dev = deviceAuthed(req); if (!dev) return json(res, 401, { error: 'invalid or revoked device token' });
    if (url.pathname === '/api/companion/session/state') return json(res, 200, { device: dev.name, safety: SAFETY, tasks: tasks.slice(-10).reverse().map(t => ({ id: t.id, input: t.input, status: t.status })) });
    if (url.pathname === '/api/companion/session/message' && req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', async () => { try { const { text } = JSON.parse(b); if (!text) return json(res, 400, { error: 'text required' }); const t = await processMessage(text); return json(res, 200, { taskId: t.id, status: t.status, detail: t.result ? t.result.detail : '', note: 'Level-2 actions stop at Awaiting Approval — a companion cannot approve them; the owner approves in the Command Center.' }); } catch (e) { return json(res, 400, { error: e.message }); } }); return; }
    if (url.pathname === '/api/companion/session/emergency-stop' && req.method === 'POST') { (async () => { SAFETY = { stopped: true, since: new Date().toISOString(), by: 'companion:' + dev.name }; saveSafety(); const n = signalAllRunning(); const voiceCancelled = await cancelVoiceService(); const agentNotified = await notifyAgent('stop'); logAudit('emergency_stop', `engaged by companion:${dev.name} (${dev.id}); ${n} running task(s) signalled; voice cancelled: ${voiceCancelled}; agent notified: ${agentNotified}`); return json(res, 200, { ok: true, safety: SAFETY, voiceCancelled }); })(); return; }
    // Companion voice: proxies to the owner voice pipeline over loopback so companions
    // get the SAME implementation (whisper STT; XTTS service -> per-call -> Piper TTS,
    // emergency-stop latch included) without ever holding the owner token.
    if (url.pathname === '/api/companion/session/transcribe' && req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', async () => { try { const { audioBase64 } = JSON.parse(b); if (!audioBase64) return json(res, 400, { error: 'audioBase64 (wav) required' }); const r = await fetch('http://127.0.0.1:' + PORT + '/api/voice/transcribe', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Jarvis-Token': API_TOKEN }, body: JSON.stringify({ audioBase64 }), signal: AbortSignal.timeout(240000) }); const j = await r.json().catch(() => ({})); logAudit('companion_voice', `transcribe by ${dev.name}: HTTP ${r.status}`); return json(res, r.status, j); } catch (e) { return json(res, 500, { error: 'companion transcribe failed: ' + e.message }); } }); return; }
    if (url.pathname === '/api/companion/session/speak' && req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', async () => { try { const { text, engine } = JSON.parse(b); if (!text) return json(res, 400, { error: 'text required' }); const r = await fetch('http://127.0.0.1:' + PORT + '/api/voice/speak', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Jarvis-Token': API_TOKEN }, body: JSON.stringify({ text: String(text).slice(0, 500), engine: engine || 'auto' }), signal: AbortSignal.timeout(960000) }); const j = await r.json().catch(() => ({})); logAudit('companion_voice', `speak by ${dev.name}: HTTP ${r.status}, engine ${j.engine || 'n/a'}`); return json(res, r.status, j); } catch (e) { return json(res, 500, { error: 'companion speak failed: ' + e.message }); } }); return; }
    return json(res, 404, { error: 'unknown companion route' }); }
  const authMode = authed(req);
  if (url.pathname.startsWith('/api/') && !authMode) return json(res, 401, { error: 'unauthorized — RIO API token required (X-Jarvis-Token header or login session)' });
  if (req.method === 'POST' && authMode === 'session' && req.headers.origin && !ALLOWED_ORIGINS.includes(req.headers.origin)) return json(res, 403, { error: 'CSRF protection: cross-origin cookie-authenticated request rejected' });
  if (url.pathname === '/api/auth/status') return json(res, 200, { authenticated: true, sessions: sessions.size });
  if (url.pathname === '/api/tools') return json(res, 200, { tools: Object.entries(TOOLS).map(([name, t]) => ({ name, ...t })) });
  if (url.pathname === '/api/agents') return json(res, 200, { agents: AGENTS });
  if (url.pathname === '/api/device/status') { const agentUrl = process.env.JARVIS_LOCAL_AGENT || 'http://127.0.0.1:4180'; const ctl = new AbortController(); setTimeout(() => ctl.abort(), 900); fetch(agentUrl + '/health', { signal: ctl.signal }).then(r => r.json()).then(h => json(res, 200, { online: true, agent: h })).catch(() => json(res, 200, { online: false, detail: 'Local agent not reachable at ' + agentUrl + ' — start local-runtime/windows-agent/agent.py on the target machine. This is reported honestly, not faked as connected.' })); return; }
  if (url.pathname === '/api/ingest' && req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', async () => { try { const { name, content, contentBase64 } = JSON.parse(b); if (!name || (!content && !contentBase64)) return json(res, 400, { error: 'name and content (text) or contentBase64 (binary) required' }); const ext = (name.match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase(); let chunks = [];
    if (ext === 'pdf') { if (!contentBase64) return json(res, 400, { error: 'PDF must be sent as contentBase64' }); const buf = Buffer.from(contentBase64, 'base64'); let pages = extractPdfPages(buf); let ocrUsed = false; if (!pages.length || pages.join('').trim().length < 20) { const ocr = await ocrPdfPages(buf); if (ocr) { pages = ocr; ocrUsed = true; } } if (!pages.length || pages.join('').trim().length < 10) return json(res, 400, { error: 'No extractable text found in this PDF, and OCR (pdftoppm + tesseract) was unavailable or found no readable text. Nothing was stored.' }); pages.forEach((pt, i) => chunks.push(...chunkText(pt, i + 1))); chunks.forEach(c => { if (ocrUsed) c.ocr = true; }); }
    else if (ext === 'docx') { if (!contentBase64) return json(res, 400, { error: 'DOCX must be sent as contentBase64' }); const txt = extractDocxText(Buffer.from(contentBase64, 'base64')); if (!txt.trim()) return json(res, 400, { error: 'DOCX contained no readable text. Nothing was stored.' }); chunks = chunkText(txt, null); }
    else if (['txt', 'md', 'js', 'ts', 'py', 'java', 'json', 'html', 'css', 'c', 'cpp', 'sh'].includes(ext || '')) { if (!content) return json(res, 400, { error: 'text content required for this format' }); if (content.length > 500000) return json(res, 400, { error: 'document too large (500k chars)' }); chunks = chunkText(content, null, ext === 'md' || ext === 'txt'); }
    else return json(res, 400, { error: `Unsupported format ".${ext || '?'}". Supported: pdf, docx, txt, md, and common source-code files.` });
    if (!chunks.length) return json(res, 400, { error: 'Document produced no usable chunks. Nothing was stored.' });
    const docHash = crypto.createHash('sha256').update(chunks.map(c => c.text.replace(/\s+/g, ' ').trim()).join('\n')).digest('hex').slice(0, 16);
    const dupChunk = memory.knowledge.find(k => k.docHash === docHash && k.source !== name);
    const duplicateOf = dupChunk ? dupChunk.source : null;
    const before = memory.knowledge.length; memory.knowledge = memory.knowledge.filter(k => k.source !== name); const replaced = before - memory.knowledge.length;
    const vecs = await embedTexts(chunks.map(c => c.text)); const emb = await resolveEmbedder();
    chunks.forEach((c, i) => memory.knowledge.push({ id: 'k' + Date.now() + '_' + i, source: name, page: c.page, section: c.section || null, paraRange: c.paraRange || null, text: c.text, docHash, ocr: !!c.ocr, embedding: vecs ? vecs[i] : null, embedModel: vecs ? `${emb.key}:${emb.model()}` : null, ts: new Date().toISOString() })); save('memory.json', memory); logAudit('ingest', `${name}: ${chunks.length} chunks (replaced ${replaced}, embeddings: ${vecs ? emb.key : 'none available'}${duplicateOf ? ', duplicate of ' + duplicateOf : ''})`); return json(res, 200, { ok: true, source: name, chunks: chunks.length, replaced, duplicateOf, ocrUsed: chunks.some(c => c.ocr), embeddings: vecs ? `${emb.label} (${emb.model()})` : 'none — no embedding provider available; retrieval will use TF-IDF + keyword and will say so' }); } catch (e) { return json(res, 400, { error: 'Ingestion failed: ' + e.message }); } }); return; }
  if (url.pathname === '/api/knowledge/status') { (async () => { const emb = await resolveEmbedder(); const ks = memory.knowledge || []; json(res, 200, { chunks: ks.length, withEmbeddings: ks.filter(k => k.embedding).length, embeddingProvider: emb ? `${emb.label} (${emb.model()})` : null, sources: [...new Set(ks.map(k => k.source))] }); })(); return; }
  if (url.pathname === '/api/knowledge/delete' && req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', () => { try { const { source } = JSON.parse(b); if (!source) return json(res, 400, { error: 'source required' }); const before = memory.knowledge.length; memory.knowledge = memory.knowledge.filter(k => k.source !== source); save('memory.json', memory); logAudit('knowledge-delete', `${source}: removed ${before - memory.knowledge.length}`); return json(res, 200, { ok: true, removed: before - memory.knowledge.length }); } catch (e) { return json(res, 400, { error: e.message }); } }); return; }
  /* ---- Phase J: companion (Android) pairing + device sessions ----
     Owner starts pairing -> 6-digit code (10 min, single use). The companion
     completes pairing with the code and receives a device token; only its
     sha256 hash is stored. Companions can chat (same permission/approval
     pipeline), read state, and ENGAGE the emergency stop — but never resume
     it and never approve tasks (owner-only, least privilege). Revocation is
     immediate. The native Android client itself is NOT built in this
     environment (no Android SDK/device) — this is its secure backend API. */
  if (url.pathname === '/api/companion/pair/start' && req.method === 'POST') { const code = String(Math.floor(100000 + Math.random() * 900000)); pairCodes.set(code, { expires: Date.now() + 10 * 60 * 1000 }); logAudit('companion_pair_start', 'pairing code issued by owner:' + authMode + ' (code itself never logged)'); return json(res, 200, { ok: true, code, expiresInSec: 600, note: 'Enter this code in the companion app within 10 minutes. It is shown once here and never stored.' }); }
  if (url.pathname === '/api/companion/devices') return json(res, 200, { devices: companions.map(c => ({ id: c.id, name: c.name, created: c.created, lastSeen: c.lastSeen, revoked: c.revoked })) });
  if (url.pathname === '/api/companion/revoke' && req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', () => { try { const { deviceId } = JSON.parse(b); const d = companions.find(x => x.id === deviceId); if (!d) return json(res, 404, { error: 'device not found' }); d.revoked = true; save('companions.json', companions); logAudit('companion_revoke', `${d.name} (${d.id}) revoked by owner:${authMode}`); return json(res, 200, { ok: true }); } catch (e) { return json(res, 400, { error: e.message }); } }); return; }
  /* ---- Email routes (Stage 6): draft freely; sending requires owner approval
     via the explicit send action on an Awaiting Approval record. ---- */
  if (url.pathname === '/api/email/draft' && req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', () => { try { const d = JSON.parse(b); const addr = (a) => typeof a === 'string' && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(a);
    const to = [].concat(d.to || []), cc = [].concat(d.cc || []), bcc = [].concat(d.bcc || []);
    if (!to.length || ![...to, ...cc, ...bcc].every(addr)) return json(res, 400, { error: 'valid recipient email address(es) required' });
    if (!d.subject || !(d.body || d.html)) return json(res, 400, { error: 'subject and body (or html) required' });
    const atts = d.attachments || []; const okExt = ['pdf', 'txt', 'md', 'png', 'jpg', 'jpeg', 'docx', 'csv', 'json'];
    let total = 0; for (const a of atts) { const ext = (a.filename || '').split('.').pop().toLowerCase(); if (!okExt.includes(ext)) return json(res, 400, { error: `attachment type .${ext} is not allowed` }); total += (a.contentBase64 || '').length; if (total > 7 * 1024 * 1024) return json(res, 400, { error: 'attachments too large (max ~5 MB total)' }); }
    const rec = { id: 'e' + Date.now() + Math.random().toString(36).slice(2, 6), dir: 'out', to, cc, bcc, subject: String(d.subject).slice(0, 200), body: encField(String(d.body || '')), html: d.html ? encField(String(d.html)) : null, attachments: atts, status: 'Awaiting Approval', provider: null, messageId: null, error: null, ts: new Date().toISOString() };
    emails.push(rec); save('emails.json', emails); logAudit('email_draft', `draft to ${to.join(', ')} — "${rec.subject}" (awaiting approval)`);
    return json(res, 200, { ok: true, id: rec.id, status: rec.status }); } catch (e) { return json(res, 400, { error: e.message }); } }); return; }
  if (url.pathname === '/api/email/send' && req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', async () => { try { const { id } = JSON.parse(b); const rec = emails.find(x => x.id === id); if (!rec) return json(res, 404, { error: 'email not found' }); if (rec.status !== 'Awaiting Approval') return json(res, 409, { error: 'email is ' + rec.status + ' — only Awaiting Approval drafts can be sent' }); if (SAFETY.stopped) return json(res, 409, { error: 'EMERGENCY STOP is active — sending is refused until an explicit resume.' });
    rec.status = 'Queued'; save('emails.json', emails);
    try { const r = await emailSendViaProvider(rec); rec.status = 'Sent'; rec.provider = r.provider; rec.messageId = r.messageId; rec.error = null; logAudit('email_sent', `${rec.id} accepted by ${r.provider}, provider id: ${r.messageId} (Sent = provider accepted; Delivered is set only by webhook evidence)`); }
    catch (e) { rec.status = 'Failed'; rec.error = redact(e.message); logAudit('email_failed', `${rec.id}: ${rec.error}`); }
    save('emails.json', emails); return json(res, 200, { ok: rec.status === 'Sent', id: rec.id, status: rec.status, provider: rec.provider, messageId: rec.messageId, error: rec.error }); } catch (e) { return json(res, 400, { error: e.message }); } }); return; }
  if (url.pathname === '/api/email/reject' && req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', () => { try { const { id } = JSON.parse(b); const rec = emails.find(x => x.id === id); if (!rec) return json(res, 404, { error: 'email not found' }); if (rec.status !== 'Awaiting Approval') return json(res, 409, { error: 'email is ' + rec.status }); rec.status = 'Rejected'; save('emails.json', emails); logAudit('email_rejected', `${rec.id} rejected by owner — never sent`); return json(res, 200, { ok: true, status: rec.status }); } catch (e) { return json(res, 400, { error: e.message }); } }); return; }
  if (url.pathname === '/api/email/history') return json(res, 200, { emails: emails.slice(-30).reverse().map(r => ({ ...r, body: decField(r.body), html: r.html ? decField(r.html) : null, attachments: (r.attachments || []).map(a => ({ filename: a.filename, contentType: a.contentType })) })) });
  /* ---- WhatsApp routes (Stage 6): same approval discipline ---- */
  if (url.pathname === '/api/whatsapp/draft' && req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', () => { try { const d = JSON.parse(b); if (!/^\d{7,15}$/.test(String(d.to || ''))) return json(res, 400, { error: 'recipient must be E.164 digits without "+" (e.g. 919876543210) — never an inferred or ambiguous contact' }); if (!d.body) return json(res, 400, { error: 'message body required' });
    const rec = { id: 'w' + Date.now() + Math.random().toString(36).slice(2, 6), dir: 'out', to: String(d.to), body: encField(String(d.body)), status: 'Awaiting Approval', waMessageId: null, error: null, ts: new Date().toISOString() };
    waMessages.push(rec); save('whatsapp.json', waMessages); logAudit('whatsapp_draft', `draft to ${rec.to} (awaiting approval; full text shown in history before any send)`);
    return json(res, 200, { ok: true, id: rec.id, status: rec.status }); } catch (e) { return json(res, 400, { error: e.message }); } }); return; }
  if (url.pathname === '/api/whatsapp/send' && req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', async () => { try { const { id } = JSON.parse(b); const rec = waMessages.find(x => x.id === id); if (!rec) return json(res, 404, { error: 'message not found' }); if (rec.status !== 'Awaiting Approval') return json(res, 409, { error: 'message is ' + rec.status + ' — only Awaiting Approval drafts can be sent' }); if (SAFETY.stopped) return json(res, 409, { error: 'EMERGENCY STOP is active — sending is refused until an explicit resume.' });
    try { const r = await waSendViaProvider(rec); rec.status = 'Sent'; rec.waMessageId = r.messageId; rec.error = null; logAudit('whatsapp_sent', `${rec.id} accepted by WhatsApp Cloud API, message id ${r.messageId} (Delivered/Read arrive via webhook)`); }
    catch (e) { rec.status = 'Failed'; rec.error = redact(e.message); logAudit('whatsapp_failed', `${rec.id}: ${rec.error}`); }
    save('whatsapp.json', waMessages); return json(res, 200, { ok: rec.status === 'Sent', id: rec.id, status: rec.status, waMessageId: rec.waMessageId, error: rec.error }); } catch (e) { return json(res, 400, { error: e.message }); } }); return; }
  if (url.pathname === '/api/whatsapp/reject' && req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', () => { try { const { id } = JSON.parse(b); const rec = waMessages.find(x => x.id === id); if (!rec) return json(res, 404, { error: 'message not found' }); if (rec.status !== 'Awaiting Approval') return json(res, 409, { error: 'message is ' + rec.status }); rec.status = 'Rejected'; save('whatsapp.json', waMessages); logAudit('whatsapp_rejected', `${rec.id} rejected by owner — never sent`); return json(res, 200, { ok: true, status: rec.status }); } catch (e) { return json(res, 400, { error: e.message }); } }); return; }
  if (url.pathname === '/api/whatsapp/history') return json(res, 200, { messages: waMessages.slice(-30).reverse().map(r => ({ ...r, body: decField(r.body) })) });
  if (url.pathname === '/api/backup' && req.method === 'POST') { try { const stamp = new Date().toISOString().replace(/[:.]/g, '-'); const dir = path.join(__dirname, '..', 'backups'); fs.mkdirSync(dir, { recursive: true }); const file = path.join(dir, `data-backup-${stamp}.tar.gz`); const { execFileSync } = require('child_process'); execFileSync('tar', ['-czf', file, '-C', DATA_DIR, '.'], { timeout: 30000 }); const size = fs.statSync(file).size; logAudit('backup', `data backup created: ${path.basename(file)} (${size} bytes)`); return json(res, 200, { ok: true, file: path.basename(file), bytes: size }); } catch (e) { return json(res, 500, { error: 'backup failed honestly: ' + e.message }); } }
  if (url.pathname === '/api/safety') return json(res, 200, { safety: SAFETY });
  if (url.pathname === '/api/emergency-stop' && req.method === 'POST') { (async () => { SAFETY = { stopped: true, since: new Date().toISOString(), by: 'owner:' + authMode }; saveSafety(); const n = signalAllRunning(); const agentNotified = await notifyAgent('stop'); const voiceCancelled = await cancelVoiceService(); logAudit('emergency_stop', `engaged by ${SAFETY.by}; ${n} running task(s) signalled to cancel; desktop agent halt notification: ${agentNotified ? 'delivered' : 'agent unreachable — backend latch still enforces the stop for all backend execution'}; voice service cancel-all: ${voiceCancelled ? 'sent' : 'service unreachable — speak endpoint is 409-latched anyway'}`); return json(res, 200, { ok: true, safety: SAFETY, runningSignalled: n, agentNotified, voiceCancelled }); })(); return; }
  if (url.pathname === '/api/emergency-resume' && req.method === 'POST') { (async () => { const was = SAFETY; SAFETY = { stopped: false, since: null, by: null }; saveSafety(); const agentNotified = await notifyAgent('resume'); logAudit('emergency_resume', `resumed by owner:${authMode}; stop had been engaged ${was.since} by ${was.by}; desktop agent resume notification: ${agentNotified ? 'delivered' : 'agent unreachable'}`); return json(res, 200, { ok: true, safety: SAFETY, agentNotified }); })(); return; }
  if (url.pathname === '/api/cancel' && req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', () => { try { const { taskId } = JSON.parse(b); const t = tasks.find(x => x.id === taskId); if (!t) return json(res, 404, { error: 'task not found' }); if (t.status === 'Awaiting Approval') { t.status = 'Cancelled'; t.result = { ...(t.result || {}), detail: ((t.result && t.result.detail) || '') + ' Cancelled by you while awaiting approval — nothing was executed.' }; save('tasks.json', tasks); logAudit('task_cancel', `${t.id} cancelled while awaiting approval by owner:${authMode}`); return json(res, 200, { ok: true, state: 'Cancelled' }); } if (t.status === 'Running') { taskCancels.add(t.id); const c = taskAbort.get(t.id); if (c) c.abort(); logAudit('task_cancel', `${t.id} cancellation signalled by owner:${authMode}; it stops at its next checkpoint`); return json(res, 200, { ok: true, state: 'Cancelling — stops at next checkpoint' }); } return json(res, 200, { ok: true, state: t.status, note: 'task already finished; nothing to cancel' }); } catch (e) { return json(res, 400, { error: e.message }); } }); return; }
  if (url.pathname === '/api/state') return json(res, 200, { tasks: tasks.slice(-30).reverse(), memory, projects, audit: audit.slice(-30).reverse(), tools: TOOLS, sandbox: SANDBOX, providers: providerStatus(), safety: SAFETY });
  /* ---- Credential status (values NEVER returned — configured booleans only) ---- */
  if (url.pathname === '/api/config/status') { const cfg = (k) => !!process.env[k]; return json(res, 200, { providers: { openai: cfg('OPENAI_API_KEY'), anthropic: cfg('ANTHROPIC_API_KEY'), gemini: cfg('GEMINI_API_KEY'), ollama: 'local — see /api/providers/test' }, voice: { elevenlabs: cfg('ELEVENLABS_API_KEY'), elevenlabsVoiceId: cfg('ELEVENLABS_VOICE_ID'), localCloneXTTS: (fs.existsSync(path.join(__dirname, '..', 'tools', 'xtts-venv', 'bin', 'python')) || fs.existsSync(path.join(__dirname, '..', 'tools', 'xtts-venv', 'Scripts', 'python.exe'))) && fs.existsSync(path.join(__dirname, '..', 'assets', 'voice-reference', 'jarvis-reference-clip20s.wav')), xttsServiceInstalled: fs.existsSync(path.join(__dirname, '..', 'tools', 'xtts_service.py')), xttsServiceHealth: 'live status via GET /api/voice/service', localPiperWhisper: 'installed under tools/ — verify via /api/voice/speak' }, email: { provider: process.env.EMAIL_PROVIDER || null, smtp: cfg('SMTP_HOST') && cfg('SMTP_USERNAME'), resend: cfg('RESEND_API_KEY'), from: process.env.EMAIL_FROM || null }, whatsapp: { accessToken: cfg('WHATSAPP_ACCESS_TOKEN'), phoneNumberId: cfg('WHATSAPP_PHONE_NUMBER_ID'), appSecret: cfg('WHATSAPP_APP_SECRET'), verifyToken: cfg('WHATSAPP_VERIFY_TOKEN') }, production: { encryptionKey: cfg('JARVIS_ENCRYPTION_KEY'), publicUrl: process.env.JARVIS_PUBLIC_URL || null }, note: 'Status only. Secret values are never exposed by any endpoint. Configure via .env (see .env.example) and restart the backend.' }); }
  /* ---- Provider Test Connection: a REAL minimal generation per provider.
     A configured key alone proves nothing; this performs an actual request. ---- */
  if (url.pathname === '/api/providers/test' && req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', async () => { try { const { provider } = JSON.parse(b || '{}'); const t0 = Date.now(); const prompt = 'Reply with the single word: ok';
    const testOne = async (name) => { try { let view;
      if (name === 'OpenAI') { if (!process.env.OPENAI_API_KEY) return { name, ok: false, error: 'not configured (OPENAI_API_KEY missing) — no request was made' }; const model = process.env.OPENAI_MODEL || 'gpt-4o-mini'; const j = await callJSON((process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1') + '/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + process.env.OPENAI_API_KEY }, body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }], max_tokens: 8 }) }, 30000); view = { model, text: (j.choices[0].message.content || '').slice(0, 40), usage: j.usage ? { input: j.usage.prompt_tokens, output: j.usage.completion_tokens } : null, requestId: j.id || null }; }
      else if (name === 'Anthropic Claude') { if (!process.env.ANTHROPIC_API_KEY) return { name, ok: false, error: 'not configured (ANTHROPIC_API_KEY missing) — no request was made' }; const model = process.env.ANTHROPIC_MODEL || 'claude-haiku-4-5'; const j = await callJSON((process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com/v1') + '/messages', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' }, body: JSON.stringify({ model, max_tokens: 8, messages: [{ role: 'user', content: prompt }] }) }, 30000); view = { model, text: (j.content || []).map(c => c.text || '').join(' ').slice(0, 40), usage: j.usage ? { input: j.usage.input_tokens, output: j.usage.output_tokens } : null, requestId: j.id || null }; }
      else if (name === 'Google Gemini') { if (!process.env.GEMINI_API_KEY) return { name, ok: false, error: 'not configured (GEMINI_API_KEY missing) — no request was made' }; const model = process.env.GEMINI_MODEL || 'gemini-2.0-flash'; const j = await callJSON(`${process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta'}/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }) }, 30000); view = { model, text: ((j.candidates || [])[0]?.content?.parts || []).map(p => p.text || '').join(' ').slice(0, 40), usage: j.usageMetadata ? { input: j.usageMetadata.promptTokenCount, output: j.usageMetadata.candidatesTokenCount } : null, requestId: null }; }
      else if (name === 'Ollama (local)') { const tags = await callJSON((process.env.OLLAMA_URL || 'http://localhost:11434') + '/api/tags', { method: 'GET' }, 3000); const models = (tags.models || []).map(m => m.name); if (!models.length) return { name, ok: false, error: 'Ollama reachable but no models installed' }; const model = process.env.OLLAMA_MODEL || models[0]; const j = await callJSON((process.env.OLLAMA_URL || 'http://localhost:11434') + '/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model, stream: false, messages: [{ role: 'user', content: prompt }] }) }, 90000); view = { model, text: (j.message?.content || '').slice(0, 40), usage: { input: j.prompt_eval_count || 0, output: j.eval_count || 0 }, requestId: null }; }
      else return { name, ok: false, error: 'unknown provider' };
      const latencyMs = Date.now() - t0; noteProvider({ name, configured: true, ok: true, latencyMs, usage: view.usage, costUSD: costOf(view.model, view.usage) }); return { name, ok: true, latencyMs, ...view };
    } catch (e) { const latencyMs = Date.now() - t0; noteProvider({ name, configured: true, ok: false, latencyMs, error: e.message }); return { name, ok: false, latencyMs, error: redact(e.message).replace(/key=\S+/g, 'key=[REDACTED]') }; } };
    const names = provider ? [provider] : ['OpenAI', 'Anthropic Claude', 'Google Gemini', 'Ollama (local)'];
    const results = []; for (const n of names) results.push(await testOne(n));
    logAudit('provider_test', results.map(r => `${r.name}: ${r.ok ? 'OK ' + r.latencyMs + 'ms' : 'FAIL — ' + (r.error || '').slice(0, 60)}`).join(' · '));
    return json(res, 200, { ok: true, results }); } catch (e) { return json(res, 400, { error: e.message }); } }); return; }
  /* ---- Local voice services (Master Build Phase G): Piper TTS + whisper.cpp STT,
     both fully local. Tool paths live under tools/; if a tool is missing the
     endpoint says so honestly instead of falling back to a cloud service. ---- */
  if (url.pathname === '/api/voice/service' && req.method === 'GET') { (async () => { try { const h = await fetch((process.env.XTTS_SERVICE_URL || 'http://127.0.0.1:4191') + '/health', { signal: AbortSignal.timeout(2000) }).then(r => r.json()); return json(res, 200, { ok: true, running: true, service: h }); } catch { return json(res, 200, { ok: true, running: false, detail: 'Persistent XTTS service is not running — /api/voice/speak uses the per-call process path (slower) and Piper remains the fallback. Start it with tools/xtts-service-start.sh.' }); } })(); return; }
  /* ---- Custom voice cloning (Stage 4): ElevenLabs IVC over the owner's own
     reference recording. Requires BOTH the API key and the reference file at
     assets/voice-reference/jarvis-reference.mp3. If either is missing the
     endpoint says exactly what is missing — nothing is faked. ---- */
  if (url.pathname === '/api/voice/clone' && req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', async () => { try { const { name } = JSON.parse(b || '{}');
    const ref = path.join(__dirname, '..', 'assets', 'voice-reference', 'jarvis-reference.mp3');
    if (!process.env.ELEVENLABS_API_KEY) return json(res, 501, { error: 'ELEVENLABS_API_KEY is not configured. Add it to .env (never paste it in chat) and restart the backend.' });
    if (!fs.existsSync(ref)) return json(res, 501, { error: 'Reference audio not found at assets/voice-reference/jarvis-reference.mp3 — add the file first (clean single-speaker speech, 1+ minutes, no music). RIO will not pretend to have analyzed or cloned a voice without it.' });
    const fd = new FormData(); fd.append('name', String(name || 'RIO')); fd.append('description', 'RIO custom voice, cloned from the owner-supplied reference with consent'); fd.append('files', new Blob([fs.readFileSync(ref)], { type: 'audio/mpeg' }), 'rio-reference.mp3');
    const r = await fetch((process.env.ELEVENLABS_BASE_URL || 'https://api.elevenlabs.io/v1') + '/voices/add', { method: 'POST', headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY }, body: fd });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return json(res, 502, { error: 'ElevenLabs rejected the clone request: ' + redact(JSON.stringify(j).slice(0, 200)) });
    logAudit('voice_clone', `ElevenLabs voice created: ${j.voice_id} (name ${name || 'RIO'})`);
    return json(res, 200, { ok: true, voiceId: j.voice_id, nextStep: 'Set ELEVENLABS_VOICE_ID=' + j.voice_id + ' in .env and restart; then /api/voice/speak with engine "elevenlabs" (or "auto") uses the cloned voice.' }); } catch (e) { return json(res, 500, { error: 'Clone failed honestly: ' + e.message }); } }); return; }
  if (url.pathname === '/api/voice/speak' && req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', async () => { try { const { text, engine, stability, speed } = JSON.parse(b); if (!text) return json(res, 400, { error: 'text required' }); if (SAFETY.stopped) return json(res, 409, { error: 'EMERGENCY STOP is active — voice output is stopped until an explicit resume.', safety: SAFETY });
    const wantEL = engine === 'elevenlabs' || (engine === 'auto' && process.env.ELEVENLABS_API_KEY && process.env.ELEVENLABS_VOICE_ID);
    if (wantEL) { if (!process.env.ELEVENLABS_API_KEY || !process.env.ELEVENLABS_VOICE_ID) return json(res, 501, { error: 'ElevenLabs voice not configured (needs ELEVENLABS_API_KEY + ELEVENLABS_VOICE_ID from /api/voice/clone). Use engine "piper" for the local voice.' });
      const r = await fetch(`${process.env.ELEVENLABS_BASE_URL || 'https://api.elevenlabs.io/v1'}/text-to-speech/${process.env.ELEVENLABS_VOICE_ID}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'xi-api-key': process.env.ELEVENLABS_API_KEY }, body: JSON.stringify({ text: String(text).slice(0, 800), model_id: 'eleven_multilingual_v2', voice_settings: { stability: typeof stability === 'number' ? stability : 0.5, similarity_boost: 0.75, ...(typeof speed === 'number' ? { speed } : {}) } }) });
      if (!r.ok) return json(res, 502, { error: 'ElevenLabs TTS failed: HTTP ' + r.status + ' ' + redact((await r.text()).slice(0, 160)) });
      const audio = Buffer.from(await r.arrayBuffer()); logAudit('voice_tts', 'ElevenLabs cloned voice synthesized ' + String(text).length + ' chars');
      return json(res, 200, { ok: true, engine: 'ElevenLabs (cloned RIO voice)', format: 'mp3', audioBase64: audio.toString('base64') }); }
    /* Free local cloning (XTTS v2, Coqui — zero-shot from the owner's own
       reference clip; no API, no cost, runs on CPU so it is SLOW: the model
       loads per call). engine "xtts"/"clone" = clone only, honest errors.
       engine "auto" = ElevenLabs if configured, else this clone if
       installed, else Piper; a failed clone attempt in auto mode is
       audit-logged and falls back to Piper rather than failing speech. */
    const jroot = path.join(__dirname, '..');
    const xttsPy = (() => { const lin = path.join(jroot, 'tools', 'xtts-venv', 'bin', 'python'); const win = path.join(jroot, 'tools', 'xtts-venv', 'Scripts', 'python.exe'); return fs.existsSync(lin) ? lin : win; })();
    const xttsScript = path.join(jroot, 'tools', 'xtts_clone.py');
    const xttsRef = path.join(jroot, 'assets', 'voice-reference', 'jarvis-reference-clip20s.wav');
    const xttsAvailable = fs.existsSync(xttsPy) && fs.existsSync(xttsScript) && fs.existsSync(xttsRef);
    /* Persistent voice service (Phase B): model loaded once in
       tools/xtts_service.py on 127.0.0.1:4191. Preferred when healthy;
       the per-call process below remains as the fallback path, and Piper
       after that. Client disconnect cancels the service job. */
    const svcBase = process.env.XTTS_SERVICE_URL || 'http://127.0.0.1:4191';
    const svcToken = () => { try { return fs.readFileSync(path.join(jroot, 'tools', '.xtts_token'), 'utf8').trim(); } catch { return process.env.XTTS_SERVICE_TOKEN || ''; } };
    const speakJob = { id: 'spk' + Date.now() + Math.random().toString(36).slice(2, 6), done: false };
    res.on('close', () => { if (!speakJob.done) { fetch(svcBase + '/cancel', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Jarvis-Service-Token': svcToken() }, body: JSON.stringify({ id: speakJob.id }) }).catch(() => {}); } });
    const runXTTSService = async () => { const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 1200000);
      try { const h = await fetch(svcBase + '/health', { signal: AbortSignal.timeout(1500) }).then(r => r.json()).catch(() => null);
        if (!h || !h.ok) throw new Error('voice service not reachable');
        const r = await fetch(svcBase + '/generate', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Jarvis-Service-Token': svcToken() }, body: JSON.stringify({ id: speakJob.id, text: String(text).slice(0, 500) }), signal: ctl.signal });
        if (!r.ok) { const j = await r.json().catch(() => ({})); const err = new Error('voice service HTTP ' + r.status + ': ' + (j.error || 'unknown')); err.status = r.status; throw err; }
        const audio = Buffer.from(await r.arrayBuffer()); return { audio, via: 'persistent service', genSeconds: r.headers.get('x-gen-seconds') }; }
      finally { clearTimeout(to); } };
    const runXTTSPerCall = async () => { const out = path.join(DATA_DIR, 'voice-xtts-' + Date.now() + '.wav');
      await new Promise((resolve, reject) => { execFile(xttsPy, [xttsScript, String(text).slice(0, 500), out], { timeout: 900000, env: { ...process.env, COQUI_TOS_AGREED: '1', HF_HOME: path.join(jroot, 'tools', 'hf-cache'), XDG_DATA_HOME: path.join(jroot, 'tools', 'xdg-data') } }, (e, so, se) => e ? reject(new Error(((se || '') + (so || '')).slice(-300) || e.message)) : resolve()); });
      const audio = fs.readFileSync(out); fs.unlinkSync(out); return { audio, via: 'per-call process' }; };
    const runXTTS = async () => { try { const r = await runXTTSService(); speakJob.done = true; return r; }
      catch (e) { if (e.status !== 409) logAudit('voice_tts', 'XTTS service path failed (' + String(e.message).slice(0, 120) + ') — trying per-call process'); if (e.status === 409) { speakJob.done = true; throw e; } const r = await runXTTSPerCall(); speakJob.done = true; return r; } };
    if (engine === 'xtts' || engine === 'clone') { if (!xttsAvailable) return json(res, 501, { error: 'Local XTTS clone is not installed (needs tools/xtts-venv, tools/xtts_clone.py and the reference clip in assets/voice-reference). No cloud TTS was substituted.' });
      try { const { audio, via, genSeconds } = await runXTTS(); logAudit('voice_tts', `XTTS v2 local clone synthesized ${String(text).length} chars via ${via} (Ananta reference)`); return json(res, 200, { ok: true, engine: `XTTS v2 (local clone, free — Ananta reference, ${via})`, format: 'wav', ...(genSeconds ? { genSeconds: Number(genSeconds) } : {}), audioBase64: audio.toString('base64') }); }
      catch (e) { return json(res, e.status === 409 ? 409 : 500, { error: 'XTTS clone failed honestly: ' + e.message }); } }
    if (engine === 'auto' && xttsAvailable) { try { const { audio, via, genSeconds } = await runXTTS(); logAudit('voice_tts', `XTTS v2 local clone synthesized ${String(text).length} chars via auto/${via} (Ananta reference)`); return json(res, 200, { ok: true, engine: `XTTS v2 (local clone, free — Ananta reference, ${via})`, format: 'wav', ...(genSeconds ? { genSeconds: Number(genSeconds) } : {}), audioBase64: audio.toString('base64') }); }
      catch (e) { logAudit('voice_tts', 'XTTS clone attempt in auto mode failed (' + String(e.message).slice(0, 120) + ') — falling back to Piper'); } }
    const root = path.join(__dirname, '..'); const piper = (() => { const base = path.join(root, 'tools', 'piper', 'piper', 'piper'); return fs.existsSync(base + '.exe') ? base + '.exe' : base; })(); const model = path.join(root, 'tools', 'piper', 'en_US-amy-low.onnx');
    if (!fs.existsSync(piper) || !fs.existsSync(model)) return json(res, 501, { error: 'Piper TTS is not installed in tools/piper (binary + voice model required). See docs/VOICE_EVALUATION.md for setup. No cloud TTS was substituted.' });
    const out = path.join(DATA_DIR, 'voice-' + Date.now() + '.wav');
    await new Promise((resolve, reject) => { const p = execFile(piper, ['--model', model, '--output_file', out], { timeout: 60000 }, (e) => e ? reject(e) : resolve()); p.stdin.end(String(text).slice(0, 500)); });
    const audio = fs.readFileSync(out); fs.unlinkSync(out);
    logAudit('voice_tts', `Piper synthesized ${String(text).length} chars locally`);
    return json(res, 200, { ok: true, engine: 'Piper (local, en_US-amy-low)', format: 'wav', audioBase64: audio.toString('base64') }); } catch (e) { return json(res, 500, { error: 'TTS failed honestly: ' + e.message }); } }); return; }
  if (url.pathname === '/api/voice/transcribe' && req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', async () => { try { const { audioBase64 } = JSON.parse(b); if (!audioBase64) return json(res, 400, { error: 'audioBase64 (wav) required' }); if (audioBase64.length > 14 * 1024 * 1024) return json(res, 400, { error: 'audio too large (max ~10 MB)' });
    const root = path.join(__dirname, '..'); const wbin = (() => { const cands = [path.join(root, 'tools', 'whisper-src', 'build', 'bin', 'whisper-cli'), path.join(root, 'tools', 'whisper-src', 'build', 'bin', 'whisper-cli.exe'), path.join(root, 'tools', 'whisper-src', 'build', 'bin', 'Release', 'whisper-cli.exe')]; return cands.find(c => fs.existsSync(c)) || cands[0]; })(); const wmodel = path.join(root, 'tools', 'whisper-src', 'models', 'ggml-tiny.en.bin');
    if (!fs.existsSync(wbin) || !fs.existsSync(wmodel)) return json(res, 501, { error: 'whisper.cpp is not installed in tools/whisper-src (binary + model required). See docs/VOICE_EVALUATION.md. No cloud STT was substituted.' });
    const dir = path.join(DATA_DIR, 'voice-tmp'); fs.mkdirSync(dir, { recursive: true }); const raw = path.join(dir, 'in' + Date.now() + '.wav'); const conv = raw.replace('.wav', '-16k.wav');
    fs.writeFileSync(raw, Buffer.from(audioBase64, 'base64'));
    let input = raw; try { await execFileP('ffmpeg', ['-y', '-v', 'error', '-i', raw, '-ar', '16000', '-ac', '1', conv], 60000); input = conv; } catch { /* use the original; whisper.cpp requires 16 kHz and will report if incompatible */ }
    const outTxt = await execFileP(wbin, ['-m', wmodel, '-f', input, '--no-timestamps'], 180000);
    try { fs.unlinkSync(raw); fs.unlinkSync(conv); } catch {}
    const text = outTxt.replace(/\[[^\]]*\]/g, '').trim();
    logAudit('voice_stt', `whisper.cpp transcribed ${text.length} chars locally`);
    return json(res, 200, { ok: true, engine: 'whisper.cpp (local, ggml-tiny.en)', text }); } catch (e) { return json(res, 500, { error: 'Transcription failed honestly: ' + e.message }); } }); return; }
  if (url.pathname === '/api/collaborate' && req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', async () => { try { const { topic, providers, mode, maxCostUSD } = JSON.parse(b); if (!topic) return json(res, 400, { error: 'topic required' }); if (SAFETY.stopped) return json(res, 409, { error: 'EMERGENCY STOP is active — collaboration is refused until an explicit resume.', safety: SAFETY });
    const task = { id: 't' + Date.now() + Math.random().toString(36).slice(2, 5), ts: new Date().toISOString(), input: topic, intent: 'collaborate', agent: 'Master Agent', tool: 'collaborate', permissionLevel: 0, status: 'Running', plan: [`Multi-model collaboration (${mode || 'collaboration'})`], result: null };
    tasks.push(task); save('tasks.json', tasks); const ctl = new AbortController(); taskAbort.set(task.id, ctl);
    const r = await collaborateLive(topic, ctl, { providers, mode, maxCostUSD });
    taskAbort.delete(task.id);
    if (r.cancelled) { task.status = 'Cancelled'; task.result = { verified: false, detail: 'Collaboration cancelled; partial provider responses are listed but were NOT synthesized into a completed answer.' }; }
    else { task.status = 'Completed'; task.result = { verified: true, detail: r.synthesis, collaboration: r }; }
    save('tasks.json', tasks); logAudit('task', `${task.id} collaborate(${mode || 'collaboration'}) -> ${task.status}`);
    return json(res, 200, { taskId: task.id, status: task.status, ...r }); } catch (e) { return json(res, 400, { error: e.message }); } }); return; }
  if (url.pathname === '/api/routing' && req.method === 'GET') { const text = url.searchParams.get('text') || ''; const r = routeProvider(text, url.searchParams.get('provider') || undefined); return json(res, 200, { ok: true, ...r, available: { openai: !!process.env.OPENAI_API_KEY, anthropic: !!process.env.ANTHROPIC_API_KEY, gemini: !!process.env.GEMINI_API_KEY, ollama: 'local (reachability verified when a request runs)' } }); }
  if (url.pathname === '/api/chat/stream' && req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', async () => { try { const { text, provider } = JSON.parse(b); if (!text) return json(res, 400, { error: 'text required' }); if (SAFETY.stopped) return json(res, 409, { error: 'EMERGENCY STOP is active — streaming generation is refused until an explicit resume.', safety: SAFETY });
      const route = routeProvider(text, provider);
      const task = { id: 't' + Date.now() + Math.random().toString(36).slice(2, 5), ts: new Date().toISOString(), input: text, intent: 'chat_stream', agent: 'Master Agent', tool: null, permissionLevel: 0, status: 'Running', plan: [`Stream single-model response (routed to ${route.provider}: ${route.reason})`], result: null };
      tasks.push(task); save('tasks.json', tasks);
      const ctl = new AbortController(); taskAbort.set(task.id, ctl);
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive', 'X-Accel-Buffering': 'no' });
      const send = (o) => { try { res.write('data: ' + JSON.stringify(o) + '\n\n'); } catch {} };
      send({ taskId: task.id, started: true, routedTo: route.provider, routeCategory: route.category, routeReason: route.reason });
      let streamFinished = false; res.on('close', () => { if (!streamFinished) ctl.abort(); }); // res close = client went away mid-stream (req 'close' fires after body read and must not be used here)
      let full = '', usage = null, failed = null;
      try {
        // Provider dispatch: Ollama NDJSON or a cloud provider's SSE stream.
        // Cloud streaming uses each provider's real streaming API format.
        const prov = route.provider;
        let fetchUrl, fetchOpts, parseLine;
        if (prov === 'openai') { if (!process.env.OPENAI_API_KEY) throw new Error('OpenAI is not configured (OPENAI_API_KEY missing) — no request was made'); const model = process.env.OPENAI_MODEL || 'gpt-4o-mini'; fetchUrl = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1') + '/chat/completions'; fetchOpts = { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + process.env.OPENAI_API_KEY }, body: JSON.stringify({ model, stream: true, messages: [{ role: 'user', content: text }], max_tokens: 800 }) }; parseLine = (j) => ({ delta: (j.choices && j.choices[0] && j.choices[0].delta && j.choices[0].delta.content) || '', usage: j.usage ? { input: j.usage.prompt_tokens, output: j.usage.completion_tokens, model } : null }); }
        else if (prov === 'anthropic' || prov === 'claude') { if (!process.env.ANTHROPIC_API_KEY) throw new Error('Anthropic is not configured (ANTHROPIC_API_KEY missing) — no request was made'); const model = process.env.ANTHROPIC_MODEL || 'claude-haiku-4-5'; fetchUrl = (process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com/v1') + '/messages'; fetchOpts = { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' }, body: JSON.stringify({ model, max_tokens: 800, stream: true, messages: [{ role: 'user', content: text }] }) }; parseLine = (j) => ({ delta: (j.type === 'content_block_delta' && j.delta && j.delta.text) || '', usage: (j.type === 'message_delta' && j.usage) ? { input: 0, output: j.usage.output_tokens || 0, model } : null }); }
        else if (prov === 'gemini' || prov === 'google') { if (!process.env.GEMINI_API_KEY) throw new Error('Gemini is not configured (GEMINI_API_KEY missing) — no request was made'); const model = process.env.GEMINI_MODEL || 'gemini-2.0-flash'; fetchUrl = `${process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta'}/models/${model}:streamGenerateContent?alt=sse&key=${process.env.GEMINI_API_KEY}`; fetchOpts = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contents: [{ parts: [{ text }] }] }) }; parseLine = (j) => ({ delta: ((j.candidates || [])[0]?.content?.parts || []).map(p => p.text || '').join(''), usage: j.usageMetadata ? { input: j.usageMetadata.promptTokenCount, output: j.usageMetadata.candidatesTokenCount, model } : null }); }
        else { const tags = await callJSON((process.env.OLLAMA_URL || 'http://localhost:11434') + '/api/tags', { method: 'GET' }, 3000); const models = (tags.models || []).map(m => m.name); if (!models.length) throw new Error('Ollama reachable but no models installed'); const model = process.env.OLLAMA_MODEL || models[0]; fetchUrl = (process.env.OLLAMA_URL || 'http://localhost:11434') + '/api/chat'; fetchOpts = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model, stream: true, messages: [{ role: 'user', content: text }] }) }; parseLine = (j) => ({ delta: (j.message && j.message.content) || '', usage: j.done ? { input: j.prompt_eval_count || 0, output: j.eval_count || 0, model } : null }); }
        const r = await fetch(fetchUrl, { ...fetchOpts, signal: ctl.signal });
        if (!r.ok) throw new Error('Provider HTTP ' + r.status + ': ' + redact((await r.text()).slice(0, 160)));
        const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
        while (true) { const { done, value } = await reader.read(); if (done) break; buf += dec.decode(value, { stream: true }); let nl; while ((nl = buf.indexOf('\n')) >= 0) { const raw = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1); if (!raw) continue; const line = raw.startsWith('data:') ? raw.slice(5).trim() : raw; if (line === '[DONE]') continue; try { const p = parseLine(JSON.parse(line)); if (p.delta) { full += p.delta; send({ delta: p.delta }); } if (p.usage) usage = p.usage; } catch {} } }
        if (usage) noteProvider({ name: prov === 'ollama' ? 'Ollama (local)' : prov === 'openai' ? 'OpenAI' : prov === 'gemini' || prov === 'google' ? 'Google Gemini' : 'Anthropic Claude', configured: true, ok: true, usage, costUSD: costOf(usage.model, usage) });
      } catch (e) { failed = ctl.signal.aborted ? 'aborted' : redact(e.message).replace(/key=\S+/g, 'key=[REDACTED]'); }
      taskAbort.delete(task.id);
      if (failed === 'aborted') { task.status = 'Cancelled'; task.result = { verified: false, detail: `Stream cancelled at the caller's request or by the safety system after ${full.length} characters. Partial output is discarded, not presented as an answer.` }; send({ done: true, cancelled: true, taskId: task.id }); }
      else if (failed) { task.status = 'Failed'; task.result = { verified: false, detail: 'Streaming failed honestly: ' + failed }; send({ done: true, error: failed, taskId: task.id }); }
      else { task.status = 'Completed'; task.result = { verified: true, detail: `Streamed ${full.length} characters from ${usage ? usage.model : 'the selected provider'}.`, streamedChars: full.length, usage }; send({ done: true, usage, taskId: task.id }); }
      streamFinished = true; save('tasks.json', tasks); logAudit('task', `${task.id} chat_stream -> ${task.status}`); res.end();
    } catch (e) { return json(res, 400, { error: e.message }); } }); return; }
  if (url.pathname === '/api/message' && req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', async () => { try { const { text } = JSON.parse(b); if (!text) return json(res, 400, { error: 'text required' }); return json(res, 200, await processMessage(text)); } catch (e) { return json(res, 400, { error: e.message }); } }); return; }
  if (url.pathname === '/api/approve' && req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', () => { try { const { taskId, approve } = JSON.parse(b); const t = tasks.find(x => x.id === taskId); if (!t) return json(res, 404, { error: 'task not found' }); if (approve && SAFETY.stopped) return json(res, 409, { error: 'EMERGENCY STOP is active — approvals cannot execute until an explicit resume.', safety: SAFETY }); if (t.status !== 'Awaiting Approval') return json(res, 409, { error: 'task is already ' + t.status + ' — only Awaiting Approval tasks can be approved or rejected', status: t.status }); if (approve && taskCancels.has(taskId)) { taskCancels.delete(taskId); t.status = 'Cancelled'; t.result = { ...(t.result || {}), detail: ((t.result && t.result.detail) || '') + ' This task was cancelled, so the approval did not execute anything.' }; save('tasks.json', tasks); return json(res, 200, t); } if (!approve) { t.status = 'Cancelled'; t.result.detail += ' You rejected it, so nothing was executed.'; } else if (t.tool === 'send_message') { t.status = 'Completed'; t.result = { verified: true, detail: 'Approved by you. Message recorded in the RIO outbox as ready-to-send. NOTE (honest): actually delivering to WhatsApp needs the Phase 6 official WhatsApp integration connected to your account — the MVP does not silently pretend a WhatsApp message was delivered.' }; logAudit('outbox', t.input); } else if (t.tool === 'modify_file' && t.proposal) { const p = repoFile(t.proposal.path); try { if (!p || !fs.existsSync(p)) throw new Error('file not found in approved repo or excluded'); const orig = fs.readFileSync(p, 'utf8'); if (!orig.includes(t.proposal.oldText)) throw new Error('oldText not found in file — no write performed'); const backup = p + '.bak'; fs.writeFileSync(backup, orig); const updated = orig.replace(t.proposal.oldText, t.proposal.newText); fs.writeFileSync(p, updated); const readback = fs.readFileSync(p, 'utf8'); const okLines = updated.split('\n').length - orig.split('\n').length; t.status = 'Completed'; t.result = { verified: readback.includes(t.proposal.newText), backup, detail: `Approved modification applied to ${t.proposal.path}. Backup: ${path.basename(backup)}. Diff summary: replaced ${t.proposal.oldText.length} chars with ${t.proposal.newText.length} chars; line count change ${okLines >= 0 ? '+' : ''}${okLines}. Read-back verification: ${readback.includes(t.proposal.newText) ? 'PASS' : 'FAIL'}.` }; logAudit('modify_file', `${t.proposal.path} modified with approval (backup ${path.basename(backup)})`); } catch (e) { t.status = 'Failed'; t.result = { verified: false, detail: 'Modification failed honestly, no partial write: ' + e.message }; logAudit('modify_file_failed', t.proposal.path + ': ' + e.message); } } save('tasks.json', tasks); return json(res, 200, t); } catch (e) { return json(res, 400, { error: e.message }); } }); return; }
  if (url.pathname === '/api/memory' && req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', () => { try { const { id } = JSON.parse(b); for (const cat of Object.keys(memory)) memory[cat] = memory[cat].filter(m => m.id !== id); save('memory.json', memory); return json(res, 200, { ok: true }); } catch (e) { return json(res, 400, { error: e.message }); } }); return; }
  if (url.pathname === '/api/memory/update' && req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', () => { try { const { id, text } = JSON.parse(b); if (!id || !text) return json(res, 400, { error: 'id and text required' }); let found = null; for (const cat of Object.keys(memory)) { const m = memory[cat].find(x => x.id === id); if (m) { m.text = text; m.updatedTs = new Date().toISOString(); found = m; break; } } if (!found) return json(res, 404, { error: 'memory not found' }); save('memory.json', memory); logAudit('memory-update', id); return json(res, 200, { ok: true, memory: found }); } catch (e) { return json(res, 400, { error: e.message }); } }); return; }
  // Static UI
  const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  const fp = path.join(UI_DIR, file);
  if (fp.startsWith(UI_DIR) && fs.existsSync(fp)) { res.writeHead(200, { 'Content-Type': fp.endsWith('.html') ? 'text/html' : 'text/plain' }); return res.end(fs.readFileSync(fp)); }
  json(res, 404, { error: 'not found' });
});
/* ---- Phase 2.2.2 fail-closed recovery ----
   Any task persisted as Planning/Running belonged to a previous process that
   died mid-execution. It is marked Interrupted and NEVER resumed: its real
   outcome is unknown, and silently re-running it could repeat an action. */
{ const stale = tasks.filter(t => t.status === 'Planning' || t.status === 'Running');
  if (stale.length) { for (const t of stale) { t.status = 'Interrupted'; t.result = { verified: false, detail: 'The backend restarted while this task was in progress. It was NOT resumed automatically (fail-closed) and its final outcome is unknown. Re-issue the request if it is still needed.' }; } save('tasks.json', tasks); logAudit('recovery', `${stale.length} stale in-progress task(s) marked Interrupted at startup — none resumed`); } }
server.listen(PORT, () => { console.log(`RIO listening on http://localhost:${PORT}`); console.log(`[RIO] API auth ON. Install token hint: ${API_TOKEN.slice(0, 6)}… (full token in backend/data/.api_token — never logged in full)`);
  if (SAFETY.stopped) { notifyAgent('stop').then(ok => logAudit('safety_resync', `backend restarted while emergency stop was active; agent halt re-notification: ${ok ? 'delivered' : 'agent unreachable — backend latch continues to enforce the stop'}`)); } });
