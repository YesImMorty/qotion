import { describe, expect, it } from "vitest";
import { PageId, TeamId } from "@tn/core/contracts";
import { placePages, relativeLink, type ExportPage } from "./layout.ts";

const id = (n: number) => PageId.parse(`01950000-0000-7000-8000-${String(n).padStart(12, "0")}`);
const teamId = TeamId.parse("01950000-0000-7000-8000-0000000000ff");

function page(n: number, title: string, over: Partial<ExportPage> = {}): ExportPage {
  return { id: id(n), parentId: null, teamId, title, kind: "page", hasBody: false, ...over };
}

const paths = (pages: ExportPage[], folder: string | null = null) =>
  placePages(pages, [{ folder, pageIds: pages.filter((p) => p.parentId === null).map((p) => p.id) }]).map((p) => [p.markdownPath, p.csvPath, p.linkPath]);

describe("placePages", () => {
  it("nests subpages in a folder named like their page", () => {
    expect(paths([page(1, "Trip"), page(2, "Day 1", { parentId: id(1) }), page(3, "Food", { parentId: id(2) })])).toEqual([
      ["Trip.md", null, "Trip.md"],
      ["Trip/Day 1.md", null, "Trip/Day 1.md"],
      ["Trip/Day 1/Food.md", null, "Trip/Day 1/Food.md"],
    ]);
  });

  it("gives a database a CSV, and only rows with a body a page of their own", () => {
    const pages = [
      page(1, "Tasks", { kind: "database" }),
      page(2, "Empty", { kind: "row", parentId: id(1) }),
      page(3, "Written", { kind: "row", parentId: id(1), hasBody: true }),
    ];
    expect(paths(pages)).toEqual([
      [null, "Tasks.csv", "Tasks.csv"],
      [null, null, "Tasks.csv"],
      ["Tasks/Written.md", null, "Tasks/Written.md"],
    ]);
  });

  it("keeps the top-level files folder for uploads, and one title per folder", () => {
    expect(paths([page(1, "Files"), page(2, "a"), page(3, "A")]).map((p) => p[0])).toEqual(["Files 2.md", "a.md", "A 2.md"]);
    expect(paths([page(1, "files")], "Team")).toEqual([["Team/files.md", null, "Team/files.md"]]);
  });

  it.each([
    ["Latin", "a".repeat(200)],
    ["Cyrillic", "я".repeat(60)],
    ["short", "Meeting notes"],
  ])("keeps deep %s paths short enough for Windows, each its own", (_name, title) => {
    const chain = Array.from({ length: 40 }, (_, i) => page(i + 1, title, i === 0 ? {} : { parentId: id(i) }));
    const twins = Array.from({ length: 40 }, (_, i) => page(i + 101, title, { parentId: id(i + 1), kind: "database" }));
    const all = paths([...chain, ...twins], "Team ".repeat(40)).flatMap(([markdown, csv]) => markdown ?? csv ?? []);
    expect(Math.max(...all.map((path) => path.length))).toBeLessThanOrEqual(170);
    expect(new Set(all.map((path) => path.toUpperCase())).size).toBe(80);
  });

  it("still nests under a long title", () => {
    const [parent, child] = paths([page(1, "a".repeat(200)), page(2, "Child", { parentId: id(1) })]).map((p) => p[0] ?? "");
    expect(child).toBe(`${parent?.replace(/\.md$/, "")}/Child.md`);
  });
});

describe("relativeLink", () => {
  it.each([
    ["Trip.md", "Trip/Day 1.md", "Trip/Day%201.md"],
    ["Trip/Day 1.md", "files/кот (1).png", "../files/кот%20%281%29.png"],
    ["Team/A.md", "Other/100% #1.md", "../Other/100%25%20%231.md"],
    ["A.md", "B.md", "B.md"],
  ])("from %j to %j is %j", (from, to, link) => {
    expect(relativeLink(from, to)).toBe(link);
  });
});
