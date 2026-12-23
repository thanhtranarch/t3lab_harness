/**
 * Issue report export (docs/architecture.md 5.8): from a change set, a batch report or a set's
 * check results, as CSV, PDF or BCF 2.1. Files are saved under data/reports/ and sent back to the UI
 * for the browser download. Nothing goes over the network.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { batchIssues, changeSetIssues, projectIssueRows, checkIssues, ISSUE_CSV_COLUMNS, issueSheetRow, issueSummaryCounts, issuesCsv, REPORT_EXT, REPORT_MIME, revitDocumentName, type IssueReport, type ReportFile, type ReportFormat, type ReportSource } from "@t3lab/protocol";
import type { BatchService } from "../batch/batch.js";
import type { IssueStore } from "../issues/store.js";
import type { ChangeSets } from "../changesets/changesets.js";
import { issuesBcf } from "./bcf.js";
import { issuesPdf } from "./pdf.js";
import { writeXlsx } from "./xlsx.js";

export class ReportError extends Error {
  constructor(readonly code: "not_found" | "bad_request", message: string) {
    super(message);
  }
}

export interface ReportServiceOptions {
  /** data/reports; null keeps nothing on disk (tests). */
  dir: string | null;
  changes?: ChangeSets;
  batches?: BatchService;
  /** A project's stored issues (clash import), for source kind "issues". */
  issues?: IssueStore;
  /** The author name in BCF topics and the PDF. */
  author?: string;
}

/** Sheet "Issues" (the CSV columns) and sheet "Summary" (counts by status and by discipline). */
function issuesXlsx(r: IssueReport): Buffer {
  const { status, discipline } = issueSummaryCounts(r);
  const summary: (string | number | null)[][] = [
    ["All issues", r.issues.length],
    [],
    ["By status", null],
    ...status.map(([k, n]): (string | number)[] => [k, n]),
    [],
    ["By discipline", null],
    ...discipline.map(([k, n]): (string | number)[] => [k, n]),
  ];
  return writeXlsx([
    { name: "Issues", header: [...ISSUE_CSV_COLUMNS], rows: r.issues.map(issueSheetRow), widths: [5, 40, 9, 9, 24, 11, 24, 24, 16, 24, 24, 7, 60] },
    { name: "Summary", header: ["Summary", "Count"], rows: summary, widths: [28, 10] },
  ]);
}

const safeName = (s: string) => s.replace(/[^\w.-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 80) || "report";

export class ReportService {
  constructor(private readonly o: ReportServiceOptions) {}

  /** The issue list of a source. */
  build(source: ReportSource): IssueReport {
    const createdAt = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
    const author = this.o.author ?? "T3Lab Harness";
    if (source.kind === "issues" || source.kind === "issues-some") {
      if (!this.o.issues) throw new ReportError("bad_request", "Issues are not available.");
      const all = this.o.issues.list(source.id);
      // Named ids pick from this project's own list, so an id of another project is never read.
      const only = source.kind === "issues-some" && new Set(source.ids);
      return { id: `issues-${source.id}`, title: "Project issues", source, createdAt, author, issues: projectIssueRows(only ? all.filter((i) => only.has(i.id)) : all) };
    }
    if (source.kind === "batch") {
      if (!this.o.batches) throw new ReportError("bad_request", "Batch runs are not available.");
      let b;
      try {
        b = this.o.batches.get(source.id);
      } catch {
        throw new ReportError("not_found", "Batch not found");
      }
      return { id: b.id, title: `Batch report: ${b.title}`, source, createdAt, author, issues: batchIssues(b) };
    }
    if (!this.o.changes) throw new ReportError("bad_request", "Change sets are not available.");
    let cs;
    try {
      cs = this.o.changes.get(source.id);
    } catch {
      throw new ReportError("not_found", "Change set not found");
    }
    const where = cs.document ? revitDocumentName(cs.document) : "Project files";
    if (source.kind === "checks") {
      if (!cs.checks?.length) throw new ReportError("bad_request", "No checks have run on this change set yet. They run after Apply.");
      return { id: `${cs.id}-checks`, title: `Check results: ${where}`, source, createdAt, author, issues: checkIssues(cs.checks, cs.document ? where : undefined) };
    }
    return { id: cs.id, title: `Change set: ${where}`, source, createdAt, author, issues: changeSetIssues(cs) };
  }

  /** Saves a file next to the report exports; returns its path. */
  saveFile(name: string, data: Buffer): string {
    if (!this.o.dir) throw new ReportError("bad_request", "The exports folder is not available.");
    mkdirSync(this.o.dir, { recursive: true });
    const file = join(this.o.dir, name);
    writeFileSync(file, data);
    return file;
  }

  export(source: ReportSource, format: ReportFormat): ReportFile {
    const r = this.build(source);
    const data = format === "csv" ? Buffer.from(issuesCsv(r), "utf8") : format === "pdf" ? issuesPdf(r) : format === "xlsx" ? issuesXlsx(r) : issuesBcf(r);
    const name = `${safeName(r.title)}-${r.createdAt.slice(0, 10)}.${REPORT_EXT[format]}`;
    let file: string | undefined;
    if (this.o.dir) {
      mkdirSync(this.o.dir, { recursive: true });
      file = join(this.o.dir, `${r.createdAt.replace(/[:]/g, "")}-${name}`);
      writeFileSync(file, data);
    }
    return { name, mime: REPORT_MIME[format], size: data.length, base64: data.toString("base64"), ...(file ? { file } : {}), issues: r.issues.length };
  }
}
