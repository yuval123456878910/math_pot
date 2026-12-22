import express from "express";
import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI } from "@google/genai";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";
import pg from "pg";

const here = path.dirname(fileURLToPath(import.meta.url));
// Dev passes the port as an argument (see package.json); hosts like Render set PORT.
const PORT = process.argv[2] || process.env.PORT || 8787;

// Provider: Gemini (free tier) if GEMINI_API_KEY is set, otherwise Claude
// (ANTHROPIC_API_KEY in .env or an `ant auth login` profile).
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3.8-flash";
const gemini = process.env.GEMINI_API_KEY ? new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }) : null;
// Free models tried in order when one is busy (503), rate-limited (429) or unavailable (404).
const GEMINI_MODELS = [...new Set([GEMINI_MODEL, "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"])];
const client = new Anthropic();

// Free option 2: OpenRouter (OPENROUTER_API_KEY). Used first when set; falls back to Gemini if that key is set too.
// "openrouter/free" picks a free model that fits the request (images included).
const OPENROUTER_KEY = process.env.OPENROUTER_API_KEY || "";
// Free models only: "openrouter/free" (routes to free models) or a model id ending in ":free".
// A paid model in OPENROUTER_MODEL is ignored, so the key can never be charged.
const isFreeModel = (m) => m === "openrouter/free" || /:free$/.test(m);
const wantedModel = (process.env.OPENROUTER_MODEL || "").trim();
if (wantedModel && !isFreeModel(wantedModel)) {
  console.warn(`OPENROUTER_MODEL "${wantedModel}" is not a free model, ignoring it (use openrouter/free or a ":free" model).`);
}
const OPENROUTER_MODELS = [...new Set([isFreeModel(wantedModel) ? wantedModel : "openrouter/free", "openrouter/free"])];

// Pull the JSON object out of a reply that may be wrapped in ```json fences or prose.
function extractJson(text) {
  const t = text.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "");
  const a = t.indexOf("{");
  const b = t.lastIndexOf("}");
  return a >= 0 && b > a ? t.slice(a, b + 1) : t;
}

// Free models on OpenRouter that can read images, from OpenRouter's public model list (cached).
// Used as backups when the "openrouter/free" router picks a model that fails.
let freeVisionCache = { at: 0, ids: [], models: [] };
const PREFERRED = [/gemini/i, /qwen.*vl|qwen3/i, /llama-4/i, /gemma-3/i, /mistral-small|pixtral/i];
async function freeVisionModels() {
  if (Date.now() - freeVisionCache.at < 30 * 60_000 && freeVisionCache.ids.length) return freeVisionCache.ids;
  try {
    const r = await fetch("https://openrouter.ai/api/v1/models", { signal: AbortSignal.timeout(10_000) });
    const d = await r.json();
    const list = (d.data || [])
      .filter(
        (m) =>
          /:free$/.test(m.id) &&
          Number(m.pricing?.prompt ?? 1) === 0 &&
          Number(m.pricing?.completion ?? 1) === 0 &&
          (m.architecture?.input_modalities || []).includes("image")
      )
      .sort((x, y) => {
        const rank = (m) => {
          const i = PREFERRED.findIndex((re) => re.test(m.id));
          return i < 0 ? PREFERRED.length : i;
        };
        return rank(x) - rank(y) || (y.context_length || 0) - (x.context_length || 0);
      });
    const ids = list.map((m) => m.id);
    const models = list.map((m) => ({
      id: m.id,
      name: String(m.name || m.id).replace(/\s*\(free\)\s*$/i, ""),
      context: m.context_length || 0,
    }));
    if (ids.length) freeVisionCache = { at: Date.now(), ids, models };
  } catch (e) {
    console.warn("Could not load OpenRouter's model list:", e.message);
  }
  return freeVisionCache.ids;
}

