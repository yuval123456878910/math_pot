// "Question 2 · b" divider shown when a new question or part starts.
export default function GroupHeader({ head, as: As = "li", className = "" }) {
  return (
    <As className={`group-head ${head.question != null ? "q" : "p"} ${className}`} dir="auto">
      {head.question != null && head.question !== "" && <span className="q-label">Question {head.question}</span>}
      {head.part && <span className="p-label">{head.question != null && head.question !== "" ? "· " : ""}Part {head.part}</span>}
    </As>
  );
}
