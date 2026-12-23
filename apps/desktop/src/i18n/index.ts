import { Fragment, createElement, useMemo, useSyncExternalStore, type ReactNode } from "react";
import type { en } from "./en";

/**
 * The UI's message catalogue and language (docs/architecture.md 12.2, "Vietnamese UI").
 *
 * - `en.ts` is the source of truth; `vi.ts` is typed against it, so a missing or extra key fails typecheck.
 * - Keys are `namespace.key`, written as string literals so a test can check every `t("...")` call.
 * - `{name}` is replaced by a value; a message with `one` / `other` picks a plural form by `count`
 *   (Vietnamese has one form, English two; Intl.PluralRules decides).
 * - The language applies at once: `useT()` re-renders its component when it changes.
 */

export type Lang = "en" | "vi";
/** What the user picked; "system" follows the browser / OS language. */
export type LanguagePref = Lang | "system";
export const LANGS: readonly Lang[] = ["en", "vi"];
export const LOCALE: Record<Lang, string> = { en: "en", vi: "vi-VN" };

export interface Plural {
  one?: string;
  other: string;
}
type Leaf = string | Plural;
export type Messages = Record<string, Record<string, Leaf>>;
type En = typeof en;
/** A translation of `en`: same namespaces and keys; a plural stays a plural. */
export type Catalogue = { [N in keyof En]: { [K in keyof En[N]]: En[N][K] extends string ? string : Plural } };
export type MessageKey = { [N in keyof En & string]: `${N}.${keyof En[N] & string}` }[keyof En & string];
export type Vars = Record<string, string | number>;

const catalogues: Partial<Record<Lang, Messages>> = {};
/** The namespaces of start-up come first, the rest later (i18nSplit.ts); en.ts and vi.ts hold both. */
const loaders: Record<Lang, { startup: () => Promise<Messages>; later: () => Promise<Messages> }> = {
  en: { startup: () => import("./en.ts?startup").then((m) => m.default), later: () => import("./en.ts?later").then((m) => m.default) },
  vi: { startup: () => import("./vi.ts?startup").then((m) => m.default), later: () => import("./vi.ts?later").then((m) => m.default) },
};
const complete: Partial<Record<Lang, Promise<void>>> = {};
let catalogueVersion = 0;

/** Loads the namespaces the start needs. The rest follows with loadWholeLanguage(), at idle. */
export async function loadStartupLanguage(language: Lang): Promise<void> {
  if (!catalogues[language]) catalogues[language] = await loaders[language].startup();
}

/**
 * Loads the namespaces left for later and adds them to the language's catalogue. A component that
 * rendered before they came re-renders (useT follows catalogueVersion).
 */
export function loadWholeLanguage(language: Lang = lang): Promise<void> {
  return (complete[language] ??= (async () => {
    const [startup, later] = await Promise.all([loadStartupLanguage(language).then(() => catalogues[language]!), loaders[language].later()]);
    // A namespace read only in part at start is in both: its keys are merged.
    const whole: Messages = { ...later };
    for (const [ns, block] of Object.entries(startup)) whole[ns] = { ...later[ns], ...block };
    catalogues[language] = whole;
    catalogueVersion++;
    for (const l of listeners) l();
  })().catch((error: unknown) => {
    delete complete[language];
    throw error;
  }));
}

/** The whole catalogue of a language. */
export async function loadLanguage(language: Lang): Promise<void> {
  await loadWholeLanguage(language);
}

// ---- the language store -------------------------------------------------------------

const STORAGE_KEY = "t3lab.language";

function systemLang(): Lang {
  try {
    const list = typeof navigator !== "undefined" ? (navigator.languages?.length ? navigator.languages : [navigator.language]) : [];
    // The first language the user prefers decides.
    return typeof list[0] === "string" && list[0].toLowerCase().startsWith("vi") ? "vi" : "en";
  } catch {
    return "en";
  }
}

export function resolveLang(pref: LanguagePref, system: Lang = systemLang()): Lang {
  return pref === "system" ? system : pref;
}

export function isLanguagePref(x: unknown): x is LanguagePref {
  return x === "en" || x === "vi" || x === "system";
}

function savedPref(): LanguagePref {
  try {
    const v = globalThis.localStorage?.getItem(STORAGE_KEY);
    return isLanguagePref(v) ? v : "system";
  } catch {
    return "system";
  }
}

let pref: LanguagePref = savedPref();
/** The language the user writes in (the mini window reads it from the chat); "system" follows it before the OS. */
let written: Lang | undefined;
let lang: Lang = resolveLang(pref);
let requestedPref = pref;
const listeners = new Set<() => void>();
let languageRequest = 0;