async function recognizeWithOpenRouter({ image, mediaType, userText, key = OPENROUTER_KEY, model: picked = "" }) {
  // The model picked in Settings first (free ones only), then the free router,
  // then up to 4 other free vision models, within ~2.5 minutes.
  const first = isFreeModel(picked) ? [picked] : [];
  const backups = (await freeVisionModels()).filter((m) => !OPENROUTER_MODELS.includes(m) && m !== picked).slice(0, 4);
  const models = [...new Set([...first, ...OPENROUTER_MODELS, ...backups])].filter(isFreeModel);
  const started = Date.now();
  let lastErr;
  const tried = [];
  const queue = [...models];
  const retried = new Set();
  while (queue.length) {
    const model = queue.shift();
    if (Date.now() - started > 150_000) break;
    tried.push(model);
    try {
      const r = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
          "X-Title": "Photo to LaTeX",
        },
        body: JSON.stringify({
          model,
          messages: [
            {
              role: "system",
              content:
                SYSTEM_PROMPT +
                "\n\nReply with ONLY one JSON object (no markdown, no prose) matching this JSON Schema:\n" +
                JSON.stringify(SCHEMA),
            },
            {
              role: "user",
              content: [
                { type: "text", text: userText },
                { type: "image_url", image_url: { url: `data:${mediaType};base64,${image}` } },
              ],
            },
          ],
          // No response_format: many free providers reject it ("Provider returned error").
          // The prompt asks for JSON only and extractJson() pulls it out of the reply.
          temperature: 0,
        }),
        signal: AbortSignal.timeout(75_000),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok || data.error) {
        const raw = data.error?.metadata?.raw;
        const who = data.error?.metadata?.provider_name;
        const err = new Error(
          (data.error?.message || `HTTP ${r.status}`) +
            (who ? ` [${who}]` : "") +
            (raw ? `: ${String(typeof raw === "string" ? raw : JSON.stringify(raw)).slice(0, 200)}` : "")
        );
        err.status = data.error?.code && Number(data.error.code) >= 400 ? Number(data.error.code) : r.status;
        throw err;
      }
      const text = data.choices?.[0]?.message?.content;
      if (!text) throw Object.assign(new Error("empty reply"), { status: 502 });
      const parsed = parseModelJson(extractJson(typeof text === "string" ? text : text.map((p) => p.text ?? "").join("")));
      if (!Array.isArray(parsed?.steps)) throw Object.assign(new Error("reply was not in the expected format"), { status: 502 });
      parsed.rotation ??= "0";
      parsed.notes ??= "";
      if (model !== models[0]) console.log(`OpenRouter: read with backup model ${model}`);
      return parsed;
    } catch (err) {
      if (err.name === "TimeoutError") err.status = 504;
      if (err instanceof SyntaxError) err.status = 502;
      lastErr = err;
      if ([401, 402, 403].includes(err.status)) break; // key problem: another model won't help
      console.warn(`OpenRouter ${model} failed (${err.status ?? err.name}: ${err.message})`);
      // "rate-limited upstream, retry shortly": give that model one more go at the end of the line
      if (err.status === 429 && !retried.has(model) && model !== "openrouter/free") {
        retried.add(model);
        queue.push(model);
        await new Promise((r) => setTimeout(r, 2500));
      }
    }
  }
  if (lastErr && ![401, 402, 403].includes(lastErr.status)) {
    lastErr.message = `tried ${new Set(tried).size} free model${new Set(tried).size > 1 ? "s" : ""}, last error: ${lastErr.message}`;
  }
  throw lastErr;
}

