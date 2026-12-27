import { test, expect } from '../fixtures/test.ts';

test('the NR button shows a weak to strong slider that is remembered', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  const button = page.getByRole('button', { name: 'Computer noise reduction' });
  const slider = page.getByRole('slider', { name: 'Noise reduction strength' });
  await expect(button).toBeVisible();
  await expect(slider).toHaveCount(0);

  await button.click();
  await slider.fill('20');
  await page.reload();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect(slider).toHaveValue('20');
});

test('the worklet runs in a real browser and quietens steady noise', async ({ page }) => {
  await page.goto('/');
  const [off, weak, strong] = await page.evaluate(async () => {
    const seconds = 4, rate = 48000;
    const noise = Float32Array.from({ length: seconds * rate }, () => (Math.random() - 0.5) * 0.1);
    const level = async (cutDb: number | null) => {
      const ctx = new OfflineAudioContext(1, noise.length, rate);
      await ctx.audioWorklet.addModule('/audio-processor.js');
      const source = ctx.createBufferSource();
      source.buffer = ctx.createBuffer(1, noise.length, rate);
      source.buffer.copyToChannel(noise, 0);
      let last: AudioNode = source;
      if (cutDb !== null) last = source.connect(new AudioWorkletNode(ctx, 'noise-reduction-processor', { processorOptions: { cutDb } }));
      last.connect(ctx.destination);
      source.start();
      const out = (await ctx.startRendering()).getChannelData(0).subarray(2 * rate);
      return 10 * Math.log10(out.reduce((sum, v) => sum + v * v, 0) / out.length);
    };
    return [await level(null), await level(5), await level(25)];
  });
  expect(off - weak).toBeGreaterThan(4);
  expect(off - strong).toBeGreaterThan(10);
});
