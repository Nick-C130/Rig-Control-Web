import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BandForecast from "./BandForecast";
import { forecast24h, FORECAST_BANDS } from "../utils/forecast";

vi.mock("../utils/forecast", async original => ({
  ...(await original<typeof import("../utils/forecast")>()),
  forecast24h: vi.fn(),
}));
// The map has its own tests; here only what it is asked to draw matters.
vi.mock("./CoverageMap", () => ({
  default: (p: { band: number; ssn: number | null; onPick: (grid: string) => void }) => (
    <button onClick={() => p.onPick("PM95AA")}>map band {p.band} ssn {p.ssn === null ? "none" : Math.round(p.ssn)}</button>
  ),
}));

const home = { lat: -33.9, lon: 151.2 };
const now = Date.UTC(2026, 11, 27, 5, 10);
const view = () => render(<BandForecast home={home} solarData={null} stationPower="15" now={now} />);
const open = () => fireEvent.click(screen.getByRole("button", { name: /next 24 hours/i }));

describe("BandForecast", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(forecast24h).mockReset().mockResolvedValue(Array.from({ length: 24 }, (_, i) => ({
      time: now + i * 3_600_000, muf: 14, reliability: FORECAST_BANDS.map(([b]) => (b === "40m" ? 0.8 : 0)),
      snr: FORECAST_BANDS.map(([b]) => (b === "20m" ? 40 : -20)),
    })));
  });
  afterEach(cleanup);

  it("works nothing out until opened", () => {
    localStorage.setItem("forecast-sfi", JSON.stringify([{ day: "2026-12-26", sfi: 150 }]));
    view();
    expect(forecast24h).not.toHaveBeenCalled();
  });

  it("uses the stored solar flux and logbook power, offline", async () => {
    localStorage.setItem("forecast-sfi", JSON.stringify([{ day: "2026-12-26", sfi: 150 }]));
    view();
    open();
    expect(await screen.findByText(/Best this hour: 40m \(80%\)/)).toBeTruthy();
    expect(vi.mocked(forecast24h).mock.calls[0][0]).toMatchObject({ powerWatts: 15, mode: "ssb" });
    expect(screen.getByTestId("forecast-grid").querySelectorAll("tbody tr")).toHaveLength(8);
  });

  it("asks for a solar flux when it has none, and takes a typed one", async () => {
    view();
    open();
    expect(screen.getByText(/No solar flux yet/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Solar flux"), { target: { value: "140" } });
    expect(await screen.findByTestId("forecast-grid")).toBeTruthy();
  });

  it("graphs the chosen band to the place clicked on the map", async () => {
    localStorage.setItem("forecast-sfi", JSON.stringify([{ day: "2026-12-26", sfi: 150 }]));
    view();
    open();
    expect((await screen.findByTestId("signal-readout")).textContent).toContain("good enough for SSB");
    fireEvent.click(screen.getByRole("button", { name: "40m" }));
    fireEvent.click(screen.getByText(/map band 1/));
    expect((await screen.findByTestId("signal-readout")).textContent).toContain("too weak");
    expect(screen.getByRole("img", { name: "40m to PM95AA" })).toBeTruthy();
  });

  it("prefers today's solar flux to the stored average", async () => {
    localStorage.setItem("forecast-sfi", JSON.stringify([{ day: "2026-12-01", sfi: 100 }]));
    render(<BandForecast home={home} now={now} solarData={{ solarflux: 200, kindex: 2, fetchedAt: now } as never} />);
    open();
    expect((await screen.findAllByText(/Solar flux 200, today's/)).length).toBe(1);
  });
});
