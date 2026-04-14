import { Router } from "express";
import { randomUUID } from "crypto";

const router = Router();

const ADMIN_PASSWORD = "sltg0000";

interface ChatMessage {
  id: string;
  from: "user" | "agent";
  type: "text" | "image";
  text: string;
  imageData?: string;
  time: string;
  deletedByUser?: boolean;
  deleteRequested?: boolean;
  clientCanDelete?: boolean;
}

interface ChatSession {
  id: string;
  name: string;
  steamId: string;
  createdAt: string;
  messages: ChatMessage[];
  unreadByAgent: number;
  agentTyping: boolean;
  typingTimer?: ReturnType<typeof setTimeout>;
  clientTyping: boolean;
  clientTypingTimer?: ReturnType<typeof setTimeout>;
}

// In-memory store
const sessions = new Map<string, ChatSession>();

// Strip internal runtime fields before sending to clients
const toJSON = (session: ChatSession, extra?: Record<string, unknown>) => {
  const { typingTimer, clientTypingTimer, ...safe } = session;
  return { ...safe, ...extra };
};

// Per-steamId scan state controlled by admin
const scanStates = new Map<string, number>(); // steamId -> progress (0-100)

// Per-steamId pending unban flag controlled by admin
const pendingUnbanStates = new Map<string, boolean>(); // steamId -> true/false

function now(): string {
  return new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

// ── Scan state ──────────────────────────────────────────────────────────────

// GET /scan/state?steamId=xxx — client polls for their own progress
router.get("/scan/state", (req, res) => {
  const steamId = (req.query.steamId as string) ?? "";
  res.json({ progress: scanStates.get(steamId) ?? 0 });
});

// POST /scan/state — admin sets progress for a specific steamId
router.post("/scan/state", (req, res) => {
  const password = req.headers["x-admin-password"];
  if (password !== ADMIN_PASSWORD) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const { steamId, progress } = req.body as { steamId?: string; progress?: number };
  if (!steamId?.trim()) {
    res.status(400).json({ error: "steamId is required" });
    return;
  }
  if (typeof progress !== "number" || progress < 0 || progress > 100) {
    res.status(400).json({ error: "progress must be a number between 0 and 100" });
    return;
  }
  scanStates.set(steamId.trim(), Math.round(progress));
  res.json({ steamId: steamId.trim(), progress: Math.round(progress) });
});

// GET /scan/pending-unban?steamId=xxx — client polls for their pending unban status
router.get("/scan/pending-unban", (req, res) => {
  const steamId = (req.query.steamId as string) ?? "";
  res.json({ pendingUnban: pendingUnbanStates.get(steamId) ?? false });
});

// POST /scan/pending-unban — admin sets pending unban flag
router.post("/scan/pending-unban", (req, res) => {
  const password = req.headers["x-admin-password"];
  if (password !== ADMIN_PASSWORD) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const { steamId, pendingUnban } = req.body as { steamId?: string; pendingUnban?: boolean };
  if (!steamId?.trim()) {
    res.status(400).json({ error: "steamId is required" });
    return;
  }
  pendingUnbanStates.set(steamId.trim(), pendingUnban === true);
  res.json({ steamId: steamId.trim(), pendingUnban: pendingUnban === true });
});

// ── Chat sessions ────────────────────────────────────────────────────────────

// POST /chat/sessions — find-or-create session by steamId
router.post("/chat/sessions", (req, res) => {
  const { name, steamId } = req.body as { name?: string; steamId?: string };
  if (!name?.trim() || !steamId?.trim()) {
    res.status(400).json({ error: "name and steamId are required" });
    return;
  }
  // Return the existing session for this steamId if one exists
  const existing = [...sessions.values()].find((s) => s.steamId === steamId.trim());
  if (existing) {
    res.json(toJSON(existing, { resumed: true }));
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
        type: "text" as const,
        text: `Hello ${name.trim()}! Welcome to Steam Support. How can I assist you today?`,
        time: now(),
      },
    ],
    unreadByAgent: 0,
    agentTyping: false,
    clientTyping: false,
  };
  sessions.set(session.id, session);
  res.json(toJSON(session));
});

// GET /chat/sessions — list all (admin)
router.get("/chat/sessions", (req, res) => {
  const password = req.headers["x-admin-password"];
  if (password !== ADMIN_PASSWORD) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  res.json(Array.from(sessions.values()).map((s) => toJSON(s)));
});

// GET /chat/sessions/:sessionId — returns session with soft-deleted messages hidden from the user
router.get("/chat/sessions/:sessionId", (req, res) => {
  const session = sessions.get(req.params.sessionId);
  if (!session) {
    res.status(404).json({ error: "Session not found" });
    return;
  }
  // Strip deletedByUser messages so client never sees them
  res.json(toJSON(session, { messages: session.messages.filter((m) => !m.deletedByUser) }));
});

