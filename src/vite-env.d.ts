/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Optional URL that receives playtest events as JSON (text/plain POST). Unset = nothing leaves the browser. */
  readonly VITE_METRICS_ENDPOINT?: string;
  /** Optional feedback form URL shown on the end-of-demo screen. Unset = the button is hidden. */
  readonly VITE_FEEDBACK_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
