import { forwardRef } from "react";
import Tex from "./Tex.jsx";

// The exact node that gets turned into the shareable PNG.
const ExportCard = forwardRef(function ExportCard({ title, steps, opts }, ref) {
  return (
    <div ref={ref} className={`export-card theme-${opts.theme}`}>
      {opts.showTitle && title && (
        <div className="export-title" dir="auto">{title}</div>
      )}
      <ol className="export-steps">
        {steps.map((s, i) => (
          <li key={s.id} className={`export-step kind-${s.kind} ${opts.showNumbers ? "numbered" : ""}`}>
            <div className="export-line">
              {opts.showNumbers && <span className="export-num">{i + 1}</span>}
              <Tex latex={s.latex} />
              {opts.showExplanations && s.explanation && opts.explStyle === "inline" && (
                <span className="export-expl-inline" dir="auto">
                  <span className="export-sep">/</span>
                  {s.explanation}
                </span>
              )}
            </div>
            {opts.showExplanations && s.explanation && opts.explStyle !== "inline" && (
              <div className="export-expl" dir="auto">{s.explanation}</div>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
});

export default ExportCard;
