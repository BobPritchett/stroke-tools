import { CapturePanel } from "./CapturePanel";

export function App() {
  return (
    <main className="capture-app">
      <header className="masthead">
        <a className="wordmark" href="#draw" aria-label="Stroke Tools capture home">
          <span className="mark" aria-hidden="true">S</span>
          <span>Stroke Tools</span>
        </a>
      </header>

      <CapturePanel />

      <footer className="disclosure-footer">
        <p>Sandbox drawings stay in this page and are not stored, uploaded, trained on, or tested with. Do not draw a real signature or personal information.</p>
      </footer>
    </main>
  );
}
