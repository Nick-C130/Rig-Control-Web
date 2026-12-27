import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MeterBars, TabbedMeterHeaderContent } from "./TabbedMeterPanel";
import { DEFAULT_STATUS } from "../constants";

const bar = (id: string) => screen.getByTestId(`meter-bar-${id}`).style.width;

describe("MeterBars", () => {
  it("leaves the TX meters empty while receiving", () => {
    render(<MeterBars status={{ ...DEFAULT_STATUS, ptt: false, smeter: 0, swr: 3, powerMeter: 0.5 }} />);
    expect([bar("power"), bar("swr"), bar("alc")]).toEqual(["0%", "0%", "0%"]);
    expect(bar("signal")).toBe("47%");
  });

  it("shows power in the rig's watts and SWR on a 1 to 4 scale", () => {
    render(<MeterBars status={{ ...DEFAULT_STATUS, ptt: true, swr: 2.5, powerMeter: 0.5, maxWatts: 20 }} />);
    expect(bar("swr")).toBe("50%");
    expect(screen.getByText("10W")).toBeTruthy();
  });

  it("leaves out meters the radio cannot read", () => {
    render(<MeterBars status={DEFAULT_STATUS} hidden={["power", "swr", "alc", "vdd"]} />);
    expect(screen.getByTestId("meter-bar-signal")).toBeTruthy();
    expect(screen.queryByTestId("meter-bar-swr")).toBeNull();
  });
});

describe("MeterBars voltage", () => {
  it("shows a dash, not a made-up figure, until the radio reports one", () => {
    render(<MeterBars status={DEFAULT_STATUS} />);
    expect(screen.getByTestId("meter-bar-vdd").parentElement?.nextElementSibling?.textContent).toBe("—");
  });
});

describe("meter tabs on a radio with only a signal meter", () => {
  const hidden = ["power", "swr", "alc", "vdd"];
  it("offers no tab or readout for the others", () => {
    render(<TabbedMeterHeaderContent isCollapsed={false} status={DEFAULT_STATUS} meterTab="swr" setMeterTab={() => {}} bars={false} onToggleBars={() => {}} hiddenMeters={hidden} />);
    expect(screen.getByRole("button", { name: "SIG" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /swr|alc/i })).toBeNull();
    expect(screen.queryByText("1.00")).toBeNull();
  });
});
