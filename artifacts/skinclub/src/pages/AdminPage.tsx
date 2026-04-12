import { useState, useEffect, useRef } from "react";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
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
              style={{ background: "rgba(255,255,255,0.05)", border: `1px solid ${authError ? "rgba(220,50,50,0.5)" : "rgba(102,192,244,0.2)"}`, color: "#c7d5e0" }}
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
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const selectedSession = sessions.find((s) => s.id === selectedId) ?? null;

  const fetchSessions = async () => {
    try {
      const res = await fetch(`${BASE}/api/chat/sessions`, {
        headers: { "x-admin-password": ADMIN_PASSWORD },
      });
      if (res.ok) {
        const data: ChatSession[] = await res.json();
        setSessions(data);
      }
    } catch {}
  };

  useEffect(() => {
    fetchSessions();
    const interval = setInterval(fetchSessions, 2000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [selectedSession?.messages.length]);

  const handleReply = async () => {
    if (!replyInput.trim() || !selectedId || sending) return;
    const text = replyInput.trim();
    setReplyInput("");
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

  const totalUnread = sessions.reduce((sum, s) => sum + s.unreadByAgent, 0);

  return (
    <div
      className="min-h-screen flex flex-col"
      style={{ background: "linear-gradient(135deg, #1b2838 0%, #1a2840 100%)" }}
    >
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
            <span
              className="px-2 py-0.5 rounded-full text-xs font-bold"
              style={{ background: "#e05050", color: "#fff" }}
            >
              {totalUnread} unread
            </span>
          )}
          <span className="text-xs" style={{ color: "#5cc473" }}>● Live</span>
        </div>
      </div>

      <div className="flex flex-1 overflow-hidden" style={{ height: "calc(100vh - 49px)" }}>
        {/* Session list */}
        <div
          className="w-72 flex-shrink-0 overflow-y-auto flex flex-col"
          style={{ background: "rgba(18, 26, 36, 0.97)", borderRight: "1px solid rgba(102,192,244,0.12)" }}
        >
          <div
            className="px-4 py-3 flex-shrink-0"
            style={{ borderBottom: "1px solid rgba(102,192,244,0.1)" }}
          >
            <p className="text-xs font-semibold uppercase tracking-widest" style={{ color: "#8f98a0" }}>
              Active Sessions ({sessions.length})
            </p>
          </div>
          {sessions.length === 0 ? (
            <div className="flex-1 flex items-center justify-center px-4 text-center">
              <p className="text-xs" style={{ color: "#8f98a0" }}>
                No active sessions yet. Waiting for users to start a chat.
              </p>
            </div>
          ) : (
            sessions
              .slice()
              .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
              .map((session) => (
                <button
                  key={session.id}
                  onClick={() => setSelectedId(session.id)}
                  className="w-full text-left px-4 py-3 flex items-start gap-3 transition-colors"
                  style={{
                    background: selectedId === session.id ? "rgba(42,71,94,0.6)" : "transparent",
                    borderBottom: "1px solid rgba(102,192,244,0.07)",
                    borderLeft: selectedId === session.id ? "2px solid #66c0f4" : "2px solid transparent",
                  }}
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
                      {session.unreadByAgent > 0 && (
                        <span
                          className="flex-shrink-0 w-5 h-5 rounded-full flex items-center justify-center text-xs font-bold"
                          style={{ background: "#e05050", color: "#fff" }}
                        >
                          {session.unreadByAgent}
                        </span>
                      )}
                    </div>
                    <p className="text-xs truncate mt-0.5" style={{ color: "#8f98a0" }}>
                      {session.steamId}
                    </p>
                    {session.messages.length > 0 && (
                      <p className="text-xs truncate mt-0.5" style={{ color: "#66778a" }}>
                        {session.messages[session.messages.length - 1].text}
                      </p>
                    )}
                  </div>
                </button>
              ))
          )}
        </div>

        {/* Chat panel */}
        <div className="flex-1 flex flex-col overflow-hidden">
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
              {/* Session header */}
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

              {/* Messages */}
              <div className="flex-1 overflow-y-auto px-5 py-4 flex flex-col gap-3">
                {selectedSession.messages.map((msg, i) => (
                  <div key={msg.id ?? i} className={`flex ${msg.from === "agent" ? "justify-end" : "justify-start"}`}>
                    <div
                      className="max-w-[70%] rounded-xl px-3 py-2"
                      style={{
                        background: msg.from === "agent"
                          ? "linear-gradient(180deg, #5bb8f5 0%, #1a9fff 100%)"
                          : "rgba(42,71,94,0.5)",
                        color: msg.from === "agent" ? "#fff" : "#c7d5e0",
                        border: msg.from === "agent" ? "none" : "1px solid rgba(102,192,244,0.15)",
                      }}
                    >
                      <p className="text-xs font-semibold mb-1" style={{ color: msg.from === "agent" ? "rgba(255,255,255,0.7)" : "#8f98a0" }}>
                        {msg.from === "agent" ? "You (Support)" : selectedSession.name}
                      </p>
                      <p className="text-sm leading-snug">{msg.text}</p>
                      <p className="text-xs mt-1" style={{ color: msg.from === "agent" ? "rgba(255,255,255,0.55)" : "#8f98a0" }}>
                        {msg.time}
                      </p>
                    </div>
                  </div>
                ))}
                <div ref={messagesEndRef} />
              </div>

              {/* Reply box */}
              <div
                className="px-5 py-3 flex gap-2 flex-shrink-0"
                style={{ background: "rgba(15,22,33,0.8)", borderTop: "1px solid rgba(102,192,244,0.12)" }}
              >
                <input
                  type="text"
                  value={replyInput}
                  onChange={(e) => setReplyInput(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleReply()}
                  placeholder={`Reply to ${selectedSession.name}...`}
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

function SteamIcon({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <svg className={className} style={style} viewBox="0 0 24 24" fill="currentColor">
      <path d="M11.979 0C5.678 0 .511 4.86.022 11.037l6.432 2.658c.545-.371 1.203-.59 1.912-.59.063 0 .125.004.188.006l2.861-4.142V8.91c0-2.495 2.028-4.524 4.524-4.524 2.494 0 4.524 2.031 4.524 4.527s-2.03 4.525-4.524 4.525h-.105l-4.076 2.911c0 .052.004.105.004.159 0 1.875-1.515 3.396-3.39 3.396-1.635 0-3.016-1.173-3.331-2.727L.436 15.27C1.862 20.307 6.486 24 11.979 24c6.627 0 11.999-5.373 11.999-12S18.605 0 11.979 0z" />
    </svg>
  );
}
