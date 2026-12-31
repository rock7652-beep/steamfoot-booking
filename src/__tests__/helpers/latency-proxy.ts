import net from "node:net";

/** Loopback TCP proxy that delays each direction, so a disposable PostgreSQL answers with a production-like round trip. */
export async function startLatencyProxy(target: { host: string; port: number } | { path: string }, roundTripMs: () => number) {
  const sockets = new Set<net.Socket>();
  const relay = (from: net.Socket, to: net.Socket) => {
    let last = 0;
    from.on("data", chunk => {
      // Never reorder: a later chunk is due no earlier than the one before it.
      last = Math.max(last, performance.now() + roundTripMs() / 2);
      setTimeout(() => { if (!to.destroyed) to.write(chunk); }, Math.max(0, last - performance.now()));
    });
    from.on("close", () => to.destroy());
    from.on("error", () => to.destroy());
  };
  const server = net.createServer(client => {
    const upstream = net.connect(target);
    for (const socket of [client, upstream]) { socket.setNoDelay(true); sockets.add(socket); socket.on("close", () => sockets.delete(socket)); }
    relay(client, upstream); relay(upstream, client);
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  return {
    port: (server.address() as net.AddressInfo).port,
    close: async () => { for (const socket of sockets) socket.destroy(); await new Promise<void>(resolve => server.close(() => resolve())); },
  };
}
