/**
 * Supplier specs from what is mentioned (roadmap/ab-bim-assistant.md AB.2.9, card BA43). Pure,
 * read-only, links only.
 *
 * Spots product words and values in a task or thread ("fire damper", "600×400", "2 h", "VRF",
 * "FCU 3.5 kW"), finds the project's spec clause first ("23 33 13, 2.3: 2 h, UL 555"), then the
 * products of approved vendors only, with what fits and what needs a check. Never a price: price
 * text in a vendor row is dropped. A submittal request is a draft the user sends.
 */
import { fold } from "./text.js";

export interface ProductTerm {
  id: string;
  /** Folded phrases that name it (English and Vietnamese). */
  words: string[];
}

/** Products a BIM coordinator meets in mail and chat. */
export const PRODUCT_TERMS: readonly ProductTerm[] = [
  { id: "fire damper", words: ["fire damper", "van chong chay", "van ngan chay"] },
  { id: "smoke damper", words: ["smoke damper", "van khoi"] },
  { id: "vav", words: ["vav box", "vav"] },
  { id: "fcu", words: ["fcu", "fan coil", "dan lanh"] },
  { id: "ahu", words: ["ahu", "air handling unit"] },
  { id: "vrf", words: ["vrf", "vrv"] },
  { id: "sprinkler", words: ["sprinkler", "dau phun"] },
  { id: "fire door", words: ["fire door", "cua chong chay", "cua chong chay"] },
  { id: "grille", words: ["grille", "diffuser", "mieng gio"] },
  { id: "pump", words: ["pump", "may bom"] },
  { id: "cable tray", words: ["cable tray", "mang cap", "khay cap"] },
  { id: "ceiling board", words: ["ceiling board", "gypsum board", "tam thach cao"] },
];

export interface Mention {
  product: string;
  /** Values found near it: sizes, ratings, capacities, voltages. */
  values: string[];
}

const VALUE_RE = /\b\d{2,4}\s*[x×]\s*\d{2,4}(?:\s*mm)?\b|\b\d+(?:[.,]\d+)?\s*(?:kw|hp|w|v|pa|l\/s|m3\/h|mm)\b|\b\d\s*(?:h|hr|hrs|giờ|gio)\b|\bEI\s*\d{2,3}\b|\bUL\s*\d{3}\b/giu;

