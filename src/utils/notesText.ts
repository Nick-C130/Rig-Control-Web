import type { Note } from "../../server/notes";

/** Plain text to paste into a message: one bullet per entry, grouped by kind. */
export function notesToText(notes: Note[]): string {
  const group = (kind: Note["kind"], heading: string) => {
    const lines = notes
      .filter((n) => n.kind === kind)
      .map((n) => `- ${n.done ? "(done) " : ""}${n.text.replace(/\n/g, "\n  ")}`);
    return lines.length ? [heading, ...lines].join("\n") : "";
  };
  return [group("request", "Requests"), group("note", "Field notes")].filter(Boolean).join("\n\n");
}
