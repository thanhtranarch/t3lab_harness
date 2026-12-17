/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_CORE_PORT?: string;
  readonly VITE_CORE_TOKEN?: string;
  /** "1" in the web build (`pnpm build:web`, Cloudflare): the pairing page links the demo (/demo): the desktop UI on recorded data. */
  readonly VITE_DEMO?: string;
  /** The web build's id (scripts/build-web.mjs writes the same in version.json): the web shell compares them to offer a reload. */
  readonly VITE_BUILD_ID?: string;
}

/** A catalogue cut by namespace at build time (i18nSplit.ts): the namespaces of start-up, and all the others. */
declare module "*.ts?startup" {
  const messages: import("./i18n").Messages;
  export default messages;
}
declare module "*.ts?later" {
  const messages: import("./i18n").Messages;
  export default messages;
}
