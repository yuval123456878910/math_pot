// Line numbers shown in the editor and the image. In the table style (geometry
// proofs) the given / prove lines are not numbered, so the proof rows count
// 1, 2, 3… and match references such as "(1,2,3)" in the reasons.
export function lineNumbers(steps, opts) {
  const table =
    opts.showExplanations && opts.explStyle === "table" && steps.some((s) => s.kind === "given") && steps.some((s) => s.kind !== "given");
  let n = 0;
  return steps.map((s) => (table && s.kind === "given" ? null : ++n));
}
