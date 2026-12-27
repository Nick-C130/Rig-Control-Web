export interface ChangelogSection {
  title: string;
  items: string[];
}

/** Reads CHANGELOG.md: "## heading" starts a section, "- " a line in it; indented lines continue it. */
export function parseChangelog(markdown: string): ChangelogSection[] {
  const sections: ChangelogSection[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    const current = sections[sections.length - 1];
    if (line.startsWith("## ")) sections.push({ title: line.slice(3).trim(), items: [] });
    else if (current && line.startsWith("- ")) current.items.push(line.slice(2).trim());
    else if (current?.items.length && /^\s+\S/.test(line)) current.items[current.items.length - 1] += ` ${line.trim()}`;
  }
  return sections;
}
