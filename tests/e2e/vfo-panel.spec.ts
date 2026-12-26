import { test, expect } from '../fixtures/test.ts';

// VfoPanel is the rig-status pilot rather than ControlsPanel: it exercises
// frequency/mode/vfo/split, the fields Hamlib's Dummy backend most reliably
// simulates. ControlsPanel's NB/NR/ANF/AGC rig *functions* are less
// predictable against Dummy and are left for incremental follow-up.
test.describe('VfoPanel against a real rigctld Dummy backend', () => {
  // `rig` loads the app, connects it to a Dummy rigctld and cleans up afterwards.
  test('connects, displays live frequency, and round-trips a frequency change', async ({ page, rig: _rig }) => {
    // Dummy's default simulated frequency is 145 MHz.
    const freqInput = page.getByTitle('Click to edit frequency');
    await expect(freqInput).toHaveValue('145.000000', { timeout: 10_000 });

    // Edit the VFO frequency through the UI and confirm the full round trip:
    // browser -> Socket.io -> server sendToRig -> real rigctld -> Dummy
    // backend -> next poll -> rig-status -> panel re-render.
    await freqInput.fill('146.520000');
    await freqInput.press('Enter');
    await expect(freqInput).toHaveValue('146.520000', { timeout: 10_000 });
  });
});
