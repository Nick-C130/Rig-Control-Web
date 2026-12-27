import { describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import OutputVolumeSlider from './OutputVolumeSlider';
import { FakeSocket } from '../../tests/helpers/fakeSocket';

describe('OutputVolumeSlider', () => {
  it('shows the saved level and sends the new one', () => {
    const socket = new FakeSocket();
    render(<OutputVolumeSlider socket={socket.asSocket()} />);
    act(() => socket.serverEmit('output-volume', { volume: 0.6 }));
    expect(screen.getByTestId('output-volume-value').textContent).toBe('60%');
    fireEvent.change(screen.getByTestId('output-volume'), { target: { value: '30' } });
    expect(socket.emit).toHaveBeenCalledWith('set-output-volume', 0.3);
  });
});