// POST /chat/sessions/:sessionId/messages/:messageId/request-delete — client requests deletion
router.post("/chat/sessions/:sessionId/messages/:messageId/request-delete", (req, res) => {
  const session = sessions.get(req.params.sessionId);
  if (!session) { res.status(404).json({ error: "Session not found" }); return; }
  const msg = session.messages.find((m) => m.id === req.params.messageId);
  if (!msg) { res.status(404).json({ error: "Message not found" }); return; }
  if (msg.from !== "user") { res.status(403).json({ error: "Can only request deletion of your own messages" }); return; }
  msg.deleteRequested = true;
  res.json({ ok: true });
});

// POST /chat/sessions/:sessionId/messages/:messageId/approve-delete — admin approves deletion request
router.post("/chat/sessions/:sessionId/messages/:messageId/approve-delete", (req, res) => {
  const password = req.headers["x-admin-password"];
  if (password !== ADMIN_PASSWORD) { res.status(401).json({ error: "Unauthorized" }); return; }
  const session = sessions.get(req.params.sessionId);
  if (!session) { res.status(404).json({ error: "Session not found" }); return; }
  const msg = session.messages.find((m) => m.id === req.params.messageId);
  if (!msg) { res.status(404).json({ error: "Message not found" }); return; }
  msg.deleteRequested = false;
  msg.deletedByUser = true;
  res.json({ ok: true });
});

// POST /chat/sessions/:sessionId/messages/:messageId/deny-delete — admin denies deletion request
router.post("/chat/sessions/:sessionId/messages/:messageId/deny-delete", (req, res) => {
  const password = req.headers["x-admin-password"];
  if (password !== ADMIN_PASSWORD) { res.status(401).json({ error: "Unauthorized" }); return; }
  const session = sessions.get(req.params.sessionId);
  if (!session) { res.status(404).json({ error: "Session not found" }); return; }
  const msg = session.messages.find((m) => m.id === req.params.messageId);
  if (!msg) { res.status(404).json({ error: "Message not found" }); return; }
  msg.deleteRequested = false;
  res.json({ ok: true });
});

// POST /chat/sessions/:sessionId/messages/:messageId/restore — admin restores a soft-deleted message
router.post("/chat/sessions/:sessionId/messages/:messageId/restore", (req, res) => {
  const password = req.headers["x-admin-password"];
  if (password !== ADMIN_PASSWORD) { res.status(401).json({ error: "Unauthorized" }); return; }
  const session = sessions.get(req.params.sessionId);
  if (!session) { res.status(404).json({ error: "Session not found" }); return; }
  const msg = session.messages.find((m) => m.id === req.params.messageId);
  if (!msg) { res.status(404).json({ error: "Message not found" }); return; }
  msg.deletedByUser = false;
  msg.deleteRequested = false;
  res.json({ ok: true });
});

// POST /chat/sessions/:sessionId/messages/:messageId/allow-delete — admin grants client permission to delete
router.post("/chat/sessions/:sessionId/messages/:messageId/allow-delete", (req, res) => {
  const password = req.headers["x-admin-password"];
  if (password !== ADMIN_PASSWORD) { res.status(401).json({ error: "Unauthorized" }); return; }
  const session = sessions.get(req.params.sessionId);
  if (!session) { res.status(404).json({ error: "Session not found" }); return; }
  const msg = session.messages.find((m) => m.id === req.params.messageId);
  if (!msg) { res.status(404).json({ error: "Message not found" }); return; }
  msg.clientCanDelete = true;
  res.json({ ok: true });
});

// POST /chat/sessions/:sessionId/messages/:messageId/revoke-delete — admin revokes client delete permission
router.post("/chat/sessions/:sessionId/messages/:messageId/revoke-delete", (req, res) => {
  const password = req.headers["x-admin-password"];
  if (password !== ADMIN_PASSWORD) { res.status(401).json({ error: "Unauthorized" }); return; }
  const session = sessions.get(req.params.sessionId);
  if (!session) { res.status(404).json({ error: "Session not found" }); return; }
  const msg = session.messages.find((m) => m.id === req.params.messageId);
  if (!msg) { res.status(404).json({ error: "Message not found" }); return; }
  msg.clientCanDelete = false;
  res.json({ ok: true });
});

// POST /chat/sessions/:sessionId/messages/:messageId/client-delete — client actually deletes (requires permission)
router.post("/chat/sessions/:sessionId/messages/:messageId/client-delete", (req, res) => {
  const session = sessions.get(req.params.sessionId);
  if (!session) { res.status(404).json({ error: "Session not found" }); return; }
  const msg = session.messages.find((m) => m.id === req.params.messageId);
  if (!msg) { res.status(404).json({ error: "Message not found" }); return; }
  if (!msg.clientCanDelete) { res.status(403).json({ error: "Delete not permitted for this message" }); return; }
  msg.deletedByUser = true;
  msg.clientCanDelete = false;
  res.json({ ok: true });
});