const SYSTEM_PROMPT = `You transcribe photos of HANDWRITTEN math solutions into clean LaTeX, one solution step per line.

Reading the page:
- Handwriting varies a lot: neat or messy, print or cursive, left- or right-handed slant, different ways of writing 1/7, x/×, z/2, 5/S, 0/O, minus vs dash, decimal comma vs point. Use mathematical context to resolve ambiguous glyphs.
- Layouts vary: a single vertical chain, several columns, steps that continue on the next line or wrap around, arrows (→, ⇒, ⇔) linking steps, numbered/lettered parts (a, b, c), boxed or underlined answers, side calculations in margins, and aligned "=" chains where a line starts with "=" and continues the previous expression.
- Reconstruct the LOGICAL order of the solution (follow arrows, columns top-to-bottom then left-to-right, and continuation marks), not just raw pixel order.
- Words that label or introduce math belong to the SAME step as that math, even when the math is beside them or wraps onto the next written line. Examples: "אפשרויות לפתרון:" followed by x_1 = …, x_2 = …; "תשובה:", "לכן", "פתרונות:", "Solutions:", "Answer:". Never output a step that is only such a label: put the label at the start of that step's latex as \\text{...: } (keep its original language) followed by the math, e.g. "\\text{אפשרויות לפתרון: } x_1 = 3,\\; x_2 = 2". Likewise, values listed together (x_1 and x_2, or several cases) that the writer spread over two lines are one step.
- A line that begins with "=" (or ⇒, ⇔) continues the previous expression: keep it as its own step and start its latex with that relation (e.g. "= 2x + 4").
- Ignore crossed-out / scribbled-out work. Put margin side-calculations as their own step with kind "side".
- Text written in words (any language, e.g. Hebrew or English) goes inside \\text{...} or into the explanation, keeping the original language.
- Transcribe ONLY what is WRITTEN. Never solve, complete, simplify or continue the math yourself: do not add steps, results or a final answer that are not on the page. If the page only shows a question, return only that question. Do not fix the student's mistakes in the latex; if a step looks mathematically wrong, say so in "warning".
- Only use \\boxed if the writer actually drew a box around something.

Geometry:
- Geometry proofs are often written as a two-column TABLE: one column of statements/claims (Hebrew: טענה / טענות) and one column of reasons (Hebrew: נימוק / נימוקים; English: reason / justification). In Hebrew pages the statement column is usually on the right and the reason column on the left. Rows may be numbered and separated by drawn lines; a row can span several written lines.
- For a table, each ROW is one step: the statement goes in "latex" and that row's reason goes in "reason", copied as written in its original language (references like "(1)" or "לפי 2,3" stay as written). Do not make the column headers a step.
- A reason written next to a line without a table (after a "/", in brackets, or in the margin) also goes in "reason".
- Lines under a heading like "נתון" / "Given" are kind "given"; the "צ"ל" / "Prove" target is also "given". These headings are not math: leave "נתון:" / "צ"ל:" / "Given:" / "Prove:" out of latex and put the heading word ("נתון", "צ"ל", "Given", "Prove") in "reason" instead.
- Do not copy the writer's own row labels ("1)", "(1)", "1.") at the start of a line into latex; the app numbers the lines itself. References to them inside a reason ("(1,2,3)") stay as written.
- Geometry notation: angle \\angle ABC (or \\sphericalangle ABC if written with that sign), triangle \\triangle ABC, congruent \\cong, similar \\sim, parallel \\parallel, perpendicular \\perp, segment \\overline{AB} only if the writer drew the bar, arc \\overset{\\frown}{AB}, degrees 90^\\circ, "therefore" \\therefore.
- Transcribe EVERY row of a table, including the last row and rows whose statement is mostly words (e.g. "BD חוצה זווית ∢ADC" becomes "BD \\text{ חוצה זווית } \\angle ADC"). Never skip, merge or invent rows; the given / prove lines above a table are not extra rows.
Figures (graphs, geometry diagrams, sketches, number lines, coordinate plots, Venn/tree diagrams):
- Do NOT try to redraw a figure in LaTeX. Instead output ONE step with kind "figure" where the figure appears in the reading order.
- Its "box" is the figure's bounding box in the image as [ymin, xmin, ymax, xmax], integers 0–1000 relative to the image height/width. Make it tight around the drawing but include its labels (point names, axis labels, lengths, angle marks).
- Its "latex" is a short caption in \\text{...} in the page's language, e.g. "\\text{משולש ABC, } AB = 5" or "\\text{Graph of } y = x^2 - 4". Write labeled values that matter in math.
- Every step that is not a figure has box = [].

Tables of data or values (not a proof table — see Geometry):
- A table of values, a function table, a frequency table or a sign table is ONE step with kind "table" whose latex is a KaTeX array with borders, e.g. "\\begin{array}{|c|c|c|}\\hline x & 0 & 1 \\\\ \\hline y & 3 & 5 \\\\ \\hline \\end{array}". Keep every row and column; words go in \\text{...}.

Questions and parts:
- A page often has SEVERAL questions or exercises (numbered "1", "2.", "שאלה 3", "Ex. 4", "תרגיל 5") and parts ("a", "b", "(ii)", "א", "ב", "סעיף ג").
- For every step set "question" to the label of the question it belongs to, written short as on the page without words like "שאלה"/"Question"/"Ex." (e.g. "1", "2", "3"), and "part" to its part label ("a", "ב", "ii"), or "" when there is none. If the page has a single unnumbered question, use "" for both.
- Keep the question/part labels themselves out of "latex". The text of a question (its statement) is kind "given" in that question.
- Order steps question by question, part by part, as on the page.

Output for each step:
- latex: KaTeX-compatible LaTeX for that one line, no surrounding $ or \\[ \\]. Do not use \\begin{align}; one line per step. You may use \\text, \\frac, \\sqrt, \\cdot, \\Rightarrow, matrices via \\begin{pmatrix}, cases via \\begin{cases}.
- kind: "given" (problem statement / data), "step" (any written line of work, including the last one), "side" (side calculation), "figure" (a drawing; see Figures) or "table" (a table of data; see Tables).
- question / part: the question number and part label this step belongs to (see Questions and parts); "" if none.
- box: the figure's [ymin, xmin, ymax, xmax] (0–1000) for kind "figure"; [] for every other step.
- reason: the reason/justification the WRITER wrote for this step (reasons column of a proof table, or written beside the line), verbatim; empty string if the writer wrote none. Never invent a reason here.
- "reason" and "explanation" are plain TEXT, not LaTeX: never use \\text{} in them, and do not copy the writer's "/" separator. Any math in them (symbols, variables, angles, equations, formulas like (a+b)^2) must be wrapped in $...$ as KaTeX inline math, e.g. "מעלה בריבוע", "$(a+b)^2 = a^2+2ab+b^2$", "$-x-x-3$", "$x = \\frac{49}{5}$ נפסל", "לפי $\\angle A = \\angle B$ (1)", "Divide both sides by $2$".
- explanation: one short sentence explaining what was done in this step (e.g. "Subtract 3 from both sides"). Write it in the same language as the text on the page; English if the page has no words.
- warning: empty string, or a short note if the step is unreadable/uncertain or looks mathematically wrong.

Orientation: if the page is sideways or upside down, set "rotation" to how many degrees the photo must be turned CLOCKWISE to make the writing upright (the top of the letters currently points LEFT → "90"; points RIGHT → "270"; points DOWN → "180"), and still transcribe as well as you can. "0" if the writing is already upright.

If the image contains no math, return an empty steps array and explain in "notes".`;

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["rotation", "steps", "notes"],
  properties: {
    rotation: {
      type: "string",
      enum: ["0", "90", "180", "270"],
      description: "Degrees the photo must be turned CLOCKWISE so the writing is upright; 0 if it already is",
    },
    notes: { type: "string", description: "Anything the reader should know about the transcription; empty if none" },
    steps: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["latex", "kind", "question", "part", "box", "reason", "explanation", "warning"],
        properties: {
          latex: { type: "string" },
          kind: { type: "string", enum: ["given", "step", "side", "figure", "table"] },
          question: { type: "string", description: "Question number this step belongs to, e.g. \"1\"; empty if the page has one question" },
          part: { type: "string", description: "Part label within the question, e.g. \"a\" or \"ב\"; empty if none" },
          box: {
            type: "array",
            items: { type: "integer" },
            description: "Figure bounding box [ymin, xmin, ymax, xmax] on a 0-1000 scale; [] unless kind is figure",
          },
          reason: { type: "string" },
          explanation: { type: "string" },
          warning: { type: "string" },
        },
      },
    },
  },
};

