import { describe, expect, it } from "vitest";
import { createNameClaims, safeFileName, safeName } from "./names.ts";

describe("safeName", () => {
  it.each([
    ["Заметки о поездке", "Заметки о поездке"],
    ["🚀 Launch 👩‍💻", "🚀 Launch 👩‍💻"],
    ["a/b\\c:d*e?f\"g<h>i|j", "a-b-c-d-e-f-g-h-i-j"],
    ["../../etc/passwd", "-..-etc-passwd"],
    ["..", "Untitled"],
    [".", "Untitled"],
    ["", "Untitled"],
    ["///", "Untitled"],
    ["  two   spaces\tand tab ", "two spaces-and tab"],
    ["ends with dots...", "ends with dots"],
    [".hidden", "hidden"],
    ["CON", "_CON"],
    ["nul.txt", "_nul.txt"],
    ["COM1", "_COM1"],
    ["Console", "Console"],
    ["cafe\u0301", "caf\u00e9"],
    ["invoice\u202Efdp.exe", "invoice-fdp.exe"],
  ])("%j becomes %j", (title, name) => {
    expect(safeName(title)).toBe(name);
  });

  it("cuts a long title between characters", () => {
    expect(safeName("я".repeat(500))).toBe("я".repeat(60));
    const family = "👨‍👩‍👧";
    const cut = safeName(family.repeat(50));
    expect(cut.length).toBeGreaterThan(0);
    expect(cut.replaceAll(family, "")).toBe("");
  });
});

describe("safeFileName", () => {
  it.each([
    ["отчёт.final.PDF", "отчёт.final", ".PDF"],
    ["README", "README", ""],
    [".env", "env", ""],
    ["aux.png", "_aux", ".png"],
    ["a.b/c", "a.b-c", ""],
  ])("splits %j", (name, stem, extension) => {
    expect(safeFileName(name)).toEqual({ stem, extension });
  });
});

describe("createNameClaims", () => {
  it("numbers names that differ only by case or Unicode form", () => {
    const claim = createNameClaims();
    expect(["Plan", "plan", "PLAN", "caf\u00e9", "cafe\u0301"].map((name) => claim(name, [".md"]))).toEqual([
      "Plan", "plan 2", "PLAN 3", "caf\u00e9", "cafe\u0301 2",
    ]);
  });

  it("skips a number that a title already has", () => {
    const claim = createNameClaims();
    expect(["A 2", "A", "a"].map((name) => claim(name, [".md"]))).toEqual(["A 2", "A", "a 3"]);
  });

  it("keeps a folder apart from a page named like its file", () => {
    const claim = createNameClaims();
    expect(claim("Notes", ["", ".md"])).toBe("Notes");
    expect(claim("Notes.md", ["", ".md"])).toBe("Notes.md 2");
  });
});
