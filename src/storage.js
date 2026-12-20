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
    // folder: "" = main list, otherwise a folder id (for the database, the folder's name)
    async list(folder = "") {
      const rows = await call(`/api/saves?folder=${encodeURIComponent(folder)}`);
      return rows.map((r) => ({ id: r.id, title: r.title || r.first_line || "", updated_at: r.updated_at }));
    },
    get: (id) => call(`/api/saves/${id}`),
    async save({ id, title, data, photo, folder = "" }) {
      const d = await call("/api/saves", { method: "POST", body: JSON.stringify({ id, title, data, photo, folder }) });
      return d.id;
    },
    remove: (id) => call(`/api/saves/${id}`, { method: "DELETE" }),
    move: (id, folder) => call(`/api/saves/${id}`, { method: "PATCH", body: JSON.stringify({ folder }) }),
    listFolders: () => call("/api/folders"),
    createFolder: (name) => call("/api/folders", { method: "POST", body: JSON.stringify({ name }) }),
    renameFolder: (id, name) =>
      call(`/api/folders/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ name }) }),
    deleteFolder: (id) => call(`/api/folders/${encodeURIComponent(id)}`, { method: "DELETE" }),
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

const GTOKEN_KEY = "photo-math-latex:gdrive-token";
const GCONSENT_KEY = "photo-math-latex:gdrive-consented";
const lsGet = (k) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const lsSet = (k, v) => {
  try {
    v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v);
  } catch {
    /* private mode */
  }
};
function keepGoogleToken(value, expiresIn) {
  gToken = { value, expires: Date.now() + (Number(expiresIn) - 60) * 1000 };
  lsSet(GTOKEN_KEY, JSON.stringify(gToken)); // survives a page reload until it expires (~1 hour)
  lsSet(GCONSENT_KEY, "1");
  return value;
}
// restore a still-valid token from the last visit
try {
  const t = JSON.parse(lsGet(GTOKEN_KEY) || "null");
  if (t && t.expires > Date.now()) gToken = t;
} catch {
  /* ignore */
}

export const driveSignedIn = () => Boolean(gToken && gToken.expires > Date.now());
export const driveRemembered = () => driveSignedIn() || lsGet(GCONSENT_KEY) === "1";

// No clicks needed: a saved token, or a fresh one from the server's remembered sign-in.
export async function driveResume(config) {
  if (driveSignedIn()) return gToken.value;
  if (!config?.googleServerAuth || lsGet(GCONSENT_KEY) !== "1") return null;
  try {
    const r = await fetch("/api/google/refresh", { method: "POST" });
    if (!r.ok) {
      if (r.status === 401) lsSet(GCONSENT_KEY, null); // only a real sign-out/expiry forgets it
      return null;
    }
    const d = await r.json();
    return keepGoogleToken(d.access_token, d.expires_in);
  } catch {
    return null;
  }
}

export async function driveSignIn(clientId, config) {
  if (driveSignedIn()) return gToken.value;
  if (!clientId) throw new Error("Google Drive isn't set up on the server yet (GOOGLE_CLIENT_ID is missing).");
  const resumed = await driveResume(config);
  if (resumed) return resumed;
  await loadGis();
  const scope = "https://www.googleapis.com/auth/drive.file";

  if (config?.googleServerAuth) {
    // Code flow: the server keeps a refresh token, so you stay signed in between visits.
    const code = await new Promise((resolve, reject) => {
      window.google.accounts.oauth2
        .initCodeClient({
          client_id: clientId,
          scope,
          ux_mode: "popup",
          prompt: "consent", // makes Google hand out the long-lived token on every device
          callback: (resp) => (resp.error ? reject(new Error(`Google sign-in failed: ${resp.error}`)) : resolve(resp.code)),
          error_callback: (err) => reject(new Error(err?.type === "popup_closed" ? "Google sign-in was closed." : "Google sign-in failed.")),
        })
        .requestCode();
    });
    const r = await fetch("/api/google/exchange", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || "Google sign-in failed.");
    return keepGoogleToken(d.access_token, d.expires_in);
  }

  // Browser-only flow (no GOOGLE_CLIENT_SECRET): the token lasts about an hour.
  return new Promise((resolve, reject) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope,
      callback: (resp) =>
        resp.error ? reject(new Error(`Google sign-in failed: ${resp.error}`)) : resolve(keepGoogleToken(resp.access_token, resp.expires_in)),
      error_callback: (err) => reject(new Error(err?.type === "popup_closed" ? "Google sign-in was closed." : "Google sign-in failed.")),
    });
    client.requestAccessToken({ prompt: lsGet(GCONSENT_KEY) === "1" ? "" : undefined });
  });
}

export function driveSignOut() {
  if (gToken && window.google?.accounts?.oauth2) window.google.accounts.oauth2.revoke(gToken.value, () => {});
  gToken = null;
  lsSet(GTOKEN_KEY, null);
  lsSet(GCONSENT_KEY, null);
  fetch("/api/google/logout", { method: "POST" }).catch(() => {});
}

function driveStore(clientId, config) {
  let folderId = null;

  const gfetch = async (url, init = {}) => {
    const token = await driveSignIn(clientId, config);
    const r = await fetch(url, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.headers || {}) } });
    if (r.status === 401) {
      gToken = null;
      lsSet(GTOKEN_KEY, null);
      throw new Error("Google sign-in expired. Tap “Connect Google Drive” again.");
    }
    if (!r.ok) {
      const d = await r.json().catch(() => ({}));
      throw new Error(`Google Drive error: ${d.error?.message || r.status}`);
    }
    return r.status === 204 ? null : r.json();
  };

  // One shared lookup, so parallel calls can't each create their own "Photo to LaTeX" folder.
  let folderPromise = null;
  function folder() {
    if (folderId) return Promise.resolve(folderId);
    folderPromise ??= (async () => {
      const q = encodeURIComponent(`name='${FOLDER}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
      const found = await gfetch(`${API}/files?q=${q}&fields=files(id)&spaces=drive`);
      if (found.files?.length) return (folderId = found.files[0].id);
      const made = await gfetch(`${API}/files?fields=id`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: FOLDER, mimeType: "application/vnd.google-apps.folder" }),
      });
      return (folderId = made.id);
    })().finally(() => {
      folderPromise = null;
    });
    return folderPromise;
  }

  const FOLDER_MIME = "application/vnd.google-apps.folder";
  const children = async (parent, mime, fields) => {
    const q = encodeURIComponent(`'${parent}' in parents and trashed=false and mimeType='${mime}'`);
    const d = await gfetch(`${API}/files?q=${q}&orderBy=modifiedTime desc&pageSize=500&fields=files(${fields})`);
    return d.files || [];
  };
  const moveTo = async (id, target) => {
    const f = await gfetch(`${API}/files/${id}?fields=parents`);
    const from = (f.parents || []).join(",");
    await gfetch(`${API}/files/${id}?addParents=${target}&removeParents=${from}&fields=id`, { method: "PATCH" });
  };
  const jsonHeaders = { "Content-Type": "application/json" };

  return {
    // folder: "" = main list, otherwise a Drive folder id inside "Photo to LaTeX"
    async list(folderId = "") {
      const files = await children(folderId || (await folder()), "application/json", "id,name,modifiedTime");
      return files.map((f) => ({ id: f.id, title: f.name.replace(/\.json$/, ""), updated_at: f.modifiedTime }));
    },
    async listFolders() {
      const root = await folder();
      const dirs = await children(root, FOLDER_MIME, "id,name");
      const counts = await Promise.all(dirs.map((d) => children(d.id, "application/json", "id").then((f) => f.length)));
      return dirs
        .map((d, i) => ({ id: d.id, name: d.name, count: counts[i] }))
        .sort((a, b) => a.name.localeCompare(b.name));
    },
    async createFolder(name) {
      const d = await gfetch(`${API}/files?fields=id,name`, {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: [await folder()] }),
      });
      return { id: d.id, name: d.name };
    },
    async renameFolder(id, name) {
      await gfetch(`${API}/files/${id}?fields=id`, { method: "PATCH", headers: jsonHeaders, body: JSON.stringify({ name }) });
      return { id, name };
    },
    // Deleting a folder moves its saves back to the main list first, so nothing is lost.
    async deleteFolder(id) {
      const root = await folder();
      for (const f of await children(id, "application/json", "id")) await moveTo(f.id, root);
      await gfetch(`${API}/files/${id}`, { method: "DELETE" });
    },
    move: async (id, folderId) => moveTo(id, folderId || (await folder())),
    async get(id) {
      const d = await gfetch(`${API}/files/${id}?alt=media`);
      return { ...d, id };
    },
    async save({ id, title, data, photo, folder: into = "" }) {
      const meta = { name: `${(title || "Untitled").replace(/[\\/]/g, "-").slice(0, 120)}.json`, mimeType: "application/json" };
      if (!id) meta.parents = [into || (await folder())];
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

// Rename = rewrite the save with the new title (keeps its lines and photo).
function withRename(store) {
  store.rename ??= async (id, title) => {
    const d = await store.get(id);
    const data = { ...(d.data || {}), title };
    return store.save({ id, title, data, photo: d.photo ?? null });
  };
  return store;
}

const driveCache = {};
export function getStore(where, settings, config) {
  if (where === "gdrive") return (driveCache[config?.googleClientId] ??= withRename(driveStore(config?.googleClientId, config)));
  return withRename(serverStore(settings));
}

