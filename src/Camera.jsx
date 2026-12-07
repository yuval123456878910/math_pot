import { useEffect, useRef, useState } from "react";

// Full-screen live camera. Needs a secure context (https or localhost).
export default function Camera({ onCapture, onClose }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const [error, setError] = useState("");
  const [facing, setFacing] = useState("environment");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: facing, width: { ideal: 3840 }, height: { ideal: 2160 } },
          audio: false,
        });
        if (cancelled) return stream.getTracks().forEach((t) => t.stop());
        streamRef.current = stream;
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      } catch (e) {
        setError(e.message || "Could not open the camera.");
      }
    })();
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, [facing]);

  const snap = () => {
    const v = videoRef.current;
    if (!v?.videoWidth) return;
    const c = document.createElement("canvas");
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext("2d").drawImage(v, 0, 0);
    onCapture(c);
  };

  return (
    <div className="camera">
      {error ? (
        <div className="camera-error">
          <p>{error}</p>
          <button className="btn" onClick={onClose}>Close</button>
        </div>
      ) : (
        <>
          <video ref={videoRef} playsInline muted />
          <div className="camera-guide">Fit the whole solution inside the frame</div>
          <div className="camera-bar">
            <button className="btn ghost light" onClick={onClose}>Cancel</button>
            <button className="shutter" onClick={snap} aria-label="Take photo" />
            <button
              className="btn ghost light"
              onClick={() => setFacing((f) => (f === "environment" ? "user" : "environment"))}
            >
              Flip
            </button>
          </div>
        </>
      )}
    </div>
  );
}