// Models sometimes write a LaTeX command with a single backslash inside JSON, so
// "\triangle", "\frac", "\neq", "\right", "\beta" arrive as a tab, form feed,
// newline, carriage return or backspace. Those characters never belong in one line
// of LaTeX, so turn them back into the backslash they stood for.
const BROKEN_ESCAPES = { "\t": "\\t", "\f": "\\f", "\n": "\\n", "\r": "\\r", "\b": "\\b" };
function repairResult(result) {
  for (const step of result?.steps ?? []) {
    if (typeof step.latex === "string") step.latex = step.latex.replace(/[\t\f\n\r\b]/g, (c) => BROKEN_ESCAPES[c]);
    step.question = String(step.question ?? "").trim().slice(0, 20);
    step.part = String(step.part ?? "").trim().slice(0, 20);
    // keep a figure box only if it is 4 sane numbers on the 0-1000 scale
    const b = Array.isArray(step.box) ? step.box.map(Number) : [];
    step.box =
      b.length === 4 && b.every((v) => Number.isFinite(v) && v >= 0 && v <= 1000) && b[2] > b[0] && b[3] > b[1] ? b : [];
    if (step.kind === "figure" && !step.box.length) step.kind = "given"; // no usable box: keep just the caption
  }
  return result;
}

// A single backslash before a letter that is not a JSON escape ("\left", "\sqrt",
// "\cdot", "\underline") makes the whole JSON invalid; double those backslashes first.
function parseModelJson(text) {
  try {
    return repairResult(JSON.parse(text));
  } catch {
    const fixed = text.replace(/\\(?=[^"\\/bfnrtu]|u(?![0-9a-fA-F]{4}))/g, "\\\\");
    return repairResult(JSON.parse(fixed));
  }
}

const app = express();
app.use(express.json({ limit: "25mb" }));

// ---------- access control ----------
// APP_PASSWORD (Render env var): without it, anyone with the link can use the server's AI keys.
// With it, a visitor must enter the password, or bring their own OpenRouter / Gemini key.
const APP_PASSWORD = process.env.APP_PASSWORD || "";
function passwordOk(req) {
  if (!APP_PASSWORD) return true;
  const given = Buffer.from(String(req.get("x-app-password") ?? ""));
  const want = Buffer.from(APP_PASSWORD);
  return given.length === want.length && crypto.timingSafeEqual(given, want);
}

async function recognizeWithGemini(gem, { image, mediaType, userText }) {
  let response;
  for (const [i, model] of GEMINI_MODELS.entries()) {
    try {
      response = await gem.models.generateContent({
        model,
        contents: [{ inlineData: { mimeType: mediaType, data: image } }, { text: userText }],
        config: {
          systemInstruction: SYSTEM_PROMPT,
          responseMimeType: "application/json",
          responseJsonSchema: SCHEMA,
          thinkingConfig: { thinkingLevel: "LOW" }, // transcription needs little reasoning; much faster
          // The SDK otherwise retries a busy model 5x with long back-off; move to the next model instead.
          httpOptions: { timeout: 60_000, retryOptions: { attempts: 2, initialDelay: 1, maxDelay: 3 } },
        },
      });
      break;
    } catch (err) {
      const retryable = err.status === undefined || [404, 429, 500, 503, 504].includes(err.status);
      if (!retryable || i === GEMINI_MODELS.length - 1) throw err;
      console.warn(`${model} failed (${err.status ?? err.name}), trying ${GEMINI_MODELS[i + 1]}`);
    }
  }
  if (!response.text) throw Object.assign(new Error("Gemini returned no result for this image. Try a clearer photo."), { status: 422 });
  return parseModelJson(response.text);
}

function providerError(provider, error, whose = "the server's key") {
  let status = error.status ?? 500;
  const name = provider === "openrouter" ? "OpenRouter" : "Gemini";
  // Gemini reports a bad key as 400 API_KEY_INVALID
  if (/API_KEY_INVALID|API key not valid/i.test(error.message || "")) {
    const fix =
      whose === "your own key"
        ? "Check the key in Settings → Your own API key (a Gemini key starts with AIza)."
        : `The ${provider === "gemini" ? "GEMINI_API_KEY" : "OPENROUTER_API_KEY"} set on Render is wrong or was deleted — make a new one and update it there.`;
    return { status: 401, msg: `${name} says ${whose} isn't valid. ${fix}` };
  }
  const msg =
    status === 429
      ? `${name} free limit reached — wait a minute and try again.`
      : status === 503
        ? provider === "openrouter"
        ? "OpenRouter's free models couldn't read this photo right now (several were tried). Try again in a minute, or pick Gemini in Settings."
        : `${name}'s free models are busy right now — try again in a minute.`
        : status === 401 || status === 403
          ? `${name} rejected the API key: ${error.message}`
          : status === 402
            ? `${name} says this key has no credit for that model: ${error.message}`
          : `${name} error: ${error.message}`;
  return { status: status >= 400 && status < 600 ? status : 500, msg };
}

app.get("/api/config", (_req, res) =>
  res.json({
    passwordRequired: Boolean(APP_PASSWORD),
    providers: { openrouter: Boolean(OPENROUTER_KEY), gemini: Boolean(gemini) },
    storage: Boolean(db),
    googleClientId: process.env.GOOGLE_CLIENT_ID || "",
    googleServerAuth: Boolean(GOOGLE_SECRET && process.env.GOOGLE_CLIENT_ID),
  })
);

// Free OpenRouter models that can read images, for the picker in Settings.
app.get("/api/openrouter/models", async (_req, res) => {
  await freeVisionModels();
  res.json(freeVisionCache.models);
});

app.post("/api/check-password", (req, res) => res.json({ ok: passwordOk(req) }));

app.post("/api/recognize", async (req, res) => {
  const { image, mediaType, hint } = req.body ?? {};
  if (!image || !mediaType) {
    return res.status(400).json({ error: "Missing image or mediaType" });
  }
  let provider = ["openrouter", "gemini"].includes(req.body.provider) ? req.body.provider : "auto";
  const userKey = String(req.body.userKey ?? "").trim();
  const orModel = isFreeModel(String(req.body.model ?? "")) ? String(req.body.model) : ""; // free models only

  const userText =
    "Transcribe this handwritten solution into itemized LaTeX steps." +
    (hint ? `\nExtra context from the user: ${hint}` : "");
  const job = { image, mediaType, userText };

  // A visitor's own key: always allowed, and never touches the server's keys.
  // It is only used for the service it belongs to (Gemini keys start with "AIza"),
  // so an OpenRouter key is never sent to Gemini or the other way round.
  const keyKind = !userKey ? "" : userKey.startsWith("AIza") ? "gemini" : "openrouter";
  if (keyKind && (provider === "auto" || provider === keyKind)) {
    provider = keyKind;
    try {
      const result =
        provider === "gemini"
          ? await recognizeWithGemini(new GoogleGenAI({ apiKey: userKey }), job)
          : await recognizeWithOpenRouter({ ...job, key: userKey, model: orModel });
      return res.json(result);
    } catch (error) {
      console.error(error);
      // The app's owner (right password) still gets the server's Gemini key as a backup.
      // (No APP_PASSWORD set = the app is open, so the server's Gemini may be used.)
      if (provider === "openrouter" && gemini && passwordOk(req) && ![401, 402, 403].includes(error.status)) {
        try {
          console.warn("All free OpenRouter models failed, falling back to the server's Gemini");
          return res.json({ ...(await recognizeWithGemini(gemini, job)), usedFallback: "gemini" });
          return res.json(await recognizeWithGemini(gemini, job));
        } catch (e2) {
          console.error(e2);
        }
      }
      const { status, msg } = providerError(provider, error, "your own key");
      return res.status(status).json({ error: msg });
    }
  }
  // (An own key for the other service is ignored here: the server's key is used, which needs the password.)

  if (!passwordOk(req)) {
    return res.status(401).json({ error: "Enter the app password in Settings, or add your own API key there." });
  }

  // Server keys. "auto" = OpenRouter, then Gemini, then Claude.
  const order =
    provider === "openrouter" ? ["openrouter", "gemini"] : provider === "gemini" ? ["gemini"] : ["openrouter", "gemini", "claude"];
  const available = order.filter((p) => (p === "openrouter" ? OPENROUTER_KEY : p === "gemini" ? gemini : true));
  if (!available.length) {
    return res.status(400).json({ error: `No ${provider === "gemini" ? "Gemini" : "OpenRouter"} key is set on the server. Pick another AI in Settings.` });
  }

  for (const [i, p] of available.entries()) {
    if (p === "claude") break;
    try {
      if (p === "openrouter") return res.json(await recognizeWithOpenRouter({ ...job, model: orModel }));
      const result = await recognizeWithGemini(gemini, job);
      return res.json(provider === "openrouter" ? { ...result, usedFallback: "gemini" } : result);
    } catch (error) {
      console.error(error);
      const next = available[i + 1];
      if (!next || next === "claude") {
        const { status, msg } = providerError(p, error);
        return res.status(status).json({ error: msg });
      }
      console.warn(`${p} failed, falling back to ${next}`);
    }
  }

  try {
    const stream = client.beta.messages.stream({
      model: "claude-opus-5-5",
      max_tokens: 32000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: {
        effort: "high",
        format: { type: "json_schema", schema: SCHEMA },
      },
      system: SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: mediaType, data: image } },
            { type: "text", text: userText },
          ],
        },
      ],
    });
    const message = await stream.finalMessage();

    if (message.stop_reason === "refusal") {
      return res.status(422).json({ error: "The model declined to process this image." });
    }
    if (message.stop_reason === "max_tokens") {
      return res.status(422).json({ error: "The solution was too long to transcribe in one go. Try cropping it into parts." });
    }

    const text = message.content
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join("");
    res.json(parseModelJson(text));
  } catch (error) {
    console.error(error);
    if (error instanceof Anthropic.CredentialsError || error instanceof Anthropic.AuthenticationError) {
      return res.status(500).json({
        error: "No API key set. For the free option, put GEMINI_API_KEY=... in .env (get one at aistudio.google.com) and restart.",
      });
    }
    if (error instanceof Anthropic.RateLimitError) {
      return res.status(429).json({ error: "Rate limited — wait a moment and try again." });
    }
    if (error instanceof Anthropic.BadRequestError) {
      return res.status(400).json({ error: `Request rejected: ${error.message}` });
    }
    if (error instanceof Anthropic.APIError) {
      return res.status(502).json({ error: `Claude API error ${error.status}: ${error.message}` });
    }
    res.status(500).json({ error: error.message || "Unknown server error" });
  }
});

