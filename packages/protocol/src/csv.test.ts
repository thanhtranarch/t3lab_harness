import { describe, expect, it } from "vitest";
import { csvCell, guardCsvText, guardCsvValue, unguardCsvText, unguardCsvValue } from "./csv.js";

const RISKY = ["=1+1", "@SUM(A1:A2)", "+cmd|' /C calc'!A0", "-1+1", "-2*A1", "- see note", "-A1", "+", "\t=1+1", "\r=1+1", "=-150"];
const PLAIN = ["-150", "+3.5", "-0.5", "-.5", "+3.500", "-16,2", "-1,250.75", "-1.5e3", "-1.5E-3", "-5%", "-", "--", "", "150", "D-104", "a=b", "'quoted'", "Tầng 1"];

describe("CSV cells for Excel", () => {
  it.each(RISKY)("guards %j", (s) => {
    expect(guardCsvValue(s)).toBe(`'${s}`);
    expect(unguardCsvValue(`'${s}`)).toBe(s);
    // A second export adds nothing.
    expect(guardCsvValue(`'${s}`)).toBe(`'${s}`);
  });

  it.each(PLAIN)("leaves %j alone", (s) => {
    expect(guardCsvValue(s)).toBe(s);
    expect(unguardCsvValue(s)).toBe(s);
  });

  it("quotes after the guard, and takes numbers and missing values", () => {
    expect(csvCell('=HYPERLINK("http://x","y")')).toBe(`"'=HYPERLINK(""http://x"",""y"")"`);
    expect(csvCell("-16,2")).toBe('"-16,2"');
    expect(csvCell("-a\nb")).toBe(`"'-a\nb"`);
    expect([csvCell(-150), csvCell(3.5), csvCell(null), csvCell(undefined)]).toEqual(["-150", "3.5", "", ""]);
  });

  it("removes only an apostrophe the guard would have added", () => {
    expect(["'-150", "'abc", "''=1"].map(unguardCsvValue)).toEqual(["'-150", "'abc", "''=1"]);
  });
});

describe("a finished CSV text", () => {
  it("changes only the risky cells", () => {
    expect(guardCsvText('\uFEFF=1+1,-150,"a ""b"", c"\r\n"=A1,2",+3.5,@SUM(A1)\n\n-x,"ok",\n')).toBe(`\uFEFF'=1+1,-150,"a ""b"", c"\r\n"'=A1,2",+3.5,'@SUM(A1)\n\n'-x,"ok",\n`);
    expect(guardCsvText("a;b\n=1,5+1;-2,5")).toBe("a;b\n'=1,5+1;-2,5");
    expect(guardCsvText('a,b\n=T("x"),1')).toBe(`a,b\n"'=T(""x"")",1`);
    expect(guardCsvText("")).toBe("");
  });

  it("does not take a line break or separator inside quotes for a new cell", () => {
    const s = 'a,b\n"x\n=1+1,=2",y';
    expect(guardCsvText(s)).toBe(s);
  });

  it("a round trip gains no apostrophes", () => {
    const s = 'Mark,Offset,Note\r\nD1,-150,=1+1\r\n"@x, y",+3.5,"- see ""A"""\r\n';
    expect(guardCsvText(guardCsvText(s))).toBe(guardCsvText(s));
    expect(unguardCsvText(guardCsvText(s))).toBe(s);
  });
});
