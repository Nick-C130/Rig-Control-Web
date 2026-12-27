import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import TxPowerSlider from './TxPowerSlider';
import { OperatingContext, type OperatingContextValue } from './OperatingContext';

function show(overrides: Partial<OperatingContextValue> = {}) {
  const value = {
    connected: true, radioMaxWatts: 20, powerLimitWatts: 20,
    powerRange: { min: 0, max: 1 }, powerSetting: 0.25, setPowerSetting: vi.fn(), ...overrides,
  } as unknown as OperatingContextValue;
  render(<OperatingContext.Provider value={value}><TxPowerSlider /></OperatingContext.Provider>);
  return { value, slider: screen.getByTestId('tx-power-slider') };
}

describe('TxPowerSlider', () => {
  it('reads in watts of the radio and sends a fraction of full power', () => {
    const { value, slider } = show();
    expect(screen.getByTestId('tx-power-value').textContent).toBe('5 W');
    expect(slider.getAttribute('max')).toBe('20');
    fireEvent.change(slider, { target: { value: '10' } });
    expect(value.setPowerSetting).toHaveBeenCalledWith(0.5);
  });

  it('stops at the licence limit', () => {
    expect(show({ powerLimitWatts: 10 }).slider.getAttribute('max')).toBe('10');
  });

  it('is disabled without a radio', () => {
    expect(show({ connected: false }).slider).toHaveProperty('disabled', true);
  });
});
