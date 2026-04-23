import { useState, useEffect, useRef } from "react";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

function playNewMessageSound() {
  try {
    const ctx = new AudioContext();
    const gain = ctx.createGain();
    gain.connect(ctx.destination);
    const notes = [660, 880, 660];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, ctx.currentTime + i * 0.1);
      osc.connect(gain);
      gain.gain.setValueAtTime(0, ctx.currentTime + i * 0.1);
      gain.gain.linearRampToValueAtTime(0.3, ctx.currentTime + i * 0.1 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.1 + 0.18);
      osc.start(ctx.currentTime + i * 0.1);
      osc.stop(ctx.currentTime + i * 0.1 + 0.18);
    });
    setTimeout(() => ctx.close(), 900);
  } catch {}
}

function renderText(text: string, fromAgent: boolean) {
  const parts = text.split(/(https?:\/\/[^\s]+)/g);
  return parts.map((part, i) =>
    i % 2 === 1 ? (
      <a
        key={i}
        href={part}
        target="_blank"
        rel="noopener noreferrer"
        style={{
          color: fromAgent ? "rgba(255,255,255,0.85)" : "#66c0f4",
          textDecoration: "underline",
          wordBreak: "break-all",
        }}
      >
        {part}
      </a>
    ) : (
      part
    )
  );
}

const ADMIN_PASSWORD = "sltg0000";

interface ChatMessage {
  id: string;
  from: "user" | "agent";
  type?: "text" | "image";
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
  agentTyping?: boolean;
  clientTyping?: boolean;
}

export default function AdminPage() {
  const [authed, setAuthed] = useState(false);
  const [passwordInput, setPasswordInput] = useState("");
  const [authError, setAuthError] = useState(false);

  const handleLogin = () => {
    if (passwordInput === ADMIN_PASSWORD) {
      setAuthed(true);
      setAuthError(false);
    } else {
      setAuthError(true);
      setPasswordInput("");
    }
  };

  if (!authed) {
    return (
      <div
        className="min-h-screen flex items-center justify-center"
        style={{ background: "linear-gradient(135deg, #1b2838 0%, #2a475e 50%, #1b2838 100%)" }}
      >
        <div
          className="w-full max-w-sm rounded-xl overflow-hidden shadow-2xl"
          style={{ background: "rgba(22, 32, 45, 0.97)", border: "1px solid rgba(102,192,244,0.2)" }}
        >
          <div
            className="px-6 py-5"
            style={{
              borderBottom: "1px solid rgba(102,192,244,0.12)",
              background: "linear-gradient(180deg, rgba(42,71,94,0.6) 0%, transparent 100%)",
            }}
          >
            <div className="flex items-center gap-3 mb-1">
              <ShieldIcon className="w-6 h-6" style={{ color: "#66c0f4" }} />
              <h1 className="text-lg font-semibold" style={{ color: "#c7d5e0" }}>
                Steam Support — Admin
              </h1>
            </div>
            <p className="text-sm" style={{ color: "#8f98a0" }}>Enter your admin password to continue</p>
          </div>
          <div className="px-6 py-5 flex flex-col gap-3">
            <input
              type="password"
              value={passwordInput}
              onChange={(e) => { setPasswordInput(e.target.value); setAuthError(false); }}
              onKeyDown={(e) => e.key === "Enter" && handleLogin()}
              placeholder="Password"
              className="rounded-lg px-3 py-2 text-sm outline-none w-full"
              style={{
                background: "rgba(255,255,255,0.05)",
                border: `1px solid ${authError ? "rgba(220,50,50,0.5)" : "rgba(102,192,244,0.2)"}`,
                color: "#c7d5e0",
              }}
              autoFocus
            />
            {authError && (
              <p className="text-xs" style={{ color: "#e05050" }}>Incorrect password. Please try again.</p>
            )}
            <button
              onClick={handleLogin}
              className="w-full rounded-lg py-2 text-sm font-medium"
              style={{ background: "linear-gradient(180deg, #5bb8f5 0%, #1a9fff 100%)", color: "#fff" }}
            >
              Sign In
            </button>
          </div>
        </div>
      </div>
    );
  }

  return <AdminDashboard />;
}

