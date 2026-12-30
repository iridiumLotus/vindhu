import net from "node:net";
import type { AddressInfo } from "node:net";
import { afterEach, expect, it, vi } from "vitest";
import { pgDb } from "../src/db.js";

/** Just enough of Postgres to connect and answer every query with one row, `n` = 1. */
function fakePostgres() {
  const sockets = new Set<net.Socket>();
  const message = (type: string, body: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeInt32BE(body.length + 4);
    return Buffer.concat([Buffer.from(type), length, body]);
  };
  const ready = message("Z", Buffer.from("I"));
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => {});
    socket.on("close", () => sockets.delete(socket));
    let started = false;
    socket.on("data", (data) => {
      if (!started) {
        started = true;
        return void socket.write(Buffer.concat([message("R", Buffer.alloc(4)), ready]));
      }
      if (data[0] === "X".charCodeAt(0)) return void socket.end();
      const column = Buffer.concat([Buffer.from([0, 1]), Buffer.from("n\0"), Buffer.alloc(6), Buffer.from([0, 0, 0, 23, 0, 4, 255, 255, 255, 255, 0, 0])]);
      const row = Buffer.concat([Buffer.from([0, 1, 0, 0, 0, 1]), Buffer.from("1")]);
      socket.write(Buffer.concat([message("1", Buffer.alloc(0)), message("2", Buffer.alloc(0)), message("T", column), message("D", row), message("C", Buffer.from("SELECT 1\0")), ready]));
    });
  });
  return {
    listen: () => new Promise<number>((r) => server.listen(0, "127.0.0.1", () => r((server.address() as AddressInfo).port))),
    open: () => sockets.size,
    /** What Postgres does with open connections when it is stopped. */
    stopConnections() {
      const body = Buffer.from("SFATAL\0C57P01\0Mterminating connection due to administrator command\0\0");
      for (const s of sockets) s.end(message("E", body));
    },
    close: () => new Promise((r) => server.close(r)),
  };
}

afterEach(() => vi.restoreAllMocks());

it("goes on when the database restarts while a connection is idle", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const postgres = fakePostgres();
  const db = pgDb(`postgres://u:p@127.0.0.1:${await postgres.listen()}/d`);
  expect(await db.query("SELECT 1 AS n")).toEqual([{ n: 1 }]);
  expect(postgres.open()).toBe(1);

  postgres.stopConnections();
  await vi.waitFor(() => expect(log).toHaveBeenCalledWith(expect.stringContaining("terminating connection")));

  expect(await db.query("SELECT 1 AS n")).toEqual([{ n: 1 }]);
  await db.close();
  await postgres.close();
});
