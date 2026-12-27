// @vitest-environment node
import fs from "fs";
import { describe, expect, it } from "vitest";
import { parseChangelog } from "./changelog";
import { notesToText } from "./notesText";

describe("changelog", () => {
  it("splits sections and joins wrapped lines", () => {
    expect(parseChangelog("# T\nintro\n## A\n- one\n  more\n- two\n\n## B\n- three")).toEqual([
      { title: "A", items: ["one more", "two"] },
      { title: "B", items: ["three"] },
    ]);
  });

  it("reads the real CHANGELOG.md", () => {
    const sections = parseChangelog(fs.readFileSync("CHANGELOG.md", "utf-8"));
    expect(sections.length).toBeGreaterThan(0);
    for (const s of sections) expect(s.items.length).toBeGreaterThan(0);
  });
});

describe("notesToText", () => {
  it("groups requests and field notes as bullets", () => {
    const note = (kind: "note" | "request", text: string, done = false) => ({ id: text, kind, text, done, created: "" });
    expect(notesToText([note("note", "a\nb"), note("request", "c", true)])).toBe("Requests\n- (done) c\n\nField notes\n- a\n  b");
  });
});
