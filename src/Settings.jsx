import { useState } from "react";
import { Check, Database, Eye, EyeOff } from "lucide-react";
import { GoogleDriveIcon } from "./Saves.jsx";
import { driveRemembered, driveSignOut } from "./storage.js";

const KEY = "photo-math-latex:settings";
const DEFAULTS = { provider: "auto", password: "", userKey: "", saveTo: "server" };

export function loadSettings() {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY)) };
  } catch {
    return { ...DEFAULTS };
  }
}

export const authHeaders = (s) => (s.password ? { "X-App-Password": s.password } : {});

export default function Settings({ settings, onChange, config }) {
  const [, refresh] = useState(0);
  const [pwState, setPwState] = useState(""); // "", "ok", "bad"
  const [showKey, setShowKey] = useState(false);

  const set = (k, v) => {
    const next = { ...settings, [k]: v };
    onChange(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      /* private mode */
    }
    if (k === "password") setPwState("");
  };

  async function checkPassword() {
    const r = await fetch("/api/check-password", { method: "POST", headers: authHeaders(settings) });
    const d = await r.json().catch(() => ({}));
    setPwState(d.ok ? "ok" : "bad");
  }

  const has = config?.providers ?? {};
  const choices = [
    ["auto", "Auto", "OpenRouter first, then Gemini"],
    ["openrouter", "OpenRouter", has.openrouter ? "free models" : "no server key yet"],
    ["gemini", "Gemini", has.gemini ? "Google free tier" : "no server key yet"],
  ];

  return (
    <div className="side-section">

      <label className="field-label">AI that reads the photo</label>
      <div className="choice-list">
        {choices.map(([k, label, sub]) => (
          <button key={k} className={`choice ${settings.provider === k ? "on" : ""}`} onClick={() => set("provider", k)}>
            <strong>{label}</strong>
            <span>{sub}</span>
          </button>
        ))}
      </div>

      <label className="field-label">Where to keep saved solutions</label>
      <div className="choice-list">
        <button className={`choice ${settings.saveTo !== "gdrive" ? "on" : ""}`} onClick={() => set("saveTo", "server")}>
          <strong><Database size={16} /> App database</strong>
          <span>{config?.storage ? "Supabase, needs the app password" : "not connected yet"}</span>
        </button>
        <button className={`choice ${settings.saveTo === "gdrive" ? "on" : ""}`} onClick={() => set("saveTo", "gdrive")}>
          <strong><GoogleDriveIcon size={16} /> Google Drive</strong>
          <span>{config?.googleClientId ? "your own Drive, no password needed" : "not set up on the server yet"}</span>
        </button>
      </div>
      {settings.saveTo === "gdrive" && driveRemembered() && (
        <button
          className="btn small ghost"
          onClick={() => {
            driveSignOut();
            refresh((n) => n + 1);
          }}
        >
          Disconnect Google Drive
        </button>
      )}

      {config?.passwordRequired && (
        <>
          <label className="field-label">App password (lets you use the app's own AI keys and your saves)</label>
          <div className="inline-row">
            <input
              className="text-input"
              type="password"
              autoComplete="current-password"
              value={settings.password}
              onChange={(e) => set("password", e.target.value)}
              placeholder="Password"
            />
            <button className="btn small" onClick={checkPassword} disabled={!settings.password}>Check</button>
          </div>
          {pwState === "ok" && <p className="ok small"><Check size={14} /> Password is correct. It is remembered on this device.</p>}
          {pwState === "bad" && <p className="error small">Wrong password.</p>}
        </>
      )}
      {config && !config.passwordRequired && (
        <p className="muted small">
          No app password is set on the server, so anyone with the link can use its AI keys. Set APP_PASSWORD on Render to lock it.
        </p>
      )}

      <label className="field-label">Your own API key (optional — used instead of the app's keys, no password needed)</label>
      <div className="inline-row">
        <input
          className="text-input"
          type={showKey ? "text" : "password"}
          autoComplete="off"
          value={settings.userKey}
          onChange={(e) => set("userKey", e.target.value)}
          placeholder="sk-or-… (OpenRouter) or AIza… (Gemini)"
        />
        <button className="btn small ghost" onClick={() => setShowKey((v) => !v)} title={showKey ? "Hide" : "Show"}>
          {showKey ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
      </div>
      <p className="muted small">Kept only in this browser and sent straight to that AI for each photo.</p>
    </div>
  );
}
