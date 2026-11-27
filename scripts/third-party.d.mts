// Types of scripts/third-party.mjs for TypeScript callers (apps/desktop/vite.config.ts).
export interface Collected {
  shipped: { name: string; version: string; license: string; parts: string[]; texts?: { file: string; text: string }[] }[];
  downloaded: { group: string; name: string; version: string; license: string; note?: string; url?: string; separateProcess?: boolean }[];
  missing: string[];
}
export function collect(root?: string): Collected;
export function noticesJson(c?: Collected): unknown;
export function noticesText(c?: Collected): string;
export function licenseProblems(c: Collected): string[];
