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

describe("Lines view", () => {
  it("offers no tab or readout for meters the radio cannot read", () => {
    render(
      <TabbedMeterHeaderContent
        isCollapsed={false}
        status={{ ...DEFAULT_STATUS, ptt: true, smeter: -54 }}
        hiddenMeters={["power", "swr", "alc", "vdd"]}
        meterTab="swr"
        setMeterTab={() => {}}
        bars={false}
        onToggleBars={() => {}}
      />,
    );
    expect(screen.getByText("SIG")).toBeTruthy();
    expect(screen.queryByText("SWR")).toBeNull();
    expect(screen.queryByText("ALC")).toBeNull();
    expect(screen.getByText("S0")).toBeTruthy();
  });
});
