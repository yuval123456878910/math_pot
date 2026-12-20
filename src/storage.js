// Where saved solutions live: the app's own database ("server") or the user's Google Drive ("gdrive").
import { authHeaders } from "./Settings.jsx";

// ---------------- server database (Supabase / any Postgres) ----------------
function serverStore(settings) {
  const call = async (url, init = {}) => {
    const r = await fetch(url, {
      ...init,
      headers: { "Content-Type": "application/json", ...authHeaders(settings), ...(init.headers || {}) },
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `Server error ${r.status}`);
    return d;
  };
  return {
    async list() {
      const rows = await call("/api/saves");
      return rows.map((r) => ({ id: r.id, title: r.title || r.first_line || "", updated_at: r.updated_at }));
    },
    get: (id) => call(`/api/saves/${id}`),
    async save({ id, title, data, photo }) {
      const d = await call("/api/saves", { method: "POST", body: JSON.stringify({ id, title, data, photo }) });
      return d.id;
    },
    remove: (id) => call(`/api/saves/${id}`, { method: "DELETE" }),
  };
}

// ---------------- Google Drive ----------------
// Uses the drive.file scope: the app can only see files it created itself, in a "Photo to LaTeX" folder.
const FOLDER = "Photo to LaTeX";
const API = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";
let gToken = null; // { value, expires }
let gisLoading = null;

function loadGis() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  gisLoading ??= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.async = true;
    s.onload = resolve;
    s.onerror = () => {
      gisLoading = null;
      reject(new Error("Could not load Google sign-in. Check your connection."));
    };
    document.head.appendChild(s);
  });
  return gisLoading;
}

export const driveSignedIn = () => Boolean(gToken && gToken.expires > Date.now());

export async function driveSignIn(clientId, { silent = false } = {}) {
  if (driveSignedIn()) return gToken.value;
  if (!clientId) throw new Error("Google Drive isn't set up on the server yet (GOOGLE_CLIENT_ID is missing).");
  await loadGis();
  return new Promise((resolve, reject) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: "https://www.googleapis.com/auth/drive.file",
      callback: (resp) => {
        if (resp.error) return reject(new Error(`Google sign-in failed: ${resp.error}`));
        gToken = { value: resp.access_token, expires: Date.now() + (Number(resp.expires_in) - 60) * 1000 };
        try {
          localStorage.setItem("photo-math-latex:gdrive-consented", "1");
        } catch {
          /* ignore */
        }
        resolve(gToken.value);
      },
      error_callback: (err) => reject(new Error(err?.type === "popup_closed" ? "Google sign-in was closed." : "Google sign-in failed.")),
    });
    client.requestAccessToken({ prompt: silent ? "" : undefined });
  });
}

export function driveSignOut() {
  if (gToken && window.google?.accounts?.oauth2) window.google.accounts.oauth2.revoke(gToken.value, () => {});
  gToken = null;
  try {
    localStorage.removeItem("photo-math-latex:gdrive-consented");
  } catch {
    /* ignore */
  }
}

function driveStore(clientId) {
  let folderId = null;

  const gfetch = async (url, init = {}) => {
    const token = await driveSignIn(clientId);
    const r = await fetch(url, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.headers || {}) } });
    if (r.status === 401) {
      gToken = null;
      throw new Error("Google sign-in expired. Tap “Connect Google Drive” again.");
    }
    if (!r.ok) {
      const d = await r.json().catch(() => ({}));
      throw new Error(`Google Drive error: ${d.error?.message || r.status}`);
    }
    return r.status === 204 ? null : r.json();
  };

  async function folder() {
    if (folderId) return folderId;
    const q = encodeURIComponent(`name='${FOLDER}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
    const found = await gfetch(`${API}/files?q=${q}&fields=files(id)&spaces=drive`);
    if (found.files?.length) return (folderId = found.files[0].id);
    const made = await gfetch(`${API}/files?fields=id`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: FOLDER, mimeType: "application/vnd.google-apps.folder" }),
    });
    return (folderId = made.id);
  }

  return {
    async list() {
      const q = encodeURIComponent(`'${await folder()}' in parents and trashed=false and mimeType='application/json'`);
      const d = await gfetch(`${API}/files?q=${q}&orderBy=modifiedTime desc&pageSize=200&fields=files(id,name,modifiedTime)`);
      return (d.files || []).map((f) => ({ id: f.id, title: f.name.replace(/\.json$/, ""), updated_at: f.modifiedTime }));
    },
    async get(id) {
      const d = await gfetch(`${API}/files/${id}?alt=media`);
      return { ...d, id };
    },
    async save({ id, title, data, photo }) {
      const meta = { name: `${(title || "Untitled").replace(/[\\/]/g, "-").slice(0, 120)}.json`, mimeType: "application/json" };
      if (!id) meta.parents = [await folder()];
      const boundary = "mathpot" + Math.random().toString(36).slice(2);
      const body =
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n` +
        `--${boundary}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify({ title, data, photo })}\r\n--${boundary}--`;
      const url = id
        ? `${UPLOAD}/files/${id}?uploadType=multipart&fields=id`
        : `${UPLOAD}/files?uploadType=multipart&fields=id`;
      const d = await gfetch(url, {
        method: id ? "PATCH" : "POST",
        headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
        body,
      });
      return d.id;
    },
    remove: (id) => gfetch(`${API}/files/${id}`, { method: "DELETE" }),
  };
}

const driveCache = {};
export function getStore(where, settings, config) {
  if (where === "gdrive") return (driveCache[config?.googleClientId] ??= driveStore(config?.googleClientId));
  return serverStore(settings);
}