function applyDocumentLang() {
  try {
    if (typeof document !== "undefined") document.documentElement.lang = lang;
  } catch {
    // no DOM (tests)
  }
}
applyDocumentLang();

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("languagechange", () => {
    if (requestedPref === "system") void setLanguagePref("system", { remember: false }).catch(() => {});
  });
  // Another window of the app (the main window, a mini window) changed the language: follow it at once.
  window.addEventListener("storage", (e) => {
    if (e.key === STORAGE_KEY && isLanguagePref(e.newValue) && e.newValue !== requestedPref) void setLanguagePref(e.newValue, { remember: false }).catch(() => {});
  });
}

/** Keep the current language visible until the requested catalogue is available. */
export async function setLanguagePref(p: LanguagePref, opts: { remember?: boolean } = {}): Promise<boolean> {
  const request = ++languageRequest;
  requestedPref = p;
  const next = resolveLang(p, written ?? systemLang());
  try {
    await loadWholeLanguage(next); // a switch of language shows all of it at once, not English in the namespaces still to come
  } catch (error) {
    if (request !== languageRequest) return false;
    requestedPref = pref;
    throw error;
  }
  if (request !== languageRequest) return false;
  pref = p;
  lang = next;
  if (opts.remember !== false) {
    try {
      globalThis.localStorage?.setItem(STORAGE_KEY, p);
    } catch {
      // private mode
    }
  }
  applyDocumentLang();
  for (const l of listeners) l();
  return true;
}

/**
 * The language the user writes in, or undefined when it is not known. Used only while the setting is
 * "system": the UI then speaks the user's language before the OS's. A language picked in Settings wins.
 */
export async function setWrittenLang(l: Lang | undefined): Promise<void> {
  if (l === written) return;
  written = l;
  if (requestedPref === "system") await setLanguagePref("system", { remember: false });
}

export const getLanguagePref = (): LanguagePref => pref;
export const getLang = (): Lang => lang;

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** The language on screen; re-renders when it changes. */
export function useLang(): Lang {
  return useSyncExternalStore(subscribe, getLang, getLang);
}

/** The setting as picked ("system", "en" or "vi"). */
export function useLanguagePref(): LanguagePref {
  return useSyncExternalStore(subscribe, getLanguagePref, getLanguagePref);
}

/**
 * The messages of a namespace ("ns"), one key ("ns.key") or the keys with a prefix ("ns.prefix*"),
 * in the language on screen. Plural forms are left out. For the search in Settings.
 */
export function messagesIn(source: string): string[] {
  const [ns = "", key] = source.split(".");
  const block = catalogues[lang]?.[ns] ?? catalogues.en?.[ns] ?? {};
  const wanted = (k: string) => key === undefined || (key.endsWith("*") ? k.startsWith(key.slice(0, -1)) : k === key);
  return Object.entries(block).flatMap(([k, v]) => (typeof v === "string" && wanted(k) ? [v] : []));
}

// ---- translate ----------------------------------------------------------------------

const pluralRules = new Map<Lang, Intl.PluralRules>();
const plural = (l: Lang, n: number) => {
  let r = pluralRules.get(l);
  if (!r) pluralRules.set(l, (r = new Intl.PluralRules(LOCALE[l])));
  return r.select(n);
};

function lookup(l: Lang, key: string): Leaf | undefined {
  const dot = key.indexOf(".");
  const ns = key.slice(0, dot);
  const k = key.slice(dot + 1);
  return catalogues[l]?.[ns]?.[k] ?? catalogues.en?.[ns]?.[k];
}

function pick(l: Lang, leaf: Leaf, vars?: Record<string, unknown>): string {
  if (typeof leaf === "string") return leaf;
  const n = Number(vars?.count ?? 0);
  return (plural(l, n) === "one" ? leaf.one : undefined) ?? leaf.other;
}

const PLACEHOLDER = /\{(\w+)\}/g;

export function translate(l: Lang, key: MessageKey, vars?: Vars): string {
  const leaf = lookup(l, key);
  if (leaf === undefined) return key;
  const text = pick(l, leaf, vars);
  if (!vars) return text;
  return text.replace(PLACEHOLDER, (m, name: string) => {
    const v = vars[name];
    if (v === undefined) return m;
    return name === "count" && typeof v === "number" ? formatNumber(v, l) : String(v);
  });
}

