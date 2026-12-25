/**
 * Light Wars AR — Ko'p o'yinchili (Multiplayer) WebSocket Server
 * Tashqi npm kutubxonalarsiz ishlaydi (sof Node.js + RFC 6455 WebSocket).
 *
 * Ishga tushirish:
 *   node server.js
 * Port o'zgartirish:
 *   PORT=8080 node server.js
 */
"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");

const PORT = parseInt(process.env.PORT || "3000", 10);
const PUBLIC_DIR = __dirname;
const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const ALLOWED_DURATIONS = [120, 180, 300, 600, 900, 1200, 1800, 0]; // 0 = Cheksiz

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".md": "text/markdown; charset=utf-8",
};

const rooms = new Map();
const clients = new Map();
let nextClientSeq = 1;

function getLanUrls(port) {
  const urls = [];
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === "IPv4" && !net.internal) {
        urls.push(`http://${net.address}:${port}`);
      }
    }
  }
  return urls;
}

function makeCode(len = 5) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < len; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

function safeName(raw) {
  const s = String(raw || "Askar").trim().slice(0, 18);
  return s || "Askar";
}

function safeColor(raw, fallback = "#38e0ff") {
  return /^#[0-9a-fA-F]{6}$/.test(String(raw || "")) ? String(raw) : fallback;
}

function encodeWsFrame(payload, opcode = 0x01) {
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeUInt32BE(0, 2);
    header.writeUInt32BE(len, 6);
  }
  return Buffer.concat([header, payload]);
}

function sendJson(client, obj) {
  if (!client || !client.socket || client.socket.destroyed || client.closed) return;
  try {
    client.socket.write(encodeWsFrame(Buffer.from(JSON.stringify(obj), "utf8"), 0x01));
  } catch (e) {}
}

function broadcastRoom(room, obj, exceptId = null) {
  if (!room) return;
  for (const pid of room.players.keys()) {
    if (pid === exceptId) continue;
    const c = clients.get(pid);
    if (c) sendJson(c, obj);
  }
}

function computeTargetKills(mode, durationSec) {
  if (durationSec === 0) return 0; // Cheksiz rejimda ochko chegarasi yo'q
  const base = mode === "team" ? 20 : 12;
  if (durationSec >= 1800) return mode === "team" ? 100 : 60;
  if (durationSec >= 1200) return mode === "team" ? 75 : 45;
  if (durationSec >= 900) return mode === "team" ? 60 : 35;
  if (durationSec >= 600) return mode === "team" ? 40 : 25;
  if (durationSec >= 300) return mode === "team" ? 30 : 18;
  return base;
}

function serializeRoom(room) {
  const players = [];
  for (const p of room.players.values()) {
    players.push({
      id: p.id,
      name: p.name,
      team: p.team,
      tagColor: p.tagColor,
      beamColor: p.beamColor,
      hp: p.hp,
      maxHp: p.maxHp,
      alive: p.alive,
      kills: p.kills,
      deaths: p.deaths,
      score: p.score,
      streak: p.streak,
      yaw: p.yaw,
      pitch: p.pitch,
      x: p.x,
      z: p.z,
      isHost: p.id === room.hostId,
    });
  }
  const teamScores = { blue: 0, red: 0 };
  for (const p of room.players.values()) {
    if (p.team === "blue" || p.team === "red") teamScores[p.team] += p.kills;
  }
  return {
    code: room.code,
    mode: room.mode,
    maxPlayers: room.maxPlayers,
    status: room.status,
    hostId: room.hostId,
    durationSec: room.durationSec,
    unlimited: room.unlimited,
    timeLeft: room.unlimited ? -1 : Math.max(0, Math.ceil(room.timeLeft)),
    targetKills: room.targetKills,
    teamScores,
    players,
  };
}

function assignTeam(room) {
  if (room.mode !== "team") return "ffa";
  let blue = 0, red = 0;
  for (const p of room.players.values()) {
    if (p.team === "blue") blue++;
    else if (p.team === "red") red++;
  }
  return blue <= red ? "blue" : "red";
}