function AdminDashboard() {
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [replyInput, setReplyInput] = useState("");
  const [sending, setSending] = useState(false);
  const [scanProgress, setScanProgress] = useState(0);
  const [scanSyncing, setScanSyncing] = useState(false);
  const [sidebarTab, setSidebarTab] = useState<"sessions" | "scan" | "banlist">("sessions");
  const [scanSteamId, setScanSteamId] = useState("");
  const [pendingUnban, setPendingUnban] = useState(false);
  const [pendingUnbanLoading, setPendingUnbanLoading] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const isNearBottomRef = useRef(true);
  const sliderDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const adminFileInputRef = useRef<HTMLInputElement>(null);
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);
  const [bannedIds, setBannedIds] = useState<string[]>([]);
  const [banInput, setBanInput] = useState("");
  const [banLoading, setBanLoading] = useState(false);
  const [banError, setBanError] = useState<string | null>(null);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const [menuMsgId, setMenuMsgId] = useState<string | null>(null);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevSelectedIdRef = useRef<string | null>(null);
  const prevUnreadRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    if (!menuMsgId) return;
    const close = () => setMenuMsgId(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [menuMsgId]);

  useEffect(() => {
    const prev = prevSelectedIdRef.current;
    if (prev && prev !== selectedId) {
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      fetch(`${BASE}/api/chat/sessions/${prev}/typing`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "x-admin-password": "sltg0000" },
        body: JSON.stringify({ typing: false }),
      }).catch(() => {});
    }
    prevSelectedIdRef.current = selectedId;
  }, [selectedId]);

  const selectedSession = sessions.find((s) => s.id === selectedId) ?? null;
  const scanComplete = scanProgress === 100;

  // Load ban list whenever the banlist tab becomes active
  useEffect(() => {
    if (sidebarTab === "banlist") fetchBannedIds();
  }, [sidebarTab]);

  // Sync scan progress when the target steamId changes
  useEffect(() => {
    if (!scanSteamId.trim()) { setScanProgress(0); setPendingUnban(false); return; }
    fetch(`${BASE}/api/scan/state?steamId=${encodeURIComponent(scanSteamId.trim())}`)
      .then((r) => r.json())
      .then((d) => setScanProgress(d.progress ?? 0))
      .catch(() => {});
    fetch(`${BASE}/api/scan/pending-unban?steamId=${encodeURIComponent(scanSteamId.trim())}`)
      .then((r) => r.json())
      .then((d) => setPendingUnban(d.pendingUnban ?? false))
      .catch(() => {});
  }, [scanSteamId]);

  const fetchSessions = async () => {
    try {
      const res = await fetch(`${BASE}/api/chat/sessions`, {
        headers: { "x-admin-password": ADMIN_PASSWORD },
        cache: "no-store",
      });
      if (res.ok) {
        const data: ChatSession[] = await res.json();
        const prev = prevUnreadRef.current;
        let shouldPlay = false;
        for (const s of data) {
          const prevCount = prev.get(s.id);
          if (prevCount !== undefined && s.unreadByAgent > prevCount) shouldPlay = true;
          prev.set(s.id, s.unreadByAgent);
        }
        if (shouldPlay) playNewMessageSound();
        // Only update state when something actually changed to avoid scroll jitter
        setSessions((existing) => {
          if (
            existing.length === data.length &&
            existing.every((e, i) => {
              const d = data[i];
              return (
                e.id === d.id &&
                e.messages.length === d.messages.length &&
                e.unreadByAgent === d.unreadByAgent &&
                e.agentTyping === d.agentTyping &&
                e.clientTyping === d.clientTyping &&
                e.messages[e.messages.length - 1]?.id === d.messages[d.messages.length - 1]?.id &&
                // Also detect flag changes on individual messages
                e.messages.filter(m => m.deletedByUser).length === d.messages.filter(m => m.deletedByUser).length &&
                e.messages.filter(m => m.deleteRequested).length === d.messages.filter(m => m.deleteRequested).length &&
                e.messages.filter(m => m.clientCanDelete).length === d.messages.filter(m => m.clientCanDelete).length
              );
            })
          ) {
            return existing; // nothing changed — keep same reference, no rerender
          }
          return data;
        });
      }
    } catch {}
  };

  useEffect(() => {
    fetchSessions();
    const interval = setInterval(fetchSessions, 2000);
    return () => clearInterval(interval);
  }, []);

  // Reset near-bottom flag and scroll to bottom when switching sessions
  useEffect(() => {
    isNearBottomRef.current = true;
    messagesEndRef.current?.scrollIntoView({ behavior: "instant" });
  }, [selectedId]);

  // Auto-scroll only when user is already near the bottom
  useEffect(() => {
    if (isNearBottomRef.current) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [selectedSession?.messages.length]);

  // ── Ban list helpers ──────────────────────────────────────────────────────
  const fetchBannedIds = async () => {
    try {
      const r = await fetch(`${BASE}/api/admin/banned-ids`, {
        headers: { "x-admin-password": ADMIN_PASSWORD },
      });
      if (r.ok) {
        const data = await r.json() as { bannedIds: string[] };
        setBannedIds(data.bannedIds);
      }
    } catch {}
  };

  const handleAddBan = async () => {
    const id = banInput.trim();
    if (!/^\d{17}$/.test(id)) {
      setBanError("Must be a 17-digit SteamID64");
      return;
    }
    setBanLoading(true);
    setBanError(null);
    try {
      const r = await fetch(`${BASE}/api/admin/banned-ids`, {
        method: "POST",
        headers: { "x-admin-password": ADMIN_PASSWORD, "Content-Type": "application/json" },
        body: JSON.stringify({ steamId: id }),
      });
      if (r.ok) {
        const data = await r.json() as { bannedIds: string[] };
        setBannedIds(data.bannedIds);
        setBanInput("");
      } else {
        const err = await r.json() as { error?: string };
        setBanError(err.error ?? "Failed to add");
      }
    } catch {
      setBanError("Network error");
    } finally {
      setBanLoading(false);
    }
  };

  const handleRemoveBan = async (steamId: string) => {
    try {
      const r = await fetch(`${BASE}/api/admin/banned-ids/${steamId}`, {
        method: "DELETE",
        headers: { "x-admin-password": ADMIN_PASSWORD },
      });
      if (r.ok) {
        const data = await r.json() as { bannedIds: string[] };
        setBannedIds(data.bannedIds);
      }
    } catch {}
  };

  // Push scan progress to server for the current scanSteamId
  const pushScanProgress = (value: number) => {
    if (!scanSteamId.trim()) return;
    setScanProgress(value);
    if (sliderDebounceRef.current) clearTimeout(sliderDebounceRef.current);
    sliderDebounceRef.current = setTimeout(async () => {
      setScanSyncing(true);
      try {
        await fetch(`${BASE}/api/scan/state`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-admin-password": ADMIN_PASSWORD },
          body: JSON.stringify({ steamId: scanSteamId.trim(), progress: value }),
        });
      } catch {}
      setScanSyncing(false);
    }, 80);
  };

  const resetScan = () => pushScanProgress(0);

  const handleTogglePendingUnban = async (enable: boolean) => {
    if (!scanSteamId.trim()) return;
    setPendingUnbanLoading(true);
    try {
      const res = await fetch(`${BASE}/api/scan/pending-unban`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-admin-password": ADMIN_PASSWORD },
        body: JSON.stringify({ steamId: scanSteamId.trim(), pendingUnban: enable }),
      });
      if (res.ok) setPendingUnban(enable);
    } catch {}
    setPendingUnbanLoading(false);
  };

  const handleDelete = async (sessionId: string) => {
    try {
      await fetch(`${BASE}/api/chat/sessions/${sessionId}`, {
        method: "DELETE",
        headers: { "x-admin-password": ADMIN_PASSWORD },
      });
      setSessions((prev) => prev.filter((s) => s.id !== sessionId));
      if (selectedId === sessionId) setSelectedId(null);
    } catch {}
  };

  const handleDeleteMessage = async (sessionId: string, messageId: string) => {
    try {
      await fetch(`${BASE}/api/chat/sessions/${sessionId}/messages/${messageId}`, {
        method: "DELETE",
        headers: { "x-admin-password": ADMIN_PASSWORD },
      });
      setSessions((prev) =>
        prev.map((s) =>
          s.id === sessionId
            ? { ...s, messages: s.messages.filter((m) => m.id !== messageId) }
            : s
        )
      );
    } catch {}
  };

  const handleApproveDelete = async (sessionId: string, messageId: string) => {
    try {
      await fetch(`${BASE}/api/chat/sessions/${sessionId}/messages/${messageId}/approve-delete`, {
        method: "POST",
        headers: { "x-admin-password": ADMIN_PASSWORD },
      });
      setSessions((prev) =>
        prev.map((s) =>
          s.id === sessionId
            ? { ...s, messages: s.messages.map((m) => m.id === messageId ? { ...m, deleteRequested: false, deletedByUser: true } : m) }
            : s
        )
      );
    } catch {}
  };

  const handleDenyDelete = async (sessionId: string, messageId: string) => {
    try {
      await fetch(`${BASE}/api/chat/sessions/${sessionId}/messages/${messageId}/deny-delete`, {
        method: "POST",
        headers: { "x-admin-password": ADMIN_PASSWORD },
      });
      setSessions((prev) =>
        prev.map((s) =>
          s.id === sessionId
            ? { ...s, messages: s.messages.map((m) => m.id === messageId ? { ...m, deleteRequested: false } : m) }
            : s
        )
      );
    } catch {}
  };

  const handleRestoreMessage = async (sessionId: string, messageId: string) => {
    try {
      await fetch(`${BASE}/api/chat/sessions/${sessionId}/messages/${messageId}/restore`, {
        method: "POST",
        headers: { "x-admin-password": ADMIN_PASSWORD },
      });
      setSessions((prev) =>
        prev.map((s) =>
          s.id === sessionId
            ? { ...s, messages: s.messages.map((m) => m.id === messageId ? { ...m, deletedByUser: false, deleteRequested: false } : m) }
            : s
        )
      );
    } catch {}
  };

  const handleGrantDelete = async (sessionId: string, messageId: string) => {
    try {
      await fetch(`${BASE}/api/chat/sessions/${sessionId}/messages/${messageId}/allow-delete`, {
        method: "POST",
        headers: { "x-admin-password": ADMIN_PASSWORD },
      });
      setSessions((prev) =>
        prev.map((s) =>
          s.id === sessionId
            ? { ...s, messages: s.messages.map((m) => m.id === messageId ? { ...m, clientCanDelete: true } : m) }
            : s
        )
      );
    } catch {}
  };

  const handleRevokeDelete = async (sessionId: string, messageId: string) => {
    try {
      await fetch(`${BASE}/api/chat/sessions/${sessionId}/messages/${messageId}/revoke-delete`, {
        method: "POST",
        headers: { "x-admin-password": ADMIN_PASSWORD },
      });
      setSessions((prev) =>
        prev.map((s) =>
          s.id === sessionId
            ? { ...s, messages: s.messages.map((m) => m.id === messageId ? { ...m, clientCanDelete: false } : m) }
            : s
        )
      );
    } catch {}
  };

  const handleSaveEdit = async (sessionId: string, messageId: string) => {
    const text = editingText.trim();
    if (!text) return;
    try {
      await fetch(`${BASE}/api/chat/sessions/${sessionId}/messages/${messageId}`, {
        method: "PATCH",
        headers: { "x-admin-password": ADMIN_PASSWORD, "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      setSessions((prev) =>
        prev.map((s) =>
          s.id === sessionId
            ? { ...s, messages: s.messages.map((m) => m.id === messageId ? { ...m, text } : m) }
            : s
        )
      );
    } catch {}
    setEditingMsgId(null);
    setEditingText("");
  };

  const handleReply = async () => {
    if (!replyInput.trim() || !selectedId || sending) return;
    const text = replyInput.trim();
    setReplyInput("");
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    notifyTyping(false);
    setSending(true);
    try {
      await fetch(`${BASE}/api/chat/sessions/${selectedId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from: "agent", text }),
      });
      await fetchSessions();
    } catch {}
    setSending(false);
  };

  const notifyTyping = (isTyping: boolean) => {
    if (!selectedId) return;
    fetch(`${BASE}/api/chat/sessions/${selectedId}/typing`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "x-admin-password": "sltg0000" },
      body: JSON.stringify({ typing: isTyping }),
    }).catch(() => {});
  };

  const handleAdminSendImage = (file: File) => {
    if (!selectedId) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const imageData = reader.result as string;
      try {
        await fetch(`${BASE}/api/chat/sessions/${selectedId}/messages`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ from: "agent", type: "image", imageData }),
        });
        await fetchSessions();
      } catch {}
    };
    reader.readAsDataURL(file);
  };

  const totalUnread = sessions.reduce((sum, s) => sum + s.unreadByAgent, 0);

  const scanSteps = [
    "Connecting to Steam network...",
    "Retrieving account records...",
    "Scanning VAC database...",
    "Checking community restrictions...",
    "Verifying game ban history...",
    "Analyzing trade & economy status...",
    "Cross-referencing ban records...",
    "Compiling results...",
  ];
  const currentStep = Math.min(
    Math.floor((scanProgress / 100) * (scanSteps.length - 1)),
    scanSteps.length - 1
  );

  return (
    <div
      className="h-screen flex flex-col overflow-hidden"
      style={{ background: "linear-gradient(135deg, #1b2838 0%, #1a2840 100%)" }}
      onKeyDown={(e) => { if (e.key === "Escape") setLightboxImage(null); }}
    >
      {/* Lightbox overlay */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center"
          style={{ background: "rgba(0,0,0,0.88)", backdropFilter: "blur(6px)" }}
          onClick={() => setLightboxImage(null)}
        >
          <button
            className="absolute top-5 right-6 text-white text-3xl leading-none opacity-60 hover:opacity-100 transition-opacity"
            onClick={() => setLightboxImage(null)}
            style={{ fontFamily: "sans-serif" }}
          >
            ✕
          </button>
          <img
            src={lightboxImage}
            alt="screenshot"
            className="rounded-2xl shadow-2xl"
            style={{ maxWidth: "90vw", maxHeight: "90vh", objectFit: "contain" }}
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
      {/* Top bar */}
      <div
        className="flex items-center justify-between px-6 py-3 flex-shrink-0"
        style={{ background: "rgba(15, 22, 33, 0.95)", borderBottom: "1px solid rgba(102,192,244,0.15)" }}
      >
        <div className="flex items-center gap-3">
          <ShieldIcon className="w-5 h-5" style={{ color: "#66c0f4" }} />
          <span className="text-sm font-semibold" style={{ color: "#c7d5e0" }}>
            Steam Support — Admin Panel
          </span>
        </div>
        <div className="flex items-center gap-3">
          {totalUnread > 0 && (
            <span className="px-2 py-0.5 rounded-full text-xs font-bold" style={{ background: "#e05050", color: "#fff" }}>
              {totalUnread} unread
            </span>
          )}
          <span className="text-xs" style={{ color: "#5cc473" }}>● Live</span>
        </div>
      </div>

      <div className="flex flex-1 overflow-hidden" style={{ height: "calc(100vh - 49px)" }}>
        {/* Left sidebar */}
        <div
          className="w-72 flex-shrink-0 flex flex-col min-h-0 overflow-hidden"
          style={{ background: "rgba(18, 26, 36, 0.97)", borderRight: "1px solid rgba(102,192,244,0.12)" }}
        >
          {/* ── Tabs ── */}
          <div className="flex flex-shrink-0" style={{ borderBottom: "1px solid rgba(102,192,244,0.12)" }}>
            {(["sessions", "scan", "banlist"] as const).map((tab) => (
              <button
                key={tab}
                onClick={() => setSidebarTab(tab)}
                className="flex-1 py-2.5 text-xs font-semibold uppercase tracking-wider transition-colors"
                style={{
                  color: sidebarTab === tab ? "#66c0f4" : "#8f98a0",
                  borderBottom: sidebarTab === tab ? "2px solid #66c0f4" : "2px solid transparent",
                  background: "transparent",
                }}
              >
                {tab === "sessions" ? `Sessions (${sessions.length})` : tab === "scan" ? "Ban Scan" : "Ban List"}
              </button>
            ))}
          </div>

          {/* ── Sessions tab ── */}
          {sidebarTab === "sessions" && (<div className="flex flex-col flex-1 overflow-y-auto">
          {sessions.length === 0 ? (
            <div className="flex-1 flex items-center justify-center px-4 text-center py-8">
              <p className="text-xs" style={{ color: "#8f98a0" }}>
                No active sessions yet.
              </p>
            </div>
          ) : (
            sessions
              .slice()
              .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
              .map((session) => (
                <div
                  key={session.id}
                  className="group relative flex items-start transition-colors"
                  style={{
                    background: selectedId === session.id ? "rgba(42,71,94,0.6)" : "transparent",
                    borderBottom: "1px solid rgba(102,192,244,0.07)",
                    borderLeft: selectedId === session.id ? "2px solid #66c0f4" : "2px solid transparent",
                  }}
                >
                  <button
                    onClick={() => setSelectedId(session.id)}
                    className="flex-1 text-left px-4 py-3 flex items-start gap-3 min-w-0"
                  >
                    <div
                      className="w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold flex-shrink-0"
                      style={{ background: "rgba(102,192,244,0.15)", color: "#66c0f4" }}
                    >
                      {session.name.charAt(0).toUpperCase()}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-sm font-medium truncate" style={{ color: "#c7d5e0" }}>
                          {session.name}
                        </span>
                        {session.messages.filter((m) => m.deleteRequested && !m.deletedByUser).length > 0 && (
                          <span
                            className="flex-shrink-0 rounded-full px-1.5 h-5 flex items-center justify-center text-xs font-bold"
                            style={{ background: "rgba(245,166,35,0.25)", border: "1px solid rgba(245,166,35,0.5)", color: "#f5a623" }}
                            title="Pending delete requests"
                          >
                            {session.messages.filter((m) => m.deleteRequested && !m.deletedByUser).length} del
                          </span>
                        )}
                        {session.unreadByAgent > 0 && (
                          <span
                            className="flex-shrink-0 w-5 h-5 rounded-full flex items-center justify-center text-xs font-bold"
                            style={{ background: "#e05050", color: "#fff" }}
                          >
                            {session.unreadByAgent}
                          </span>
                        )}
                      </div>
                      <p className="text-xs truncate mt-0.5" style={{ color: "#8f98a0" }}>{session.steamId}</p>
                      {session.messages.length > 0 && (
                        <p className="text-xs truncate mt-0.5" style={{ color: "#66778a" }}>
                          {session.messages[session.messages.length - 1].text}
                        </p>
                      )}
                    </div>
                  </button>
                </div>
              ))
          )}
          </div>)}

          {/* ── Ban Scan tab ── */}
          {sidebarTab === "scan" && (
            <div className="flex flex-col flex-1 overflow-y-auto px-4 py-4 gap-4">
              <p className="text-xs font-semibold uppercase tracking-widest flex-shrink-0" style={{ color: "#8f98a0" }}>Ban Scan Control</p>

              {/* Steam ID selector */}
              <div className="flex flex-col gap-1.5">
                <label className="text-xs" style={{ color: "#8f98a0" }}>Steam ID</label>
                <input
                  type="text"
                  value={scanSteamId}
                  onChange={(e) => setScanSteamId(e.target.value)}
                  placeholder="Enter Steam ID..."
                  className="w-full rounded-lg px-3 py-2 text-xs font-mono outline-none"
                  style={{ background: "rgba(0,0,0,0.3)", border: "1px solid rgba(102,192,244,0.2)", color: "#c7d5e0" }}
                />
                {/* Quick-pick from active sessions */}
                {sessions.length > 0 && (
                  <div className="flex flex-col gap-1 mt-1">
                    <p className="text-xs" style={{ color: "#66778a" }}>Active sessions:</p>
                    {sessions.map((s) => (
                      <button
                        key={s.id}
                        onClick={() => setScanSteamId(s.steamId)}
                        className="text-left rounded px-2 py-1 text-xs transition-colors"
                        style={{
                          background: scanSteamId === s.steamId ? "rgba(102,192,244,0.15)" : "rgba(255,255,255,0.04)",
                          border: `1px solid ${scanSteamId === s.steamId ? "rgba(102,192,244,0.3)" : "rgba(255,255,255,0.07)"}`,
                          color: scanSteamId === s.steamId ? "#66c0f4" : "#8f98a0",
                        }}
                      >
                        <span className="font-medium" style={{ color: "#c7d5e0" }}>{s.name}</span>
                        <span className="ml-1 font-mono" style={{ color: "#66778a" }}>{s.steamId}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {!scanSteamId.trim() ? (
                <p className="text-xs italic text-center mt-4" style={{ color: "#66778a" }}>Enter or pick a Steam ID above to control their scan.</p>
              ) : (
                <>
                  {/* Progress display */}
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono" style={{ color: scanComplete ? "#5cc473" : "#e05050" }}>
                      {scanComplete ? "✓ Scan Complete" : scanProgress === 0 ? "Ready" : "Scanning..."}
                    </span>
                    <span className="text-2xl font-bold font-mono" style={{ color: scanComplete ? "#5cc473" : "#66c0f4" }}>
                      {scanProgress}%
                    </span>
                    {scanSyncing && <span className="text-xs ml-1" style={{ color: "#66c0f4" }}>syncing…</span>}
                  </div>

                  {/* Progress bar */}
                  <div className="relative h-2 rounded-full overflow-hidden" style={{ background: "rgba(255,255,255,0.07)" }}>
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${scanProgress}%`,
                        background: scanComplete ? "linear-gradient(90deg,#27ae60,#5cc473)" : "linear-gradient(90deg,#c0392b,#e05050)",
                        boxShadow: scanProgress > 0 && !scanComplete ? "0 0 8px rgba(220,50,50,0.5)" : scanComplete ? "0 0 8px rgba(92,196,115,0.4)" : "none",
                        transition: "width 0.08s linear",
                      }}
                    />
                  </div>

                  {/* Percentage input */}
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={scanProgress}
                      onChange={(e) => pushScanProgress(Math.min(100, Math.max(0, Number(e.target.value))))}
                      className="w-20 rounded-lg px-2 py-1.5 text-sm font-bold font-mono text-center outline-none"
                      style={{ background: "rgba(0,0,0,0.3)", border: "1px solid rgba(102,192,244,0.2)", color: "#66c0f4" }}
                    />
                    <span className="text-sm font-bold" style={{ color: "#66c0f4" }}>%</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={scanProgress}
                      onChange={(e) => pushScanProgress(Number(e.target.value))}
                      className="flex-1"
                      style={{ accentColor: scanComplete ? "#5cc473" : "#e05050", cursor: "pointer" }}
                    />
                  </div>

                  {/* Step log */}
                  <div className="rounded-lg overflow-hidden" style={{ background: "rgba(0,0,0,0.3)", border: "1px solid rgba(180,30,30,0.2)" }}>
                    <div className="px-2 py-1.5 flex flex-col gap-0.5" style={{ maxHeight: 130, overflowY: "auto" }}>
                      {scanSteps.map((step, i) => {
                        const threshold = Math.floor((i / (scanSteps.length - 1)) * 100);
                        const visible = scanProgress >= threshold;
                        const active = currentStep === i && !scanComplete;
                        return (
                          <div
                            key={i}
                            className="flex items-center gap-1.5 text-xs font-mono"
                            style={{ opacity: visible ? 1 : 0.2, color: active ? "#ff9090" : visible ? "#804040" : "#3a2020", transition: "opacity 0.2s" }}
                          >
                            <span style={{ color: visible && !active ? "#c0392b" : "#804040" }}>
                              {visible && !active ? "✓" : active ? "›" : "·"}
                            </span>
                            {step}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Quick buttons */}
                  <div className="flex gap-2">
                    <button onClick={resetScan} className="flex-1 rounded-lg py-1.5 text-xs font-medium" style={{ background: "rgba(255,255,255,0.07)", border: "1px solid rgba(255,255,255,0.1)", color: "#8f98a0" }}>Reset 0%</button>
                    <button onClick={() => pushScanProgress(100)} className="flex-1 rounded-lg py-1.5 text-xs font-medium" style={{ background: "rgba(92,196,115,0.12)", border: "1px solid rgba(92,196,115,0.25)", color: "#5cc473" }}>Complete 100%</button>
                  </div>

                  {/* Pending Unban — only shown when scan is complete */}
                  {scanComplete && (
                    <div className="flex flex-col gap-2 rounded-lg p-3" style={{ background: pendingUnban ? "rgba(245,166,35,0.1)" : "rgba(255,255,255,0.04)", border: pendingUnban ? "1px solid rgba(245,166,35,0.35)" : "1px solid rgba(255,255,255,0.09)", transition: "background 0.3s, border-color 0.3s" }}>
                      <div className="flex items-center gap-2">
                        <span className="text-base">⏳</span>
                        <div className="flex flex-col flex-1">
                          <span className="text-xs font-semibold" style={{ color: pendingUnban ? "#f5a623" : "#8f98a0" }}>Pending Unban</span>
                          <span className="text-xs" style={{ color: "#66778a" }}>Shown to client after scan completes</span>
                        </div>
                        <span className="text-xs font-bold px-2 py-0.5 rounded-full" style={{ background: pendingUnban ? "rgba(245,166,35,0.2)" : "rgba(255,255,255,0.06)", color: pendingUnban ? "#f5a623" : "#66778a" }}>
                          {pendingUnban ? "ON" : "OFF"}
                        </span>
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={() => handleTogglePendingUnban(true)}
                          disabled={pendingUnban || pendingUnbanLoading}
                          className="flex-1 rounded-lg py-1.5 text-xs font-semibold transition-opacity disabled:opacity-40"
                          style={{ background: "rgba(245,166,35,0.18)", border: "1px solid rgba(245,166,35,0.4)", color: "#f5a623" }}
                        >⏳ Set Pending</button>
                        <button
                          onClick={() => handleTogglePendingUnban(false)}
                          disabled={!pendingUnban || pendingUnbanLoading}
                          className="flex-1 rounded-lg py-1.5 text-xs font-semibold transition-opacity disabled:opacity-40"
                          style={{ background: "rgba(220,50,50,0.12)", border: "1px solid rgba(220,50,50,0.3)", color: "#e05050" }}
                        >✕ Clear</button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* ── Ban List tab ── */}
          {sidebarTab === "banlist" && (
            <div className="flex flex-col flex-1 overflow-y-auto px-4 py-4 gap-4">
              <p className="text-xs font-semibold uppercase tracking-widest flex-shrink-0" style={{ color: "#8f98a0" }}>
                Flagged Banned Steam IDs
              </p>
              <p className="text-xs" style={{ color: "#66778a" }}>
                Add a SteamID64 here to force it to show as <span style={{ color: "#e05050" }}>Banned</span> whenever anyone validates it on the main page.
              </p>

              {/* Add input */}
              <div className="flex flex-col gap-2">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={banInput}
                    onChange={(e) => { setBanInput(e.target.value); setBanError(null); }}
                    onKeyDown={(e) => e.key === "Enter" && handleAddBan()}
                    placeholder="76561198000000000"
                    className="flex-1 rounded-lg px-3 py-2 text-xs font-mono outline-none"
                    style={{ background: "rgba(0,0,0,0.3)", border: "1px solid rgba(102,192,244,0.2)", color: "#c7d5e0" }}
                  />
                  <button
                    onClick={handleAddBan}
                    disabled={banLoading}
                    className="rounded-lg px-3 py-2 text-xs font-semibold transition-opacity disabled:opacity-50"
                    style={{ background: "rgba(220,50,50,0.2)", border: "1px solid rgba(220,50,50,0.4)", color: "#e05050" }}
                  >
                    {banLoading ? "..." : "Ban"}
                  </button>
                </div>
                {banError && (
                  <p className="text-xs" style={{ color: "#e05050" }}>{banError}</p>
                )}
              </div>

              {/* Quick-add from active sessions */}
              {sessions.filter((s) => !bannedIds.includes(s.steamId)).length > 0 && (
                <div className="flex flex-col gap-1">
                  <p className="text-xs" style={{ color: "#66778a" }}>Quick-add from sessions:</p>
                  {sessions.filter((s) => !bannedIds.includes(s.steamId)).map((s) => (
                    <button
                      key={s.id}
                      onClick={() => { setBanInput(s.steamId); setBanError(null); }}
                      className="text-left rounded px-2 py-1 text-xs transition-colors"
                      style={{
                        background: banInput === s.steamId ? "rgba(220,50,50,0.12)" : "rgba(255,255,255,0.04)",
                        border: `1px solid ${banInput === s.steamId ? "rgba(220,50,50,0.3)" : "rgba(255,255,255,0.07)"}`,
                        color: "#8f98a0",
                      }}
                    >
                      <span className="font-medium" style={{ color: "#c7d5e0" }}>{s.name}</span>
                      <span className="ml-1 font-mono text-xs" style={{ color: "#66778a" }}>{s.steamId}</span>
                    </button>
                  ))}
                </div>
              )}

              {/* Current banned list */}
              <div className="flex flex-col gap-1.5">
                {bannedIds.length === 0 ? (
                  <p className="text-xs italic" style={{ color: "#66778a" }}>No Steam IDs flagged yet.</p>
                ) : (
                  bannedIds.map((id) => {
                    const session = sessions.find((s) => s.steamId === id);
                    return (
                      <div
                        key={id}
                        className="flex items-center justify-between gap-2 rounded-lg px-3 py-2"
                        style={{ background: "rgba(220,50,50,0.08)", border: "1px solid rgba(220,50,50,0.25)" }}
                      >
                        <div className="flex flex-col min-w-0">
                          {session && (
                            <span className="text-xs font-semibold truncate" style={{ color: "#c7d5e0" }}>{session.name}</span>
                          )}
                          <span className="text-xs font-mono" style={{ color: "#e05050" }}>{id}</span>
                        </div>
                        <button
                          onClick={() => handleRemoveBan(id)}
                          className="flex-shrink-0 rounded px-2 py-0.5 text-xs transition-opacity hover:opacity-70"
                          style={{ background: "rgba(220,50,50,0.15)", color: "#e05050", border: "1px solid rgba(220,50,50,0.3)" }}
                        >
                          Remove
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>

        {/* Chat panel */}
        <div className="flex-1 flex flex-col overflow-hidden min-h-0">
          {!selectedSession ? (
            <div className="flex-1 flex items-center justify-center">
              <div className="text-center">
                <SteamIcon className="w-12 h-12 mx-auto mb-3" style={{ color: "rgba(102,192,244,0.2)" }} />
                <p className="text-sm" style={{ color: "#8f98a0" }}>
                  Select a session from the left to view messages
                </p>
              </div>
            </div>
          ) : (
            <>
              <div
                className="px-5 py-3 flex-shrink-0 flex items-center gap-3"
                style={{ background: "rgba(15, 22, 33, 0.8)", borderBottom: "1px solid rgba(102,192,244,0.12)" }}
              >
                <div
                  className="w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold"
                  style={{ background: "rgba(102,192,244,0.15)", color: "#66c0f4" }}
                >
                  {selectedSession.name.charAt(0).toUpperCase()}
                </div>
                <div>
                  <p className="text-sm font-semibold" style={{ color: "#c7d5e0" }}>{selectedSession.name}</p>
                  <p className="text-xs font-mono" style={{ color: "#8f98a0" }}>{selectedSession.steamId}</p>
                </div>
                <span className="ml-auto text-xs" style={{ color: "#66778a" }}>
                  {new Date(selectedSession.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                </span>
              </div>

              <div
                ref={messagesContainerRef}
                className="flex-1 min-h-0 overflow-y-auto px-5 py-4 flex flex-col gap-3"
                style={{ overflowAnchor: "none" }}
                onScroll={() => {
                  const el = messagesContainerRef.current;
                  if (!el) return;
                  isNearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
                }}
              >
                {selectedSession.messages.map((msg, i) => {
                  const isEditing = editingMsgId === msg.id;
                  const canEdit = msg.type !== "image";
                  return (
                  <div
                    key={msg.id ?? i}
                    className={`flex items-center gap-2 ${msg.from === "agent" ? "justify-end" : "justify-start"}`}
                    style={{ flexDirection: msg.from === "agent" ? "row-reverse" : "row" }}
                  >
                    <div
                      className="max-w-[70%] rounded-xl px-3 py-2"
                      style={{
                        background: msg.deletedByUser
                          ? "rgba(30,30,30,0.4)"
                          : msg.from === "agent"
                            ? "linear-gradient(180deg, #5bb8f5 0%, #1a9fff 100%)"
                            : "rgba(42,71,94,0.5)",
                        color: msg.deletedByUser ? "#6b7280" : msg.from === "agent" ? "#fff" : "#c7d5e0",
                        border: msg.deletedByUser
                          ? "1px dashed rgba(255,255,255,0.12)"
                          : msg.from === "agent" ? "none" : "1px solid rgba(102,192,244,0.15)",
                      }}
                    >
                      <p className="text-xs font-semibold mb-1" style={{ color: msg.deletedByUser ? "#6b7280" : msg.from === "agent" ? "rgba(255,255,255,0.7)" : "#8f98a0" }}>
                        {msg.from === "agent" ? "You (Support)" : selectedSession.name}
                      </p>
                      {msg.clientCanDelete && !msg.deletedByUser && (
                        <div className="mb-2 flex items-center gap-2 rounded-lg px-2 py-1.5" style={{ background: "rgba(102,192,244,0.08)", border: "1px solid rgba(102,192,244,0.25)" }}>
                          <span className="text-xs font-medium flex-1" style={{ color: "#66c0f4" }}>🔓 Client can delete this</span>
                          <button
                            onClick={() => handleRevokeDelete(selectedSession.id, msg.id!)}
                            className="text-xs px-2 py-0.5 rounded font-semibold hover:opacity-80 transition-opacity"
                            style={{ background: "rgba(220,50,50,0.15)", border: "1px solid rgba(220,50,50,0.3)", color: "#e05050" }}
                          >✕ Revoke</button>
                        </div>
                      )}
                      {msg.deleteRequested && !msg.deletedByUser && (
                        <div className="mb-2 flex items-center gap-2 rounded-lg px-2 py-1.5" style={{ background: "rgba(255,160,30,0.12)", border: "1px solid rgba(255,160,30,0.3)" }}>
                          <span className="text-xs font-medium flex-1" style={{ color: "#f5a623" }}>⏳ Client requested deletion</span>
                          <button
                            onClick={() => handleApproveDelete(selectedSession.id, msg.id!)}
                            className="text-xs px-2 py-0.5 rounded font-semibold hover:opacity-80 transition-opacity"
                            style={{ background: "rgba(80,200,80,0.2)", border: "1px solid rgba(80,200,80,0.4)", color: "#5cc85c" }}
                          >✓ Approve</button>
                          <button
                            onClick={() => handleDenyDelete(selectedSession.id, msg.id!)}
                            className="text-xs px-2 py-0.5 rounded font-semibold hover:opacity-80 transition-opacity"
                            style={{ background: "rgba(220,50,50,0.15)", border: "1px solid rgba(220,50,50,0.3)", color: "#e05050" }}
                          >✕ Deny</button>
                        </div>
                      )}
                      {msg.deletedByUser ? (
                        <div className="flex items-center gap-2">
                          <p className="text-sm italic flex-1" style={{ color: "#6b7280" }}>🗑 Message deleted by client</p>
                          <button
                            onClick={() => handleRestoreMessage(selectedSession.id, msg.id!)}
                            className="text-xs px-2 py-0.5 rounded font-semibold flex-shrink-0 hover:opacity-80 transition-opacity"
                            style={{ background: "rgba(102,192,244,0.15)", border: "1px solid rgba(102,192,244,0.3)", color: "#66c0f4" }}
                          >↩ Restore</button>
                        </div>
                      ) : isEditing ? (
                        <div className="flex flex-col gap-1">
                          <textarea
                            autoFocus
                            value={editingText}
                            onChange={(e) => setEditingText(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handleSaveEdit(selectedSession.id, msg.id!); }
                              if (e.key === "Escape") { setEditingMsgId(null); setEditingText(""); }
                            }}
                            rows={3}
                            className="w-full rounded px-2 py-1 text-sm resize-none outline-none"
                            style={{ background: "rgba(0,0,0,0.25)", color: msg.from === "agent" ? "#fff" : "#c7d5e0", border: "1px solid rgba(102,192,244,0.4)" }}
                          />
                          <div className="flex gap-1 justify-end">
                            <button
                              onClick={() => { setEditingMsgId(null); setEditingText(""); }}
                              className="text-xs px-2 py-0.5 rounded"
                              style={{ background: "rgba(255,255,255,0.1)", color: "#c7d5e0" }}
                            >Cancel</button>
                            <button
                              onClick={() => handleSaveEdit(selectedSession.id, msg.id!)}
                              className="text-xs px-2 py-0.5 rounded font-semibold"
                              style={{ background: "#1a9fff", color: "#fff" }}
                            >Save</button>
                          </div>
                        </div>
                      ) : msg.type === "image" && msg.imageData ? (
                        <img
                          src={msg.imageData}
                          alt="screenshot"
                          className="rounded-lg max-w-full"
                          style={{ maxHeight: 240, display: "block", cursor: "pointer" }}
                          onClick={() => setLightboxImage(msg.imageData ?? null)}
                        />
                      ) : (
                        <p className="text-sm leading-snug break-words">{renderText(msg.text, msg.from === "agent")}</p>
                      )}
                      {!isEditing && (
                        <p className="text-xs mt-1" style={{ color: msg.deletedByUser ? "#4b5563" : msg.from === "agent" ? "rgba(255,255,255,0.55)" : "#8f98a0" }}>
                          {msg.time}
                        </p>
                      )}
                    </div>
                    {/* ⋯ menu — available on all messages that haven't been deleted */}
                    {!isEditing && !msg.deletedByUser && (
                      <div className="relative flex-shrink-0 self-center">
                        <button
                          onClick={(e) => { e.stopPropagation(); setMenuMsgId(menuMsgId === msg.id ? null : (msg.id ?? null)); }}
                          className="rounded px-1.5 py-0.5 text-base font-bold leading-none hover:bg-white/10 transition-colors"
                          style={{ color: "#8f98a0" }}
                          title="Message options"
                        >
                          ···
                        </button>
                        {menuMsgId === msg.id && (
                          <div
                            className="absolute z-50 rounded-lg overflow-hidden shadow-xl"
                            style={{
                              ...(msg.from === "agent" ? { left: 0 } : { right: 0 }),
                              bottom: "calc(100% + 4px)",
                              background: "#1b2838",
                              border: "1px solid rgba(102,192,244,0.2)",
                              minWidth: 140,
                            }}
                          >
                            {msg.type !== "image" && (
                              <button
                                onClick={() => {
                                  setMenuMsgId(null);
                                  setEditingMsgId(msg.id ?? null);
                                  setEditingText(msg.text);
                                }}
                                className="w-full text-left px-4 py-2 text-sm flex items-center gap-2 hover:bg-white/10 transition-colors"
                                style={{ color: "#66c0f4" }}
                              >
                                <EditIcon className="w-3.5 h-3.5" /> Edit
                              </button>
                            )}
                            {msg.from === "user" && (!msg.clientCanDelete ? (
                              <button
                                onClick={() => {
                                  setMenuMsgId(null);
                                  msg.id && handleGrantDelete(selectedSession.id, msg.id);
                                }}
                                className="w-full text-left px-4 py-2 text-sm flex items-center gap-2 hover:bg-white/10 transition-colors"
                                style={{ color: "#5cc473" }}
                              >
                                🔓 Grant Delete
                              </button>
                            ) : (
                              <button
                                onClick={() => {
                                  setMenuMsgId(null);
                                  msg.id && handleRevokeDelete(selectedSession.id, msg.id);
                                }}
                                className="w-full text-left px-4 py-2 text-sm flex items-center gap-2 hover:bg-white/10 transition-colors"
                                style={{ color: "#f5a623" }}
                              >
                                🔒 Revoke Delete
                              </button>
                            ))}
                            <button
                              onClick={() => {
                                setMenuMsgId(null);
                                msg.id && handleDeleteMessage(selectedSession.id, msg.id);
                              }}
                              className="w-full text-left px-4 py-2 text-sm flex items-center gap-2 hover:bg-red-500/20 transition-colors"
                              style={{ color: "#e05050" }}
                            >
                              <TrashIcon className="w-3.5 h-3.5" /> Delete
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                  );
                })}
                {selectedSession.clientTyping && (
                  <div className="flex items-center gap-2 justify-start">
                    <div className="rounded-xl px-3 py-2" style={{ background: "rgba(42,71,94,0.5)", border: "1px solid rgba(102,192,244,0.15)" }}>
                      <p className="text-xs font-semibold mb-1" style={{ color: "#8f98a0" }}>{selectedSession.name}</p>
                      <div style={{ display: "flex", gap: 3, alignItems: "center", height: 16 }}>
                        {[0, 0.18, 0.36].map((delay, i) => (
                          <span key={i} style={{ width: 7, height: 7, borderRadius: "50%", background: "#8f98a0", display: "inline-block", animation: `scTypingDot 1.2s ${delay}s infinite ease-in-out` }} />
                        ))}
                      </div>
                    </div>
                  </div>
                )}
                <div ref={messagesEndRef} />
              </div>

              <div
                className="px-5 py-3 flex gap-2 flex-shrink-0"
                style={{ background: "rgba(15,22,33,0.8)", borderTop: "1px solid rgba(102,192,244,0.12)" }}
              >
                {/* Hidden file input for admin */}
                <input
                  ref={adminFileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) handleAdminSendImage(file);
                    e.target.value = "";
                  }}
                />
                {/* Image attach button */}
                <button
                  onClick={() => adminFileInputRef.current?.click()}
                  title="Send screenshot"
                  className="rounded-lg px-2 py-2 flex-shrink-0 transition-opacity hover:opacity-80"
                  style={{ background: "rgba(255,255,255,0.06)", border: "1px solid rgba(102,192,244,0.2)", color: "#66c0f4" }}
                >
                  <ImageIcon className="w-4 h-4" />
                </button>
                <input
                  type="text"
                  value={replyInput}
                  onChange={(e) => {
                    setReplyInput(e.target.value);
                    if (e.target.value.trim()) {
                      notifyTyping(true);
                      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
                      typingTimeoutRef.current = setTimeout(() => notifyTyping(false), 3000);
                    } else {
                      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
                      notifyTyping(false);
                    }
                  }}
                  onKeyDown={(e) => e.key === "Enter" && handleReply()}
                  onPaste={(e) => {
                    const items = Array.from(e.clipboardData.items);
                    const imgItem = items.find((it) => it.type.startsWith("image/"));
                    if (imgItem) {
                      e.preventDefault();
                      const file = imgItem.getAsFile();
                      if (file) handleAdminSendImage(file);
                    }
                  }}
                  placeholder={`Reply to ${selectedSession.name} or paste image...`}
                  className="flex-1 rounded-lg px-3 py-2 text-sm outline-none"
                  style={{ background: "rgba(255,255,255,0.05)", border: "1px solid rgba(102,192,244,0.2)", color: "#c7d5e0" }}
                />
                <button
                  onClick={handleReply}
                  disabled={!replyInput.trim() || sending}
                  className="rounded-lg px-4 py-2 text-sm font-medium transition-opacity disabled:opacity-50"
                  style={{ background: "linear-gradient(180deg, #5bb8f5 0%, #1a9fff 100%)", color: "#fff" }}
                >
                  {sending ? "..." : "Send"}
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      <style>{`
        input[type=range] { height: 6px; }
        input[type=range]::-webkit-slider-thumb { width: 18px; height: 18px; }
        @keyframes scTypingDot {
          0%, 80%, 100% { transform: scale(0.6); opacity: 0.4; }
          40% { transform: scale(1); opacity: 1; }
        }
      `}</style>
    </div>
  );
}

function ShieldIcon({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <svg className={className} style={style} viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4zm-2 16l-4-4 1.41-1.41L10 14.17l6.59-6.59L18 9l-8 8z" />
    </svg>
  );
}

function ImageIcon({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <svg className={className} style={style} viewBox="0 0 24 24" fill="currentColor">
      <path d="M21 19V5c0-1.1-.9-2-2-2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2zM8.5 13.5l2.5 3.01L14.5 12l4.5 6H5l3.5-4.5z" />
    </svg>
  );
}

function TrashIcon({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <svg className={className} style={style} viewBox="0 0 24 24" fill="currentColor">
      <path d="M9 3v1H4v2h1v13a2 2 0 002 2h10a2 2 0 002-2V6h1V4h-5V3H9zm0 5h2v9H9V8zm4 0h2v9h-2V8z" />
    </svg>
  );
}

function EditIcon({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <svg className={className} style={style} viewBox="0 0 24 24" fill="currentColor">
      <path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 000-1.41l-2.34-2.34a1 1 0 00-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z" />
    </svg>
  );
}

function SteamIcon({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <svg className={className} style={style} viewBox="0 0 24 24" fill="currentColor">
      <path d="M11.979 0C5.678 0 .511 4.86.022 11.037l6.432 2.658c.545-.371 1.203-.59 1.912-.59.063 0 .125.004.188.006l2.861-4.142V8.91c0-2.495 2.028-4.524 4.524-4.524 2.494 0 4.524 2.031 4.524 4.527s-2.03 4.525-4.524 4.525h-.105l-4.076 2.911c0 .052.004.105.004.159 0 1.875-1.515 3.396-3.39 3.396-1.635 0-3.016-1.173-3.331-2.727L.436 15.27C1.862 20.307 6.486 24 11.979 24c6.627 0 11.999-5.373 11.999-12S18.605 0 11.979 0z" />
    </svg>
  );
}