/** The same with React nodes as values: `t.rich("chat.handTo", { agent: <b>{label}</b> })`. */
export function translateRich(l: Lang, key: MessageKey, vars: Record<string, ReactNode>): ReactNode {
  const leaf = lookup(l, key);
  if (leaf === undefined) return key;
  const text = pick(l, leaf, vars);
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(PLACEHOLDER)) {
    const name = m[1]!;
    if (!(name in vars)) continue;
    if (m.index > last) out.push(text.slice(last, m.index));
    const v = vars[name];
    out.push(name === "count" && typeof v === "number" ? formatNumber(v, l) : v);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return createElement(Fragment, null, ...out);
}

export interface T {
  (key: MessageKey, vars?: Vars): string;
  rich(key: MessageKey, vars: Record<string, ReactNode>): ReactNode;
  lang: Lang;
}

export function makeT(l: Lang): T {
  const fn = ((key: MessageKey, vars?: Vars) => translate(l, key, vars)) as T;
  fn.rich = (key, vars) => translateRich(l, key, vars);
  fn.lang = l;
  return fn;
}

/** `const t = useT();` in a component: `t("settings.title")`, `t("batch.files", { count: n })`. */
export function useT(): T {
  const l = useLang();
  const version = useSyncExternalStore(subscribe, () => catalogueVersion, () => catalogueVersion);
  return useMemo(() => makeT(l), [l, version]);
}

/**
 * For code outside components that runs while a component renders (helpers, labels built in
 * reducers): the current language. Components use `useT()` so they re-render on a change.
 */
export const t: T = Object.assign((key: MessageKey, vars?: Vars) => translate(lang, key, vars), {
  rich: (key: MessageKey, vars: Record<string, ReactNode>) => translateRich(lang, key, vars),
  get lang() {
    return lang;
  },
}) as T;

// ---- formatting (Intl) --------------------------------------------------------------

export function formatNumber(n: number, l: Lang = lang, opts?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(LOCALE[l], opts).format(n);
}

const toDate = (d: Date | string | number) => (d instanceof Date ? d : new Date(d));

/** 27/11/2026 (vi) or Nov 27, 2026 (en). */
export function formatDate(d: Date | string | number, l: Lang = lang, opts: Intl.DateTimeFormatOptions = { dateStyle: "medium" }): string {
  const x = toDate(d);
  return Number.isNaN(x.getTime()) ? String(d) : new Intl.DateTimeFormat(LOCALE[l], opts).format(x);
}

export function formatDateTime(d: Date | string | number, l: Lang = lang): string {
  return formatDate(d, l, { dateStyle: "short", timeStyle: "short" });
}

export function formatTime(d: Date | string | number, l: Lang = lang): string {
  return formatDate(d, l, { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
}

const UNITS: Record<Lang, { ms: string; s: string; min: string; h: string }> = {
  en: { ms: "ms", s: "s", min: "min", h: "h" },
  vi: { ms: "ms", s: "giây", min: "phút", h: "giờ" },
};

/** 850 ms · 1.2 s · 3 min 05 s · 1 h 2 min (en); 850 ms · 1,2 giây · 3 phút 05 giây · 1 giờ 2 phút (vi). */
export function formatDuration(ms: number, l: Lang = lang): string {
  const u = UNITS[l];
  if (!Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1000) return `${Math.round(ms)} ${u.ms}`;
  if (ms < 60_000) return `${formatNumber(Math.round(ms / 100) / 10, l, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ${u.s}`;
  const totalS = Math.round(ms / 1000);
  if (totalS < 3600) {
    const m = Math.floor(totalS / 60);
    const s = totalS % 60;
    return `${m} ${u.min} ${String(s).padStart(2, "0")} ${u.s}`;
  }
  const totalM = Math.round(totalS / 60);
  const h = Math.floor(totalM / 60);
  const m = totalM % 60;
  return m ? `${h} ${u.h} ${m} ${u.min}` : `${h} ${u.h}`;
}

/** "3 minutes ago" / "3 phút trước". */
export function formatRelative(d: Date | string | number, l: Lang = lang, now: number = Date.now()): string {
  const x = toDate(d).getTime();
  if (Number.isNaN(x)) return String(d);
  const diff = (x - now) / 1000;
  const rtf = new Intl.RelativeTimeFormat(LOCALE[l], { numeric: "auto" });
  const abs = Math.abs(diff);
  if (abs < 60) return rtf.format(Math.round(diff), "second");
  if (abs < 3600) return rtf.format(Math.round(diff / 60), "minute");
  if (abs < 86_400) return rtf.format(Math.round(diff / 3600), "hour");
  return rtf.format(Math.round(diff / 86_400), "day");
}
