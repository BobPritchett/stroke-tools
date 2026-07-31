import { Check, Download, X } from "lucide-react";
import { useState } from "react";

import type { StrokeRecording } from "stroke-tools/data";
import { exportRecordingLocally } from "stroke-tools/input";

import { CapturePanel } from "../../capture/src/CapturePanel";

export interface CaptureWorkspaceProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onUseRecording: (recording: StrokeRecording, filename: string) => void;
}

function downloadRecording(recording: StrokeRecording): void {
  const exported = exportRecordingLocally(recording);
  const url = URL.createObjectURL(new Blob([exported.text], { type: exported.mediaType }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = exported.filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

/**
 * The Lab embeds the real Capture panel. This wrapper owns only modal lifecycle
 * and the explicit "Use in lab" transfer; capture behavior and controls remain
 * one implementation shared with the standalone application.
 */
export function CaptureWorkspace({ open, onClose, onUseRecording }: CaptureWorkspaceProps) {
  const [recording, setRecording] = useState<StrokeRecording | null>(null);
  if (!open) return null;

  const close = () => {
    setRecording(null);
    onClose();
  };

  return (
    <div className="lab-capture-overlay" role="dialog" aria-modal="true" aria-label="Capture a pointer recording">
      <section className="lab-capture-dialog">
        <header className="lab-capture-header">
          <div><h2>Capture in Lab</h2><p>The same local-memory capture workspace used by the standalone app.</p></div>
          <button type="button" onClick={close} aria-label="Close capture"><X size={18} /></button>
        </header>
        <div className="lab-capture-panel">
          <CapturePanel onRecordingChange={setRecording} />
        </div>
        <footer className="lab-capture-footer">
          <p>Draw immediately, switch renderers at any time, and use Edit for renderer-specific derived controls. Raw captured samples remain immutable.</p>
          {recording ? <div className="lab-capture-result">
            <span><Check size={14} /> {recording.strokes.length} validated {recording.strokes.length === 1 ? "stroke" : "strokes"}</span>
            <button type="button" onClick={() => downloadRecording(recording)}><Download size={14} /> Download</button>
            <button type="button" className="primary" onClick={() => {
              const filename = exportRecordingLocally(recording).filename;
              onUseRecording(recording, filename);
              close();
            }}>Use in lab</button>
          </div> : <span className="lab-capture-empty">Draw a stroke to enable Lab import.</span>}
        </footer>
      </section>
    </div>
  );
}
