import { forwardRef } from "react";
import Tex from "./Tex.jsx";
import RichText from "./RichText.jsx";

// The exact node that gets turned into the shareable PNG.
const ExportCard = forwardRef(function ExportCard({ title, steps, opts, numbers }, ref) {
  const asTable = opts.showExplanations && opts.explStyle === "table";
  return (
    <div ref={ref} className={`export-card theme-${opts.theme}`}>
      {opts.showTitle && title && (
        <div className="export-title" dir="auto">{title}</div>
      )}
      {asTable ? (
        // Statement | reason table, like a geometry proof.
        <table className="export-table">
          <tbody>
            {steps.map((s, i) => (
              <tr key={s.id} className={`kind-${s.kind}`}>
                {opts.showNumbers && (
                  <td className="cell-num">{numbers[i] != null && <span className="export-num">{numbers[i]}</span>}</td>
                )}
                <td className="cell-tex"><Tex latex={s.latex} /></td>
                <td className="cell-reason" dir="auto"><RichText text={s.explanation} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <ol className="export-steps">
          {steps.map((s, i) => (
            <li key={s.id} className={`export-step kind-${s.kind} ${opts.showNumbers ? "numbered" : ""}`}>
              <div className="export-line">
                {opts.showNumbers && <span className="export-num">{numbers[i]}</span>}
                <Tex latex={s.latex} />
                {opts.showExplanations && s.explanation && opts.explStyle === "inline" && (
                  <span className="export-expl-inline" dir="auto">
                    <span className="export-sep">/</span>
                    <RichText text={s.explanation} />
                  </span>
                )}
              </div>
              {opts.showExplanations && s.explanation && opts.explStyle === "box" && (
                <RichText as="div" className="export-expl" text={s.explanation} />
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
});

export default ExportCard;
