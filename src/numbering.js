// Line numbers shown in the editor and the image. In the table style (geometry
// proofs) the given / prove lines are not numbered, so the proof rows count
// 1, 2, 3… and match references such as "(1,2,3)" in the reasons.
// Figures and data tables get no number, and numbering restarts at each question.
export function lineNumbers(steps, opts) {
  const table =
    opts.showExplanations && opts.explStyle === "table" && steps.some((s) => s.kind === "given") && steps.some((s) => s.kind !== "given");
  let n = 0;
  let q = null;
  return steps.map((s) => {
    const key = s.question || "";
    if (key !== q) {
      q = key;
      n = 0;
    }
    if (s.kind === "figure" || s.kind === "table") return null;
    return table && s.kind === "given" ? null : ++n;
  });
}

// Header to show before step i when a new question or part starts, e.g. { question: "2", part: "b" }.
export function groupHeader(steps, i) {
  const s = steps[i];
  const prev = steps[i - 1];
  const q = s.question || "";
  const p = s.part || "";
  if (!q && !p) return null;
  const newQ = !prev || (prev.question || "") !== q;
  const newP = newQ || (prev.part || "") !== p;
  if (!newQ && !newP) return null;
  return { question: newQ ? q : null, part: newP ? p : null };
}
