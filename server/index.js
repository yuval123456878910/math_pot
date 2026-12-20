import express from "express";
import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI } from "@google/genai";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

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
const OPENROUTER_MODELS = [...new Set([process.env.OPENROUTER_MODEL || "openrouter/free", "openrouter/free"])];

// Pull the JSON object out of a reply that may be wrapped in ```json fences or prose.
function extractJson(text) {
  const t = text.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "");
  const a = t.indexOf("{");
  const b = t.lastIndexOf("}");
  return a >= 0 && b > a ? t.slice(a, b + 1) : t;
}

async function recognizeWithOpenRouter({ image, mediaType, userText }) {
  let lastErr;
  for (const model of OPENROUTER_MODELS) {
    try {
      const r = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${OPENROUTER_KEY}`,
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
          response_format: { type: "json_object" },
          temperature: 0,
        }),
        signal: AbortSignal.timeout(90_000),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok || data.error) {
        const err = new Error(data.error?.message || `HTTP ${r.status}`);
        err.status = data.error?.code && Number(data.error.code) >= 400 ? Number(data.error.code) : r.status;
        throw err;
      }
      const text = data.choices?.[0]?.message?.content;
      if (!text) throw Object.assign(new Error("empty reply"), { status: 502 });
      const parsed = parseModelJson(extractJson(typeof text === "string" ? text : text.map((p) => p.text ?? "").join("")));
      if (!Array.isArray(parsed?.steps)) throw Object.assign(new Error("reply was not in the expected format"), { status: 502 });
      parsed.rotation ??= "0";
      parsed.notes ??= "";
      return parsed;
    } catch (err) {
      lastErr = err;
      if ([401, 402, 403].includes(err.status)) break; // key problem: another model won't help
      console.warn(`OpenRouter ${model} failed (${err.status ?? err.name}: ${err.message})`);
    }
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
- Do not try to transcribe a drawn figure/sketch; only the written text and math. Mention a figure briefly in "notes" if there is one.

Output for each step:
- latex: KaTeX-compatible LaTeX for that one line, no surrounding $ or \\[ \\]. Do not use \\begin{align}; one line per step. You may use \\text, \\frac, \\sqrt, \\cdot, \\Rightarrow, matrices via \\begin{pmatrix}, cases via \\begin{cases}.
- kind: "given" (problem statement / data), "step" (any written line of work, including the last one), or "side" (side calculation).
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
        required: ["latex", "kind", "reason", "explanation", "warning"],
        properties: {
          latex: { type: "string" },
          kind: { type: "string", enum: ["given", "step", "side"] },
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

app.post("/api/recognize", async (req, res) => {
  const { image, mediaType, hint } = req.body ?? {};
  if (!image || !mediaType) {
    return res.status(400).json({ error: "Missing image or mediaType" });
  }

  const userText =
    "Transcribe this handwritten solution into itemized LaTeX steps." +
    (hint ? `\nExtra context from the user: ${hint}` : "");

  // Free option: OpenRouter (used first whenever OPENROUTER_API_KEY is set).
  if (OPENROUTER_KEY) {
    try {
      return res.json(await recognizeWithOpenRouter({ image, mediaType, userText }));
    } catch (error) {
      console.error(error);
      if (!gemini) {
        const status = error.status ?? 500;
        const msg =
          status === 429
            ? "OpenRouter free limit reached — wait a minute and try again."
            : status === 401 || status === 403
              ? "OpenRouter rejected the key (check OPENROUTER_API_KEY)."
              : `OpenRouter error: ${error.message}`;
        return res.status(status >= 400 && status < 600 ? status : 500).json({ error: msg });
      }
      console.warn("OpenRouter failed, falling back to Gemini");
    }
  }

  // Free option: Google Gemini (used whenever GEMINI_API_KEY is set).
  if (gemini) {
    try {
      let response;
      for (const [i, model] of GEMINI_MODELS.entries()) {
        try {
          response = await gemini.models.generateContent({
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
      if (!response.text) {
        return res.status(422).json({ error: "Gemini returned no result for this image. Try a clearer photo." });
      }
      return res.json(parseModelJson(response.text));
    } catch (error) {
      console.error(error);
      const status = error.status ?? 500;
      const msg =
        status === 429
          ? "Free-tier limit reached — wait a minute and try again."
          : status === 503
            ? "Google's free models are busy right now — try again in a minute."
          : status === 400 || status === 401 || status === 403
            ? `Gemini rejected the request (check GEMINI_API_KEY / GEMINI_MODEL): ${error.message}`
            : `Gemini error: ${error.message}`;
      return res.status(status >= 400 && status < 600 ? status : 500).json({ error: msg });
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

// In production, serve the built React app.
const dist = path.join(here, "..", "dist");
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get("/{*splat}", (_req, res) => res.sendFile(path.join(dist, "index.html")));
}

app.listen(PORT, () =>
  console.log(`API listening on http://localhost:${PORT} using ${[OPENROUTER_KEY && `OpenRouter (${OPENROUTER_MODELS[0]})`, gemini && `Gemini (${GEMINI_MODEL})`].filter(Boolean).join(" → ") || "Claude"}`)
);
