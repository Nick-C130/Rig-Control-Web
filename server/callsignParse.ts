// Turns what the speech model heard ("victor kilo three alpha bravo charlie, you are five nine")
// into a callsign and signal report to suggest for the log.

const WORDS: Record<string, string> = {};
function words(char: string, list: string) {
  for (const word of list.split(" ")) WORDS[word] = char;
}
// NATO phonetics, the older and DX words hams also use, and the spellings speech models give them.
words("A", "alpha alfa america amsterdam");
words("B", "bravo baker boston brazil");
words("C", "charlie charley canada");
words("D", "delta denmark");
words("E", "echo eco england");
words("F", "foxtrot fox foxtra foxtrott florida france");
words("G", "golf gulf germany george");
words("H", "hotel honolulu");
words("I", "india italy");
words("J", "juliet juliett juliette japan");
words("K", "kilo kilos keelo keela keeler gilo kilowatt");
words("L", "lima leema london");
words("M", "mike mexico");
words("N", "november norway nancy");
words("O", "oscar ontario ocean");
words("P", "papa pappa portugal");
words("Q", "quebec kebec queen");
words("R", "romeo radio roma");
words("S", "sierra siera sugar santiago");
words("T", "tango tokyo");
words("U", "uniform united");
words("V", "victor victoria");
words("W", "whiskey whisky washington");
words("X", "xray");
words("Y", "yankee yokohama");
words("Z", "zulu zebra zanzibar zed");
words("0", "zero");
words("1", "one won");
words("2", "two");
words("3", "three tree");
words("4", "four fower");
words("5", "five fife");
words("6", "six sixth");
words("7", "seven");
words("8", "eight ait");
words("9", "nine niner");

/** Words that are only a character when they sit between other characters. */
const WEAK: Record<string, string> = { for: "4", fore: "4", to: "2", too: "2", oh: "0", ate: "8" };

/** Short words written in capitals that are not letters being spelled out. */
const NOT_LETTERS = new Set(["CQ", "UR", "QSL", "QRZ", "OK", "FM", "AM", "SSB", "CW"]);

/** The long phonetic words, which survive a one-letter mistake ("foxtra", "victer"). */
const FUZZY = [
  "alpha", "bravo", "charlie", "delta", "foxtrot", "hotel", "india", "juliet", "kilowatt", "november",
  "oscar", "quebec", "romeo", "sierra", "tango", "uniform", "victor", "whiskey", "yankee",
];

function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

function fuzzyWord(word: string): string | null {
  if (word.length < 5) return null;
  const near = FUZZY.find((w) => editDistance(word, w) <= (word.length >= 7 ? 2 : 1));
  return near ? WORDS[near] : null;
}

interface Token {
  chars: string;
  weak: boolean;
}

/** Splits a transcript into runs of consecutive callsign characters. */
function runs(transcript: string): string[] {
  const text = transcript.replace(/x[\s-]+ray/gi, "xray");
  // Some models write everything in capitals, which then says nothing about letters.
  const shouting = !/[a-z]/.test(text);
  const out: Token[][] = [[]];
  for (const raw of text.replace(/'s\b/g, "").split(/[^A-Za-z0-9/]+/)) {
    if (!raw) continue;
    const word = raw.toLowerCase();
    let token: Token | null = null;
    if (word in WORDS) token = { chars: WORDS[word], weak: false };
    else if (word in WEAK) token = { chars: WEAK[word], weak: true };
    else if (word === "stroke" || word === "slash") token = { chars: "/", weak: true };
    else if (word === "portable") token = { chars: "/P", weak: true };
    else if (word === "mobile") token = { chars: "/M", weak: true };
    else if (/^[a-z]$/.test(word)) token = { chars: word.toUpperCase(), weak: word === "a" || word === "i" };
    // "VK3ABC", "3X", "VK": already written as characters.
    else if (/\d/.test(word) && /^[a-z0-9/]{1,10}$/.test(word) && !/^\d+(st|nd|rd|th)$/.test(word)) {
      token = { chars: word.toUpperCase(), weak: false };
    } else if (!shouting && /^[A-Z]{2,4}$/.test(raw) && !NOT_LETTERS.has(raw)) token = { chars: raw, weak: false };
    else {
      const fuzzy = fuzzyWord(word);
      if (fuzzy) token = { chars: fuzzy, weak: false };
    }
    if (token) out[out.length - 1].push(token);
    else if (out[out.length - 1].length) out.push([]);
  }
  return out
    .map((run) => {
      // "to", "for" and "a" at either end of a run are ordinary words, not characters.
      while (run.length && run[0].weak && run[0].chars !== "A") run.shift();
      while (run.length && run[run.length - 1].weak && !run[run.length - 1].chars.startsWith("/") && run[run.length - 1].chars !== "A") run.pop();
      return run.map((t) => t.chars).join("");
    })
    .filter(Boolean);
}

// Prefix (VK, G, 9M, 2E), district digits, then a suffix of letters, with an optional /P.
const CALL = /(?:[A-Z]{1,2}|[2-9][A-Z]|[A-Z][2-9])[0-9][A-Z]{1,4}(?:\/[A-Z0-9]{1,4})?/g;

export interface Heard {
  /** Best callsign found, or "". */
  call: string;
  /** Signal report such as "59", or "". */
  rst: string;
}

export function parseHeard(transcript: string): Heard {
  const found = runs(transcript);
  let call = "";
  let rst = "";
  for (const run of found) {
    for (const match of run.match(CALL) ?? []) if (match.length > call.length) call = match;
  }
  for (const run of found) {
    const rest = call ? run.replace(call, " ") : run;
    // Readability 1-5, strength and tone 1-9.
    const report = rest.split(/[^0-9]+/).find((d) => /^[1-5][1-9][1-9]?$/.test(d));
    if (report) rst = report;
  }
  return { call, rst };
}

/** True when the two callsigns differ by one character, added, dropped or changed. */
export function nearlyMatches(a: string, b: string): boolean {
  return a !== b && editDistance(a, b) === 1;
}
