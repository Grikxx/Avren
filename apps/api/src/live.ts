import type { Response } from "express";
import { z } from "zod";
import { HttpError, playback } from "./db";

interface Stream {
  id: string;
  label: string;
  session: string;
  patch: boolean;
  edits: boolean;
  response: Response;
}
interface Room {
  streams: Map<string, Stream>;
  active: string;
  sampledAt: number;
  playback: z.infer<typeof playback> | null;
  seekTarget?: { track: string; position: number; until: number };
  volumeTarget?: { value: number; until: number };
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
export async function broadcastLibraryChange(
  user: string,
  patch: Record<string, unknown>,
  loadFull: () => Promise<unknown>,
) {
  const room = rooms.get(user);
  if (!room?.streams.size) return;
  let full: unknown;
  let loaded = false;
  for (const s of room.streams.values()) {
    if (s.patch) {
      push(s, "library-patch", patch);
    } else {
      if (!loaded) {
        full = await loadFull();
        loaded = true;
      }
      push(s, "library", full);
    }
  }
}
// Newer clients can merge one changed playlist without receiving the entire
// collection over both HTTP and SSE. Older builds still receive their snapshot.
export async function broadcastEdit(
  user: string, sender: string | undefined, event: "playlist-edit" | "listen-edit",
  edit: unknown, loadFull: () => Promise<unknown>,
) {
  const room = rooms.get(user);
  if (!room) return;
  let full: unknown;
  for (const stream of room.streams.values()) {
    if (stream.id === sender) continue;
    if (stream.edits) push(stream, event, edit);
    else push(stream, "library", full ??= await loadFull());
  }
}
function publish(user: string, room: Room) {
  const devices = Array.from(room.streams.values(), ({ id, label }) => ({ id, label }));
  const state = projected(room);
  for (const stream of room.streams.values()) {
    // The owner already has the queue. Only mirrors need a full snapshot.
    const playback = stream.edits && stream.id === room.active ? null : state;
    push(stream, "live", { devices, active: room.active, playback });
  }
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
const subscribe = z.object({
  device,
  label: z.string().trim().min(1).max(45),
  patch: z.enum(["1", "0", "2"]).optional(),
});
export function connect(
  user: string,
  session: string,
  expires: number,
  input: unknown,
  response: Response,
) {
  const { device: id, label, patch } = subscribe.parse(input);
  const room: Room = rooms.get(user) ?? {
    streams: new Map(),
    active: "",
    sampledAt: 0,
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
  const client = { id, label, session, patch: patch === "1" || patch === "2", edits: patch === "2", response };
  room.streams.set(id, client);
  previous?.response.end();
  statusFor(user);
  publish(user, room);
  // 35s heartbeat stays well under Cloudflare/Render 100s idle timeout while cutting SSE frames ~66%.
  const ping = setInterval(() => response.write(": connected\n\n"), 35000);
  const expiration = setTimeout(
    () => revoke(user, session),
    Math.max(1, expires - Date.now()),
  );
  response.on("close", () => {
    clearInterval(ping);
    clearTimeout(expiration);
    if (room.streams.get(id) !== client) return;
    room.streams.delete(id);
    disconnected(user, id);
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
const step = z.object({ step: z.union([z.literal(-1), z.literal(1)]) });
const operation = z.discriminatedUnion("type", [
  z.object({ type: z.literal("release"), device }),
  z.object({
    type: z.literal("progress"),
    device,
    state: playback.omit({ queue: true, order: true }),
  }),
  z.object({ type: z.literal("report"), device, state: playback }),
  z.object({
    type: z.literal("control"),
    device,
    change: step.or(playback.omit({ trail: true }).partial()),
  }),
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
    disconnected(user, input.device);
    room.active = "";
    room.playback = null;
    room.seekTarget = undefined;
    room.volumeTarget = undefined;
  } else if (input.type === "progress") {
    if (room.active !== input.device || !room.playback) return;
    const seek = room.seekTarget;
    if (seek && seek.track === input.state.track.id && Date.now() < seek.until) {
      if (Math.abs(input.state.position - seek.position) > 1.5) return;
      room.seekTarget = undefined;
    } else if (seek) {
      room.seekTarget = undefined;
    }
    let state = input.state;
    const vol = room.volumeTarget;
    if (vol && Date.now() < vol.until) {
      if (state.volume === vol.value) room.volumeTarget = undefined;
      else state = { ...state, volume: vol.value };
    } else if (vol) {
      room.volumeTarget = undefined;
    }
    room.playback = { ...room.playback, ...state };
    room.sampledAt = Date.now();
    relay(user, state);
    for (const stream of room.streams.values()) {
      if (stream.id !== room.active) push(stream, "progress", state);
    }
    return;
  } else if (input.type === "report") {
    if (room.active && room.active !== input.device) return;
    const vol = room.volumeTarget;
    let state = input.state;
    if (vol && Date.now() < vol.until) {
      if (state.volume === vol.value) room.volumeTarget = undefined;
      else state = { ...state, volume: vol.value };
    } else if (vol) {
      room.volumeTarget = undefined;
    }
    const seek = room.seekTarget;
    if (seek && seek.track === state.track.id && Date.now() < seek.until) {
      if (Math.abs(state.position - seek.position) > 1.5) {
        // Keep the requested seek position while the active player finishes seeking.
        room.playback = { ...state, position: seek.position };
        room.active = input.device;
        room.sampledAt = Date.now();
        relay(user, room.playback);
        publish(user, room);
        return;
      }
      room.seekTarget = undefined;
    } else if (seek) {
      room.seekTarget = undefined;
    }
    room.active = input.device;
    room.playback = state;
    room.sampledAt = Date.now();
    relay(user, state);
  } else if (input.type === "transfer") {
    if (participating.has(user))
      throw new HttpError(409, "Leave the Jam before moving playback.");
    const target = room.streams.get(input.target);
    if (!target) throw new HttpError(409, "That device is offline.");
    // A solo player suppresses periodic reports. Its handoff carries a newer
    // position than the server clock. A remote control still uses the host clock.
    room.playback = room.active === input.device ? input.state : projected(room) ?? input.state;
    room.active = target.id;
    room.sampledAt = Date.now();
    room.seekTarget = undefined;
    room.volumeTarget = undefined;
    publish(user, room);
    push(target, "command", room.playback);
    return;
  } else {
    const active = room.streams.get(room.active);
    if (!active) throw new HttpError(409, "No player is online.");
    if ("volume" in input.change && typeof input.change.volume === "number" && room.playback) {
      room.volumeTarget = { value: input.change.volume, until: Date.now() + 1200 };
      room.playback = { ...room.playback, volume: input.change.volume };
      for (const stream of room.streams.values()) {
        if (stream.id !== room.active) push(stream, "progress", { volume: input.change.volume });
      }
    }
    if ("position" in input.change && typeof input.change.position === "number" && room.playback) {
      const trackId = "track" in input.change && input.change.track ? input.change.track.id : room.playback.track.id;
      room.seekTarget = { track: trackId, position: input.change.position, until: Date.now() + 2500 };
      if (!("track" in input.change && input.change.track) || input.change.track.id === room.playback.track.id) {
        room.playback = { ...room.playback, position: input.change.position };
        room.sampledAt = Date.now();
        for (const stream of room.streams.values()) {
          if (stream.id !== room.active) push(stream, "progress", { position: input.change.position });
        }
        relay(user, { position: input.change.position });
      }
    }
    push(active, "command", input.change);
    return;
  }
  publish(user, room);
}

type Playback = z.infer<typeof playback>;
function projected(room: Room) {
  const state = room.playback;
  if (!state?.playing || state.buffering) return state;
  const elapsed = Math.min(8, (Date.now() - room.sampledAt) / 1000);
  return {
    ...state,
    position: Math.min(
      state.track.duration || 864000,
      state.position + elapsed * state.speed,
    ),
  };
}

// Only the host clock drives transitions. Each guest listens on a single
// authenticated device. The other devices remain ordinary remote controls.
type Listener = { id: string; name: string };
type Participant = Listener & { device: string };
type Jam = {
  host: Participant;
  guests: Map<string, Participant>;
  invited: Map<string, Listener>;
};
const participating = new Map<string, Jam>();
const invitations = new Map<string, Set<Jam>>();

function statusFor(user: string) {
  const session = participating.get(user);
  const host = session?.host.id === user;
  const guests = session
    ? Array.from(session.guests.values(), (g) => g.name)
    : [];
  broadcast(user, "jam", {
    invitations: Array.from(invitations.get(user) ?? [], (j) => j.host.name),
    session: session
      ? {
          host: session.host.name,
          device: host ? session.host.device : session.guests.get(user)?.device,
          guests,
          invited: host
            ? Array.from(session.invited.values(), (l) => l.name)
            : [],
        }
      : null,
  });
}
function announce(session: Jam) {
  statusFor(session.host.id);
  for (const id of session.guests.keys()) statusFor(id);
}
function beat(guest: Participant, state: Partial<Playback>) {
  const stream = rooms.get(guest.id)?.streams.get(guest.device);
  if (!stream) return;
  const shared = { ...state };
  delete shared.volume;
  delete shared.sleep;
  delete shared.counted;
  delete shared.suggestions;
  delete shared.trail;
  delete shared.origin;
  push(stream, "beat", shared);
}
function relay(user: string, state: Partial<Playback>) {
  const session = participating.get(user);
  if (session?.host.id === user)
    for (const guest of session.guests.values()) beat(guest, state);
}
function uninvite(session: Jam, id: string) {
  session.invited.delete(id);
  const pending = invitations.get(id);
  pending?.delete(session);
  if (!pending?.size) invitations.delete(id);
  statusFor(id);
}
function leave(session: Jam, user: string) {
  participating.delete(user);
  if (session.host.id === user) {
    for (const id of session.invited.keys()) uninvite(session, id);
    for (const id of session.guests.keys()) {
      participating.delete(id);
      statusFor(id);
    }
  } else {
    session.guests.delete(user);
    announce(session);
  }
  statusFor(user);
}
function disconnected(user: string, id: string) {
  const session = participating.get(user);
  if (
    session &&
    ((session.host.device === id && session.host.id === user) ||
      session.guests.get(user)?.device === id)
  )
    leave(session, user);
}
export function separate(a: string, b: string) {
  for (const [host, other] of [
    [a, b],
    [b, a],
  ]) {
    const session = participating.get(host);
    if (session?.host.id !== host) continue;
    if (session.invited.has(other)) {
      uninvite(session, other);
      announce(session);
    }
    if (session.guests.has(other)) leave(session, other);
  }
}
const jamInput = z.object({
  device,
  type: z.enum(["start", "invite", "join", "leave", "decline", "control"]),
  change: step.or(playback
    .omit({
      trail: true,
      origin: true,
      volume: true,
      sleep: true,
      buffering: true,
      counted: true,
      suggestions: true,
    })
    .partial())
    .optional(),
});
export function jam(
  me: Listener & { token: string },
  body: unknown,
  peer?: Listener,
) {
  const { device: id, type, change } = jamInput.parse(body);
  const room = rooms.get(me.id);
  const current = participating.get(me.id);
  // The authenticated leave request can race the stream's close handler,
  // which also removes membership. Either order must end in the same state.
  if (type === "leave" && !current) {
    statusFor(me.id);
    return;
  }
  if (!room || room.streams.get(id)?.session !== me.token)
    throw new HttpError(409, "Reconnect to Avren to use Jam.");
  const person = { id: me.id, name: me.name, device: id };
  if (type === "start") {
    if (current || room.active !== id || !room.playback)
      throw new HttpError(409, "Play an online song on this device first.");
    participating.set(me.id, {
      host: person,
      guests: new Map(),
      invited: new Map(),
    });
    statusFor(me.id);
    return;
  }
  if (type === "join" || type === "decline") {
    const session = peer && participating.get(peer.id);
    if (!session || session.host.id !== peer?.id || !session.invited.has(me.id))
      throw new HttpError(403, "That Jam invitation is no longer available.");
    if (type === "decline") {
      uninvite(session, me.id);
      announce(session);
      return;
    }
    if (current || (room.active && room.active !== id))
      throw new HttpError(409, "Leave your Jam or move playback here first.");
    const hostRoom = rooms.get(session.host.id);
    const state = hostRoom && projected(hostRoom);
    if (!state) throw new HttpError(409, "The host is offline.");
    uninvite(session, me.id);
    session.guests.set(me.id, person);
    participating.set(me.id, session);
    announce(session);
    beat(person, state);
    return;
  }
  if (!current) throw new HttpError(409, "Start or join a Jam first.");
  if (type === "leave") return leave(current, me.id);
  if (type === "invite" && peer && current.host.id === me.id) {
    if (current.guests.has(peer.id) || current.invited.has(peer.id))
      throw new HttpError(409, "Already invited.");
    if (current.guests.size + current.invited.size >= 15)
      throw new HttpError(409, "This Jam is full.");
    current.invited.set(peer.id, peer);
    const pending = invitations.get(peer.id) ?? new Set();
    invitations.set(peer.id, pending.add(current));
    statusFor(peer.id);
    statusFor(me.id);
    return;
  }
  if (
    type === "control" &&
    change &&
    current.guests.get(me.id)?.device === id
  ) {
    if ("station" in change && change.station)
      throw new HttpError(403, "Only the host can start a station.");
    const hostRoom = rooms.get(current.host.id);
    const host = hostRoom?.streams.get(current.host.device);
    if (!host || !hostRoom) throw new HttpError(409, "The host is offline.");
    if ("position" in change && typeof change.position === "number" && hostRoom.playback) {
      const trackId = "track" in change && change.track ? change.track.id : hostRoom.playback.track.id;
      hostRoom.seekTarget = { track: trackId, position: change.position, until: Date.now() + 2500 };
      if (!("track" in change && change.track) || change.track.id === hostRoom.playback.track.id) {
        hostRoom.playback = { ...hostRoom.playback, position: change.position };
        hostRoom.sampledAt = Date.now();
        for (const stream of hostRoom.streams.values()) {
          if (stream.id !== hostRoom.active) push(stream, "progress", { position: change.position });
        }
        relay(current.host.id, { position: change.position });
      }
    }
    push(
      host,
      "command",
      "track" in change && change.track
        ? { ...change, counted: false, suggestions: false, origin: null }
        : change,
    );
    return;
  }
  throw new HttpError(403, "This Jam action isn’t available.");
}
