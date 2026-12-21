import { AlertTriangle, ChevronDown, ChevronUp, Pencil, Sparkles, Trash2 } from "lucide-react";
import { useState } from "react";
import Tex from "./Tex.jsx";
import RichText, { splitMath } from "./RichText.jsx";

const KIND_LABEL = { given: "Given", step: "Step", side: "Side calc", figure: "Figure", table: "Table" };

export default function StepRow({ step, index, number, total, onChange, onMove, onDelete }) {
  const [editing, setEditing] = useState(false);
  const [explaining, setExplaining] = useState(Boolean(step.explanation));

  const set = (patch) => onChange({ ...step, ...patch });

  return (
    <li className={`step kind-${step.kind}`}>
      <div className="step-body">
        <div className="step-top">
          <div className={`step-num ${number == null ? "unnumbered" : ""}`}>{number ?? "–"}</div>
          <button className="step-tex" onClick={() => setEditing((e) => !e)} title="Click to edit LaTeX">
            <Tex latex={step.latex} />
          </button>
          <span className={`badge badge-${step.kind}`}>{KIND_LABEL[step.kind]}</span>
        </div>

        {step.image && (
          <div className="step-figure">
            <img src={step.image} alt="Figure from the photo" />
          </div>
        )}

        {step.warning && <div className="warning"><AlertTriangle size={15} /> {step.warning}</div>}

        {editing && (
          <div className="edit-box">
            <label>LaTeX</label>
            <textarea
              className="mono"
              rows={2}
              value={step.latex}
              onChange={(e) => set({ latex: e.target.value })}
              spellCheck={false}
              autoFocus
            />
            <div className="edit-row">
              <label className="mini-field">
                Question
                <input dir="auto" value={step.question || ""} onChange={(e) => set({ question: e.target.value })} placeholder="–" />
              </label>
              <label className="mini-field">
                Part
                <input dir="auto" value={step.part || ""} onChange={(e) => set({ part: e.target.value })} placeholder="–" />
              </label>
              {step.image && (
                <button className="btn small ghost" onClick={() => set({ image: null, kind: step.kind === "figure" ? "given" : step.kind })}>
                  Remove picture
                </button>
              )}
              <select value={step.kind} onChange={(e) => set({ kind: e.target.value })}>
                {Object.entries(KIND_LABEL).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
              {step.warning && (
                <button className="btn small ghost" onClick={() => set({ warning: "" })}>Dismiss warning</button>
              )}
              <button className="btn small" onClick={() => setEditing(false)}>Done</button>
            </div>
          </div>
        )}

        {explaining ? (
          <div className="explain-box">
            <textarea
              dir="auto"
              rows={2}
              placeholder="Explain this line…"
              value={step.explanation}
              onChange={(e) => set({ explanation: e.target.value })}
            />
            {/* Live preview whenever the explanation contains math */}
            {splitMath(step.explanation).some((p) => p.math) && (
              <RichText as="div" className="expl-preview" text={step.explanation} />
            )}
            <div className="edit-row">
              {step.suggestion && step.suggestion !== step.explanation && (
                <button className="btn small ghost" onClick={() => set({ explanation: step.suggestion })} dir="auto">
                  <Sparkles size={14} /> Use suggestion: “<RichText text={step.suggestion} />”
                </button>
              )}
              <button
                className="btn small ghost danger"
                onClick={() => {
                  set({ explanation: "" });
                  setExplaining(false);
                }}
              >
                Remove explanation
              </button>
            </div>
          </div>
        ) : (
          <button className="link-btn" onClick={() => setExplaining(true)}>+ Add explanation</button>
        )}
      </div>

      <div className="step-tools">
        <button className="icon-btn" disabled={index === 0} onClick={() => onMove(-1)} title="Move up"><ChevronUp size={18} /></button>
        <button className="icon-btn" disabled={index === total - 1} onClick={() => onMove(1)} title="Move down"><ChevronDown size={18} /></button>
        <button className="icon-btn" onClick={() => setEditing((e) => !e)} title="Edit LaTeX"><Pencil size={16} /></button>
        <button className="icon-btn danger" onClick={onDelete} title="Delete line"><Trash2 size={16} /></button>
      </div>
    </li>
  );
}
