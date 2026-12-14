import type { ProjectOpener, ProjectScript } from "@t3lab/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { en } from "../i18n/en";
import { vi } from "../i18n/vi";
import { FolderMenuView, platformOf, programKey, readOpener, rememberOpener, validateScript, type FolderMenuViewProps } from "./ProjectMenu";

const FOLDER = "C:\\Projects\\Riverside";
const openers: ProjectOpener[] = [{ id: "files", found: true }, { id: "vscode", found: false }, { id: "terminal", found: true }];
const scripts: ProjectScript[] = [
  { id: "s1", name: "Export sheets", command: "pyrevit run export.py" },
  { id: "s2", name: "Build", command: "dotnet build" },
];

const view = (p: Partial<FolderMenuViewProps> = {}) =>
  renderToStaticMarkup(<FolderMenuView hostName="BIM-PC-07" folder={FOLDER} platform="windows" opener="files" openers={openers} scripts={scripts} {...p} />);

const memory = (initial?: string) => {
  const m = new Map<string, string>(initial ? [["t3.projectOpener", initial]] : []);
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

describe("folder menu: where the project lives", () => {
  it("shows the PC name, the full folder path (with a title) and a Change folder button", () => {
    const html = view();
    expect(html).toContain("t3i-device-desktop");
    expect(html).toContain("BIM-PC-07");
    expect(html).toContain(`title="${FOLDER}"`);
    expect(html).toContain(`>${FOLDER}</span>`);
    expect(html).toContain("t3i-project");
    expect(html).toContain('aria-label="Change folder…"');
  });

  it("says This PC when the Core has not answered yet", () => {
    expect(view({ hostName: undefined })).toContain("This PC");
  });
});

describe("folder menu: Open in", () => {
  it("names the program last used; the platform picks the words", () => {
    expect(view()).toContain("Open in File Explorer");
    expect(view({ opener: "vscode" })).toContain("Open in Visual Studio Code");
    expect(view({ opener: "terminal" })).toContain("Open in Windows Terminal");
    expect(view({ platform: "mac" })).toContain("Open in Finder");
    expect(view({ platform: "mac", opener: "terminal" })).toContain("Open in Terminal");
    expect(view({ platform: "linux" })).toContain("Open in Files");
  });

  it("lists only the programs found on this PC when expanded, with the current one checked", () => {
    const html = view({ openersOpen: true });
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('role="group" aria-label="Programs"');
    const list = html.slice(html.indexOf('aria-label="Programs"'), html.indexOf('role="separator"', html.indexOf('aria-label="Programs"')));
    expect(list).toContain("File Explorer");
    expect(list).toContain("Windows Terminal");
    expect(list).not.toContain("Visual Studio Code");
    expect(list).toContain('aria-checked="true"');
    expect(view()).not.toContain('aria-label="Programs"');
  });

  it("says so when no program is found", () => {
    expect(view({ openersOpen: true, openers: [{ id: "files", found: false }] })).toContain("No program found on this PC.");
  });

  it("is disabled with Choose folder… when the project has no folder", () => {
    const html = view({ folder: null, openersOpen: true });
    expect(html).toContain("Choose folder…");
    expect(html).not.toContain("Open in File Explorer");
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("No folder chosen yet.");
    expect(html).not.toContain('aria-label="Programs"');
    expect(html.match(/disabled=""/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it("remembers the program in localStorage and reads it back; unknown values mean File Explorer", () => {
    expect(readOpener(memory())).toBe("files");
    const store = memory();
    rememberOpener("vscode", store);
    expect(readOpener(store)).toBe("vscode");
    expect(readOpener(memory("notepad"))).toBe("files");
    expect(readOpener(undefined)).toBe("files");
    expect(view({ opener: readOpener(memory("terminal")) })).toContain("Open in Windows Terminal");
  });

  it("picks words from the user agent", () => {
    expect(platformOf("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("windows");
    expect(platformOf("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe("mac");
    expect(platformOf("Mozilla/5.0 (X11; Linux x86_64)")).toBe("linux");
    expect(platformOf("")).toBe("windows");
    expect(programKey("mac", "files")).toBe("projectMenu.programFilesMac");
  });
});

describe("folder menu: project scripts", () => {
  it("lists each script as a play item whose title is the command, with edit and remove buttons", () => {
    const html = view();
    expect(html.match(/codicon-play/g)).toHaveLength(2);
    expect(html).toContain('title="pyrevit run export.py"');
    expect(html).toContain(">Export sheets</span>");
    expect(html).toContain('aria-label="Edit Build"');
    expect(html).toContain('aria-label="Remove Build"');
    expect(html).toContain("codicon-add");
    expect(html).toContain("Add project script");
  });

  it("says when there are none", () => {
    expect(view({ scripts: [] })).toContain("No scripts yet.");
  });

  it("shows a result note or an error line", () => {
    expect(view({ note: { text: "Started in a new terminal window." } })).toContain('role="status"');
    const err = view({ note: { text: "Could not open the folder.", error: true } });
    expect(err).toContain('role="alert"');
    expect(err).toContain("Could not open the folder.");
  });

  it("hides Add, edit and remove and shows the note when the policy turned scripts off", () => {
    const html = view({ scriptsOff: true });
    expect(html).toContain("Your organization turned project scripts off.");
    expect(html).not.toContain("Add project script");
    expect(html).not.toContain("codicon-add");
    expect(html).not.toContain("Edit Build");
    expect(html).toContain("codicon-play");
  });
});

describe("folder menu: the add and edit form", () => {
  it("shows Name, Command, the note, Save and Cancel", () => {
    const html = view({ form: { name: "", command: "" } });
    expect(html).toContain("<form");
    expect(html).toContain("Name");
    expect(html).toContain("Command");
    expect(html).toContain("Runs in a new terminal window in the project folder when you click it. Agents and phones cannot run it.");
    expect(html).toContain(">Save</button>");
    expect(html).toContain(">Cancel</button>");
    expect(html).toContain('maxLength="60"');
    expect(html).not.toContain("Add project script</span>");
  });

  it("uses the same form to edit, filled in", () => {
    const html = view({ form: { id: "s1", name: "Export sheets", command: "pyrevit run export.py" } });
    expect(html).toContain('aria-label="Edit project script"');
    expect(html).toContain('value="Export sheets"');
    expect(html).toContain('value="pyrevit run export.py"');
  });

  it("validates empty fields, name first", () => {
    expect(validateScript("", "")).toBe("projectMenu.nameRequired");
    expect(validateScript("  ", "dotnet build")).toBe("projectMenu.nameRequired");
    expect(validateScript("Build", "   ")).toBe("projectMenu.commandRequired");
    expect(validateScript("Build", "dotnet build")).toBeUndefined();
    expect(view({ form: { name: "", command: "x", invalid: "name" } })).toContain("Enter a name.");
    expect(view({ form: { name: "Build", command: "", invalid: "command" } })).toContain("Enter a command.");
  });

  it("shows the Core's error text under the form", () => {
    const html = view({ form: { name: "Build", command: "x", error: "A script named Build already exists." } });
    expect(html).toContain("A script named Build already exists.");
    expect(html).toContain('role="alert"');
  });
});

describe("folder menu: strings", () => {
  it("has a Vietnamese string for every English one, with the same placeholders", () => {
    const e = en.projectMenu as Record<string, string>;
    const v = (vi as unknown as Record<string, Record<string, string>>).projectMenu!;
    expect(Object.keys(v).sort()).toEqual(Object.keys(e).sort());
    const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const k of Object.keys(e)) expect(ph(v[k]!), k).toEqual(ph(e[k]!));
  });

  it("sits right after the project namespace in both catalogues", () => {
    for (const cat of [en, vi] as Record<string, unknown>[]) {
      const keys = Object.keys(cat);
      expect(keys[keys.indexOf("project") + 1]).toBe("projectMenu");
    }
  });
});