function leaveRoom(client) {
  if (!client.roomCode) return;
  const room = rooms.get(client.roomCode);
  client.roomCode = null;
  if (!room) return;

  room.players.delete(client.id);
  if (room.players.size === 0) {
    rooms.delete(room.code);
    return;
  }
  if (room.hostId === client.id) {
    room.hostId = room.players.keys().next().value;
  }
  broadcastRoom(room, {
    type: "room_update",
    room: serializeRoom(room),
    event: `${client.name} xonadan chiqdi`,
  });
}

function finishMatch(room, reason = "time") {
  if (room.status !== "playing") return;
  room.status = "ended";
  const ranking = Array.from(room.players.values())
    .sort((a, b) => b.score - a.score || b.kills - a.kills || a.deaths - b.deaths)
    .map((p) => ({
      id: p.id, name: p.name, team: p.team,
      score: p.score, kills: p.kills, deaths: p.deaths,
    }));

  const teamScores = { blue: 0, red: 0 };
  for (const p of room.players.values()) {
    if (p.team === "blue" || p.team === "red") teamScores[p.team] += p.kills;
  }

  let winner = null;
  if (room.mode === "team") {
    winner = teamScores.blue > teamScores.red ? "Ko'k jamoa"
      : teamScores.red > teamScores.blue ? "Qizil jamoa" : "Durang";
  } else if (ranking.length > 0) {
    winner = ranking[0].name;
  }

  broadcastRoom(room, {
    type: "match_end",
    reason,
    winner,
    teamScores,
    ranking,
    room: serializeRoom(room),
  });
}

