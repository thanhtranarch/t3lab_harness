/** The user's model prices (prices.json in the data folder; memory only in tests). */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { EMPTY_PRICES, PriceTableSchema, type PriceTable } from "@t3lab/protocol";

export class PriceStore {
  private table: PriceTable = EMPTY_PRICES;
  loadError: string | undefined;

  constructor(private readonly file: string | null) {}

  load(): void {
    if (!this.file) return;
    let raw: string;
    try {
      raw = readFileSync(this.file, "utf8");
    } catch {
      return;
    }
    // A broken prices.json must not stop the Core: no prices (costs unknown), and the reason is kept.
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch (err) {
      this.loadError = `${this.file}: not valid JSON (${err instanceof Error ? err.message : String(err)}). No model prices are used until it is saved again.`;
      return;
    }
    const r = PriceTableSchema.safeParse(json);
    if (r.success) this.table = r.data;
    else this.loadError = `${this.file}: ${r.error.message}`;
  }

  get = (): PriceTable => this.table;

  set(input: unknown): PriceTable {
    const t = PriceTableSchema.parse(input);
    // One price per account and model: the last one wins.
    const seen = new Map(t.prices.map((p) => [`${p.accountId}\u0000${p.model}`, p]));
    this.table = { currency: t.currency, prices: [...seen.values()] };
    if (this.file) {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.table, null, 2));
      renameSync(tmp, this.file);
    }
    return this.table;
  }
}
