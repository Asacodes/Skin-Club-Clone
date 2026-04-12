import { Router } from "express";
import { randomUUID } from "crypto";

const router = Router();

const ADMIN_PASSWORD = "sltg0000";

interface ChatMessage {
  id: string;
  from: "user" | "agent";
  text: string;
  time: string;
}

interface ChatSession {
  id: string;
  name: string;
  steamId: string;
  createdAt: string;
  messages: ChatMessage[];
  unreadByAgent: number;
}

// In-memory store
const sessions = new Map<string, ChatSession>();

// Global scan state controlled by admin
let scanState = { progress: 0 };

function now(): string {
  return new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

// ── Scan state ──────────────────────────────────────────────────────────────

// GET /scan/state — user polls this
router.get("/scan/state", (_req, res) => {
  res.json(scanState);
});

// POST /scan/state — admin sets progress
router.post("/scan/state", (req, res) => {
  const password = req.headers["x-admin-password"];
  if (password !== ADMIN_PASSWORD) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const { progress } = req.body as { progress?: number };
  if (typeof progress !== "number" || progress < 0 || progress > 100) {
    res.status(400).json({ error: "progress must be a number between 0 and 100" });
    return;
  }
  scanState = { progress: Math.round(progress) };
  res.json(scanState);
});

// ── Chat sessions ────────────────────────────────────────────────────────────

// POST /chat/sessions — create session
router.post("/chat/sessions", (req, res) => {
  const { name, steamId } = req.body as { name?: string; steamId?: string };
  if (!name?.trim() || !steamId?.trim()) {
    res.status(400).json({ error: "name and steamId are required" });
    return;
  }
  const session: ChatSession = {
    id: randomUUID(),
    name: name.trim(),
    steamId: steamId.trim(),
    createdAt: new Date().toISOString(),
    messages: [
      {
        id: randomUUID(),
        from: "agent",
        text: `Hello ${name.trim()}! Welcome to Steam Support. How can I assist you today?`,
        time: now(),
      },
    ],
    unreadByAgent: 0,
  };
  sessions.set(session.id, session);
  res.json(session);
});

// GET /chat/sessions — list all (admin)
router.get("/chat/sessions", (req, res) => {
  const password = req.headers["x-admin-password"];
  if (password !== ADMIN_PASSWORD) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  res.json(Array.from(sessions.values()));
});

// GET /chat/sessions/:sessionId
router.get("/chat/sessions/:sessionId", (req, res) => {
  const session = sessions.get(req.params.sessionId);
  if (!session) {
    res.status(404).json({ error: "Session not found" });
    return;
  }
  res.json(session);
});

// DELETE /chat/sessions/:sessionId — admin kicks/deletes a session
router.delete("/chat/sessions/:sessionId", (req, res) => {
  const password = req.headers["x-admin-password"];
  if (password !== ADMIN_PASSWORD) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const existed = sessions.delete(req.params.sessionId);
  if (!existed) {
    res.status(404).json({ error: "Session not found" });
    return;
  }
  res.json({ ok: true });
});

// POST /chat/sessions/:sessionId/messages — send message
router.post("/chat/sessions/:sessionId/messages", (req, res) => {
  const session = sessions.get(req.params.sessionId);
  if (!session) {
    res.status(404).json({ error: "Session not found" });
    return;
  }
  const { from, text } = req.body as { from?: string; text?: string };
  if (!from || !text?.trim()) {
    res.status(400).json({ error: "from and text are required" });
    return;
  }
  if (from !== "user" && from !== "agent") {
    res.status(400).json({ error: "from must be 'user' or 'agent'" });
    return;
  }
  const message: ChatMessage = {
    id: randomUUID(),
    from,
    text: text.trim(),
    time: now(),
  };
  session.messages.push(message);
  if (from === "user") {
    session.unreadByAgent += 1;
  } else {
    session.unreadByAgent = 0;
  }
  res.json(message);
});

export default router;