function handleMessage(client, msg) {
  if (!msg || typeof msg !== "object") return;
  const type = msg.type;

  if (type === "ping") {
    sendJson(client, { type: "pong", t: msg.t || Date.now() });
    return;
  }

  if (type === "room_create") {
    leaveRoom(client);
    const mode = msg.mode === "team" ? "team" : "ffa";
    const maxPlayers = mode === "team" ? 6 : 4;
    const rawDur = Number(msg.durationSec);
    const durationSec = ALLOWED_DURATIONS.includes(rawDur) ? rawDur : 180;
    const unlimited = durationSec === 0;

    let code = makeCode(5);
    while (rooms.has(code)) code = makeCode(5);

    client.name = safeName(msg.name);
    const team = mode === "team" ? "blue" : "ffa";
    const player = {
      id: client.id, name: client.name, team,
      tagColor: safeColor(msg.tagColor, mode === "team" ? "#00b4ff" : "#38e0ff"),
      beamColor: safeColor(msg.beamColor, "#38e0ff"),
      hp: 100, maxHp: 100, alive: true,
      respawnAt: 0, invulnUntil: 0, lastShotAt: 0,
      kills: 0, deaths: 0, score: 0, streak: 0,
      yaw: 0, pitch: 0,
      x: (Math.random() - 0.5) * 14,
      z: (Math.random() - 0.5) * 14,
    };

    const room = {
      code, mode, maxPlayers, status: "lobby",
      hostId: client.id,
      durationSec, unlimited,
      timeLeft: durationSec,
      targetKills: computeTargetKills(mode, durationSec),
      players: new Map([[client.id, player]]),
      createdAt: Date.now(),
    };
    rooms.set(code, room);
    client.roomCode = code;

    sendJson(client, { type: "room_joined", playerId: client.id, room: serializeRoom(room) });
    return;
  }

  if (type === "room_join") {
    const code = String(msg.code || "").trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) {
      sendJson(client, { type: "error", message: `"${code}" kodi bilan xona topilmadi.` });
      return;
    }
    if (room.players.size >= room.maxPlayers) {
      sendJson(client, { type: "error", message: "Xona to'la!" });
      return;
    }

    leaveRoom(client);
    client.name = safeName(msg.name);
    const team = assignTeam(room);
    const defaultTag = team === "red" ? "#ff3b6b" : team === "blue" ? "#00b4ff" : "#34f5a4";
    const player = {
      id: client.id, name: client.name, team,
      tagColor: safeColor(msg.tagColor, defaultTag),
      beamColor: safeColor(msg.beamColor, defaultTag),
      hp: 100, maxHp: 100, alive: true,
      respawnAt: 0, invulnUntil: Date.now() + 2000, lastShotAt: 0,
      kills: 0, deaths: 0, score: 0, streak: 0,
      yaw: 0, pitch: 0,
      x: (Math.random() - 0.5) * 16,
      z: (Math.random() - 0.5) * 16,
    };
    room.players.set(client.id, player);
    client.roomCode = code;

    sendJson(client, { type: "room_joined", playerId: client.id, room: serializeRoom(room) });
    if (room.status === "playing") {
      // Jang davom etayotganda qo'shilsa darhol jangga kiradi
      sendJson(client, { type: "match_started", room: serializeRoom(room), lateJoin: true });
    }
    broadcastRoom(room, {
      type: "room_update",
      room: serializeRoom(room),
      event: `${player.name} xonaga qo'shildi`,
    }, client.id);
    return;
  }

  if (type === "room_leave") {
    leaveRoom(client);
    sendJson(client, { type: "left" });
    return;
  }

  const room = client.roomCode ? rooms.get(client.roomCode) : null;
  if (!room) return;
  const self = room.players.get(client.id);
  if (!self) return;

  if (type === "player_config") {
    if (msg.name) { self.name = safeName(msg.name); client.name = self.name; }
    if (msg.tagColor) self.tagColor = safeColor(msg.tagColor, self.tagColor);
    if (msg.beamColor) self.beamColor = safeColor(msg.beamColor, self.beamColor);
    if (room.mode === "team" && (msg.team === "blue" || msg.team === "red") && room.status === "lobby") {
      self.team = msg.team;
    }
    if (client.id === room.hostId && msg.durationSec !== undefined && room.status === "lobby") {
      const dur = Number(msg.durationSec);
      if (ALLOWED_DURATIONS.includes(dur)) {
        room.durationSec = dur;
        room.unlimited = dur === 0;
        room.timeLeft = dur;
        room.targetKills = computeTargetKills(room.mode, dur);
      }
    }
    broadcastRoom(room, { type: "room_update", room: serializeRoom(room) });
    return;
  }

  if (type === "assign_team") {
    if (room.status !== "lobby") return;
    if (room.mode !== "team") {
      room.mode = "team";
      room.maxPlayers = 6;
      room.targetKills = computeTargetKills("team", room.durationSec);
    }
    const targetId = msg.targetId ? String(msg.targetId) : client.id;
    // Faqat xona yaratuvchisi boshqalarning jamoasini o'zgartira oladi
    if (targetId !== client.id && room.hostId !== client.id) {
      sendJson(client, { type: "error", message: "Boshqa o'yinchini faqat xona yaratuvchisi ko'chira oladi." });
      return;
    }
    const target = room.players.get(targetId);
    if (!target) return;
    const newTeam = msg.team === "red" ? "red" : "blue";
    target.team = newTeam;
    target.tagColor = newTeam === "red" ? "#ff3b6b" : "#00b4ff";
    broadcastRoom(room, {
      type: "room_update",
      room: serializeRoom(room),
      event: `${target.name} → ${newTeam === "red" ? "Qizil" : "Ko'k"} jamoa`,
    });
    return;
  }

  if (type === "set_mode") {
    if (room.hostId !== client.id || room.status !== "lobby") return;
    const newMode = msg.mode === "team" ? "team" : "ffa";
    room.mode = newMode;
    room.maxPlayers = newMode === "team" ? 6 : 4;
    room.targetKills = computeTargetKills(newMode, room.durationSec);
    let idx = 0;
    for (const p of room.players.values()) {
      if (newMode === "team") {
        p.team = idx % 2 === 0 ? "blue" : "red";
        p.tagColor = p.team === "red" ? "#ff3b6b" : "#00b4ff";
      } else {
        p.team = "ffa";
      }
      idx++;
    }
    broadcastRoom(room, {
      type: "room_update",
      room: serializeRoom(room),
      event: newMode === "team" ? "Rejim: Jamoaviy (1v1 / 2v1 / 3v3)" : "Rejim: Erkin Jang (Hamma hammaga)",
    });
    return;
  }

  if (type === "shuffle_teams") {
    if (room.hostId !== client.id || room.status !== "lobby") return;
    room.mode = "team";
    room.maxPlayers = 6;
    const list = Array.from(room.players.values());
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = list[i]; list[i] = list[j]; list[j] = tmp;
    }
    list.forEach((p, idx) => {
      p.team = idx % 2 === 0 ? "blue" : "red";
      p.tagColor = p.team === "red" ? "#ff3b6b" : "#00b4ff";
    });
    broadcastRoom(room, { type: "room_update", room: serializeRoom(room), event: "Jamoalar tasodifiy aralashtirildi" });
    return;
  }

  if (type === "add_time") {
    if (room.hostId !== client.id) {
      sendJson(client, { type: "error", message: "Faqat xona yaratuvchisi vaqt qo'sha oladi." });
      return;
    }
    const extra = Math.max(60, Math.min(1800, Math.round(Number(msg.seconds) || 60)));
    if (room.unlimited) {
      room.unlimited = false;
      room.timeLeft = extra;
      room.durationSec = extra;
    } else {
      room.timeLeft = Math.min(3600, room.timeLeft + extra);
      room.durationSec = Math.min(3600, Math.max(room.durationSec, room.timeLeft));
    }
    room.targetKills = computeTargetKills(room.mode, room.durationSec);
    broadcastRoom(room, {
      type: "room_update",
      room: serializeRoom(room),
      event: `+${Math.round(extra / 60)} daqiqa qo'shildi!`,
    });
    return;
  }

  if (type === "match_start") {
    if (room.hostId !== client.id) {
      sendJson(client, { type: "error", message: "Faqat xona yaratuvchisi o'yinni boshlay oladi." });
      return;
    }
    if (room.mode === "team" && room.players.size >= 2) {
      let blue = 0, red = 0;
      for (const p of room.players.values()) {
        if (p.team === "blue") blue++;
        else if (p.team === "red") red++;
      }
      if (blue === 0 || red === 0) {
        sendJson(client, { type: "error", message: "Ikkala jamoada ham kamida 1 o'yinchi bo'lsin! (masalan: 2v1)" });
        return;
      }
    }
    room.status = "playing";
    room.timeLeft = room.durationSec;
    room.targetKills = computeTargetKills(room.mode, room.durationSec);
    let idx = 0;
    for (const p of room.players.values()) {
      const ang = (idx / Math.max(1, room.players.size)) * Math.PI * 2;
      p.hp = p.maxHp;
      p.alive = true;
      p.respawnAt = 0;
      p.invulnUntil = Date.now() + 2600;
      p.kills = 0; p.deaths = 0; p.score = 0; p.streak = 0;
      p.x = Math.cos(ang) * 14;
      p.z = Math.sin(ang) * 14;
      idx++;
    }
    broadcastRoom(room, { type: "match_started", room: serializeRoom(room) });
    return;
  }

  if (type === "match_end_manual") {
    if (room.hostId !== client.id) return;
    finishMatch(room, "manual");
    return;
  }

  if (type === "player_state") {
    if (Number.isFinite(msg.yaw)) self.yaw = Number(msg.yaw);
    if (Number.isFinite(msg.pitch)) self.pitch = Math.max(-1.3, Math.min(1.3, Number(msg.pitch)));
    if (Number.isFinite(msg.x)) self.x = Math.max(-35, Math.min(35, Number(msg.x)));
    if (Number.isFinite(msg.z)) self.z = Math.max(-35, Math.min(35, Number(msg.z)));
    broadcastRoom(room, {
      type: "peer_state",
      id: self.id,
      yaw: self.yaw, pitch: self.pitch,
      x: self.x, z: self.z,
      firing: Boolean(msg.firing),
    }, self.id);
    return;
  }

  if (type === "shot_fire") {
    broadcastRoom(room, {
      type: "peer_fire",
      id: self.id,
      beamColor: self.beamColor,
      yaw: self.yaw, pitch: self.pitch,
    }, self.id);
    return;
  }

  if (type === "shot_hit") {
    if (room.status !== "playing" || !self.alive) return;
    const now = Date.now();
    if (now - self.lastShotAt < 60) return;
    self.lastShotAt = now;

    const target = room.players.get(String(msg.targetId || ""));
    if (!target || target.id === self.id || !target.alive) return;
    if (now < target.invulnUntil) return;
    if (room.mode === "team" && target.team === self.team) return;

    const dmg = Math.max(8, Math.min(82, Math.round(Number(msg.damage) || 22)));
    target.hp = Math.max(0, target.hp - dmg);
    self.score += Math.round(dmg * 1.2);

    if (target.hp <= 0) {
      target.alive = false;
      target.deaths += 1;
      target.streak = 0;
      target.respawnAt = now + 3000;
      self.kills += 1;
      self.streak += 1;
      self.score += 100 + Math.min(125, (self.streak - 1) * 25);

      broadcastRoom(room, {
        type: "kill_feed",
        killerId: self.id, killerName: self.name,
        victimId: target.id, victimName: target.name,
        streak: self.streak,
        source: msg.source === "camera_color" ? "camera_color" : "virtual",
      });

      if (room.targetKills > 0) {
        if (room.mode === "team") {
          let teamKills = 0;
          for (const p of room.players.values()) if (p.team === self.team) teamKills += p.kills;
          if (teamKills >= room.targetKills) { finishMatch(room, "score"); return; }
        } else if (self.kills >= room.targetKills) {
          finishMatch(room, "score");
          return;
        }
      }
    }

    broadcastRoom(room, {
      type: "hit_event",
      attackerId: self.id, targetId: target.id,
      damage: dmg, targetHp: target.hp, targetAlive: target.alive,
      room: serializeRoom(room),
    });
    return;
  }

  if (type === "flashbang") {
    if (room.status !== "playing" || !self.alive) return;
    broadcastRoom(room, {
      type: "flash_effect",
      fromId: self.id, fromName: self.name, team: self.team,
    }, self.id);
    return;
  }

  if (type === "grenade_throw") {
    if (room.status !== "playing" || !self.alive) return;
    broadcastRoom(room, {
      type: "peer_grenade",
      fromId: self.id,
      fromName: self.name,
      x: Number(msg.x) || 0,
      y: Number(msg.y) || 0,
      z: Number(msg.z) || 0,
      vx: Number(msg.vx) || 0,
      vy: Number(msg.vy) || 0,
      vz: Number(msg.vz) || 0,
    }, self.id);
    return;
  }

  if (type === "grenade_hit") {
    if (room.status !== "playing" || !self.alive) return;
    const now = Date.now();
    const target = room.players.get(String(msg.targetId || ""));
    if (!target || target.id === self.id || !target.alive) return;
    if (now < target.invulnUntil) return;
    if (room.mode === "team" && target.team === self.team) return;
    const dmg = Math.max(15, Math.min(85, Math.round(Number(msg.damage) || 65)));
    target.hp = Math.max(0, target.hp - dmg);
    self.score += Math.round(dmg * 1.4);
    if (target.hp <= 0) {
      target.alive = false;
      target.deaths += 1;
      target.streak = 0;
      target.respawnAt = now + 3000;
      self.kills += 1;
      self.streak += 1;
      self.score += 120;
      broadcastRoom(room, {
        type: "kill_feed",
        killerId: self.id, killerName: self.name,
        victimId: target.id, victimName: target.name,
        streak: self.streak, source: "grenade",
      });
    }
    broadcastRoom(room, {
      type: "hit_event",
      attackerId: self.id, targetId: target.id,
      damage: dmg, targetHp: target.hp, targetAlive: target.alive,
      room: serializeRoom(room),
    });
  }
}

