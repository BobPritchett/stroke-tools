import { CapturePanel } from "./CapturePanel";

export function App() {
  return (
    <main className="capture-app">
      <header className="masthead">
        <a className="wordmark" href="#draw" aria-label="Stroke Tools capture home"><span className="mark" aria-hidden="true">S</span><span>Stroke Tools</span><b>DRAW</b></a>
        <span className="environment">Sandbox · local memory only</span>
      </header>

      <CapturePanel />

      <footer className="disclosure-footer">
        <p><strong>Just draw.</strong> Choose a tool, color, and width, then draw directly on the canvas. Mouse input receives velocity-inferred pressure; pen pressure is preserved.</p>
        <p><strong>Disclosure.</strong> Sandbox drawings stay in this page and are not stored, uploaded, trained on, or tested with. If a separate task-based collection is offered, its input may be stored for training and testing. Do not draw a real signature or personal information.</p>
      </footer>
    </main>
  );
}
