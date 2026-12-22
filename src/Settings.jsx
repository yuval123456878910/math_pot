import { useEffect, useState } from "react";
import { Bot, Check, ChevronDown, Cpu, Database, Eye, EyeOff, KeyRound, Route, Sparkles, } from "lucide-react";
import { GoogleDriveIcon } from "./Saves.jsx";
import { driveRemembered, driveSignOut } from "./storage.js";

const KEY = "photo-math-latex:settings";
const DEFAULTS = { provider: "auto", userKey: "", saveTo: "server", orModel: "" };

export function loadSettings() {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY)) };
  } catch {
    return { ...DEFAULTS };
  }
}

export const authHeaders = () => ({}); // no app password any more

export default function Settings({ settings, onChange, config }) {
  const [, refresh] = useState(0);
  const [showKey, setShowKey] = useState(false);
  const [orModels, setOrModels] = useState(null); // free OpenRouter vision models

  const usesOpenRouter = settings.provider === "openrouter" || settings.provider === "auto";
  const keyKind = !settings.userKey ? "" : settings.userKey.startsWith("AIza") ? "gemini" : "openrouter";
  const keyUnused = keyKind && settings.provider !== "auto" && settings.provider !== keyKind;
  useEffect(() => {
    if (!usesOpenRouter || orModels) return;
    fetch("/api/openrouter/models")
      .then((r) => r.json())
      .then((list) => setOrModels(Array.isArray(list) ? list : []))
      .catch(() => setOrModels([]));
  }, [usesOpenRouter]);

  const set = (k, v) => {
    const next = { ...settings, [k]: v };
    onChange(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      /* private mode */
    }
  };

  const has = config?.providers ?? {};
  const ai = [
    { k: "auto", icon: <Sparkles size={18} />, tone: "violet", title: "Automatic", sub: "OpenRouter, then Gemini", ready: has.openrouter || has.gemini || Boolean(keyKind) },
    { k: "openrouter", icon: <Route size={18} />, tone: "teal", title: "OpenRouter", sub: keyKind === "openrouter" ? "Free models · your key" : "Free models only", ready: has.openrouter || keyKind === "openrouter" },
    { k: "gemini", icon: <Bot size={18} />, tone: "blue", title: "Gemini", sub: "Google's free tier", ready: has.gemini || keyKind === "gemini" },
  ];
  const places = [
    { k: "server", icon: <Database size={18} />, tone: "green", title: "App database", sub: "Supabase", ready: config?.storage },
    { k: "gdrive", icon: <GoogleDriveIcon size={18} />, tone: "white", title: "Google Drive", sub: "Your own Drive", ready: Boolean(config?.googleClientId) },
  ];
  const saveTo = settings.saveTo === "gdrive" ? "gdrive" : "server";
  const driveOn = saveTo === "gdrive" && driveRemembered();

  const Row = ({ item, selected, onPick }) => (
    <button className={`set-row ${selected ? "on" : ""}`} onClick={onPick} role="radio" aria-checked={selected}>
      <span className={`set-ico ${item.tone}`}>{item.icon}</span>
      <span className="set-text">
        <strong>{item.title}</strong>
        <span>{item.ready ? item.sub : "Not set up yet"}</span>
      </span>
      <span className={`set-radio ${selected ? "on" : ""}`}>{selected && <Check size={14} strokeWidth={3} />}</span>
    </button>
  );

  return (
    <div className="side-section settings">
      <div className="set-group">
        <h3 className="set-head">AI model</h3>
        <div className="set-card" role="radiogroup" aria-label="AI model">
          {ai.map((it) => (
            <Row key={it.k} item={it} selected={settings.provider === it.k} onPick={() => set("provider", it.k)} />
          ))}
        </div>
      </div>

      {usesOpenRouter && (
        <div className="set-group">
          <h3 className="set-head">OpenRouter model</h3>
          <div className="set-card">
            <label className="set-field">
              <span className="set-ico teal"><Cpu size={17} /></span>
              <span className="set-text">
                <strong>Free model <em>can read photos</em></strong>
                <span className="field-wrap select-wrap">
                  <select
                    value={settings.orModel}
                    onChange={(e) => set("orModel", e.target.value)}
                    disabled={orModels === null}
                  >
                    <option value="">Automatic (best free model)</option>
                    {settings.orModel && orModels && !orModels.some((m) => m.id === settings.orModel) && (
                      <option value={settings.orModel}>{settings.orModel} (no longer listed)</option>
                    )}
                    {(orModels || []).map((m) => (
                      <option key={m.id} value={m.id}>{m.name}</option>
                    ))}
                  </select>
                  <ChevronDown size={16} className="select-caret" />
                </span>
              </span>
            </label>
          </div>
          <p className="set-foot">
            {orModels === null
              ? "Loading free models…"
              : orModels.length
                ? `${orModels.length} free models. If the one you pick is busy, the app tries other free models.`
                : "Couldn't load the list right now; Automatic still works."}
          </p>
        </div>
      )}

      <div className="set-group">
        <h3 className="set-head">Save to</h3>
        <div className="set-card" role="radiogroup" aria-label="Save to">
          {places.map((it) => (
            <Row key={it.k} item={it} selected={saveTo === it.k} onPick={() => set("saveTo", it.k)} />
          ))}
          {driveOn && (
            <div className="set-row static">
              <span className="set-text">
                <span className="chip ok"><span className="dot" /> Connected to Google</span>
              </span>
              <button
                className="link-btn danger"
                onClick={() => {
                  driveSignOut();
                  refresh((n) => n + 1);
                }}
              >
                Disconnect
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="set-group">
        <h3 className="set-head">Your own key</h3>
        <div className="set-card">
          <label className="set-field">
            <span className="set-ico slate"><KeyRound size={17} /></span>
            <span className="set-text">
              <strong>Your own API key <em>optional</em></strong>
              <span className="field-wrap">
                <input
                  type={showKey ? "text" : "password"}
                  autoComplete="off"
                  spellCheck={false}
                  value={settings.userKey}
                  onChange={(e) => set("userKey", e.target.value.trim())}
                  placeholder="sk-or-…  or  AIza…"
                />
                {keyKind && (
                  <span className={`chip ${keyUnused ? "warn" : "ok"}`}>{keyKind === "gemini" ? "Gemini key" : "OpenRouter key"}</span>
                )}
                <button
                  type="button"
                  className="eye"
                  onClick={(e) => {
                    e.preventDefault();
                    setShowKey((v) => !v);
                  }}
                  title={showKey ? "Hide key" : "Show key"}
                >
                  {showKey ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </span>
            </span>
          </label>
        </div>
        {keyUnused && (
          <p className="set-foot warn">
            This is {keyKind === "gemini" ? "a Gemini" : "an OpenRouter"} key, so it isn't used while{" "}
            {settings.provider === "gemini" ? "Gemini" : "OpenRouter"} is picked. The app's own{" "}
            {settings.provider === "gemini" ? "Gemini" : "OpenRouter"} key is used instead.
          </p>
        )}
        <p className="set-foot">
          Your own key replaces the app's keys and stays in this browser.
        </p>
      </div>
    </div>
  );
}