// Match taymeri va respawn tsikli
setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    if (room.status !== "playing") continue;

    if (!room.unlimited) room.timeLeft -= 1;

    let changed = false;
    for (const p of room.players.values()) {
      if (!p.alive && now >= p.respawnAt) {
        p.alive = true;
        p.hp = p.maxHp;
        p.invulnUntil = now + 2200;
        changed = true;
      }
    }

    if (!room.unlimited && room.timeLeft <= 0) {
      finishMatch(room, "time");
    } else if (changed || room.unlimited || room.timeLeft % 2 === 0) {
      broadcastRoom(room, {
        type: "room_tick",
        timeLeft: room.unlimited ? -1 : Math.ceil(room.timeLeft),
        unlimited: room.unlimited,
        room: changed ? serializeRoom(room) : undefined,
      });
    }
  }
}, 1000);

// Mobil brauzerlarda ulanish uzilmasligi uchun WebSocket ping heartbeat (15s)
setInterval(() => {
  const pingFrame = encodeWsFrame(Buffer.from("hb"), 0x09);
  for (const c of clients.values()) {
    if (c.closed || !c.socket || c.socket.destroyed) continue;
    try { c.socket.write(pingFrame); } catch (e) {}
  }
}, 15000);

const server = http.createServer((req, res) => {
  const reqUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);

  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }

  if (reqUrl.pathname === "/api/config") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: true, auth: "supabase" }));
    return;
  }

  if (reqUrl.pathname === "/api/health") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({
      ok: true,
      rooms: rooms.size,
      players: clients.size,
      lanUrls: getLanUrls(PORT),
      uptimeSec: Math.round(process.uptime()),
    }));
    return;
  }

  let relPath = decodeURIComponent(reqUrl.pathname);
  if (relPath === "/") relPath = "/index.html";
  if (relPath === "/favicon.ico") relPath = "/icon.svg";
  const safePath = path.normalize(path.join(PUBLIC_DIR, relPath));
  if (!safePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403); res.end("Taqiqlangan"); return;
  }

  fs.readFile(safePath, (err, data) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Fayl topilmadi");
      return;
    }
    const ext = path.extname(safePath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=3600",
    });
    res.end(data);
  });
});

