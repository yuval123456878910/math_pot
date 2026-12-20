import { useEffect, useState } from "react";
import { ArrowLeft, Check, Folder as FolderIcon, FolderInput, FolderOpen, FolderPlus, Pencil, Trash2, X } from "lucide-react";
import { driveResume, driveSignIn, getStore } from "./storage.js";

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

export default function Saves({
  settings,
  config,
  currentId,
  folder, // null = main list, or { id, name }
  onFolderChange,
  onOpen,
  onOpenSettings,
  onRenamed,
  refreshKey,
}) {
  const where = settings.saveTo;
  const [items, setItems] = useState(null);
  const [folders, setFolders] = useState([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [needsGoogle, setNeedsGoogle] = useState(false);
  const [renaming, setRenaming] = useState(null); // { id, title }
  const [moving, setMoving] = useState(null); // save id whose "move to" picker is open
  const [folderEdit, setFolderEdit] = useState(null); // { mode: "new" | "rename", name }

  const store = () => getStore(where, settings, config);

  async function load() {
    setError("");
    if (where === "gdrive" && !(await driveResume(config))) {
      setNeedsGoogle(true);
      setItems([]);
      setFolders([]);
      return;
    }
    setNeedsGoogle(false);
    setItems(null);
    try {
      const [list, dirs] = await Promise.all([store().list(folder?.id ?? ""), store().listFolders()]);
      setItems(list);
      setFolders(dirs);
    } catch (e) {
      setError(e.message);
      setItems([]);
    }
  }
  useEffect(() => {
    if (config) load();
  }, [settings.password, where, refreshKey, config, folder?.id]);

  async function connectGoogle() {
    try {
      await driveSignIn(config?.googleClientId, config);
      load();
    } catch (e) {
      setError(e.message);
    }
  }

  async function open(id) {
    setBusy(id);
    try {
      onOpen({ ...(await store().get(id)), id }, where);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy("");
    }
  }

  async function rename() {
    const { id, title } = renaming;
    const clean = title.trim();
    setRenaming(null);
    const old = items.find((it) => it.id === id);
    if (!clean || clean === old?.title) return;
    setItems((list) => list.map((it) => (it.id === id ? { ...it, title: clean } : it)));
    setBusy(id);
    try {
      await store().rename(id, clean);
      onRenamed?.(id, clean);
      load();
    } catch (e) {
      setError(e.message);
      load();
    } finally {
      setBusy("");
    }
  }

  async function moveTo(id, target) {
    setMoving(null);
    if ((target || "") === (folder?.id ?? "")) return;
    setBusy(id);
    try {
      await store().move(id, target);
      load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy("");
    }
  }

  async function remove(id) {
    if (!window.confirm("Delete this saved solution?")) return;
    try {
      await store().remove(id);
    } catch (e) {
      setError(e.message);
    }
    load();
  }

  async function saveFolder() {
    const name = folderEdit.name.trim();
    const mode = folderEdit.mode;
    setFolderEdit(null);
    if (!name) return;
    if (folders.some((f) => f.name === name && f.id !== folder?.id)) {
      setError(`There's already a folder called “${name}”.`);
      return;
    }
    try {
      if (mode === "new") {
        await store().createFolder(name);
        load();
      } else if (name !== folder.name) {
        onFolderChange(await store().renameFolder(folder.id, name));
      }
    } catch (e) {
      setError(e.message);
    }
  }

  async function deleteFolder() {
    if (!window.confirm(`Delete the folder “${folder.name}”? The saves in it move back to the main list.`)) return;
    try {
      await store().deleteFolder(folder.id);
      onFolderChange(null);
    } catch (e) {
      setError(e.message);
    }
  }

  const folderForm = folderEdit && (
    <form
      className="rename-row folder-form"
      onSubmit={(e) => {
        e.preventDefault();
        saveFolder();
      }}
    >
      <input
        className="text-input"
        dir="auto"
        autoFocus
        value={folderEdit.name}
        onChange={(e) => setFolderEdit({ ...folderEdit, name: e.target.value })}
        onKeyDown={(e) => e.key === "Escape" && setFolderEdit(null)}
        placeholder="Folder name"
        maxLength={80}
      />
      <button type="submit" className="icon-btn" title="Save"><Check size={17} /></button>
      <button type="button" className="icon-btn" title="Cancel" onClick={() => setFolderEdit(null)}><X size={17} /></button>
    </form>
  );

  const ready = !needsGoogle && items !== null;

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

      {ready && folder && (
        <div className="folder-head">
          <button className="icon-btn" title="Back to all saves" onClick={() => onFolderChange(null)}>
            <ArrowLeft size={18} />
          </button>
          {folderEdit?.mode === "rename" ? (
            folderForm
          ) : (
            <>
              <FolderOpen size={18} className="folder-ico" />
              <strong dir="auto">{folder.name}</strong>
              <button className="icon-btn" title="Rename folder" onClick={() => setFolderEdit({ mode: "rename", name: folder.name })}>
                <Pencil size={16} />
              </button>
              <button className="icon-btn danger" title="Delete folder" onClick={deleteFolder}>
                <Trash2 size={16} />
              </button>
            </>
          )}
        </div>
      )}

      {ready && !folder && (
        <>
          {folderEdit?.mode === "new" ? (
            folderForm
          ) : (
            <button className="btn small ghost new-folder" onClick={() => setFolderEdit({ mode: "new", name: "" })}>
              <FolderPlus size={16} /> New folder
            </button>
          )}
          {folders.length > 0 && (
            <ul className="save-list">
              {folders.map((f) => (
                <li key={f.id} className="folder-row">
                  <button className="save-open folder-open" onClick={() => onFolderChange({ id: f.id, name: f.name })}>
                    <FolderIcon size={18} className="folder-ico" />
                    <strong dir="auto">{f.name}</strong>
                    <span className="count">{f.count}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {items === null && <p className="muted">Loading…</p>}
      {items?.length === 0 && !error && !needsGoogle && (
        <p className="muted">
          {folder ? "This folder is empty. Save here, or move saves in with the folder button." : "Nothing saved yet. Use Save under “Send as image”."}
        </p>
      )}
      <ul className="save-list">
        {items?.map((it) => (
          <li key={it.id} className={it.id === currentId ? "current" : ""}>
            {renaming?.id === it.id ? (
              <form
                className="rename-row"
                onSubmit={(e) => {
                  e.preventDefault();
                  rename();
                }}
              >
                <input
                  className="text-input"
                  dir="auto"
                  autoFocus
                  value={renaming.title}
                  onChange={(e) => setRenaming({ id: it.id, title: e.target.value })}
                  onKeyDown={(e) => e.key === "Escape" && setRenaming(null)}
                  placeholder="New name"
                />
                <button type="submit" className="icon-btn" title="Save name"><Check size={17} /></button>
                <button type="button" className="icon-btn" title="Cancel" onClick={() => setRenaming(null)}><X size={17} /></button>
              </form>
            ) : moving === it.id ? (
              <div className="move-row">
                <FolderInput size={17} className="folder-ico" />
                <select
                  className="text-input"
                  autoFocus
                  defaultValue={folder?.id ?? ""}
                  onChange={(e) => moveTo(it.id, e.target.value)}
                >
                  <option value="">Main list</option>
                  {folders.map((f) => (
                    <option key={f.id} value={f.id}>{f.name}</option>
                  ))}
                </select>
                <button type="button" className="icon-btn" title="Cancel" onClick={() => setMoving(null)}><X size={17} /></button>
              </div>
            ) : (
              <>
                <button className="save-open" onClick={() => open(it.id)} disabled={Boolean(busy)}>
                  <strong dir="auto">{it.title || "Untitled"}</strong>
                  <span>{busy === it.id ? "Working…" : new Date(it.updated_at).toLocaleString()}</span>
                </button>
                <button className="icon-btn" onClick={() => setRenaming({ id: it.id, title: it.title || "" })} title="Rename">
                  <Pencil size={16} />
                </button>
                <button
                  className="icon-btn"
                  onClick={() => setMoving(it.id)}
                  title={folders.length || folder ? "Move to folder" : "Make a folder first"}
                  disabled={!folders.length && !folder}
                >
                  <FolderInput size={16} />
                </button>
                <button className="icon-btn danger" onClick={() => remove(it.id)} title="Delete">
                  <Trash2 size={16} />
                </button>
              </>
            )}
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

