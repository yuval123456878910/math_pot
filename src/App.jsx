import { useEffect, useRef, useState } from "react";
import { toBlob } from "html-to-image";
import Camera from "./Camera.jsx";
import StepRow from "./StepRow.jsx";
import ExportCard from "./ExportCard.jsx";
import { prepareImage, rotateImage } from "./imageUtils.js";
import { lineNumbers } from "./numbering.js";
import Settings, { loadSettings, authHeaders } from "./Settings.jsx";
import Saves, { makeThumb } from "./Saves.jsx";

const STORAGE_KEY = "photo-math-latex:v1";
const uid = () => Math.random().toString(36).slice(2, 10);

const DEFAULT_OPTS = {
  showNumbers: true,
  showExplanations: true,
  showTitle: true,
  explStyle: "inline", // "inline" = line / explanation, "box" = box under the line
  theme: "light",
};

function loadSaved() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? {};
  } catch {
    return {};
  }
}

export default function App() {
  const saved = useRef(loadSaved()).current;
  const [photo, setPhoto] = useState(null); // { dataUrl, base64, mediaType }
  const [hint, setHint] = useState("");
  const [cameraOpen, setCameraOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [title, setTitle] = useState(saved.title ?? "");
  const [notes, setNotes] = useState(saved.notes ?? "");
  // Older saved lines may still carry the removed "answer" kind.
  const [steps, setSteps] = useState((saved.steps ?? []).map((s) => (s.kind === "answer" ? { ...s, kind: "step" } : s)));
  const [opts, setOpts] = useState({ ...DEFAULT_OPTS, ...saved.opts });
  const [toast, setToast] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [settings, setSettings] = useState(loadSettings);
  const [panel, setPanel] = useState(""); // "", "settings" or "saves"
  const [saveId, setSaveId] = useState(saved.saveId ?? null);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef(null);
  const captureRef = useRef(null);
  const exportRef = useRef(null);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ title, notes, steps, opts, saveId }));
  }, [title, notes, steps, opts, saveId]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  // Paste an image from the clipboard anywhere on the page.
  useEffect(() => {
    const onPaste = (e) => {
      const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
      if (file) loadPhoto(file);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);

  async function loadPhoto(source) {
    setError("");
    try {
      setPhoto(await prepareImage(source));
    } catch {
      setError("Could not read that image. Try a JPG or PNG.");
    }
  }

  const openCamera = () => {
    // Live camera needs https/localhost; otherwise fall back to the phone's native camera picker.
    if (window.isSecureContext && navigator.mediaDevices?.getUserMedia) setCameraOpen(true);
    else captureRef.current?.click();
  };

  async function recognize() {
    if (!photo) return;
    setLoading("Reading handwriting…");
    setError("");
    try {
      const read = async (p) => {
        const res = await fetch("/api/recognize", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...authHeaders(settings) },
          body: JSON.stringify({
            image: p.base64,
            mediaType: p.mediaType,
            hint,
            provider: settings.provider,
            userKey: settings.userKey,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `Server error ${res.status}`);
        return data;
      };
      let current = photo;
      let data = await read(current);
      // A sideways or upside-down page is read much less reliably: turn it upright and read again.
      for (let turns = 0; turns < 2 && Number(data.rotation) > 0; turns++) {
        setLoading("Page is turned — straightening it and reading again…");
        current = await rotateImage(current, Number(data.rotation));
        setPhoto(current);
        data = await read(current);
      }
      setTitle("");
      setSaveId(null); // a new reading is a new save
      setNotes(data.notes || "");
      const next = (data.steps || []).map((s) => ({
        id: uid(),
        latex: s.latex,
        kind: s.kind,
        warning: s.warning,
        suggestion: s.explanation,
        // A reason the writer wrote (e.g. the reasons column of a geometry proof table) is kept as-is.
        explanation: s.reason || "",
      }));
      setSteps(next);
      // A proof table on the page → show it as a table.
      if (next.filter((s) => s.explanation).length >= 2) {
        setOpts((o) => ({ ...o, showExplanations: true, explStyle: "table" }));
      }
      if (!data.steps?.length) setError(data.notes || "No math found in this photo.");
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  const updateStep = (i, next) => setSteps((s) => s.map((x, j) => (j === i ? next : x)));
  const moveStep = (i, d) =>
    setSteps((s) => {
      const a = [...s];
      [a[i], a[i + d]] = [a[i + d], a[i]];
      return a;
    });
  const deleteStep = (i) => setSteps((s) => s.filter((_, j) => j !== i));
  const addStep = () =>
    setSteps((s) => [...s, { id: uid(), latex: "", kind: "step", warning: "", suggestion: "", explanation: "" }]);
  const fillSuggestions = () =>
    setSteps((s) => s.map((x) => ({ ...x, explanation: x.explanation || x.suggestion || "" })));

  // ---------- export ----------
  const renderPng = () =>
    toBlob(exportRef.current, {
      pixelRatio: 3,
      backgroundColor: opts.theme === "dark" ? "#03045e" : "#ffffff",
      cacheBust: true,
    });

  async function copyImage() {
    try {
      // Pass a promise so Safari keeps the user-gesture permission.
      await navigator.clipboard.write([new ClipboardItem({ "image/png": renderPng() })]);
      setToast("Image copied — paste it into any chat");
    } catch {
      setToast("Clipboard not available here — downloading instead");
      downloadImage();
    }
  }

  async function shareImage() {
    const blob = await renderPng();
    const file = new File([blob], "solution.png", { type: "image/png" });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: title || "Solution" });
      } catch {
        /* user cancelled */
      }
    } else {
      setToast("Sharing not supported in this browser — downloading instead");
      downloadImage(blob);
    }
  }

  async function downloadImage(existing) {
    const blob = existing instanceof Blob ? existing : await renderPng();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${(title || "solution").replace(/[^\w֐-׿-]+/g, "_")}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async function copyLatex() {
    if (opts.explStyle === "table" && steps.some((s) => s.explanation)) {
      const rows = steps
        .map((s, i) => `  ${opts.showNumbers ? `${numbers[i] ?? ""} & ` : ""}$${s.latex}$ & ${s.explanation || ""} \\\\ \\hline`)
        .join("\n");
      const cols = opts.showNumbers ? "|r|l|l|" : "|l|l|";
      await navigator.clipboard.writeText(`\\begin{tabular}{${cols}}\n  \\hline\n${rows}\n\\end{tabular}`);
      setToast("LaTeX table copied");
      return;
    }
    const body = steps
      .map((s, i) => {
        const line = `  \\item $\\displaystyle ${s.latex}$`;
        if (!s.explanation) return line;
        return opts.explStyle === "inline"
          ? `${line} \\quad / \\quad \\textit{${s.explanation}}`
          : `${line} \\\\ \\textit{${s.explanation}}`;
      })
      .join("\n");
    await navigator.clipboard.writeText(`\\begin{enumerate}\n${body}\n\\end{enumerate}`);
    setToast("LaTeX source copied");
  }

  async function saveToAccount() {
    setSaving(true);
    try {
      const res = await fetch("/api/saves", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders(settings) },
        body: JSON.stringify({
          id: saveId,
          title,
          data: { title, notes, steps, opts },
          photo: photo ? await makeThumb(photo.dataUrl) : null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Server error ${res.status}`);
      setSaveId(data.id);
      setToast("Saved — open it from 📁 Saved on any device");
    } catch (e) {
      setToast(e.message);
    } finally {
      setSaving(false);
    }
  }

  function openSave(item) {
    const d = item.data ?? {};
    setTitle(d.title ?? item.title ?? "");
    setNotes(d.notes ?? "");
    setSteps((d.steps ?? []).map((s) => ({ ...s, id: s.id || uid() })));
    if (d.opts) setOpts({ ...DEFAULT_OPTS, ...d.opts });
    setPhoto(item.photo ? { dataUrl: item.photo, base64: item.photo.split(",")[1], mediaType: "image/jpeg" } : null);
    setSaveId(item.id);
    setError("");
    setPanel("");
    setToast("Opened");
  }

  function newSolution() {
    setTitle("");
    setNotes("");
    setSteps([]);
    setPhoto(null);
    setSaveId(null);
    setError("");
  }

  const setOpt = (k, v) => setOpts((o) => ({ ...o, [k]: v }));
  const numbers = lineNumbers(steps, opts);
  const hasExplanations = steps.some((s) => s.explanation);
  const hasSuggestions = steps.some((s) => s.suggestion && !s.explanation);

  return (
    <div className="app">
      <header className="topbar">
        <img className="logo" src="/icon-192.png" alt="" />
        <div>
          <h1>Photo → LaTeX</h1>
          <p>Snap a handwritten solution, get clean numbered LaTeX lines you can send as an image.</p>
        </div>
        <div className="top-actions">
          <button className="btn small" onClick={newSolution}>＋ New</button>
          <button className={`btn small ${panel === "saves" ? "primary" : ""}`} onClick={() => setPanel(panel === "saves" ? "" : "saves")}>
            📁 Saved
          </button>
          <button className={`btn small ${panel === "settings" ? "primary" : ""}`} onClick={() => setPanel(panel === "settings" ? "" : "settings")}>
            ⚙ Settings
          </button>
        </div>
      </header>

      {panel === "settings" && <Settings settings={settings} onChange={setSettings} onClose={() => setPanel("")} />}
      {panel === "saves" && (
        <Saves settings={settings} currentId={saveId} onOpen={openSave} onClose={() => setPanel("")} onOpenSettings={() => setPanel("settings")} />
      )}

      <main className="layout">
        {/* ---------------- capture ---------------- */}
        <section className="card capture">
          <h2>1 · Photo</h2>

          <div
            className={`dropzone ${dragOver ? "over" : ""} ${photo ? "has-photo" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const f = e.dataTransfer.files?.[0];
              if (f) loadPhoto(f);
            }}
          >
            {photo ? (
              <img src={photo.dataUrl} alt="Your handwritten solution" />
            ) : (
              <div className="dropzone-empty">
                <div className="big-icon">📷</div>
                <p>Take a photo, upload, drag &amp; drop, or paste an image</p>
              </div>
            )}
          </div>

          <div className="btn-row">
            <button className="btn primary" onClick={openCamera}>📷 Take photo</button>
            <button className="btn" onClick={() => fileRef.current?.click()}>⬆ Upload</button>
            {photo && (
              <>
                <button className="btn" disabled={Boolean(loading)} onClick={async () => setPhoto(await rotateImage(photo, 90))} title="Turn the photo a quarter turn clockwise">
                  ⟳ Rotate
                </button>
                <button className="btn ghost" onClick={() => setPhoto(null)}>Clear</button>
              </>
            )}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => e.target.files?.[0] && loadPhoto(e.target.files[0])}
          />
          <input
            ref={captureRef}
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            onChange={(e) => e.target.files?.[0] && loadPhoto(e.target.files[0])}
          />

          <label className="field-label">Optional hint (topic, reading order, unclear symbols)</label>
          <input
            className="text-input"
            dir="auto"
            placeholder="e.g. quadratic equation, two columns, right column first"
            value={hint}
            onChange={(e) => setHint(e.target.value)}
          />

          <button className="btn primary wide" disabled={!photo || loading} onClick={recognize}>
            {loading ? <span className="spinner" /> : "✨"} {loading || "Convert to LaTeX"}
          </button>
          {loading && <p className="muted small">Hard-to-read pages can take up to a minute.</p>}
          {error && <div className="error">{error}</div>}
        </section>

        {/* ---------------- edit ---------------- */}
        <section className="card editor">
          <div className="section-head">
            <h2>2 · Lines</h2>
            {hasSuggestions && (
              <button className="btn small ghost" onClick={fillSuggestions}>✨ Add all suggested explanations</button>
            )}
          </div>

          {steps.length === 0 ? (
            <p className="muted empty">Your itemized solution will appear here.</p>
          ) : (
            <>
              <input
                className="text-input title-input"
                dir="auto"
                placeholder="Title (optional)"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
              {notes && <div className="notes">ℹ {notes}</div>}
              <ol className="steps">
                {steps.map((s, i) => (
                  <StepRow
                    key={s.id}
                    step={s}
                    index={i}
                    number={numbers[i]}
                    total={steps.length}
                    onChange={(n) => updateStep(i, n)}
                    onMove={(d) => moveStep(i, d)}
                    onDelete={() => deleteStep(i)}
                  />
                ))}
              </ol>
            </>
          )}
          <button className="btn ghost wide" onClick={addStep}>+ Add line</button>
        </section>

        {/* ---------------- export ---------------- */}
        {steps.length > 0 && (
          <section className="card exporter">
            <h2>3 · Send as image</h2>

            <div className="options">
              <Toggle label="Line numbers" checked={opts.showNumbers} onChange={(v) => setOpt("showNumbers", v)} />
              <Toggle
                label="Explanations"
                checked={opts.showExplanations}
                onChange={(v) => setOpt("showExplanations", v)}
                disabled={!hasExplanations}
              />
              {opts.showExplanations && hasExplanations && (
                <div className="seg" title="Where explanations go">
                  {[["inline", "line / explanation"], ["table", "table"], ["box", "box below"]].map(([k, label]) => (
                    <button key={k} className={opts.explStyle === k ? "on" : ""} onClick={() => setOpt("explStyle", k)}>
                      {label}
                    </button>
                  ))}
                </div>
              )}
              <Toggle label="Title" checked={opts.showTitle} onChange={(v) => setOpt("showTitle", v)} />
              <div className="seg">
                {["light", "soft", "dark"].map((t) => (
                  <button key={t} className={opts.theme === t ? "on" : ""} onClick={() => setOpt("theme", t)}>
                    {t}
                  </button>
                ))}
              </div>
            </div>

            <div className="preview-wrap">
              <ExportCard ref={exportRef} title={title} steps={steps} opts={opts} numbers={numbers} />
            </div>

            <div className="btn-row">
              <button className="btn primary" onClick={copyImage}>⧉ Copy image</button>
              <button className="btn" onClick={shareImage}>↗ Share</button>
              <button className="btn" onClick={() => downloadImage()}>⬇ PNG</button>
              <button className="btn ghost" onClick={copyLatex}>{"{ }"} Copy LaTeX</button>
              <button className="btn" disabled={saving} onClick={saveToAccount}>
                {saving ? <span className="spinner" /> : "💾"} {saveId ? "Update save" : "Save"}
              </button>
            </div>
          </section>
        )}
      </main>

      {cameraOpen && (
        <Camera
          onClose={() => setCameraOpen(false)}
          onCapture={(canvas) => {
            setCameraOpen(false);
            loadPhoto(canvas);
          }}
        />
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

function Toggle({ label, checked, onChange, disabled }) {
  return (
    <label className={`toggle ${disabled ? "disabled" : ""}`}>
      <input type="checkbox" checked={checked && !disabled} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="track"><span className="thumb" /></span>
      {label}
    </label>
  );
}
