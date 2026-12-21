import { forwardRef } from "react";
import Tex from "./Tex.jsx";
import RichText from "./RichText.jsx";
import GroupHeader from "./GroupHeader.jsx";
import { groupHeader } from "./numbering.js";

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
            {steps.map((s, i) => {
              const head = groupHeader(steps, i);
              const cols = opts.showNumbers ? 3 : 2;
              return [
                head && (
                  <tr key={`h-${s.id}`} className="group-row">
                    <td colSpan={cols}><GroupHeader as="div" head={head} className="export" /></td>
                  </tr>
                ),
                s.image ? (
                  <tr key={s.id} className="kind-figure">
                    <td colSpan={cols} className="cell-figure">
                      <img src={s.image} alt="" />
                      {s.latex && <div className="figure-cap"><Tex latex={s.latex} /></div>}
                    </td>
                  </tr>
                ) : (
                  <tr key={s.id} className={`kind-${s.kind}`}>
                    {opts.showNumbers && (
                      <td className="cell-num">{numbers[i] != null && <span className="export-num">{numbers[i]}</span>}</td>
                    )}
                    <td className="cell-tex"><Tex latex={s.latex} /></td>
                    <td className="cell-reason" dir="auto"><RichText text={s.explanation} /></td>
                  </tr>
                ),
              ];
            })}
          </tbody>
        </table>
      ) : (
        <ol className="export-steps">
          {steps.map((s, i) => [
            groupHeader(steps, i) && <GroupHeader key={`h-${s.id}`} head={groupHeader(steps, i)} className="export" />,
            <li key={s.id} className={`export-step kind-${s.kind} ${opts.showNumbers ? "numbered" : ""}`}>
              {s.image && (
                <div className="export-figure">
                  <img src={s.image} alt="" />
                </div>
              )}
              <div className="export-line">
                {opts.showNumbers && numbers[i] != null && <span className="export-num">{numbers[i]}</span>}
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
            </li>,
          ])}
        </ol>
      )}
    </div>
  );
});

export default ExportCard;
