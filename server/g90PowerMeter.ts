// TX power for the Xiegu G90. Its Hamlib driver has no RFPOWER_METER level, so the radio is asked
// directly (CI-V 15 11, read only) by passing the frame through rigctld's send_raw.

const DEFAULT_CIV_ADDRESS = "0xa4";

/** Hamlib's default Icom power curve (raw meter value, percent of rated power). Unchecked on a G90. */
const CURVE: Array<[number, number]> = [
  [0, 0], [21, 5], [43, 10], [65, 15], [83, 20], [95, 25], [105, 30],
  [114, 35], [124, 40], [143, 50], [183, 75], [213, 100], [255, 120],
];

const hex = (byte: number) => `x${byte.toString(16).padStart(2, "0")}`;

export function buildPowerMeterCommand(civAddress?: string): string {
  const address = Number(civAddress || DEFAULT_CIV_ADDRESS);
  const frame = [0xfe, 0xfe, address, 0xe0, 0x15, 0x11, 0xfd];
  return `send_raw ICOM ${frame.map(hex).join("")}`;
}

/** Turns the radio's reply frame into a fraction of rated power (0..1). Throws on anything else. */
export function parsePowerMeterReply(reply: string): number {
  const bytes = (reply.match(/0x[0-9a-f]{2}/gi) ?? []).map((b) => parseInt(b, 16));
  // FE FE E0 <radio> 15 11 <hundreds> <tens and ones> FD, possibly after an echo of the request.
  for (let i = 0; i + 8 < bytes.length; i++) {
    const [p1, p2, to, , cmd, sub, high, low, end] = bytes.slice(i, i + 9);
    if (p1 !== 0xfe || p2 !== 0xfe || to !== 0xe0 || cmd !== 0x15 || sub !== 0x11 || end !== 0xfd) continue;
    // The G90 sometimes sends a nibble that is not a decimal digit (seen on its SWR meter).
    const digits = [high >> 4, high & 0x0f, low >> 4, low & 0x0f];
    if (digits.some((d) => d > 9)) break;
    const raw = digits.reduce((value, d) => value * 10 + d, 0);
    return fractionOfRatedPower(raw);
  }
  throw new Error(`Unexpected power meter reply: ${reply}`);
}

function fractionOfRatedPower(raw: number): number {
  const upper = CURVE.findIndex(([r]) => r >= raw);
  if (upper === 0) return 0;
  if (upper === -1) return 1;
  const [r0, p0] = CURVE[upper - 1];
  const [r1, p1] = CURVE[upper];
  return Math.min(1, (p0 + ((raw - r0) / (r1 - r0)) * (p1 - p0)) / 100);
}