server.on("upgrade", (req, socket) => {
  const reqUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  if (reqUrl.pathname !== "/ws") { socket.destroy(); return; }
  const key = req.headers["sec-websocket-key"];
  if (!key) { socket.destroy(); return; }

  const accept = crypto.createHash("sha1").update(key + WS_GUID).digest("base64");
  socket.write([
    "HTTP/1.1 101 Switching Protocols",
    "Upgrade: websocket",
    "Connection: Upgrade",
    `Sec-WebSocket-Accept: ${accept}`,
    "\r\n",
  ].join("\r\n"));

  socket.setNoDelay(true);

  const id = "P" + nextClientSeq++;
  const client = { id, socket, roomCode: null, name: "Askar", closed: false };
  clients.set(id, client);
  sendJson(client, { type: "welcome", id });

  let buffer = Buffer.alloc(0);

  socket.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 2) {
      const byte0 = buffer[0];
      const byte1 = buffer[1];
      const opcode = byte0 & 0x0f;
      const masked = (byte1 & 0x80) !== 0;
      let payloadLen = byte1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (buffer.length < 4) return;
        payloadLen = buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (buffer.length < 10) return;
        payloadLen = buffer.readUInt32BE(6);
        offset = 10;
      }

      if (payloadLen > 128 * 1024) { socket.destroy(); return; }

      const maskLen = masked ? 4 : 0;
      if (buffer.length < offset + maskLen + payloadLen) return;

      const maskKey = masked ? buffer.subarray(offset, offset + 4) : null;
      const payload = Buffer.from(buffer.subarray(offset + maskLen, offset + maskLen + payloadLen));
      buffer = buffer.subarray(offset + maskLen + payloadLen);

      if (masked && maskKey) {
        for (let i = 0; i < payload.length; i++) payload[i] ^= maskKey[i & 3];
      }

      if (opcode === 0x08) { socket.end(); return; }
      if (opcode === 0x09) { socket.write(encodeWsFrame(payload, 0x0a)); continue; }
      if (opcode === 0x0a) { continue; }
      if (opcode === 0x01) {
        try {
          handleMessage(client, JSON.parse(payload.toString("utf8")));
        } catch (e) {}
      }
    }
  });

  const cleanup = () => {
    if (client.closed) return;
    client.closed = true;
    leaveRoom(client);
    clients.delete(id);
  };
  socket.on("close", cleanup);
  socket.on("end", cleanup);
  socket.on("error", cleanup);
});

server.listen(PORT, "0.0.0.0", () => {
  console.log("========================================");
  console.log("  LIGHT WARS AR Server ishga tushdi!");
  console.log(`  Shu kompyuter: http://localhost:${PORT}`);
  for (const u of getLanUrls(PORT)) {
    console.log(`  Wi-Fi (Android/iPhone/Noutbuk): ${u}`);
  }
  console.log("========================================");
});
