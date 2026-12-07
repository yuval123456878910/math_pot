import { useEffect, useRef, useState } from "react";

const SAVED_CAMERA = "photo-math-camera";

// Full-screen live camera. Needs a secure context (https or localhost).
// Phones often have several cameras (wide, ultra-wide, macro, front); the
// "Camera n/N" button steps through all of them and remembers the choice.
export default function Camera({ onCapture, onClose }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const [error, setError] = useState("");
  const [deviceId, setDeviceId] = useState(() => localStorage.getItem(SAVED_CAMERA) || "");
  const [devices, setDevices] = useState([]);
  const [activeId, setActiveId] = useState("");

  useEffect(() => {
    let cancelled = false;
    setError("");
    (async () => {
      const size = { width: { ideal: 3840 }, height: { ideal: 2160 } };
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: deviceId ? { deviceId: { exact: deviceId }, ...size } : { facingMode: "environment", ...size },
          audio: false,
        });
      } catch (e) {
        // Remember the list anyway so the user can try another camera.
        const all = await listCameras();
        if (cancelled) return;
        setDevices(all);
        setActiveId(deviceId);
        setError(
          e.name === "NotAllowedError"
            ? "Camera permission was denied. Allow it in the browser settings, or use Upload."
            : `This camera could not be opened (${e.name || e.message}).`
        );
        return;
      }
      // Device names are only available after permission is granted.
      const all = await listCameras();
      if (cancelled) return stream.getTracks().forEach((t) => t.stop());
      streamRef.current = stream;
      videoRef.current.srcObject = stream;
      setDevices(all);
      setActiveId(stream.getVideoTracks()[0]?.getSettings().deviceId || deviceId);
      try {
        await videoRef.current.play();
      } catch {
        /* autoplay hiccup; the stream is still attached */
      }
    })();
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, [deviceId]);

  const index = devices.findIndex((d) => d.deviceId === activeId);
  const current = devices[index];

  const nextCamera = () => {
    if (devices.length < 2) return;
    const next = devices[(index + 1) % devices.length];
    localStorage.setItem(SAVED_CAMERA, next.deviceId);
    setDeviceId(next.deviceId);
  };

  const snap = () => {
    const v = videoRef.current;
    if (!v?.videoWidth) return;
    const c = document.createElement("canvas");
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext("2d").drawImage(v, 0, 0);
    onCapture(c);
  };

  const cameraLabel = devices.length > 1 ? `Camera ${index + 1}/${devices.length}` : "";

  return (
    <div className="camera">
      {/* The video stays mounted so a newly picked camera always has somewhere to play. */}
      <video ref={videoRef} playsInline muted hidden={Boolean(error)} />
      {error ? (
        <div className="camera-error">
          <p>{error}</p>
          <div className="btn-row center">
            {devices.length > 1 && (
              <button className="btn primary" onClick={nextCamera}>Try another camera</button>
            )}
            <button className="btn" onClick={onClose}>Close</button>
          </div>
        </div>
      ) : (
        <>
          <div className="camera-guide">
            Fit the whole solution inside the frame
            {current && <small>{cameraLabel}{current.label ? ` · ${current.label}` : ""}</small>}
          </div>
          <div className="camera-bar">
            <button className="btn ghost light" onClick={onClose}>Cancel</button>
            <button className="shutter" onClick={snap} aria-label="Take photo" />
            {devices.length > 1 ? (
              <button className="btn ghost light" onClick={nextCamera} title="Switch to the next camera">
                🔄 {cameraLabel}
              </button>
            ) : (
              <span className="camera-bar-spacer" />
            )}
          </div>
        </>
      )}
    </div>
  );
}

async function listCameras() {
  try {
    return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput" && d.deviceId);
  } catch {
    return [];
  }
}
