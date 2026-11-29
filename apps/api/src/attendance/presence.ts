type Presence = { actorId: string; displayName: string; role: string; subjectId: string; month: string; tenantId: string; editing: boolean; lastSeen: number };
const participants = new Map<string, Map<string, Presence>>();

function key(tenantId: string, subjectId: string, month: string) { return `${tenantId}:${subjectId}:${month}`; }

export function touchPresence(input: Omit<Presence, "lastSeen">) {
  const roomKey = key(input.tenantId, input.subjectId, input.month);
  const room = participants.get(roomKey) ?? new Map<string, Presence>();
  room.set(input.actorId, { ...input, lastSeen: Date.now() });
  participants.set(roomKey, room);
  return roomKey;
}

export function leavePresence(roomKey: string, actorId: string) { participants.get(roomKey)?.delete(actorId); }

export function readPresence(roomKey: string) {
  const room = participants.get(roomKey); const cutoff = Date.now() - 45_000;
  if (!room) return [];
  for (const [actorId, item] of room) if (item.lastSeen < cutoff) room.delete(actorId);
  return [...room.values()].map((item) => ({ displayName: item.displayName, role: item.role, isSubject: item.actorId === item.subjectId, editing: item.editing }));
}

type RemotePresenceEnv = { PRESENCE?: DurableObjectNamespace };
type PresenceInput = Omit<Presence, "lastSeen">;
const publicParticipants = (room: Map<string, Presence>) => [...room.values()].map((item) => ({ displayName: item.displayName, role: item.role, isSubject: item.actorId === item.subjectId, editing: item.editing }));

export class AttendancePresenceDurableObject {
  private readonly room = new Map<string, Presence>();
  constructor(_state: DurableObjectState) {}
  async fetch(request: Request) {
    const url = new URL(request.url);
    const cutoff = Date.now() - 45_000;
    for (const [actorId, item] of this.room) if (item.lastSeen < cutoff) this.room.delete(actorId);
    if (request.method === "POST") {
      const input = await request.json() as PresenceInput;
      this.room.set(input.actorId, { ...input, lastSeen: Date.now() });
      return Response.json({ participants: publicParticipants(this.room) });
    }
    if (request.method === "DELETE") { const actorId = url.searchParams.get("actorId"); if (actorId) this.room.delete(actorId); return new Response(null, { status: 204 }); }
    return Response.json({ participants: publicParticipants(this.room) });
  }
}

function presenceStub(env: RemotePresenceEnv, roomKey: string) { return env.PRESENCE?.get(env.PRESENCE.idFromName(roomKey)); }
export async function touchPresenceRemote(env: RemotePresenceEnv, input: PresenceInput) {
  const roomKey = key(input.tenantId, input.subjectId, input.month);
  const stub = presenceStub(env, roomKey);
  if (!stub) { touchPresence(input); return readPresence(roomKey); }
  const response = await stub.fetch("https://presence/room", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
  return (await response.json() as { participants: Array<{ displayName: string; role: string; isSubject: boolean; editing: boolean }> }).participants;
}
export async function readPresenceRemote(env: RemotePresenceEnv, input: Pick<PresenceInput, "tenantId" | "subjectId" | "month">) {
  const roomKey = key(input.tenantId, input.subjectId, input.month); const stub = presenceStub(env, roomKey);
  if (!stub) return readPresence(roomKey);
  const response = await stub.fetch("https://presence/room"); return (await response.json() as { participants: Array<{ displayName: string; role: string; isSubject: boolean; editing: boolean }> }).participants;
}
export async function leavePresenceRemote(env: RemotePresenceEnv, input: Pick<PresenceInput, "tenantId" | "subjectId" | "month"> & { actorId: string }) {
  const roomKey = key(input.tenantId, input.subjectId, input.month); const stub = presenceStub(env, roomKey);
  if (!stub) { leavePresence(roomKey, input.actorId); return; }
  await stub.fetch(`https://presence/room?actorId=${encodeURIComponent(input.actorId)}`, { method: "DELETE" });
}