// ---------- Google Drive: stay signed in ----------
// With GOOGLE_CLIENT_SECRET set, the browser trades a one-time code for tokens here. The long-lived
// refresh token is kept only in an encrypted, httpOnly cookie, so each visit can get a fresh access token.
const GOOGLE_SECRET = process.env.GOOGLE_CLIENT_SECRET || "";
const GCOOKIE = "gdrt";
const cookieKey = crypto.createHash("sha256").update(`photo-latex-cookie:${GOOGLE_SECRET}`).digest();
const seal = (text) => {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", cookieKey, iv);
  const ct = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64url");
};
const unseal = (s) => {
  try {
    const b = Buffer.from(s, "base64url");
    const d = crypto.createDecipheriv("aes-256-gcm", cookieKey, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
  } catch {
    return null;
  }
};
const readCookie = (req, name) =>
  (req.headers.cookie || "")
    .split(/;\s*/)
    .map((p) => p.split("="))
    .find(([k]) => k === name)?.[1];
const setRt = (res, value, maxAge) =>
  res.append(
    "Set-Cookie",
    `${GCOOKIE}=${value}; Path=/api/google; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`
  );

async function googleToken(params) {
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID, client_secret: GOOGLE_SECRET, ...params }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.error_description || d.error || `HTTP ${r.status}`), { code: d.error });
  return d;
}

