/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_CORE_PORT?: string;
  readonly VITE_CORE_TOKEN?: string;
  /** "1" in preview builds (vercel.json): the pairing page links a demo of the desktop UI with recorded data. */
  readonly VITE_DEMO?: string;
}
