// End-to-end check of the running stack (docker compose up): API + Synapse + match gate.
// Signs up three people, matches two of them, logs both into Matrix, and checks that
// only the matched pair can open an encrypted room together.
//   node scripts/smoke.mjs [apiUrl] [matrixUrl]

const API = process.argv[2] ?? "http://localhost:8080";
const MX = process.argv[3] ?? "http://localhost:8008";

let failures = 0;
function check(label, ok, extra = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${extra ? "  " + extra : ""}`);
  if (!ok) failures++;
}

// Synapse rate-limits room creation and messages; this script sends many in a few seconds, so it
// honours retry_after_ms instead of loosening the server's limits (a 429 would hide the real answer).
async function json(method, url, { token, body } = {}) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      method,
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    const parsed = { status: res.status, body: text ? JSON.parse(text) : null };
    if (res.status !== 429 || attempt >= 8) return parsed;
    await new Promise((r) => setTimeout(r, (parsed.body?.retry_after_ms ?? 2000) + 250));
  }
}

async function waitFor(url, label) {
  for (let i = 0; i < 90; i++) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`${label} did not come up at ${url}`);
}

const suffix = String(Date.now()).slice(-5);
async function signUp(name, profile) {
  const email = `${name}${suffix}@smoke.test`;
  const code = await json("POST", `${API}/v1/auth/email/request`, { body: { email } });
  const ver = await json("POST", `${API}/v1/auth/email/verify`, { body: { email, code: code.body.devCode } });
  const token = ver.body.token;
  await json("PUT", `${API}/v1/me/profile`, {
    token,
    body: { atoll: "Kaafu", island: "Malé", maritalStatus: "never_married", ...profile },
  });
  const creds = await json("POST", `${API}/v1/me/matrix-credentials`, { token, body: {} });
  const login = await matrixLogin(creds.body.username, creds.body.password);
  // What the apps do next: replace the API-issued password with one only the phone knows.
  const devicePassword = "device-only-" + crypto.randomUUID();
  const rotated = await json("POST", `${MX}/_matrix/client/v3/account/password`, {
    token: login.body?.access_token,
    body: {
      new_password: devicePassword,
      logout_devices: false,
      auth: { type: "m.login.password", identifier: { type: "m.id.user", user: creds.body.userId }, password: creds.body.password },
    },
  });
  const claimed = await json("POST", `${API}/v1/me/matrix-claimed`, { token, body: {} });
  return {
    token,
    id: ver.body.userId,
    mxid: creds.body.userId,
    username: creds.body.username,
    apiPassword: creds.body.password,
    devicePassword,
    mxToken: login.body?.access_token,
    loginStatus: login.status,
    rotateStatus: rotated.status,
    claimed: claimed.body?.claimed === true,
    email,
  };
}

// Synapse rate-limits logins per IP; this script logs in many times in a few seconds,
// so honour its retry_after_ms instead of loosening the server's limits.
async function matrixLogin(user, password) {
  for (let attempt = 0; ; attempt++) {
    const res = await json("POST", `${MX}/_matrix/client/v3/login`, {
      body: { type: "m.login.password", identifier: { type: "m.id.user", user }, password },
    });
    if (res.status !== 429 || attempt >= 5) return res;
    await new Promise((r) => setTimeout(r, (res.body?.retry_after_ms ?? 2000) + 250));
  }
}

function createRoom(user, invitee, extra = {}) {
  return json("POST", `${MX}/_matrix/client/v3/createRoom`, {
    token: user.mxToken,
    body: { preset: "trusted_private_chat", is_direct: true, invite: [invitee.mxid], ...extra },
  });
}

let txn = 0;
function send(user, roomId, type, content) {
  return json("PUT", `${MX}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/send/${type}/smoke${++txn}`, { token: user.mxToken, body: content });
}

await waitFor(`${API}/health`, "API");
await waitFor(`${MX}/health`, "Synapse");

const aisha = await signUp("aisha", { displayName: "Aisha", gender: "female", birthDate: "1998-03-10" });
const ahmed = await signUp("ahmed", { displayName: "Ahmed", gender: "male", birthDate: "1995-07-01" });
const hassan = await signUp("hassan", { displayName: "Hassan", gender: "male", birthDate: "1993-01-20" });
check("users can log in to Matrix with API-issued credentials", [aisha, ahmed, hassan].every((u) => u.loginStatus === 200));
check("apps can replace the password and claim the account", [aisha, ahmed, hassan].every((u) => u.rotateStatus === 200 && u.claimed));

// The API's one-time password is dead, and the API won't issue another for a claimed account.
const oldLogin = await matrixLogin(aisha.username, aisha.apiPassword);
check("API-issued password no longer logs in", oldLogin.status === 403, `status ${oldLogin.status}`);
const deviceLogin = await matrixLogin(aisha.username, aisha.devicePassword);
check("only the phone's own password logs in", deviceLogin.status === 200, `status ${deviceLogin.status}`);
const reissue = await json("POST", `${API}/v1/me/matrix-credentials`, { token: aisha.token, body: {} });
check("API refuses to issue credentials for a claimed account", reissue.status === 409, `status ${reissue.status}`);

await json("POST", `${API}/v1/interests/${aisha.id}`, { token: ahmed.token });
const acc = await json("POST", `${API}/v1/interests/${ahmed.id}/accept`, { token: aisha.token });
check("interest + accept creates a match", acc.body?.status === "matched");

const stranger = await createRoom(hassan, aisha);
check("unmatched user cannot invite", stranger.status === 403, `status ${stranger.status}`);
const hassanRooms = await json("GET", `${MX}/_matrix/client/v3/joined_rooms`, { token: hassan.mxToken });
check("a refused room isn't left behind", hassanRooms.body?.joined_rooms?.length === 0, JSON.stringify(hassanRooms.body));
const unequal = await createRoom(ahmed, aisha, { preset: "private_chat" });
check("rooms where the invitee has less power are refused", unequal.status === 403, `status ${unequal.status}`);
const override = await createRoom(ahmed, aisha, { power_level_content_override: { events_default: 100 } });
check("power level overrides are refused", override.status === 403, `status ${override.status}`);
for (const [label, extra] of [
  ["a chosen room version", { room_version: "12" }],
  ["custom creation content", { creation_content: { additional_creators: [hassan.mxid] } }],
  ["a room name (stored in the clear)", { name: "plain" }],
  ["other room settings", { initial_state: [{ type: "m.room.topic", state_key: "", content: { topic: "plain" } }] }],
]) {
  const r = await createRoom(ahmed, aisha, extra);
  check(`rooms with ${label} are refused`, r.status === 403, `status ${r.status}`);
}

// Exactly what the apps send (the SDK adds the encryption setting itself).
const MEGOLM_STATE = { type: "m.room.encryption", state_key: "", content: { algorithm: "m.megolm.v1.aes-sha2" } };
const room = await createRoom(ahmed, aisha, { initial_state: [MEGOLM_STATE] });
check("matched user can open a room", room.status === 200, `status ${room.status} ${JSON.stringify(room.body)}`);
// A second room opened before the chat is recorded (both phones opening chat at once does this):
// it must not outlive a block either.
const extra = await createRoom(ahmed, aisha);
const extraId = extra.body?.room_id;
if (extraId) await json("POST", `${MX}/_matrix/client/v3/join/${encodeURIComponent(extraId)}`, { token: aisha.mxToken, body: {} });
// The other person can turn down an invite.
const declined = await createRoom(ahmed, aisha);
const decline = declined.body?.room_id
  ? await json("POST", `${MX}/_matrix/client/v3/rooms/${encodeURIComponent(declined.body.room_id)}/leave`, { token: aisha.mxToken, body: {} })
  : { status: 0 };
check("an invite can be declined", decline.status === 200, `status ${decline.status} ${JSON.stringify(declined.body)}`);

if (room.status === 200) {
  const roomId = room.body.room_id;
  const state = await json("GET", `${MX}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/state/m.room.encryption/`, {
    token: ahmed.mxToken,
  });
  check("room is end-to-end encrypted by default", state.body?.algorithm === "m.megolm.v1.aes-sha2", JSON.stringify(state.body));
  // Like the apps: record the room straight after creating it, while the match is only invited.
  const rec = await json("PUT", `${API}/v1/matches/${acc.body.matchId}/room`, { token: ahmed.token, body: { roomId } });
  check("room recorded on the match", rec.body?.roomId === roomId, JSON.stringify(rec.body));
  const join = await json("POST", `${MX}/_matrix/client/v3/join/${encodeURIComponent(roomId)}`, { token: aisha.mxToken, body: {} });
  check("invitee can join", join.status === 200);
  const plain = await send(ahmed, roomId, "m.room.message", { msgtype: "m.text", body: "not encrypted" });
  check("plaintext messages are refused", plain.status === 403, `status ${plain.status}`);
  // The content is opaque to the server: any ciphertext-shaped body goes through.
  const sealed = await send(ahmed, roomId, "m.room.encrypted", { algorithm: "m.megolm.v1.aes-sha2", ciphertext: "smoke", sender_key: "smoke", session_id: "smoke", device_id: "SMOKE" });
  check("encrypted messages go through", sealed.status === 200, `status ${sealed.status} ${JSON.stringify(sealed.body)}`);

  // Taking a message back: only whoever wrote it, only a message, and with nothing readable along with it.
  const redact = (user, eventId, body = {}) =>
    json("PUT", `${MX}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/redact/${encodeURIComponent(eventId)}/smoke${++txn}`, { token: user.mxToken, body });
  const events = await json("GET", `${MX}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/state`, { token: ahmed.mxToken });
  const setting = events.body.find((e) => e.type === "m.room.encryption").event_id;
  check("the other person can't remove it", (await redact(aisha, sealed.body.event_id)).status === 403);
  check("no readable reason when removing", (await redact(ahmed, sealed.body.event_id, { reason: "readable" })).status === 403);
  check("room settings can't be removed", (await redact(ahmed, setting)).status === 403);
  check("the writer can remove it", (await redact(ahmed, sealed.body.event_id)).status === 200);
  const another = await createRoom(ahmed, aisha);
  check("no new room once the match has its chat", another.status === 403, `status ${another.status}`);
  const r = encodeURIComponent(roomId);
  const topic = await json("PUT", `${MX}/_matrix/client/v3/rooms/${r}/state/m.room.topic/`, { token: ahmed.mxToken, body: { topic: "plain" } });
  check("no room settings stored in the clear", topic.status === 403, `status ${topic.status}`);
  const custom = await json("PUT", `${MX}/_matrix/client/v3/rooms/${r}/state/org.example.note/x`, { token: ahmed.mxToken, body: { note: "plain" } });
  check("no custom room state", custom.status === 403, `status ${custom.status}`);
  const history = await json("PUT", `${MX}/_matrix/client/v3/rooms/${r}/state/m.room.history_visibility/`, { token: ahmed.mxToken, body: { history_visibility: "joined" } });
  check("room settings can't be changed later", history.status === 403, `status ${history.status}`);
  const ban = await json("POST", `${MX}/_matrix/client/v3/rooms/${r}/ban`, { token: ahmed.mxToken, body: { user_id: hassan.mxid } });
  check("no bans (they'd add other people to the room)", ban.status === 403, `status ${ban.status}`);
  // A name change would be a new join event in each room, and the homeserver module refuses joins
  // without an invite: chat names stay the neutral one the API set (the apps show names from the API).
  await json("PUT", `${MX}/_matrix/client/v3/profile/${encodeURIComponent(aisha.mxid)}/displayname`, { token: aisha.mxToken, body: { displayname: "Aisha R" } });
  await new Promise((res) => setTimeout(res, 3000));
  const member = await json("GET", `${MX}/_matrix/client/v3/rooms/${r}/state/m.room.member/${encodeURIComponent(aisha.mxid)}`, { token: ahmed.mxToken });
  check("names in chat rooms stay neutral", member.body?.membership === "join" && member.body?.displayname !== "Aisha R", JSON.stringify(member.body));
}

await json("POST", `${API}/v1/blocks/${ahmed.id}`, { token: aisha.token });
const afterBlock = await createRoom(ahmed, aisha);
check("blocked user cannot invite again", afterBlock.status === 403, `status ${afterBlock.status}`);
// Synapse deletes rooms in the background: wait until neither of them can still post there.
async function stillIn(user, roomId) {
  const r = await json("GET", `${MX}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/joined_members`, { token: user.mxToken });
  return r.status === 200 && Object.keys(r.body?.joined ?? {}).includes(user.mxid);
}
for (const [label, id] of [["recorded room", room.body?.room_id], ["room opened before recording", extraId]]) {
  let gone = false;
  for (let i = 0; i < 40 && id && !gone; i++) {
    gone = !(await stillIn(ahmed, id)) && !(await stillIn(aisha, id));
    if (!gone) await new Promise((r) => setTimeout(r, 500));
  }
  check(`block ends the ${label}`, gone, id ? "" : "no room");
}

// Deleting an account ends the person's chats, for the other person too.
const mariyam = await signUp("mariyam", { displayName: "Mariyam", gender: "female", birthDate: "1997-05-05" });
const ibrahim = await signUp("ibrahim", { displayName: "Ibrahim", gender: "male", birthDate: "1994-09-09" });
await json("POST", `${API}/v1/interests/${mariyam.id}`, { token: ibrahim.token });
const mi = await json("POST", `${API}/v1/interests/${ibrahim.id}/accept`, { token: mariyam.token });
const miRoom = await createRoom(ibrahim, mariyam, { initial_state: [MEGOLM_STATE] });
const miId = miRoom.body?.room_id;
if (miId) {
  await json("PUT", `${API}/v1/matches/${mi.body.matchId}/room`, { token: ibrahim.token, body: { roomId: miId } });
  await json("POST", `${MX}/_matrix/client/v3/join/${encodeURIComponent(miId)}`, { token: mariyam.mxToken, body: {} });
}
const talking = Boolean(miId) && (await stillIn(ibrahim, miId)) && (await stillIn(mariyam, miId));
const deleted = await json("DELETE", `${API}/v1/me`, { token: mariyam.token });
let ended = false;
for (let i = 0; i < 40 && talking && !ended; i++) {
  ended = !(await stillIn(ibrahim, miId));
  if (!ended) await new Promise((r) => setTimeout(r, 500));
}
check("deleting an account ends its chats", deleted.status === 200 && ended, `status ${deleted.status} room ${miRoom.status} talking ${talking}`);

// New phone: a fresh sign-in may reset the chat account, which signs out the old device.
const again = await json("POST", `${API}/v1/auth/email/request`, { body: { email: hassan.email } });
const fresh = await json("POST", `${API}/v1/auth/email/verify`, { body: { email: hassan.email, code: again.body.devCode } });
const reset = await json("POST", `${API}/v1/me/matrix-credentials`, { token: fresh.body.token, body: { reset: true } });
check("fresh sign-in can reset the chat account", reset.status === 200, `status ${reset.status}`);
const oldDevice = await json("GET", `${MX}/_matrix/client/v3/account/whoami`, { token: hassan.mxToken });
check("reset signs out the old device", oldDevice.status === 401, `status ${oldDevice.status}`);
const newPhone = await matrixLogin(reset.body.username, reset.body.password);
check("new phone can log in after reset", newPhone.status === 200, `status ${newPhone.status}`);

console.log(failures === 0 ? "\nAll smoke checks passed." : `\n${failures} smoke check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
