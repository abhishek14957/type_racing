require("dotenv").config();
const express = require("express");
const crypto = require("node:crypto");
const http = require("http");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");
const { Server } = require("socket.io");
const { z } = require("zod");
const { replayKeys, finishResult } = require("./scoring.service");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: process.env.CLIENT_URL || "http://localhost:5173", credentials: true } });

app.use(helmet());
app.use(cors({ origin: process.env.CLIENT_URL || "http://localhost:5173", credentials: true }));
app.use(express.json({ limit: "100kb" }));
app.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 150 }));

const PORT = process.env.PORT || 5000;
const JWT_SECRET = process.env.JWT_SECRET?.trim();
if (!JWT_SECRET) {
  throw new Error("JWT_SECRET is required. Add it to server/.env.");
}
if (process.env.NODE_ENV === "production" && JWT_SECRET.length < 32) {
  throw new Error("JWT_SECRET must be at least 32 characters in production.");
}
const users = new Map();
const rooms = new Map();
const races = new Map();
const texts = [
  { id: "text-1", body: "Speed is built one small step at a time. Stay calm, trust your rhythm, and let every keystroke find its place.", mode: "QUOTE", difficulty: "EASY" },
  { id: "text-2", body: "The quiet hum of a keyboard becomes a steady beat, and with patience each sentence turns into progress.", mode: "QUOTE", difficulty: "MEDIUM" },
  { id: "text-3", body: "const race = { start: true, players: 8 }; for (const player of players) { player.ready = true; }", mode: "CODE", difficulty: "MEDIUM" },
  { id: "text-4", body: "Aaj ka goal simple hai: focus rakho, speed ko control karo, aur har mistake ko calmly correct karo.", mode: "HINGLISH", difficulty: "MEDIUM" },
  { id: "text-5", body: "2026: 42 racers, 8 rooms, 17 seconds, and 99.5 percent accuracy!", mode: "NUMBERS", difficulty: "HARD" }
];

let mongoConnected = false;
if (process.env.MONGO_URI) {
  mongoose.connect(process.env.MONGO_URI)
    .then(() => { mongoConnected = true; console.log("MongoDB connected"); })
    .catch((err) => console.error(`MongoDB connection failed: ${err.message}`));
}
const userSchema = new mongoose.Schema({
  username: { type: String, unique: true, required: true },
  email: { type: String, unique: true, required: true },
  passwordHash: { type: String, required: true },
  role: { type: String, enum: ["RACER", "ADMIN"], default: "RACER" },
  isBanned: { type: Boolean, default: false }
}, { timestamps: true });
const MongoUser = mongoose.models.User || mongoose.model("User", userSchema);
const raceResultSchema = new mongoose.Schema({
  raceId: { type: String, unique: true, required: true },
  roomCode: { type: String, required: true },
  mode: { type: String, default: "QUOTE" },
  textId: String,
  startedAt: { type: Date, required: true },
  endedAt: { type: Date, required: true },
  participants: [{
    userId: String,
    username: String,
    guest: Boolean,
    place: Number,
    netWpm: Number,
    grossWpm: Number,
    acc: Number,
    timeMs: Number,
    dnf: Boolean,
    flagged: Boolean,
    reasons: [String]
  }]
}, { timestamps: true });
raceResultSchema.index({ "participants.flagged": 1, endedAt: -1 });
const RaceResult = mongoose.models.RaceResult || mongoose.model("RaceResult", raceResultSchema);

const success = (res, data, message) => res.json({ success: true, data, ...(message ? { message } : {}) });
const error = (res, status, code, message, details) => res.status(status).json({ success: false, error: { code, message, ...(details ? { details } : {}) } });
const tokenFor = (user) => jwt.sign({ sub: user.id, role: user.role, username: user.username }, JWT_SECRET, { expiresIn: "7d" });
const auth = (roles) => (req, res, next) => {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : null;
    if (!token) return error(res, 401, "UNAUTHENTICATED", "Authentication required");
    const payload = jwt.verify(token, JWT_SECRET);
    if (roles && !roles.includes(payload.role)) return error(res, 403, "FORBIDDEN", "Insufficient permissions");
    req.user = payload;
    next();
  } catch (err) {
    const code = err?.name === "TokenExpiredError" ? "TOKEN_EXPIRED" : "INVALID_TOKEN";
    error(res, 401, code, "Invalid or expired token");
  }
};

