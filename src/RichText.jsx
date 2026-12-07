import { useMemo } from "react";
import katex from "katex";

// Text that may contain math: $...$ or \(...\) parts are rendered with KaTeX.
// Without any $, math typed straight into Hebrew text (e.g. "\angle A = 90^\circ לפי ...")
// is still found: every non-Hebrew run that contains a LaTeX command is rendered.
export default function RichText({ text, className = "", as: Tag = "span" }) {
  const parts = useMemo(() => splitMath(text || ""), [text]);
  return (
    <Tag className={className} dir="auto">
      {parts.map((p, i) =>
        p.math ? <span key={i} className="rich-math" dir="ltr" dangerouslySetInnerHTML={{ __html: p.html }} /> : p.text
      )}
    </Tag>
  );
}

function render(latex) {
  try {
    return katex.renderToString(latex, { displayMode: false, throwOnError: true, strict: "ignore" });
  } catch {
    return null;
  }
}

function pushMath(out, latex, raw) {
  const html = render(latex.trim());
  out.push(html ? { math: true, html } : { text: raw });
}

export function splitMath(text) {
  const out = [];
  const delimited = /\$\$([\s\S]+?)\$\$|\$([^$]+?)\$|\\\(([\s\S]+?)\\\)/g;
  if (delimited.test(text)) {
    delimited.lastIndex = 0;
    let last = 0;
    for (const m of text.matchAll(delimited)) {
      if (m.index > last) out.push({ text: unwrapText(text.slice(last, m.index)) });
      pushMath(out, m[1] ?? m[2] ?? m[3], m[0]);
      last = m.index + m[0].length;
    }
    if (last < text.length) out.push({ text: unwrapText(text.slice(last)) });
    return out;
  }

  // No $...$: the model often writes reasons as bare LaTeX, e.g. "\text{מעלה שנייה}",
  // "(a+b)^2 = a^2+2ab+b^2", "x = \frac{49}{5} \text{ נפסל}". \text{} is just words;
  // Hebrew runs stay text and the math between them is rendered.
  const t = unwrapText(text);
  if (englishWords(t) && !HEBREW.test(t)) return [{ text: t }]; // an English sentence
  for (const seg of t.split(/([֐-׿][֐-׿\s"'׳״.,:;!?-]*)/)) {
    if (!seg) continue;
    if (HEBREW.test(seg) || !/[a-zA-Z0-9]/.test(seg) || englishWords(seg) || !MATHY.test(seg)) {
      out.push({ text: seg });
      continue;
    }
    const lead = seg.match(/^\s*/)[0], trail = seg.match(/\s*$/)[0];
    if (lead) out.push({ text: lead });
    pushMath(out, seg.trim(), seg.trim());
    if (trail) out.push({ text: trail });
  }
  return out;
}

const HEBREW = /[֐-׿]/;
// Signs that a run without words is math: a command, ^ _ = + < >, a digit, or an operator after a letter.
const MATHY = /\\[a-zA-Z]|[\^_=+<>]|\d|[a-zA-Z]\s*[-*/]/;
const englishWords = (s) => s.replace(/\\[a-zA-Z]+/g, "").match(/[a-zA-Z]{3,}/g);
// "\text{...}" is plain words; a leading "/" is the writer's separator, already drawn by the app.
const unwrapText = (s) => s.replace(/\\text\{([^{}]*)\}/g, "$1").replace(/^\s*\/\s*/, "");
