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
      if (m.index > last) out.push({ text: text.slice(last, m.index) });
      pushMath(out, m[1] ?? m[2] ?? m[3], m[0]);
      last = m.index + m[0].length;
    }
    if (last < text.length) out.push({ text: text.slice(last) });
    return out;
  }
  // No delimiters: only guess when there is a LaTeX command and Hebrew words to split on.
  if (!/\\[a-zA-Z]/.test(text) || !/[֐-׿]/.test(text)) {
    const words = text.replace(/\\[a-zA-Z]+/g, "").match(/[a-zA-Z]{3,}/g);
    if (/\\[a-zA-Z]/.test(text) && !words) {
      // A reason that is pure math, e.g. "\angle A = \angle B" (no English words around it).
      const html = render(text);
      if (html) return [{ math: true, html }];
    }
    return [{ text }];
  }
  for (const seg of text.split(/([֐-׿][֐-׿\s"'׳״.,:;!?()-]*)/)) {
    if (!seg) continue;
    if (/[֐-׿]/.test(seg) || !/\\[a-zA-Z]|[\^_]/.test(seg)) out.push({ text: seg });
    else {
      const lead = seg.match(/^\s*/)[0], trail = seg.match(/\s*$/)[0];
      if (lead) out.push({ text: lead });
      pushMath(out, seg.trim(), seg.trim());
      if (trail) out.push({ text: trail });
    }
  }
  return out;
}