// DELETE /chat/sessions/:sessionId/messages/:messageId — admin deletes a single message
router.delete("/chat/sessions/:sessionId/messages/:messageId", (req, res) => {
  const password = req.headers["x-admin-password"];
  if (password !== ADMIN_PASSWORD) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const session = sessions.get(req.params.sessionId);
  if (!session) {
    res.status(404).json({ error: "Session not found" });
    return;
  }
  const before = session.messages.length;
  session.messages = session.messages.filter((m) => m.id !== req.params.messageId);
  if (session.messages.length === before) {
    res.status(404).json({ error: "Message not found" });
    return;
  }
  res.json({ ok: true });
});

// PATCH /chat/sessions/:sessionId/messages/:messageId — admin edits a message
router.patch("/chat/sessions/:sessionId/messages/:messageId", (req, res) => {
  const password = req.headers["x-admin-password"];
  if (password !== ADMIN_PASSWORD) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const session = sessions.get(req.params.sessionId);
  if (!session) {
    res.status(404).json({ error: "Session not found" });
    return;
  }
  const { text } = req.body as { text?: string };
  if (typeof text !== "string" || !text.trim()) {
    res.status(400).json({ error: "text is required" });
    return;
  }
  const msg = session.messages.find((m) => m.id === req.params.messageId);
  if (!msg) {
    res.status(404).json({ error: "Message not found" });
    return;
  }
  msg.text = text.trim();
  res.json({ ok: true });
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

// PATCH /chat/sessions/:sessionId/client-typing — client signals they are typing
router.patch("/chat/sessions/:sessionId/client-typing", (req, res) => {
  const session = sessions.get(req.params.sessionId);
  if (!session) {
    res.status(404).json({ error: "Session not found" });
    return;
  }
  const { typing } = req.body as { typing?: boolean };
  if (session.clientTypingTimer) clearTimeout(session.clientTypingTimer);
  session.clientTyping = typing === true;
  if (session.clientTyping) {
    session.clientTypingTimer = setTimeout(() => { session.clientTyping = false; }, 5000);
  } else {
    session.clientTypingTimer = undefined;
  }
  res.json({ ok: true });
});

// PATCH /chat/sessions/:sessionId/typing — admin sets typing indicator
router.patch("/chat/sessions/:sessionId/typing", (req, res) => {
  const password = req.headers["x-admin-password"];
  if (password !== ADMIN_PASSWORD) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const session = sessions.get(req.params.sessionId);
  if (!session) {
    res.status(404).json({ error: "Session not found" });
    return;
  }
  const { typing } = req.body as { typing?: boolean };
  if (session.typingTimer) clearTimeout(session.typingTimer);
  session.agentTyping = typing === true;
  if (session.agentTyping) {
    session.typingTimer = setTimeout(() => { session.agentTyping = false; }, 6000);
  } else {
    session.typingTimer = undefined;
  }
  res.json({ ok: true });
});

// POST /chat/sessions/:sessionId/messages — send message (text or image)
router.post("/chat/sessions/:sessionId/messages", (req, res) => {
  const session = sessions.get(req.params.sessionId);
  if (!session) {
    res.status(404).json({ error: "Session not found" });
    return;
  }
  const { from, text, type, imageData } = req.body as {
    from?: string;
    text?: string;
    type?: string;
    imageData?: string;
  };
  if (!from) {
    res.status(400).json({ error: "from is required" });
    return;
  }
  if (from !== "user" && from !== "agent") {
    res.status(400).json({ error: "from must be 'user' or 'agent'" });
    return;
  }
  const msgType = type === "image" ? "image" : "text";
  if (msgType === "text" && !text?.trim()) {
    res.status(400).json({ error: "text is required for text messages" });
    return;
  }
  if (msgType === "image" && !imageData) {
    res.status(400).json({ error: "imageData is required for image messages" });
    return;
  }
  const message: ChatMessage = {
    id: randomUUID(),
    from: from as "user" | "agent",
    type: msgType,
    text: msgType === "text" ? text!.trim() : "",
    ...(msgType === "image" ? { imageData } : {}),
    time: now(),
  };
  session.messages.push(message);
  if (from === "user") {
    session.unreadByAgent += 1;
    if (session.clientTypingTimer) clearTimeout(session.clientTypingTimer);
    session.clientTyping = false;
    session.clientTypingTimer = undefined;
  } else {
    session.unreadByAgent = 0;
    session.agentTyping = false;
  }
  res.json(message);
});

export default router;
