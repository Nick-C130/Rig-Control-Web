import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import ModeBwPanel, { type ModeBwPanelProps } from './ModeBwPanel';

function renderPanel(props: Partial<ModeBwPanelProps> = {}) {
  const all: ModeBwPanelProps = {
    variant: 'compact',
    connected: true,
    localMode: 'USB',
    availableModes: ['USB', 'LSB', 'CW'],
    handleSetMode: vi.fn(),
    bandwidth: 2400,
    handleSetBw: vi.fn(),
    ...props,
  };
  render(<ModeBwPanel {...all} />);
  return {
    ...all,
    mode: screen.getByTestId('modebw-mode-select-compact') as HTMLSelectElement,
    bw: screen.getByTestId('modebw-bw-select-compact') as HTMLSelectElement,
  };
}

describe('ModeBwPanel', () => {
  it('reports the chosen mode', () => {
    const { mode, handleSetMode } = renderPanel();
    fireEvent.change(mode, { target: { value: 'CW' } });
    expect(handleSetMode).toHaveBeenCalledWith('CW');
  });

  it('disables both selects when disconnected', () => {
    const { mode, bw } = renderPanel({ connected: false });
    expect(mode).toBeDisabled();
    expect(bw).toBeDisabled();
  });

  it('shows N/A when the radio has no bandwidth control', () => {
    const { bw } = renderPanel({ bwDisabled: true });
    expect(bw).toBeDisabled();
    expect(bw).toHaveTextContent('N/A');
  });
});