/** Product words and their values in a text. */
export function spotMentions(text: string): Mention[] {
  const f = fold(text);
  const out: Mention[] = [];
  const values = [...text.matchAll(VALUE_RE)].map((m) => m[0].replace(/\s+/g, " ").replace("×", "x").trim());
  for (const t of PRODUCT_TERMS) {
    if (t.words.some((w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(f))) out.push({ product: t.id, values: [...new Set(values)] });
  }
  return out;
}

export interface SpecClause {
  /** Section number, e.g. "23 33 13". */
  section: string;
  /** Clause number, e.g. "2.3". */
  clause: string;
  title: string;
  text: string;
  /** A path or link to the spec file. */
  ref: string;
}

export interface VendorProduct {
  vendor: string;
  product: string;
  model: string;
  /** Properties, e.g. { rating: "2 h", standard: "UL 555", power: "24 V" }. */
  props: Record<string, string>;
  approved: boolean;
  datasheet?: string;
}

export interface SpecMatch {
  mention: Mention;
  clauses: SpecClause[];
  products: { vendor: string; model: string; datasheet?: string; fits: string[]; check: string[] }[];
}

const PRICE_RE = /(?:\$|usd|vnd|vnđ|đ\b|€|eur|price|giá)/i;

/** The clause about a product: its words in the clause title or text; a clause with a value of the mention ranks first. */
function clausesFor(m: Mention, clauses: readonly SpecClause[]): SpecClause[] {
  const t = PRODUCT_TERMS.find((x) => x.id === m.product);
  const words = t ? t.words : [m.product];
  return clauses
    .map((c) => {
      const f = fold(`${c.title} ${c.text}`);
      const hit = words.some((w) => f.includes(w));
      const vals = m.values.filter((v) => f.includes(fold(v).replace(/\s+/g, " "))).length;
      return { c, score: hit ? 10 + vals * 5 + (fold(c.title).includes(words[0]!) ? 2 : 0) : 0 };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.c.section.localeCompare(b.c.section) || a.c.clause.localeCompare(b.c.clause))
    .map((x) => x.c);
}

/** Spec clauses first, then approved vendors' products with what fits and what needs a check. No prices. */
export function matchSpecs(text: string, src: { clauses: readonly SpecClause[]; products: readonly VendorProduct[] }): SpecMatch[] {
  return spotMentions(text).map((m) => {
    const clauses = clausesFor(m, src.clauses).slice(0, 3);
    const need = fold(`${clauses[0]?.text ?? ""} ${m.values.join(" ")}`);
    const products = src.products
      .filter((p) => p.approved && p.product === m.product)
      .map((p) => {
        const fits: string[] = [];
        const check: string[] = [];
        for (const [k, v] of Object.entries(p.props)) {
          if (PRICE_RE.test(k) || PRICE_RE.test(v)) continue;
          if (need.includes(fold(v))) fits.push(`${k} ${v}`);
          else if (/power|voltage|nguon/i.test(k)) check.push(`needs ${v}: check with ELE`);
        }
        return { vendor: p.vendor, model: p.model, ...(p.datasheet ? { datasheet: p.datasheet } : {}), fits, check };
      })
      .sort((a, b) => b.fits.length - a.fits.length || a.vendor.localeCompare(b.vendor));
    return { mention: m, clauses, products };
  });
}

/** "23 33 13 Air duct accessories.md" → its clauses ("2.3 Fire dampers: …" lines). */
export function parseSpecText(ref: string, text: string): SpecClause[] {
  const name = ref.split(/[\\/]/).pop() ?? ref;
  const sec = /\b(\d{2}\s?\d{2}\s?\d{2})\b/.exec(name)?.[1]?.replace(/(\d{2})\s?(\d{2})\s?(\d{2})/, "$1 $2 $3");
  if (!sec) return [];
  const out: SpecClause[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(\d+\.\d+(?:\.\d+)?)\s+([^:]{2,80}):\s*(.+)$/.exec(line);
    if (m) out.push({ section: sec, clause: m[1]!, title: m[2]!.trim(), text: m[3]!.trim().slice(0, 400), ref });
  }
  return out;
}

/** An approved vendor list as CSV: vendor, product, model, approved (yes/no), then property columns. Price columns are dropped. */
export function parseVendorCsv(text: string): VendorProduct[] {
  const rows = text.split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split(",").map((c) => c.trim()));
  const head = rows.shift()?.map((h) => h.toLowerCase());
  if (!head) return [];
  const at = (k: string) => head.indexOf(k);
  const iv = at("vendor"), ip = at("product"), im = at("model"), ia = at("approved"), id = at("datasheet");
  if (iv < 0 || ip < 0 || im < 0) return [];
  return rows.map((r) => {
    const props: Record<string, string> = {};
    head.forEach((h, i) => {
      if ([iv, ip, im, ia, id].includes(i) || PRICE_RE.test(h) || !r[i]) return;
      props[h] = r[i]!;
    });
    return { vendor: r[iv] ?? "", product: fold(r[ip] ?? ""), model: r[im] ?? "", props, approved: ia < 0 ? false : /^(?:yes|y|true|1|co|có)$/i.test(r[ia] ?? ""), ...(id >= 0 && r[id] ? { datasheet: r[id] } : {}) };
  });
}

/** A submittal request as a draft: the clause and the product, never a price. */
export function submittalDraft(m: SpecMatch, lang: "en" | "vi"): string {
  const c = m.clauses[0];
  const ref = c ? `${c.section}, ${c.clause}` : "";
  const p = m.products[0];
  if (lang === "vi") return `Đề nghị nộp hồ sơ vật tư: ${m.mention.product}${m.mention.values.length ? ` (${m.mention.values.join(", ")})` : ""}${ref ? `, theo ${ref}` : ""}${p ? `, ví dụ ${p.vendor} ${p.model}` : ""}.`;
  return `Submittal request: ${m.mention.product}${m.mention.values.length ? ` (${m.mention.values.join(", ")})` : ""}${ref ? ` to ${ref}` : ""}${p ? `, for example ${p.vendor} ${p.model}` : ""}.`;
}