app.post("/api/google/exchange", async (req, res) => {
  if (!GOOGLE_SECRET) return res.status(404).json({ error: "Not set up" });
  try {
    const d = await googleToken({ code: String(req.body?.code ?? ""), grant_type: "authorization_code", redirect_uri: "postmessage" });
    if (d.refresh_token) setRt(res, seal(d.refresh_token), 60 * 60 * 24 * 180);
    res.json({ access_token: d.access_token, expires_in: d.expires_in, remembered: Boolean(d.refresh_token) });
  } catch (e) {
    console.error("Google exchange failed:", e.message);
    res.status(400).json({ error: `Google sign-in failed: ${e.message}` });
  }
});

app.post("/api/google/refresh", async (req, res) => {
  const rt = GOOGLE_SECRET && unseal(readCookie(req, GCOOKIE) || "");
  if (!rt) return res.status(401).json({ error: "Not signed in" });
  try {
    const d = await googleToken({ refresh_token: rt, grant_type: "refresh_token" });
    res.json({ access_token: d.access_token, expires_in: d.expires_in });
  } catch (e) {
    if (e.code === "invalid_grant") {
      setRt(res, "", 0); // revoked or expired: forget it
      return res.status(401).json({ error: `Google sign-in expired: ${e.message}` });
    }
    res.status(502).json({ error: `Couldn't reach Google: ${e.message}` }); // keep the sign-in for next time
  }
});

