# Tests

Every change in behaviour ships with a test. Pick the cheapest layer that can catch the bug.

| You changed | Write | Where | Run |
| --- | --- | --- | --- |
| Pure logic or a server module | Vitest, Node | `server/foo.test.ts`, next to `foo.ts` | `npm test` |
| A hook, component or browser util | Vitest, jsdom | `src/.../Foo.test.ts(x)`, next to `Foo` | `npm test` |
| A rule about the repo itself | Vitest, Node | `tests/unit/foo.test.ts` | `npm test` |
| A user flow across browser, server and rig | Playwright | `tests/e2e/foo.spec.ts` | `npm run test:e2e` |
| Something only real hardware can prove | Playwright | `tests/e2e-hardware/` | `npm run test:hardware` |

New files are picked up by their location and name. There is nothing to register.

```bash
npm run lint                               # type-check, tests included
npm test                                   # all unit tests, a few seconds
npm test -- server/video                   # only files whose path matches
npm run test:watch                         # re-run on save
npm run test:coverage                      # report in coverage/index.html
npm run test:e2e -- tests/e2e/vfo-panel    # one browser spec
```

## Shared helpers

Use these instead of writing a new stub.

- `tests/helpers/fakeSocket.ts`: `FakeSocket`, the browser's socket, for hooks and components.
  `serverEmit()` plays a server event, `emit` is a spy and `sent()` lists what was sent.
- `tests/helpers/serverContext.ts`: `createTestContext()` gives a real `ServerContext` with a
  recording `io`; `createServerSocket()` drives `register*Handlers` functions.
- `tests/fixtures/test.ts`: the `test` every e2e spec must import. It mocks the spot feeds and
  offers the `rig` fixture (app loaded and connected to a Dummy rig).

## Recipes

A hook (`src/hooks/useSolarData.test.ts`):

```ts
const socket = new FakeSocket();
const { result } = renderHook(() => useSolarData(socket.asSocket(), true));
act(() => socket.serverEmit('solar-data', data));
expect(result.current.solarData).toBe(data);
```

A server handler (`server/video.test.ts`):

```ts
const { ctx, emitted } = createTestContext();
const client = createServerSocket();
registerVideoHandlers(client.socket, ctx);
client.receive('video-source-start', config);
expect(ctx.videoStatus).toBe('streaming');
```

A component: `src/panels/ModeBwPanel.test.tsx`. Find elements by role, label or `data-testid`.

A browser flow (`tests/e2e/vfo-panel.spec.ts`):

```ts
import { test, expect } from '../fixtures/test.ts';

test('shows the rig frequency', async ({ page, rig: _rig }) => {
  await expect(page.getByTitle('Click to edit frequency')).toHaveValue('145.000000');
});
```

## Rules

- Unit tests are hermetic: no real network, sockets, devices or child processes.
- No outside network in e2e either. Route third-party requests (`page.route`,
  `page.routeWebSocket`), or point server-side fetches at a local fixture server
  (see `tests/fixtures/update-fixture-server.ts`).
- All e2e specs share one server and one rig connection, so they run one at a time. Leave the
  server as you found it: disconnected, audio stopped, settings restored.
- Wait with `expect(...)` assertions, not `waitForTimeout`.
- Fixing a bug: write the test first and watch it fail.

## What e2e needs

Linux (the bundled `bin/linux/rigctld` is used) and `npx playwright install chromium`. The audio specs also need a running PipeWire and
WirePlumber session (see `.github/workflows/test.yml` for the exact setup). Without it,
`audio-panels`, `cw-decode-panel` and `spectrum-iq-panel` cannot run.

In a cloud container, `bash scripts/cloud-setup.sh` once and then `npm run e2e -- <spec>` provides all of this.