app.post("/api/v1/auth/register", async (req, res) => {
  const schema = z.object({ username: z.string().min(3).max(20), email: z.string().email(), password: z.string().min(8) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return error(res, 400, "VALIDATION_ERROR", "Invalid registration details", parsed.error.issues);
  const { username, email, password } = parsed.data;
  if ([...users.values()].some((u) => u.email === email || u.username === username)) return error(res, 409, "CONFLICT", "Username or email already exists");
  const user = { id: crypto.randomUUID(), username, email, passwordHash: await bcrypt.hash(password, 10), role: "RACER", isBanned: false };
  if (mongoConnected) {
    try {
      const existing = await MongoUser.findOne({ $or: [{ email }, { username }] }).lean();
      if (existing) return error(res, 409, "CONFLICT", "Username or email already exists");
      const stored = await MongoUser.create({ username, email, passwordHash: user.passwordHash, role: "RACER", isBanned: false });
      user.id = String(stored._id);
    } catch (err) {
      return error(res, 500, "SERVER_ERROR", "Could not persist account");
    }
  }
  users.set(user.id, user);
  success(res, { accessToken: tokenFor(user), user: { id: user.id, username, role: user.role } }, "Account created");
});
app.post("/api/v1/auth/login", async (req, res) => {
  const parsed = z.object({ email: z.string().email(), password: z.string().min(1) }).safeParse(req.body);
  if (!parsed.success) return error(res, 400, "VALIDATION_ERROR", "Invalid login details", parsed.error.issues);
  let user = [...users.values()].find((u) => u.email === parsed.data.email);
  if (!user && mongoConnected) {
    const stored = await MongoUser.findOne({ email: parsed.data.email }).lean();
    if (stored) user = { id: String(stored._id), username: stored.username, email: stored.email, passwordHash: stored.passwordHash, role: stored.role };
  }
  if (!user || !(await bcrypt.compare(parsed.data.password, user.passwordHash))) return error(res, 401, "UNAUTHENTICATED", "Invalid email or password");
  success(res, { accessToken: tokenFor(user), user: { id: user.id, username: user.username, role: user.role } });
});
app.post("/api/v1/auth/guest", (req, res) => {
  const parsed = z.object({ nickname: z.string().trim().min(2).max(20) }).safeParse(req.body);
  if (!parsed.success) return error(res, 400, "VALIDATION_ERROR", "Invalid nickname", parsed.error.issues);
  const guest = { id: `guest-${crypto.randomUUID()}`, username: parsed.data.nickname, role: "GUEST" };
  success(res, { accessToken: jwt.sign({ sub: guest.id, role: "GUEST", username: guest.username }, JWT_SECRET, { expiresIn: "2h" }), user: guest });
});
app.post("/api/v1/auth/logout", auth(["RACER", "ADMIN", "GUEST"]), (_req, res) => success(res, null, "Logged out"));
app.get("/api/v1/auth/me", auth(["RACER", "ADMIN", "GUEST"]), (req, res) => success(res, {
  id: req.user.sub,
  username: req.user.username,
  role: req.user.role
}));
app.get("/api/v1/health", (_req, res) => success(res, { status: "ok", mongo: mongoConnected ? "connected" : "not-configured", uptimeSeconds: Math.round(process.uptime()) }));
app.get("/api/v1/texts", (_req, res) => success(res, texts));
app.post("/api/v1/texts", auth(["RACER", "ADMIN"]), (req, res) => {
  const schema = z.object({ body: z.string().min(80).max(400), mode: z.enum(["QUOTE", "CODE", "HINGLISH", "NUMBERS"]) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return error(res, 400, "VALIDATION_ERROR", "Text must be 80–400 characters", parsed.error.issues);
  const text = { id: `text-${Date.now()}`, ...parsed.data, status: "PENDING", difficulty: "MEDIUM" };
  texts.push(text);
  success(res, text, "Text submitted for approval");
});
app.get("/api/v1/leaderboard", async (req, res) => {
  const period = String(req.query.period || "all-time").toLowerCase();
  const mode = req.query.mode ? String(req.query.mode).toUpperCase() : null;
  const days = period === "daily" ? 1 : period === "weekly" ? 7 : null;
  const since = days ? new Date(Date.now() - days * 24 * 60 * 60 * 1000) : new Date(0);
  let completedRaces;
  if (mongoConnected) {
    completedRaces = await RaceResult.find({
      endedAt: { $gte: since },
      ...(mode ? { mode } : {}),
      participants: { $elemMatch: { guest: { $ne: true }, flagged: false, dnf: false } }
    }).sort({ endedAt: -1 }).lean();
  } else {
    completedRaces = [...races.values()].filter((race) => new Date(race.endedAt) >= since && (!mode || race.mode === mode));
  }
  const bestByUser = new Map();
  completedRaces.forEach((race) => race.participants.forEach((participant) => {
    if (!participant.userId || participant.guest || participant.flagged || participant.dnf) return;
    const current = bestByUser.get(participant.userId);
    if (!current || participant.netWpm > current.netWpm) {
      bestByUser.set(participant.userId, {
        userId: participant.userId,
        username: participant.username,
        wpm: participant.netWpm,
        acc: participant.acc,
        mode: race.mode,
        endedAt: race.endedAt
      });
    }
  }));
  const items = [...bestByUser.values()].sort((a, b) => b.wpm - a.wpm).map((item, index) => ({ rank: index + 1, ...item }));
  success(res, { items, page: 1, limit: 20, total: items.length, totalPages: Math.ceil(items.length / 20) });
});
app.get("/api/v1/races/:id", async (req, res) => {
  const race = mongoConnected
    ? await RaceResult.findOne({ raceId: req.params.id }).lean()
    : races.get(req.params.id);
  success(res, race || { id: req.params.id, participants: [] });
});
app.get("/api/v1/races/:id/replay/:userId", auth(["RACER", "ADMIN"]), (req, res) => {
  const race = races.get(req.params.id);
  if (!race) return error(res, 404, "NOT_FOUND", "Race not found");
  success(res, { raceId: req.params.id, userId: req.params.userId, keys: race.replayKeys || [] });
});
app.get("/api/v1/users/:username/stats", (req, res) => success(res, {
  username: req.params.username, races: 37, avgWpm: 82, bestWpm: 112, avgAcc: 97.4,
  trend: [68,74,71,79,84,82,88,92,89,96,112,104]
}));
app.get("/api/v1/users/me/weak-keys", auth(["RACER", "ADMIN"]), (_req, res) => success(res, { A: 2, S: 8, D: 5, F: 3, J: 4, K: 7, L: 9 }));
app.post("/api/v1/rooms", auth(["RACER", "ADMIN"]), (req, res) => {
  const normalized = Math.random().toString(36).slice(2, 8).toUpperCase();
  rooms.set(normalized, { code: normalized, type: "PRIVATE", hostId: req.user.sub, status: "WAITING", players: [], race: null, countdownTimer: null });
  success(res, { code: normalized });
});
app.get("/api/v1/rooms/:code", auth(["RACER", "ADMIN", "GUEST"]), (req, res) => {
  const room = rooms.get(String(req.params.code).toUpperCase());
  if (!room) return error(res, 404, "NOT_FOUND", "Room not found");
  success(res, { code: room.code, type: room.type, status: room.status, maxPlayers: 8, racers: room.players.length });
});
app.get("/api/v1/admin/texts", auth(["ADMIN"]), (_req, res) => success(res, { items: texts, page: 1, limit: 20, total: texts.length, totalPages: 1 }));
app.patch("/api/v1/admin/texts/:id", auth(["ADMIN"]), (req, res) => {
  const text = texts.find((item) => item.id === req.params.id);
  if (!text) return error(res, 404, "NOT_FOUND", "Text not found");
  const parsed = z.object({ status: z.enum(["PENDING", "ACTIVE", "DISABLED"]) }).safeParse(req.body);
  if (!parsed.success) return error(res, 400, "VALIDATION_ERROR", "Invalid text status", parsed.error.issues);
  text.status = parsed.data.status;
  success(res, text);
});
app.get("/api/v1/admin/flags", auth(["ADMIN"]), (_req, res) => success(res, { items: [], page: 1, limit: 20, total: 0, totalPages: 1 }));
app.get("/api/v1/admin/metrics", auth(["ADMIN"]), (_req, res) => success(res, { rooms: rooms.size, sockets: io.sockets.sockets.size, mongo: mongoConnected ? "connected" : "not-configured" }));

const publicRoom = () => {
  let room = [...rooms.values()].find((r) => r.type === "PUBLIC" && r.status === "WAITING" && r.players.length < 8);
  if (!room) {
    const code = Math.random().toString(36).slice(2, 8).toUpperCase();
    room = { code, type: "PUBLIC", status: "WAITING", players: [], race: null, countdownTimer: null };
    rooms.set(code, room);
    room.countdownTimer = setTimeout(() => {
      if (room.status === "WAITING" && room.players.length >= 1) startRace(room);
    }, 10000);
  }
  return room;
};
function addPlayer(room, socket, payload) {
  if (room.players.length >= 8) return;
  if (!room.players.some((p) => p.userId === payload.userId)) room.players.push({ userId: payload.userId, username: payload.username, guest: payload.guest, socketId: socket.id, pos: 0, wpm: 0, done: false });
  socket.join(room.code);
  socket.data.roomCode = room.code;
  io.to(room.code).emit("room:state", { racers: room.players, status: room.status, startAt: room.startAt });
}
function startRace(room) {
  if (room.status === "RUNNING" || room.status === "COUNTDOWN") return;
  room.players.forEach((player) => {
    player.pos = 0;
    player.wpm = 0;
    player.grossWpm = 0;
    player.done = false;
    player.result = null;
    player.finishAt = null;
    player.blurred = false;
  });
  const text = texts[Math.floor(Math.random() * texts.length)];
  room.status = "COUNTDOWN";
  room.startAt = Date.now() + 5000;
  room.race = { id: `race-${crypto.randomUUID()}`, text, startAt: room.startAt, batches: new Map(), resultsSaved: false };
  io.to(room.code).emit("room:state", { racers: room.players, status: "COUNTDOWN", startAt: room.startAt });
  setTimeout(() => {
    room.status = "RUNNING";
    room.race.started = true;
    io.to(room.code).emit("race:start", { raceId: room.race.id, text: text.body, startAt: room.startAt });
  }, 5000);
}
io.use((socket, next) => {
  try {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error("Authentication required"));
    const payload = jwt.verify(token, JWT_SECRET);
    socket.data.user = payload;
    next();
  } catch (err) {
    next(new Error(err?.name === "TokenExpiredError" ? "Token expired" : "Invalid token"));
  }
});
io.on("connection", (socket) => {
  socket.on("time:ping", ({ t0 }) => socket.emit("time:pong", { t0, serverNow: Date.now() }));
  socket.on("room:quick", ({ mode }) => {
    const room = publicRoom();
    addPlayer(room, socket, { userId: socket.data.user.sub, username: socket.data.user.username, guest: socket.data.user.role === "GUEST" });
    if (room.players.length >= 2 && room.status === "WAITING") startRace(room);
  });
  socket.on("room:join", ({ code }) => {
    const room = rooms.get(String(code).toUpperCase());
    if (!room) return socket.emit("room:error", { message: "Room not found" });
    addPlayer(room, socket, { userId: socket.data.user.sub, username: socket.data.user.username, guest: socket.data.user.role === "GUEST" });
  });
  socket.on("room:start", ({ code }) => {
    const room = rooms.get(String(code).toUpperCase());
    if (room?.type === "PRIVATE" && room.hostId === socket.data.user.sub) startRace(room);
  });
  socket.on("race:keys", ({ raceId, seq, keys }) => {
    const room = [...rooms.values()].find((r) => r.code === socket.data.roomCode);
    if (!room || room.race?.id !== raceId || !Array.isArray(keys) || keys.length > 60) return;
    const player = room.players.find((p) => p.userId === socket.data.user.sub);
    if (!player) return;
    const elapsed = Math.max(1000, Date.now() - room.race.startAt);
    const text = room.race.text.body;
    const batch = room.race.batches.get(player.userId) || [];
    keys.forEach((key) => { if (typeof key.k === "string" && typeof key.t === "number") batch.push(key); });
    room.race.batches.set(player.userId, batch);
    const replay = replayKeys(text, batch);
    player.pos = Math.min(100, Math.round((replay.cursor / text.length) * 100));
    const minutes = elapsed / 60000;
    player.grossWpm = (replay.correct / 5) / minutes;
    player.wpm = Math.max(0, Math.round(player.grossWpm - replay.uncorrectedErrors / minutes));
    const justFinished = replay.done && !player.done;
    if (justFinished) {
      player.done = true;
      player.finishAt = Date.now();
      player.result = { ...finishResult(text, batch, elapsed, player.blurred), userId: player.userId, username: player.username, guest: player.guest, dnf: false };
    }
    io.to(room.code).emit("race:progress", room.players.map((p) => ({ userId: p.userId, pos: p.pos, wpm: p.wpm, done: p.done })));
    if (justFinished) socket.emit("race:result", player.result);
    if (room.players.length && room.players.every((p) => p.done)) finishRoom(room);
  });
  socket.on("race:blur", ({ raceId }) => {
    const room = [...rooms.values()].find((r) => r.code === socket.data.roomCode);
    if (!room || room.race?.id !== raceId) return;
    const player = room.players.find((p) => p.userId === socket.data.user.sub);
    if (player) player.blurred = true;
  });
  socket.on("disconnect", () => {
    const room = [...rooms.values()].find((r) => r.code === socket.data.roomCode);
    if (!room) return;
    const player = room.players.find((p) => p.socketId === socket.id);
    if (player) player.disconnected = true;
  });
});
async function finishRoom(room) {
  if (room.status === "FINISHED" || !room.race || room.race.resultsSaved) return;
  room.race.resultsSaved = true;
  room.status = "FINISHED";
  const participants = [...room.players]
    .filter((player) => player.result)
    .sort((a, b) => a.finishAt - b.finishAt)
    .map((player, index) => ({
      userId: player.userId,
      username: player.username,
      guest: Boolean(player.guest),
      place: index + 1,
      netWpm: player.result.netWpm,
      grossWpm: player.result.grossWpm,
      acc: player.result.acc,
      timeMs: player.result.timeMs,
      dnf: false,
      flagged: player.result.flagged,
      reasons: player.result.reasons
    }));
  const savedRace = {
    id: room.race.id,
    raceId: room.race.id,
    roomCode: room.code,
    mode: room.race.mode || room.mode || "QUOTE",
    textId: room.race.text.id,
    startedAt: new Date(room.race.startAt),
    endedAt: new Date(),
    replayKeys: [...room.race.batches.entries()].flatMap(([userId, keys]) => keys.map((key) => ({ userId, ...key }))),
    participants
  };
  races.set(room.race.id, savedRace);
  io.to(room.code).emit("room:state", { racers: room.players, status: "FINISHED" });
  let persisted = false;
  if (mongoConnected) {
    try {
      await RaceResult.updateOne(
        { raceId: savedRace.raceId },
        { $setOnInsert: savedRace },
        { upsert: true }
      );
      persisted = true;
    } catch (err) {
      console.error(`Could not save race ${savedRace.raceId}: ${err.message}`);
    }
  }
  io.to(room.code).emit("race:results", { raceId: savedRace.raceId, results: participants, persisted });
  setTimeout(() => {
    room.status = "WAITING";
    room.race = null;
    room.players.forEach((p) => { p.pos = 0; p.done = false; p.wpm = 0; p.grossWpm = 0; p.result = null; p.finishAt = null; p.blurred = false; });
  }, 8000);
}
app.use((err, _req, res, _next) => error(res, 500, "SERVER_ERROR", err.message || "Unexpected server error"));
server.listen(PORT, () => console.log(`TypeRace server listening on http://localhost:${PORT}`));
