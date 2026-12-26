import { vi } from 'vitest';
import type { Socket } from 'socket.io-client';

type Handler = (...args: any[]) => void;

/**
 * Stand-in for the browser's Socket.io client in hook and component tests.
 * The two directions are kept apart, as on a real socket:
 *  - `serverEmit()` delivers an event from the "server" to the code under test
 *  - `emit()` is what the code under test sends; `sent()` reads it
 * `on`, `off` and `emit` are all spies.
 */
export class FakeSocket {
  private handlers = new Map<string, Set<Handler>>();

  emit = vi.fn<(event: string, ...args: any[]) => void>();

  on = vi.fn((event: string, handler: Handler): this => {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event)!.add(handler);
    return this;
  });

  once = (event: string, handler: Handler): this => {
    const wrapper: Handler = (...args) => {
      this.off(event, wrapper);
      handler(...args);
    };
    return this.on(event, wrapper);
  };

  off = vi.fn((event: string, handler: Handler): this => {
    this.handlers.get(event)?.delete(handler);
    return this;
  });

  serverEmit(event: string, ...args: any[]): void {
    [...(this.handlers.get(event) ?? [])].forEach((h) => h(...args));
  }

  /** Everything sent to the server, as `[event, firstArgument]` pairs. */
  sent(): Array<[string, any]> {
    return this.emit.mock.calls.map(([event, payload]) => [event, payload]);
  }

  listenerCount(event: string): number {
    return this.handlers.get(event)?.size ?? 0;
  }

  /** Pass this where the code expects a socket.io-client `Socket`. */
  asSocket(): Socket {
    return this as unknown as Socket;
  }
}
