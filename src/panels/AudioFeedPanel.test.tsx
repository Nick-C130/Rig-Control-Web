import { afterEach, describe, expect, it } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
import { AudioFeedHeaderActions } from './AudioFeedPanel';
import { getVolume } from '../utils/playbackVolume';
import { getRxRecording, stopRxRecording } from '../utils/rxRecorder';

const props = {
  variant: 'compact' as const, socket: null, audioStatus: 'playing' as const, localAudioReady: true,
  audioWasRestarted: false,
  audioSettings: { inputDevice: '', outputDevice: '', inboundEnabled: true, outboundEnabled: false, backendLockedToAdmin: false },
  inboundMuted: false, setInboundMuted: () => {}, outboundMuted: true, setOutboundMuted: () => {},
  handleJoinAudio: () => {}, setIsAudioSettingsOpen: () => {},
};

describe('Audio Feed header', () => {
  afterEach(() => { cleanup(); stopRxRecording(); });

  it('sets the headphone volume', () => {
    const view = render(<AudioFeedHeaderActions {...props} />);
    fireEvent.change(view.getByTestId('headphone-volume'), { target: { value: '60' } });
    expect(getVolume()).toBe(0.6);
  });

  it('starts and stops a recording', () => {
    const view = render(<AudioFeedHeaderActions {...props} />);
    const button = view.getByTestId('record-rx');
    fireEvent.click(button);
    expect(getRxRecording().recording).toBe(true);
    expect(button.textContent).toBe('0:00');
    fireEvent.click(button);
    expect(getRxRecording().recording).toBe(false);
  });

  it('cannot record until this browser has joined the audio', () => {
    const view = render(<AudioFeedHeaderActions {...props} audioStatus="stopped" />);
    expect((view.getByTestId('record-rx') as HTMLButtonElement).disabled).toBe(true);
  });
});
