// Text to Morse key timing, for CW macros.

export const MORSE: Record<string, string> = {
  A: ".-", B: "-...", C: "-.-.", D: "-..", E: ".", F: "..-.", G: "--.", H: "....", I: "..",
  J: ".---", K: "-.-", L: ".-..", M: "--", N: "-.", O: "---", P: ".--.", Q: "--.-", R: ".-.",
  S: "...", T: "-", U: "..-", V: "...-", W: ".--", X: "-..-", Y: "-.--", Z: "--..",
  "0": "-----", "1": ".----", "2": "..---", "3": "...--", "4": "....-", "5": ".....",
  "6": "-....", "7": "--...", "8": "---..", "9": "----.",
  ".": ".-.-.-", ",": "--..--", "?": "..--..", "/": "-..-.", "=": "-...-", "-": "-....-", "+": ".-.-.",
};

export const CW_TEXT_MAX_LENGTH = 120;

/** Upper-cased text with only sendable characters, or "" if there is nothing to send. */
export function sanitizeCwText(value: unknown): string {
  if (typeof value !== "string") return "";
  return [...value.toUpperCase()]
    .filter(c => c === " " || Object.hasOwn(MORSE, c))
    .join("")
    .replace(/ +/g, " ")
    .trim()
    .slice(0, CW_TEXT_MAX_LENGTH);
}

export interface KeyEvent { atMs: number; down: boolean }

/** Key-down/up times from the start of the message, with PARIS-standard spacing. */
export function morseTimeline(text: string, wpm: number): KeyEvent[] {
  const speed = Number.isFinite(wpm) ? Math.min(60, Math.max(5, wpm)) : 18;
  const dit = 1200 / speed;
  const events: KeyEvent[] = [];
  let t = 0;
  for (const word of text.split(" ").filter(Boolean)) {
    for (const char of word) {
      for (const element of MORSE[char] ?? "") {
        events.push({ atMs: Math.round(t), down: true });
        t += element === "-" ? dit * 3 : dit;
        events.push({ atMs: Math.round(t), down: false });
        t += dit;
      }
      t += dit * 2; // 3 dits between characters
    }
    t += dit * 4; // 7 dits between words
  }
  return events;
}
