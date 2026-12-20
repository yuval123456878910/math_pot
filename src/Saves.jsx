import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { driveSignIn, driveSignedIn, getStore } from "./storage.js";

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

const PLACE = { server: "the app's database", gdrive: "Google Drive" };

export default function Saves({ settings, config, currentId, onOpen, onOpenSettings, refreshKey }) {
  const where = settings.saveTo;
  const [items, setItems] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [needsGoogle, setNeedsGoogle] = useState(false);

  async function load() {
    setError("");
    if (where === "gdrive" && !driveSignedIn()) {
      setNeedsGoogle(true);
      setItems([]);
      return;
    }
    setNeedsGoogle(false);
    setItems(null);
    try {
      setItems(await getStore(where, settings, config).list());
    } catch (e) {
      setError(e.message);
      setItems([]);
    }
  }
  useEffect(() => {
    if (config) load();
  }, [settings.password, where, refreshKey, config]);

  async function connectGoogle() {
    try {
      await driveSignIn(config?.googleClientId);
      load();
    } catch (e) {
      setError(e.message);
    }
  }

  async function open(id) {
    setBusy(id);
    try {
      onOpen({ ...(await getStore(where, settings, config).get(id)), id }, where);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy("");
    }
  }

  async function remove(id) {
    if (!window.confirm("Delete this saved solution?")) return;
    try {
      await getStore(where, settings, config).remove(id);
    } catch (e) {
      setError(e.message);
    }
    load();
  }

  return (
    <div className="side-section">
      <p className="muted small">Saving to {PLACE[where] ?? PLACE.server}. Change it in Settings.</p>
      {needsGoogle && (
        <button className="btn primary" onClick={connectGoogle}>
          <GoogleDriveIcon /> Connect Google Drive
        </button>
      )}
      {error && (
        <div className="error">
          {error}{" "}
          {/password/i.test(error) && (
            <button className="btn small" onClick={onOpenSettings}>Open settings</button>
          )}
        </div>
      )}
      {items === null && <p className="muted">Loading…</p>}
      {items?.length === 0 && !error && !needsGoogle && (
        <p className="muted">Nothing saved yet. Use Save under “Send as image”.</p>
      )}
      <ul className="save-list">
        {items?.map((it) => (
          <li key={it.id} className={it.id === currentId ? "current" : ""}>
            <button className="save-open" onClick={() => open(it.id)} disabled={Boolean(busy)}>
              <strong dir="auto">{it.title || "Untitled"}</strong>
              <span>{new Date(it.updated_at).toLocaleString()}</span>
            </button>
            <button className="btn small ghost" onClick={() => remove(it.id)} title="Delete">
              <Trash2 size={16} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function GoogleDriveIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 87.3 78" aria-hidden="true">
      <path d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8h-27.5c0 1.55.4 3.1 1.2 4.5z" fill="#0066da" />
      <path d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44a9.06 9.06 0 0 0 -1.2 4.5h27.5z" fill="#00ac47" />
      <path d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5h-27.502l5.852 11.5z" fill="#ea4335" />
      <path d="m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.5-1.2h-18.5c-1.6 0-3.15.45-4.5 1.2z" fill="#00832d" />
      <path d="m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z" fill="#2684fc" />
      <path d="m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 28h27.45c0-1.55-.4-3.1-1.2-4.5z" fill="#ffba00" />
    </svg>
  );
}
