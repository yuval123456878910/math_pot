import { useEffect, useState } from "react";
import { authHeaders } from "./Settings.jsx";

// Small JPEG of the photo to keep with the save.
export async function makeThumb(dataUrl, maxSide = 1200) {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * scale);
  c.height = Math.round(img.height * scale);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.8);
}

export default function Saves({ settings, currentId, onOpen, onClose, onOpenSettings }) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  async function load() {
    setError("");
    try {
      const r = await fetch("/api/saves", { headers: authHeaders(settings) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || `Server error ${r.status}`);
      setItems(d);
    } catch (e) {
      setError(e.message);
      setItems([]);
    }
  }
  useEffect(() => {
    load();
  }, [settings.password]);

  async function open(id) {
    setBusy(id);
    try {
      const r = await fetch(`/api/saves/${id}`, { headers: authHeaders(settings) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || `Server error ${r.status}`);
      onOpen(d);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy("");
    }
  }

  async function remove(id) {
    if (!window.confirm("Delete this saved solution?")) return;
    await fetch(`/api/saves/${id}`, { method: "DELETE", headers: authHeaders(settings) });
    load();
  }

  return (
    <section className="card panel">
      <div className="section-head">
        <h2>📁 Saved</h2>
        <button className="btn small ghost" onClick={onClose}>Close</button>
      </div>
      {error && (
        <div className="error">
          {error}{" "}
          {/password/i.test(error) && (
            <button className="btn small" onClick={onOpenSettings}>Open settings</button>
          )}
        </div>
      )}
      {items === null && <p className="muted">Loading…</p>}
      {items?.length === 0 && !error && <p className="muted">Nothing saved yet. Use 💾 Save under “Send as image”.</p>}
      <ul className="save-list">
        {items?.map((it) => (
          <li key={it.id} className={it.id === currentId ? "current" : ""}>
            <button className="save-open" onClick={() => open(it.id)} disabled={Boolean(busy)}>
              <strong dir="auto">{it.title || it.first_line || "Untitled"}</strong>
              <span>{new Date(it.updated_at).toLocaleString()}</span>
            </button>
            <button className="btn small ghost" onClick={() => remove(it.id)} title="Delete">🗑</button>
          </li>
        ))}
      </ul>
    </section>
  );
}
