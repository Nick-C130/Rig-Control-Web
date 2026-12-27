import type { Server, Socket } from 'socket.io';
import { createInitialContext, type ServerContext } from '../../server/context.ts';

export interface Emitted {
  event: string;
  args: any[];
}

/**
 * A real `ServerContext` (every default filled in by createInitialContext, so it
 * cannot drift from production) with a recording `io` and a no-op saveSettings.
 */
export function createTestContext(overrides: Partial<ServerContext> = {}) {
  const emitted: Emitted[] = [];
  const io = {
    emit: (event: string, ...args: any[]) => { emitted.push({ event, args }); },
    sockets: { sockets: new Map() },
    engine: { clientsCount: 0 },
  } as unknown as Server;
  const ctx = createInitialContext(io, '/nonexistent/base', '/nonexistent/data');
  Object.assign(ctx, { saveSettings: () => {} }, overrides);
  return { ctx, emitted };
}

/**
 * A server-side socket for testing `register*Handlers(socket, ctx)` functions:
 * `receive()` plays a client event, `sent` and `broadcasted` record replies.
 */
export function createServerSocket(id = 'socket-1') {
  const handlers = new Map<string, (...args: any[]) => unknown>();
  const sent: Emitted[] = [];
  const broadcasted: Emitted[] = [];
  const anyHandlers: ((event: string, ...args: any[]) => void)[] = [];
  const socket = {
    id,
    onAny: (handler: (event: string, ...args: any[]) => void) => { anyHandlers.push(handler); },
    data: {},
    on: (event: string, handler: (...args: any[]) => unknown) => { handlers.set(event, handler); },
    emit: (event: string, ...args: any[]) => { sent.push({ event, args }); },
    broadcast: { emit: (event: string, ...args: any[]) => { broadcasted.push({ event, args }); } },
  } as unknown as Socket;
  return {
    socket,
    sent,
    broadcasted,
    receive(event: string, ...args: any[]) {
      for (const any of anyHandlers) any(event, ...args);
      const handler = handlers.get(event);
      if (!handler) throw new Error(`No handler registered for "${event}"`);
      return handler(...args);
    },
  };
}
