import type { Response } from "express";
import { z } from "zod";
import { HttpError, playback } from "./db";

interface Stream {
  id: string;
  label: string;
  session: string;
  response: Response;
}
interface Room {
  streams: Map<string, Stream>;
  active: string;
  playback: z.infer<typeof playback> | null;
}
// One live room per account, hosted by one API process. Persistent data lives in SQL.
const rooms = new Map<string, Room>();
function push(client: Stream, event: string, body: unknown) {
  client.response.write(
    "event: " + event + "\ndata: " + JSON.stringify(body) + "\n\n",
  );
}
export function broadcast(user: string, event: string, body: unknown) {
  rooms.get(user)?.streams.forEach((s) => push(s, event, body));
}
function publish(user: string, room: Room) {
  broadcast(user, "live", {
    devices: Array.from(room.streams.values(), (s) => ({
      id: s.id,
      label: s.label,
    })),
    active: room.active,
    playback: room.playback,
  });
}
export function revoke(user: string, session?: string) {
  rooms.get(user)?.streams.forEach((client) => {
    if (!session || session === client.session) {
      push(client, "revoked", {});
      client.response.end();
    }
  });
}
const device = z.string().regex(/^[a-z0-9-]{12,64}$/i);
const subscribe = z.object({ device, label: z.string().trim().min(1).max(45) });
export function connect(
  user: string,
  session: string,
  expires: number,
  input: unknown,
  response: Response,
) {
  const { device: id, label } = subscribe.parse(input);
  const room: Room = rooms.get(user) ?? {
    streams: new Map(),
    active: "",
    playback: null,
  };
  const previous = room.streams.get(id);
  if (previous && previous.session !== session)
    throw new HttpError(409, "Device name in use.");
  if (!previous && room.streams.size >= 16)
    throw new HttpError(429, "Close an unused Avren session.");
  rooms.set(user, room);
  response.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "private, no-store, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  response.write("retry: 1600\n\n");
  const client = { id, label, session, response };
  room.streams.set(id, client);
  previous?.response.end();
  publish(user, room);
  const ping = setInterval(() => response.write(": connected\n\n"), 12000);
  const expiration = setTimeout(
    () => revoke(user, session),
    Math.max(1, expires - Date.now()),
  );
  response.on("close", () => {
    clearInterval(ping);
    clearTimeout(expiration);
    if (room.streams.get(id) !== client) return;
    room.streams.delete(id);
    if (!room.streams.size) rooms.delete(user);
    else {
      if (room.active === id) {
        room.active = "";
        room.playback = null;
      }
      publish(user, room);
    }
  });
}
const operation = z.discriminatedUnion("type", [
  z.object({ type: z.literal("release"), device }),
  z.object({
    type: z.literal("progress"),
    device,
    state: playback.omit({ queue: true, order: true }),
  }),
  z.object({ type: z.literal("report"), device, state: playback }),
  z.object({ type: z.literal("control"), device, change: playback.partial() }),
  z.object({
    type: z.literal("transfer"),
    device,
    target: device,
    state: playback,
  }),
]);
export function control(user: string, session: string, body: unknown) {
  const input = operation.parse(body);
  const room = rooms.get(user);
  if (!room || room.streams.get(input.device)?.session !== session)
    throw new HttpError(409, "Reconnect this device to control playback.");
  if (input.type === "release") {
    if (input.device !== room.active) return;
    room.active = "";
    room.playback = null;
  } else if (input.type === "progress") {
    if (room.active !== input.device || !room.playback) return;
    room.playback = { ...room.playback, ...input.state };
    for (const stream of room.streams.values()) {
      if (stream.id !== room.active) push(stream, "progress", input.state);
    }
    return;
  } else if (input.type === "report") {
    if (room.active && room.active !== input.device) return;
    room.active = input.device;
    room.playback = input.state;
  } else if (input.type === "transfer") {
    const target = room.streams.get(input.target);
    if (!target) throw new HttpError(409, "That device is offline.");
    room.active = target.id;
    room.playback = room.playback ?? input.state;
    publish(user, room);
    push(target, "command", room.playback);
    return;
  } else {
    const active = room.streams.get(room.active);
    if (!active) throw new HttpError(409, "No player is online.");
    push(active, "command", input.change);
    return;
  }
  publish(user, room);
}
