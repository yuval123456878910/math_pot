import { useMemo } from "react";
import katex from "katex";

export default function Tex({ latex, className = "" }) {
  const { html, error } = useMemo(() => {
    try {
      return {
        html: katex.renderToString(latex || "\\;", {
          displayMode: true,
          throwOnError: true,
          strict: "ignore",
          trust: false,
        }),
        error: null,
      };
    } catch (e) {
      return { html: null, error: e.message };
    }
  }, [latex]);

  if (error) {
    return (
      <div className={`tex tex-error ${className}`} title={error}>
        <code>{latex}</code>
        <span className="tex-error-msg">LaTeX error — edit this line</span>
      </div>
    );
  }
  return <div className={`tex ${className}`} dangerouslySetInnerHTML={{ __html: html }} />;
}