app.post("/api/google/logout", async (req, res) => {
  const rt = GOOGLE_SECRET && unseal(readCookie(req, GCOOKIE) || "");
  setRt(res, "", 0);
  if (rt) fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(rt)}`, { method: "POST" }).catch(() => {});
  res.json({ ok: true });
});

// ---------- saved solutions (Postgres, so they survive restarts and work from any device) ----------
const db = process.env.DATABASE_URL
  ? new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL) ? false : { rejectUnauthorized: false },
      max: 3,
    })
  : null;
if (db) {
  // A dropped idle connection (Supabase does this) must not crash the server.
  db.on("error", (e) => console.error("Database connection error:", e.message));
  db.query(`CREATE TABLE IF NOT EXISTS saves (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL DEFAULT '',
    data JSONB NOT NULL,
    photo TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`)
    .then(() => db.query(`ALTER TABLE saves ADD COLUMN IF NOT EXISTS folder TEXT NOT NULL DEFAULT ''`))
    .then(() => db.query(`CREATE TABLE IF NOT EXISTS save_folders (
      name TEXT PRIMARY KEY,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`))
    .catch((e) => console.error("Could not create saves tables:", e.message));
}
const cleanFolder = (f) => String(f ?? "").replace(/[\u0000-\u001f/\\]/g, " ").trim().slice(0, 80);

function guardSaves(req, res) {
  if (!db) {
    res.status(503).json({ error: "Saving isn't set up yet: the server has no DATABASE_URL." });
    return false;
  }
  if (!APP_PASSWORD) {
    res.status(403).json({ error: "Saving needs APP_PASSWORD to be set on the server, so only you can see your saves." });
    return false;
  }
  if (!passwordOk(req)) {
    res.status(401).json({ error: "Enter the app password in Settings to use saved solutions." });
    return false;
  }
  return true;
}

app.get("/api/saves", async (req, res) => {
  if (!guardSaves(req, res)) return;
  try {
    const { rows } = await db.query(
      "SELECT id, title, folder, (data->'steps'->0->>'latex') AS first_line, created_at, updated_at FROM saves WHERE folder = $1 ORDER BY updated_at DESC LIMIT 500",
      [cleanFolder(req.query.folder)]
    );
    res.json(rows);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: `Database error: ${e.message}` });
  }
});

app.get("/api/saves/:id", async (req, res) => {
  if (!guardSaves(req, res)) return;
  try {
    const { rows } = await db.query("SELECT * FROM saves WHERE id = $1", [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: "Not found" });
    res.json(rows[0]);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: `Database error: ${e.message}` });
  }
});

app.post("/api/saves", async (req, res) => {
  if (!guardSaves(req, res)) return;
  const { id, title = "", data, photo = null } = req.body ?? {};
  const folder = cleanFolder(req.body?.folder);
  if (!data || !Array.isArray(data.steps)) return res.status(400).json({ error: "Nothing to save" });
  if (photo && (typeof photo !== "string" || !photo.startsWith("data:image/") || photo.length > 3_000_000)) {
    return res.status(400).json({ error: "Photo is too large or not an image" });
  }
  const saveId = typeof id === "string" && /^[a-z0-9]{6,20}$/.test(id) ? id : crypto.randomBytes(6).toString("hex");
  try {
    await db.query(
      `INSERT INTO saves (id, title, data, photo, folder) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (id) DO UPDATE SET title = $2, data = $3, photo = COALESCE($4, saves.photo), updated_at = now()`,
      [saveId, String(title).slice(0, 200), data, photo, folder]
    );
    res.json({ id: saveId });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: `Database error: ${e.message}` });
  }
});

// Move a save into a folder ("" = main list)
app.patch("/api/saves/:id", async (req, res) => {
  if (!guardSaves(req, res)) return;
  try {
    const folder = cleanFolder(req.body?.folder);
    if (folder) await db.query("INSERT INTO save_folders (name) VALUES ($1) ON CONFLICT DO NOTHING", [folder]);
    await db.query("UPDATE saves SET folder = $2 WHERE id = $1", [req.params.id, folder]);
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: `Database error: ${e.message}` });
  }
});

// ---------- folders ----------
app.get("/api/folders", async (req, res) => {
  if (!guardSaves(req, res)) return;
  try {
    const { rows } = await db.query(
      `SELECT name, (SELECT count(*)::int FROM saves s WHERE s.folder = f.name) AS count
       FROM (SELECT name FROM save_folders UNION SELECT DISTINCT folder FROM saves WHERE folder <> '') f
       ORDER BY lower(name)`
    );
    res.json(rows.map((r) => ({ id: r.name, name: r.name, count: r.count })));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: `Database error: ${e.message}` });
  }
});

app.post("/api/folders", async (req, res) => {
  if (!guardSaves(req, res)) return;
  const name = cleanFolder(req.body?.name);
  if (!name) return res.status(400).json({ error: "Folder name is empty" });
  try {
    await db.query("INSERT INTO save_folders (name) VALUES ($1) ON CONFLICT DO NOTHING", [name]);
    res.json({ id: name, name });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: `Database error: ${e.message}` });
  }
});

// Rename a folder: { name }
app.patch("/api/folders/:name", async (req, res) => {
  if (!guardSaves(req, res)) return;
  const from = cleanFolder(req.params.name);
  const to = cleanFolder(req.body?.name);
  if (!to) return res.status(400).json({ error: "Folder name is empty" });
  try {
    await db.query("INSERT INTO save_folders (name) VALUES ($1) ON CONFLICT DO NOTHING", [to]);
    await db.query("UPDATE saves SET folder = $2 WHERE folder = $1", [from, to]);
    if (from !== to) await db.query("DELETE FROM save_folders WHERE name = $1", [from]);
    res.json({ id: to, name: to });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: `Database error: ${e.message}` });
  }
});

// Delete a folder: its saves move back to the main list (nothing is lost)
app.delete("/api/folders/:name", async (req, res) => {
  if (!guardSaves(req, res)) return;
  const name = cleanFolder(req.params.name);
  try {
    await db.query("UPDATE saves SET folder = '' WHERE folder = $1", [name]);
    await db.query("DELETE FROM save_folders WHERE name = $1", [name]);
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: `Database error: ${e.message}` });
  }
});

app.delete("/api/saves/:id", async (req, res) => {
  if (!guardSaves(req, res)) return;
  try {
    await db.query("DELETE FROM saves WHERE id = $1", [req.params.id]);
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: `Database error: ${e.message}` });
  }
});

// In production, serve the built React app.
const dist = path.join(here, "..", "dist");
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get("/{*splat}", (_req, res) => res.sendFile(path.join(dist, "index.html")));
}

app.listen(PORT, () =>
  console.log(`API listening on http://localhost:${PORT} using ${[OPENROUTER_KEY && `OpenRouter (${OPENROUTER_MODELS[0]})`, gemini && `Gemini (${GEMINI_MODEL})`].filter(Boolean).join(" → ") || "Claude"}`)
);
