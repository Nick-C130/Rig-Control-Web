// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import NoiseReductionSettings from "./NoiseReductionSettings";
import { getNoiseReduction, resetNoiseReductionForTests } from "../utils/noiseReduction";

afterEach(() => {
  cleanup();
  localStorage.clear();
  resetNoiseReductionForTests();
});

it("turns noise reduction on and sets its strength", () => {
  render(<NoiseReductionSettings />);
  fireEvent.click(screen.getByRole("checkbox", { name: "Noise reduction" }));
  fireEvent.change(screen.getByRole("slider", { name: "Noise reduction strength" }), { target: { value: "20" } });
  fireEvent.click(screen.getByRole("button", { name: "RNNoise (AI)" }));
  expect(getNoiseReduction()).toEqual({ enabled: true, method: "rnnoise", cutDb: 20 });
  expect(screen.getByText("20 dB")).toBeTruthy();
});
