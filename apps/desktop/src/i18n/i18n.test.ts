import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { RequestSchemas } from "@t3lab/protocol";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { en } from "./en";
import { vi } from "./vi";
import { formatDate, formatDuration, formatNumber, formatRelative, getLang, loadLanguage, makeT, resolveLang, setLanguagePref, setWrittenLang, t, translate, type MessageKey, type Messages } from "./index";
import { localSpanLabel, localSequence } from "./flow";

const SRC = fileURLToPath(new URL("..", import.meta.url));

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return sources(p);
    return /\.(ts|tsx)$/.test(n) && !/\.test\.tsx?$/.test(n) && !p.includes(`${join("src", "i18n")}`) ? [p] : [];
  });
}

const leaf = (ns: string, k: string) => (en as Messages)[ns]?.[k];
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

afterEach(() => setLanguagePref("en", { remember: false }));

describe("catalogue", () => {
  it("every key used in the code exists in en (t(\"…\"), t.rich(\"…\") and keys kept in maps)", () => {
    const namespaces = new Set(Object.keys(en));
    const missing: string[] = [];
    let used = 0;
    for (const f of sources(SRC)) {
      const text = readFileSync(f, "utf8");
      // Calls: t("ns.key"), t.rich("ns.key"), tr("ns.key").
      for (const m of text.matchAll(/\b(?:t|tr|t\.rich)\(\s*"([A-Za-z]+)\.([A-Za-z0-9]+)"/g)) {
        used++;
        if (leaf(m[1]!, m[2]!) === undefined) missing.push(`${f}: ${m[1]}.${m[2]}`);
      }
      // Keys stored in maps and passed to t() later: "ns.camelKey" where ns is a namespace (typed as
      // MessageKey there, so typecheck also catches them). Lower-case ones are event and RPC names.
      for (const m of text.matchAll(/"([a-z][A-Za-z]+)\.([a-z][a-z0-9]*[A-Z][A-Za-z0-9]*)"/g)) {
        if (!namespaces.has(m[1]!) || `${m[1]}.${m[2]}` in RequestSchemas) continue;
        used++;
        if (leaf(m[1]!, m[2]!) === undefined) missing.push(`${f}: ${m[1]}.${m[2]}`);
      }
    }
    expect(missing).toEqual([]);
    expect(used).toBeGreaterThan(1000);
  });

  it("vi has every en key, nothing more, the same plural shape and the same placeholders", () => {
    const problems: string[] = [];
    for (const [ns, keys] of Object.entries(en)) {
      for (const [k, e] of Object.entries(keys as Record<string, unknown>)) {
        const v = (vi as Record<string, Record<string, unknown>>)[ns]?.[k];
        if (v === undefined) {
          problems.push(`missing ${ns}.${k}`);
          continue;
        }
        if (typeof e !== typeof v) problems.push(`shape ${ns}.${k}`);
        const eText = typeof e === "string" ? e : (e as { other: string }).other;
        const vText = typeof v === "string" ? v : (v as { other: string }).other;
        if (!vText.trim()) problems.push(`empty ${ns}.${k}`);
        if (placeholders(eText).join() !== placeholders(vText).join()) problems.push(`placeholders ${ns}.${k}: ${placeholders(eText)} vs ${placeholders(vText)}`);
      }
    }
    for (const [ns, keys] of Object.entries(vi)) for (const k of Object.keys(keys)) if ((en as Record<string, Record<string, unknown>>)[ns]?.[k] === undefined) problems.push(`extra ${ns}.${k}`);
    expect(problems).toEqual([]);
  });

  it("Vietnamese text keeps its diacritics in NFC form", () => {
    const all = Object.values(vi).flatMap((keys) => Object.values(keys).map((v) => (typeof v === "string" ? v : v.other)));
    expect(all.every((s) => s === s.normalize("NFC"))).toBe(true);
    expect(all.join(" ")).toMatch(/[ạ-ỹ]/);
  });

  const texts = (cat: Messages) => Object.entries(cat).flatMap(([ns, keys]) => Object.entries(keys).map(([k, v]) => [`${ns}.${k}`, typeof v === "string" ? v : v.other] as const));

  it("vi keeps the glossary's English terms (GLOSSARY.md): an AI or BIM model is \"model\", not \"mô hình\"", () => {
    expect(texts(vi as Messages).filter(([, s]) => /mô hình/i.test(s)).map(([k]) => k)).toEqual([]);
  });

  it("no catalogue string uses a middle dot as a separator (DESIGN.md, Don't)", () => {
    // Left as they are: a quoted chat title the Core makes ("Web · name"), and two lines owned by the agent preset work.
    const allowed = new Set(["web.modeAskHint", "auto.presetSummary", "pick.appOption"]);
    for (const cat of [en as Messages, vi as Messages]) expect(texts(cat).filter(([k, s]) => s.includes(" · ") && !allowed.has(k)).map(([k]) => k)).toEqual([]);
  });
});

it("keeps the latest choice when an earlier catalogue is still loading", async () => {
  const loading = setLanguagePref("vi", { remember: false });
  await setLanguagePref("en", { remember: false });
  await expect(loading).resolves.toBe(false);
  expect(getLang()).toBe("en");
});

describe("translate", () => {
  beforeAll(() => loadLanguage("vi"));
  it("interpolates and picks English plural forms; Vietnamese has one form", () => {
    expect(translate("en", "run.files", { count: 1 })).toBe("1 file");
    expect(translate("en", "run.files", { count: 3 })).toBe("3 files");
    expect(translate("vi", "run.files", { count: 1 })).toBe("1 file");
    expect(translate("vi", "run.changes", { count: 3 })).toBe("3 thay đổi");
    expect(translate("en", "chat.noSkill", { query: "x" })).toBe('No skill matches "x". Add skills in the Skills view.');
    expect(translate("vi", "common.apply")).toBe("Áp dụng");
    expect(translate("en", "run.files", { count: 1234 })).toBe("1,234 files");
    expect(translate("vi", "run.files", { count: 1234 })).toBe("1.234 file");
  });

  it("t.rich puts React nodes in place of the values", () => {
    const tv = makeT("vi");
    const node = tv.rich("chat.wantsToRun", { who: "Trợ lý", tool: "files.write" }) as { props: { children: unknown[] } };
    expect(node.props.children).toEqual(["Trợ lý", " muốn chạy ", "files.write"]);
  });

  it("switches to the loaded language and follows the system language for 'system'", async () => {
    await setLanguagePref("vi", { remember: false });
    expect(getLang()).toBe("vi");
    expect(t("common.cancel")).toBe("Hủy");
    await setLanguagePref("en", { remember: false });
    expect(t("common.cancel")).toBe("Cancel");
    expect(resolveLang("system", "vi")).toBe("vi");
    expect(resolveLang("system", "en")).toBe("en");
    expect(resolveLang("en", "vi")).toBe("en");
  });

  it("on 'system', speaks the language the user writes in; a picked language wins", async () => {
    await setLanguagePref("system", { remember: false });
    await setWrittenLang("vi");
    expect(getLang()).toBe("vi");
    await setWrittenLang("en");
    expect(getLang()).toBe("en");
    await setLanguagePref("vi", { remember: false });
    await setWrittenLang("en");
    expect(getLang()).toBe("vi");
    await setWrittenLang(undefined);
    await setLanguagePref("en", { remember: false });
  });

  it("protocol labels of the timeline, graph and sequence are shown in Vietnamese", async () => {
    await setLanguagePref("vi", { remember: false });
    expect(localSpanLabel("Turn 2")).toBe("Lượt 2");
    expect(localSpanLabel("Asked Fake Agent")).toBe("Đã hỏi Fake Agent");
    expect(localSpanLabel("Judge chose B (merged). better")).toBe("Giám khảo chọn B (đã gộp). better");
    expect(localSpanLabel("revit.get_elements")).toBe("revit.get_elements");
    // Group chat labels.
    expect(localSpanLabel("Turn 3: Fake Agent")).toBe("Lượt 3: Fake Agent");
    expect(localSpanLabel("Turn 1: Fake Agent (picked by the moderator)")).toBe("Lượt 1: Fake Agent (người điều phối chọn)");
    expect(localSpanLabel("Turn 2: Fake Agent (round-robin: x)")).toBe("Lượt 2: Fake Agent (lần lượt: x)");
    expect(localSpanLabel("Moderator: turn 2")).toBe("Người điều phối: lượt 2");
    expect(localSpanLabel("Moderator: done")).toBe("Người điều phối: xong");
    expect(localSpanLabel("Fake Agent (moderator)")).toBe("Fake Agent (điều phối)");
    expect(localSpanLabel("Group chat")).toBe("Trò chuyện nhóm");
    expect(localSpanLabel("Group chat, 2 agents, moderator: round-robin, at most 8 turns")).toBe("Trò chuyện nhóm, 2 agent, người điều phối: Lần lượt (thay phiên nhau), tối đa 8 lượt");
    expect(localSpanLabel("Group chat ended after 3 turns: the moderator said DONE")).toBe("Trò chuyện nhóm kết thúc sau 3 lượt: người điều phối cho biết việc đã xong");
    const m = localSequence({ participants: [{ id: "u", alias: "U", label: "You", shape: "actor", kind: "user" }], items: [{ kind: "note", over: ["u"], text: "Consent: send this chat to a cloud account?", full: "", eventId: "e", index: 0, type: "x" }], count: 1 });
    expect(m.participants[0]!.label).toBe("Bạn");
    expect((m.items[0] as { text: string }).text).toBe("Đồng ý: gửi chat này tới một tài khoản đám mây?");
    await setLanguagePref("en", { remember: false });
    expect(localSpanLabel("Turn 2")).toBe("Turn 2");
  });
});

describe("formatting (Intl)", () => {
  it("numbers", () => {
    expect(formatNumber(1234.5, "en")).toBe("1,234.5");
    expect(formatNumber(1234.5, "vi")).toBe("1.234,5");
  });
  it("durations", () => {
    expect(formatDuration(350, "en")).toBe("350 ms");
    expect(formatDuration(2400, "en")).toBe("2.4 s");
    expect(formatDuration(2400, "vi")).toBe("2,4 giây");
    expect(formatDuration(185_000, "en")).toBe("3 min 05 s");
    expect(formatDuration(185_000, "vi")).toBe("3 phút 05 giây");
    expect(formatDuration(3_720_000, "vi")).toBe("1 giờ 2 phút");
  });
  it("dates and relative times", () => {
    const d = new Date(Date.UTC(2026, 10, 27, 12, 0, 0));
    expect(formatDate(d, "vi", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" })).toBe("27/11/2026");
    expect(formatDate(d, "en", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })).toBe("Nov 27, 2026");
    expect(formatRelative(d.getTime() - 3 * 60_000, "vi", d.getTime())).toBe("3 phút trước");
    expect(formatRelative(d.getTime() - 3 * 60_000, "en", d.getTime())).toBe("3 minutes ago");
  });
  it("a key without a translation falls back to English, an unknown key shows itself", () => {
    expect(translate("vi", "nope.key" as MessageKey)).toBe("nope.key");
  });
});
