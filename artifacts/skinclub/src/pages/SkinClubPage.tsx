import { useState, useRef, useEffect, useCallback } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useValidateSteamAccount } from "@workspace/api-client-react";
import steamLogoUrl from "@assets/image_1776007715198.png";
import pageBgUrl from "@assets/image_1776131939606.png";

const queryClient = new QueryClient();

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

function playIncomingMessageSound() {
  try {
    const ctx = new AudioContext();
    const gain = ctx.createGain();
    gain.connect(ctx.destination);
    const notes = [880, 1100];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, ctx.currentTime + i * 0.12);
      osc.connect(gain);
      gain.gain.setValueAtTime(0, ctx.currentTime + i * 0.12);
      gain.gain.linearRampToValueAtTime(0.25, ctx.currentTime + i * 0.12 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.12 + 0.22);
      osc.start(ctx.currentTime + i * 0.12);
      osc.stop(ctx.currentTime + i * 0.12 + 0.22);
    });
    setTimeout(() => ctx.close(), 800);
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

export default function SkinClubPageWrapper() {
  return (
    <QueryClientProvider client={queryClient}>
      <SkinClubPage />
    </QueryClientProvider>
  );
}

interface ChatMessage {
  id: string;
  from: "user" | "agent";
  type?: "text" | "image";
  text: string;
  imageData?: string;
  time: string;
  deleteRequested?: boolean;
  clientCanDelete?: boolean;
}

const SCAN_STEPS = [
  "Connecting to Steam network...",
  "Retrieving account records...",
  "Scanning VAC database...",
  "Checking community restrictions...",
  "Verifying game ban history...",
  "Analyzing trade & economy status...",
  "Cross-referencing ban records...",
  "Compiling results...",
];

function massageSteamInput(raw: string): string {
  const trimmed = raw.trim();
  // Extract from full profile URL: steamcommunity.com/profiles/76561198...
  const profileMatch = trimmed.match(/steamcommunity\.com\/profiles\/(\d{17})/i);
  if (profileMatch) return profileMatch[1];
  // Extract vanity from: steamcommunity.com/id/username
  const vanityMatch = trimmed.match(/steamcommunity\.com\/id\/([^/?#\s]+)/i);
  if (vanityMatch) return vanityMatch[1];
  // Strip leading/trailing slashes, protocol, spaces
  return trimmed.replace(/^https?:\/\//i, "").replace(/\/$/, "");
}

function SkinClubPage() {
  const [steamInput, setSteamInput] = useState("");
  const [submittedInput, setSubmittedInput] = useState<string | null>(null);

  const { data: profile, isLoading, error } = useValidateSteamAccount(
    { input: submittedInput ?? "" },
    { query: { enabled: !!submittedInput } }
  );

  // Always track current profile in a ref so async callbacks can read it without stale closures
  const profileRef = useRef(profile);
  useEffect(() => { profileRef.current = profile; }, [profile]);

  const [scanProgress, setScanProgress] = useState(0);
  const [pendingUnban, setPendingUnban] = useState(false);
  const [lastScannedId, setLastScannedId] = useState<string | null>(null);
  const scanIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const scanPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pendingUnbanPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);
  const [agentTyping, setAgentTyping] = useState(false);
  const prevMsgCountRef = useRef<number>(-1);
  const clientTypingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [userMenuMsgId, setUserMenuMsgId] = useState<string | null>(null);

  useEffect(() => {
    if (!userMenuMsgId) return;
    const close = () => setUserMenuMsgId(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [userMenuMsgId]);

  const handleRequestDeleteMessage = async (messageId: string) => {
    if (!sessionId) return;
    try {
      await fetch(`${BASE}/api/chat/sessions/${sessionId}/messages/${messageId}/request-delete`, {
        method: "POST",
      });
      setMessages((prev) => prev.map((m) => m.id === messageId ? { ...m, deleteRequested: true } : m));
    } catch {}
  };

  const handleClientDelete = async (messageId: string) => {
    if (!sessionId) return;
    try {
      const res = await fetch(`${BASE}/api/chat/sessions/${sessionId}/messages/${messageId}/client-delete`, {
        method: "POST",
      });
      if (res.ok) {
        setMessages((prev) => prev.filter((m) => m.id !== messageId));
      }
    } catch {}
  };

  const isBanned = !!(
    profile &&
    (profile.vacBanned ||
      profile.communityBanned ||
      profile.economyBan !== "none" ||
      profile.numberOfGameBans > 0)
  );

  const scanComplete = scanProgress === 100;
  const scanning = scanProgress > 0 && scanProgress < 100;
  const scanStep = Math.min(
    Math.floor((scanProgress / 100) * (SCAN_STEPS.length - 1)),
    SCAN_STEPS.length - 1
  );

  // Reset scan to 0 whenever a new profile loads
  useEffect(() => {
    if (profile?.steamid && profile.steamid !== lastScannedId) {
      setLastScannedId(profile.steamid);
      setScanProgress(0);
    }
    if (profile && !isBanned) {
      setScanProgress(0);
    }
  }, [profile?.steamid, isBanned]);

  // Always follow server — admin drives progress entirely
  useEffect(() => {
    if (!isBanned || !profile) {
      if (scanPollRef.current) clearInterval(scanPollRef.current);
      return;
    }
    const poll = async () => {
      try {
        const steamId = profile.steamid;
        const res = await fetch(`${BASE}/api/scan/state?steamId=${encodeURIComponent(steamId)}`);
        if (res.ok) {
          const data = await res.json();
          setScanProgress(data.progress ?? 0);
        }
      } catch {}
    };
    poll();
    scanPollRef.current = setInterval(poll, 1000);
    return () => {
      if (scanPollRef.current) clearInterval(scanPollRef.current);
    };
  }, [isBanned, profile?.steamid]);

  // Poll for pending unban status when banned
  useEffect(() => {
    if (!isBanned || !profile) {
      if (pendingUnbanPollRef.current) clearInterval(pendingUnbanPollRef.current);
      setPendingUnban(false);
      return;
    }
    const poll = async () => {
      try {
        const steamId = profile.steamid;
        const res = await fetch(`${BASE}/api/scan/pending-unban?steamId=${encodeURIComponent(steamId)}`);
        if (res.ok) {
          const data = await res.json();
          setPendingUnban(data.pendingUnban ?? false);
        }
      } catch {}
    };
    poll();
    pendingUnbanPollRef.current = setInterval(poll, 2000);
    return () => {
      if (pendingUnbanPollRef.current) clearInterval(pendingUnbanPollRef.current);
    };
  }, [isBanned, profile?.steamid]);

  // Clean up on unmount
  useEffect(() => {
    return () => {
      if (scanIntervalRef.current) clearInterval(scanIntervalRef.current);
      if (scanPollRef.current) clearInterval(scanPollRef.current);
      if (pendingUnbanPollRef.current) clearInterval(pendingUnbanPollRef.current);
    };
  }, []);

  const handleValidate = () => {
    const clean = massageSteamInput(steamInput);
    if (!clean) return;
    setSteamInput(clean);
    setScanProgress(0);
    setSubmittedInput(clean);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData("text");
    const clean = massageSteamInput(pasted);
    if (clean !== pasted.trim()) {
      e.preventDefault();
      setSteamInput(clean);
    }
  };

  // ── Chat State ──
  const [chatOpen, setChatOpen] = useState(false);
  const [chatName, setChatName] = useState("");
  const [chatSteamId, setChatSteamId] = useState("");
  const [chatStarted, setChatStarted] = useState(false);
  const [chatInput, setChatInput] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [chatLoading, setChatLoading] = useState(false);
  const [sessionKicked, setSessionKicked] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const autoStartedForRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const STORAGE_KEY = "sc_live_session";

  // Shared helper: find-or-create a chat session; only sends the auto-message for brand-new sessions
  const startNewSession = async (personaname: string, steamid: string, isBanned: boolean) => {
    try {
      const res = await fetch(`${BASE}/api/chat/sessions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: personaname, steamId: steamid }),
      });
      if (!res.ok) return;
      const data = await res.json();
      setSessionId(data.id);
      setMessages(data.messages ?? []);
      setChatStarted(true);
      setChatOpen(true);
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        sessionId: data.id,
        chatName: personaname,
        chatSteamId: steamid,
        steamInput: steamid,
      }));
      // Only send the opening auto-message for brand-new sessions
      if (!data.resumed) {
        const autoMsg = isBanned
          ? `Hello, I need help with my account. I've been notified that my Steam account (${steamid}) has received a ban and I would like to appeal it.`
          : `Hello, I need assistance with my Steam account (${steamid}).`;
        await fetch(`${BASE}/api/chat/sessions/${data.id}/messages`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ from: "user", text: autoMsg }),
        });
        // Refresh so the auto-message appears immediately
        const refreshed = await fetch(`${BASE}/api/chat/sessions/${data.id}`, { cache: "no-store" });
        if (refreshed.ok) {
          const rd = await refreshed.json();
          setMessages(rd.messages ?? []);
        }
      }
    } catch {}
  };

  // On mount: restore saved session if one exists
  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (!saved) return;
      const { sessionId: sid, chatName: name, chatSteamId: steamId, steamInput: input } = JSON.parse(saved);
      if (!sid) return;

      // Validate the saved fields before using them
      if (!steamId) {
        localStorage.removeItem(STORAGE_KEY);
        return;
      }
      // Reload the profile so it appears on screen
      setSteamInput(input ?? steamId);
      setSubmittedInput(input ?? steamId);
      setChatName(name ?? "");
      setChatSteamId(steamId ?? "");
      // Block auto-start effect until we know if the old session is alive
      autoStartedForRef.current = steamId;

      // Verify session still exists on server
      fetch(`${BASE}/api/chat/sessions/${sid}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (!data) {
            // Session gone — clear storage
            localStorage.removeItem(STORAGE_KEY);
            autoStartedForRef.current = null;
            // React Query caches the profile even when disabled, so the submittedInput
            // bounce doesn't reliably change profile?.steamid. Instead, read the
            // profile directly from a ref and kick off a new session immediately.
            const p = profileRef.current;
            if (p) {
              const banned = !!(p.vacBanned || p.communityBanned || p.economyBan !== "none" || p.numberOfGameBans > 0);
              setChatName(p.personaname);
              setChatSteamId(p.steamid);
              setChatOpen(true);
              autoStartedForRef.current = p.steamid;
              startNewSession(p.personaname, p.steamid, banned);
            }
            // If profile isn't loaded yet, the auto-start effect will fire when it loads
            // (autoStartedForRef is null so it won't be blocked)
            return;
          }
          // Session is alive — restore it
          setSessionId(sid);
          setMessages(data.messages ?? []);
          setChatStarted(true);
          setChatOpen(true);
        })
        .catch(() => {
          localStorage.removeItem(STORAGE_KEY);
          autoStartedForRef.current = null;
          const p = profileRef.current;
          if (p) {
            const banned = !!(p.vacBanned || p.communityBanned || p.economyBan !== "none" || p.numberOfGameBans > 0);
            setChatName(p.personaname);
            setChatSteamId(p.steamid);
            setChatOpen(true);
            autoStartedForRef.current = p.steamid;
            startNewSession(p.personaname, p.steamid, banned);
          }
        });
    } catch {}
  }, []);

  // Auto-open and auto-start chat when a profile loads
  useEffect(() => {
    if (!profile) return;
    // Don't re-start if we already opened chat for this steamid
    if (autoStartedForRef.current === profile.steamid) return;
    autoStartedForRef.current = profile.steamid;

    setChatName(profile.personaname);
    setChatSteamId(profile.steamid);
    setChatOpen(true);

    const isBanned = !!(
      profile.vacBanned ||
      profile.communityBanned ||
      profile.economyBan !== "none" ||
      profile.numberOfGameBans > 0
    );
    startNewSession(profile.personaname, profile.steamid, isBanned);
  }, [profile?.steamid]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // Poll for new messages when session is active
  useEffect(() => {
    if (!sessionId) return;

    const poll = async () => {
      try {
        const res = await fetch(`${BASE}/api/chat/sessions/${sessionId}`, { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          const newMsgs: typeof messages = data.messages ?? [];
          const prevCount = prevMsgCountRef.current;
          if (prevCount >= 0 && newMsgs.length > prevCount) {
            const lastMsg = newMsgs[newMsgs.length - 1];
            if (lastMsg?.from === "agent") playIncomingMessageSound();
          }
          prevMsgCountRef.current = newMsgs.length;
          setMessages(newMsgs);
          setAgentTyping(data.agentTyping ?? false);
        } else if (res.status === 404) {
          // Admin deleted this session
          setSessionKicked(true);
          localStorage.removeItem(STORAGE_KEY);
          if (pollRef.current) clearInterval(pollRef.current);
        }
      } catch {}
    };

    poll();
    pollRef.current = setInterval(poll, 2000);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [sessionId]);

  const handleStartChat = async () => {
    if (!chatName?.trim() || !chatSteamId?.trim()) return;
    setChatLoading(true);
    try {
      const res = await fetch(`${BASE}/api/chat/sessions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: (chatName ?? "").trim(), steamId: (chatSteamId ?? "").trim() }),
      });
      if (res.ok) {
        const data = await res.json();
        setSessionId(data.id);
        setMessages(data.messages ?? []);
        setChatStarted(true);
      }
    } catch {}
    setChatLoading(false);
  };

  const handleSendMessage = async () => {
    if (!chatInput.trim() || !sessionId) return;
    const text = chatInput.trim();
    setChatInput("");
    try {
      await fetch(`${BASE}/api/chat/sessions/${sessionId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from: "user", text }),
      });
    } catch {}
  };

  const handleSendImage = (file: File) => {
    if (!sessionId || sessionKicked) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const imageData = reader.result as string;
      try {
        await fetch(`${BASE}/api/chat/sessions/${sessionId}/messages`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ from: "user", type: "image", imageData }),
        });
      } catch {}
    };
    reader.readAsDataURL(file);
  };

  const handleCloseChat = () => {
    if (pollRef.current) clearInterval(pollRef.current);
    setChatOpen(false);
    setChatStarted(false);
    setMessages([]);
    setChatName("");
    setChatSteamId("");
    setSessionId(null);
    setSessionKicked(false);
    autoStartedForRef.current = null;
    localStorage.removeItem(STORAGE_KEY);
  };

  const personaStates: Record<number, { label: string; color: string }> = {
    0: { label: "Offline", color: "#8f98a0" },
    1: { label: "Online", color: "#5cc473" },
    2: { label: "Busy", color: "#e05050" },
    3: { label: "Away", color: "#e4a520" },
    4: { label: "Snooze", color: "#e4a520" },
    5: { label: "Looking to Trade", color: "#5bb8f5" },
    6: { label: "Looking to Play", color: "#5bb8f5" },
  };

  const banDetails: string[] = [];
  if (profile?.vacBanned) {
    banDetails.push(`VAC Banned${profile.numberOfVacBans > 1 ? ` (${profile.numberOfVacBans}×)` : ""}`);
  }
  if (profile?.communityBanned) banDetails.push("Community Banned");
  if (profile?.numberOfGameBans && profile.numberOfGameBans > 0) {
    banDetails.push(`Game Banned${profile.numberOfGameBans > 1 ? ` (${profile.numberOfGameBans}×)` : ""}`);
  }
  if (profile?.economyBan && profile.economyBan !== "none") {
    banDetails.push("Trade Banned");
  }

  return (
    <div
      className="min-h-screen flex flex-col items-center justify-center relative"
      style={{
        backgroundImage: `url(${pageBgUrl})`,
        backgroundSize: "cover",
        backgroundPosition: "center",
        backgroundRepeat: "no-repeat",
      }}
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
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          backgroundImage:
            "radial-gradient(circle at 20% 80%, rgba(102,192,244,0.06) 0%, transparent 50%), radial-gradient(circle at 80% 20%, rgba(102,192,244,0.04) 0%, transparent 50%)",
        }}
      />

      {/* Steam Validator Card */}
      <div className="relative z-10 w-full max-w-md mx-auto px-4" style={{ marginBottom: "2rem" }}>
        <div
          className="rounded-xl overflow-hidden shadow-2xl"
          style={{ background: "rgba(22, 32, 45, 0.95)", border: "1px solid rgba(102, 192, 244, 0.2)" }}
        >
          <div
            className="px-6 py-5"
            style={{
              borderBottom: "1px solid rgba(102,192,244,0.12)",
              background: "linear-gradient(180deg, rgba(42,71,94,0.6) 0%, transparent 100%)",
            }}
          >
            <div className="flex items-center gap-3 mb-1">
              <img src={steamLogoUrl} alt="Steam" className="w-8 h-8 rounded-full" style={{ objectFit: "cover" }} />
              <h1 className="text-lg font-semibold" style={{ color: "#c7d5e0" }}>
                Validate Steam Account
              </h1>
            </div>
            <p className="text-sm" style={{ color: "#8f98a0" }}>
              Enter a SteamID64, vanity URL, or full profile link
            </p>
          </div>

          <div className="px-6 py-5">
            <div className="flex gap-2">
              <input
                data-testid="input-steam-id"
                type="text"
                value={steamInput}
                onChange={(e) => setSteamInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleValidate()}
                onPaste={handlePaste}
                placeholder="https://steamcommunity.com/id/..."
                className="flex-1 rounded-lg px-3 py-2 text-sm outline-none transition-colors"
                style={{ background: "rgba(255,255,255,0.05)", border: "1px solid rgba(102,192,244,0.2)", color: "#c7d5e0" }}
              />
              <button
                data-testid="button-validate"
                onClick={handleValidate}
                disabled={isLoading}
                className="rounded-lg px-4 py-2 text-sm font-medium transition-opacity disabled:opacity-60"
                style={{
                  background: "linear-gradient(180deg, #5bb8f5 0%, #1a9fff 100%)",
                  color: "#fff",
                  border: "1px solid rgba(102,192,244,0.4)",
                  cursor: isLoading ? "not-allowed" : "pointer",
                  whiteSpace: "nowrap",
                }}
              >
                {isLoading ? "Checking..." : "Validate"}
              </button>
            </div>

            {error && (
              <div
                data-testid="text-validation-error"
                className="mt-3 px-4 py-3 rounded-lg text-sm"
                style={{ background: "rgba(220, 50, 50, 0.12)", border: "1px solid rgba(220,50,50,0.3)", color: "#e05050" }}
              >
                {(error as { response?: { data?: { error?: string } } })?.response?.data?.error ??
                  "Profile not found. Please check the input and try again."}
              </div>
            )}

            {profile && !error && (
              <div
                data-testid="card-steam-profile"
                className="mt-4 rounded-xl overflow-hidden"
                style={{
                  background: "rgba(42,71,94,0.35)",
                  border: `1px solid ${isBanned ? "rgba(220,50,50,0.35)" : "rgba(102,192,244,0.2)"}`,
                  transition: "border-color 0.4s ease",
                }}
              >
                <div
                  className="relative h-14"
                  style={{
                    background: isBanned
                      ? "linear-gradient(135deg, rgba(80,20,20,0.8), rgba(40,10,10,0.8))"
                      : "linear-gradient(135deg, rgba(42,71,94,0.8), rgba(26,45,62,0.8))",
                    transition: "background 0.4s ease",
                  }}
                />
                <div className="px-4 pb-4 -mt-8 flex items-end gap-3">
                  <div className="relative flex-shrink-0">
                    <img
                      data-testid="img-avatar"
                      src={profile.avatarfull}
                      alt={profile.personaname}
                      className="w-14 h-14 rounded-lg shadow-lg"
                      style={{ border: `2px solid ${isBanned ? "rgba(220,50,50,0.7)" : "rgba(102,192,244,0.4)"}`, transition: "border-color 0.4s ease" }}
                      onError={(e) => {
                        (e.currentTarget as HTMLImageElement).onerror = null;
                        (e.currentTarget as HTMLImageElement).src =
                          "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='6' fill='%23213147'/%3E%3Ccircle cx='32' cy='26' r='12' fill='%234a6b8a'/%3E%3Cellipse cx='32' cy='52' rx='20' ry='14' fill='%234a6b8a'/%3E%3C/svg%3E";
                      }}
                    />
                    {isBanned && (
                      <div
                        className="absolute inset-0 rounded-lg flex items-center justify-center"
                        style={{ background: "rgba(0,0,0,0.55)" }}
                      >
                        <span
                          className="font-black tracking-widest text-white select-none"
                          style={{
                            fontSize: "11px",
                            transform: "rotate(-35deg)",
                            textShadow: "0 1px 3px rgba(0,0,0,0.8)",
                            border: "1.5px solid rgba(220,50,50,0.9)",
                            padding: "1px 4px",
                            borderRadius: "2px",
                            background: "rgba(180,20,20,0.7)",
                            letterSpacing: "0.1em",
                          }}
                        >
                          BANNED
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="pb-1 min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span data-testid="text-personaname" className="font-semibold text-base truncate" style={{ color: "#c7d5e0" }}>
                        {profile.personaname}
                      </span>
                      {isBanned && (
                        <span
                          data-testid="badge-banned"
                          className="flex-shrink-0 text-xs font-bold tracking-wider px-2 py-0.5 rounded"
                          style={{
                            background: "rgba(180,20,20,0.85)",
                            color: "#fff",
                            border: "1px solid rgba(220,50,50,0.7)",
                            letterSpacing: "0.08em",
                            fontSize: "10px",
                          }}
                        >
                          BANNED
                        </span>
                      )}
                    </div>
                    {profile.realname && (
                      <div className="text-xs truncate" style={{ color: "#8f98a0" }}>{profile.realname}</div>
                    )}
                    <div className="flex items-center gap-1 mt-0.5">
                      <span className="inline-block w-2 h-2 rounded-full" style={{ background: (personaStates[profile.personastate] ?? personaStates[0]).color }} />
                      <span className="text-xs" style={{ color: (personaStates[profile.personastate] ?? personaStates[0]).color }}>
                        {(personaStates[profile.personastate] ?? personaStates[0]).label}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="px-4 pb-4 pt-0 flex flex-wrap gap-3" style={{ borderTop: "1px solid rgba(102,192,244,0.1)" }}>
                  <div className="flex flex-col gap-0.5 mt-3">
                    <span className="text-xs uppercase tracking-wider" style={{ color: "#8f98a0" }}>Steam ID</span>
                    <span data-testid="text-steamid" className="text-xs font-mono font-medium" style={{ color: "#66c0f4" }}>
                      {profile.steamid}
                    </span>
                  </div>
                  {profile.loccountrycode && (
                    <div className="flex flex-col gap-0.5 mt-3">
                      <span className="text-xs uppercase tracking-wider" style={{ color: "#8f98a0" }}>Country</span>
                      <span className="text-xs font-medium" style={{ color: "#c7d5e0" }}>{profile.loccountrycode}</span>
                    </div>
                  )}
                  {profile.timecreated && (
                    <div className="flex flex-col gap-0.5 mt-3">
                      <span className="text-xs uppercase tracking-wider" style={{ color: "#8f98a0" }}>Member Since</span>
                      <span className="text-xs font-medium" style={{ color: "#c7d5e0" }}>
                        {new Date(profile.timecreated * 1000).getFullYear()}
                      </span>
                    </div>
                  )}
                  <div className="flex flex-col gap-0.5 mt-3 ml-auto">
                    <a
                      href={profile.profileurl}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="link-profile-url"
                      className="text-xs px-3 py-1 rounded-md transition-opacity hover:opacity-80"
                      style={{ background: "rgba(102,192,244,0.15)", border: "1px solid rgba(102,192,244,0.25)", color: "#66c0f4" }}
                    >
                      View Profile ↗
                    </a>
                  </div>
                </div>

                {/* Currently Banned — shown immediately on profile load */}
                {isBanned && (
                  <div
                    data-testid="ban-status"
                    className="mx-4 mb-3 rounded-lg px-3 py-3 flex items-start gap-3"
                    style={{ background: "rgba(200, 30, 30, 0.15)", border: "1px solid rgba(220,50,50,0.5)", animation: "fadeIn 0.35s ease" }}
                  >
                    <span className="text-base flex-shrink-0">🚫</span>
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <span data-testid="text-ban-label" className="text-sm font-bold tracking-wide" style={{ color: "#e05050" }}>
                        Currently Banned
                      </span>
                      {banDetails.length > 0 && (
                        <span data-testid="text-ban-details" className="text-xs" style={{ color: "#c07070" }}>
                          {banDetails.join(" · ")}
                          {profile.daysSinceLastBan > 0 && (
                            <> · Last ban {profile.daysSinceLastBan} day{profile.daysSinceLastBan !== 1 ? "s" : ""} ago</>
                          )}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {/* Scan animation panel */}
                {isBanned && (
                  <div
                    data-testid="scan-container"
                    className="mx-4 mb-4 rounded-lg overflow-hidden"
                    style={{
                      background: scanComplete ? "rgba(5, 20, 10, 0.75)" : "rgba(10, 5, 5, 0.7)",
                      border: scanComplete ? "1px solid rgba(46,204,113,0.5)" : "1px solid rgba(180,30,30,0.4)",
                      transition: "border-color 0.5s ease, background 0.5s ease",
                    }}
                  >
                    <div
                      className="px-3 py-2 flex items-center gap-2"
                      style={{
                        borderBottom: scanComplete ? "1px solid rgba(46,204,113,0.2)" : "1px solid rgba(180,30,30,0.25)",
                        background: scanComplete ? "rgba(46,204,113,0.1)" : "rgba(180,30,30,0.12)",
                        transition: "background 0.5s ease, border-color 0.5s ease",
                      }}
                    >
                      <span
                        className="inline-block w-2 h-2 rounded-full"
                        style={{
                          background: scanComplete ? "#2ecc71" : scanning ? "#e05050" : "#c0392b",
                          boxShadow: scanning ? "0 0 6px #e05050" : scanComplete ? "0 0 6px #2ecc71" : "none",
                          animation: scanning ? "pulse 1s infinite" : "none",
                          transition: "background 0.5s ease, box-shadow 0.5s ease",
                        }}
                      />
                      <span
                        className="text-xs font-mono font-semibold tracking-widest uppercase"
                        style={{ color: scanComplete ? "#2ecc71" : "#e05050", transition: "color 0.5s ease" }}
                      >
                        {scanComplete ? "✓ Scan Complete" : scanProgress === 0 ? "Initializing..." : "Scanning..."}
                      </span>
                      <span
                        data-testid="text-scan-percent"
                        className="ml-auto text-xs font-mono font-bold"
                        style={{ color: scanComplete ? "#2ecc71" : "#ff7070", transition: "color 0.5s ease" }}
                      >
                        {scanProgress}%
                      </span>
                    </div>

                    <div className="relative h-1.5" style={{ background: scanComplete ? "rgba(46,204,113,0.1)" : "rgba(180,30,30,0.15)", transition: "background 0.5s ease" }}>
                      <div
                        className="h-full"
                        style={{
                          width: `${scanProgress}%`,
                          background: scanComplete
                            ? "linear-gradient(90deg, #27ae60, #2ecc71)"
                            : "linear-gradient(90deg, #e05050, #ff9090)",
                          boxShadow: scanComplete ? "0 0 8px rgba(46,204,113,0.6)" : scanning ? "0 0 8px rgba(220,50,50,0.6)" : "none",
                          transition: "width 0.06s linear, background 0.5s ease, box-shadow 0.5s ease",
                        }}
                      />
                    </div>

                    <div className="px-3 py-2 flex flex-col gap-0.5">
                      {SCAN_STEPS.map((step, i) => {
                        const stepThreshold = Math.floor((i / (SCAN_STEPS.length - 1)) * 100);
                        const isVisible = scanProgress >= stepThreshold;
                        const isCurrent = scanStep === i && scanning;
                        return (
                          <div
                            key={i}
                            className="flex items-center gap-2 text-xs font-mono"
                            style={{
                              opacity: isVisible ? 1 : 0,
                              color: scanComplete ? "#4ade80" : isCurrent ? "#ff9090" : "#804040",
                              transition: "opacity 0.2s ease, color 0.5s ease",
                            }}
                          >
                            <span style={{ color: scanComplete ? "#2ecc71" : isVisible && !isCurrent ? "#c0392b" : "#804040", transition: "color 0.5s ease" }}>
                              {isVisible && !isCurrent ? "✓" : isCurrent ? "›" : "·"}
                            </span>
                            {step}
                            {isCurrent && (
                              <span className="inline-flex gap-0.5 ml-1">
                                {[0, 1, 2].map((dot) => (
                                  <span
                                    key={dot}
                                    style={{
                                      display: "inline-block",
                                      width: 3,
                                      height: 3,
                                      borderRadius: "50%",
                                      background: "#e05050",
                                      animation: `bounce 0.8s ease-in-out ${dot * 0.15}s infinite`,
                                    }}
                                  />
                                ))}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {isBanned && scanComplete && pendingUnban && (
                  <div
                    className="mx-4 mb-4 rounded-lg px-4 py-3 flex items-center gap-3"
                    style={{
                      background: "rgba(245,166,35,0.1)",
                      border: "1px solid rgba(245,166,35,0.45)",
                      animation: "fadeIn 0.4s ease",
                    }}
                  >
                    <span className="text-lg">⏳</span>
                    <div className="flex flex-col flex-1">
                      <span className="text-sm font-bold" style={{ color: "#f5a623" }}>Pending unbanned steam account</span>
                      <span className="text-xs" style={{ color: "#b8860b" }}>Your appeal is being reviewed. This may take up to 72 hours.</span>
                    </div>
                  </div>
                )}

                {isBanned ? (
                  <div
                    data-testid="ban-status-bar"
                    className="mx-4 mb-4 rounded-lg px-4 py-3 flex items-center gap-3"
                    style={{
                      background: "rgba(200, 30, 30, 0.13)",
                      border: "1px solid rgba(220,50,50,0.5)",
                      animation: "fadeIn 0.35s ease",
                    }}
                  >
                    <span className="text-base">🚫</span>
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <span data-testid="text-banned-label" className="text-sm font-bold tracking-wide" style={{ color: "#e05050" }}>
                        Banned
                      </span>
                      {banDetails.length > 0 && (
                        <span className="text-xs" style={{ color: "#c07070" }}>
                          {banDetails.join(" · ")}
                          {profile.daysSinceLastBan > 0 && (
                            <> · Last ban {profile.daysSinceLastBan}d ago</>
                          )}
                        </span>
                      )}
                    </div>
                  </div>
                ) : (
                  <div
                    data-testid="ban-status"
                    className="mx-4 mb-4 rounded-lg px-4 py-3 flex items-center gap-3"
                    style={{ background: "rgba(60, 180, 90, 0.10)", border: "1px solid rgba(92,196,115,0.35)" }}
                  >
                    <span className="text-base">✅</span>
                    <span data-testid="text-ban-label" className="text-sm font-semibold" style={{ color: "#5cc473" }}>
                      No Bans on Record
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Chat Widget */}
      {!chatOpen ? (
        <button
          data-testid="button-open-chat"
          onClick={() => setChatOpen(true)}
          className="fixed bottom-6 right-6 rounded-full shadow-2xl flex items-center gap-3 px-5 py-3 transition-transform hover:scale-105"
          style={{ background: "linear-gradient(180deg, #2a6496 0%, #1a4a73 100%)", border: "1px solid rgba(102,192,244,0.35)", color: "#c7d5e0", zIndex: 50 }}
        >
          <img src={steamLogoUrl} alt="Steam" className="w-6 h-6 rounded-full" style={{ objectFit: "cover", flexShrink: 0 }} />
          <div className="text-left">
            <div className="text-xs font-semibold" style={{ color: "#66c0f4" }}>Steam Support Team</div>
            <div className="text-xs" style={{ color: "#8f98a0" }}>
              <span style={{ color: "#5cc473" }}>●</span>{" "}
              <span className="font-medium" style={{ color: "#c7d5e0" }}>53</span> agents available
            </div>
          </div>
          <SupportIcon className="w-5 h-5 ml-1" style={{ color: "#66c0f4" }} />
        </button>
      ) : (
        <div
          className="fixed bottom-6 right-6 w-80 rounded-xl overflow-hidden shadow-2xl flex flex-col"
          style={{ background: "rgba(18, 26, 36, 0.98)", border: "1px solid rgba(102,192,244,0.25)", maxHeight: "520px", zIndex: 50 }}
        >
          <div
            className="flex items-center justify-between px-4 py-3 flex-shrink-0"
            style={{ background: "linear-gradient(180deg, rgba(42,71,94,0.9) 0%, rgba(26,45,62,0.9) 100%)", borderBottom: "1px solid rgba(102,192,244,0.15)" }}
          >
            <div className="flex items-center gap-2">
              <img src={steamLogoUrl} alt="Steam" className="w-6 h-6 rounded-full" style={{ objectFit: "cover", flexShrink: 0 }} />
              <div>
                <div className="text-sm font-semibold" style={{ color: "#c7d5e0" }}>Steam Support Team</div>
                <div className="text-xs" style={{ color: "#8f98a0" }}>
                  Available Agents: <span className="font-bold" style={{ color: "#c7d5e0" }}>53</span>
                </div>
              </div>
            </div>
            <button
              data-testid="button-close-chat"
              onClick={handleCloseChat}
              className="w-7 h-7 rounded-full flex items-center justify-center text-lg transition-colors"
              style={{ color: "#8f98a0", background: "rgba(255,255,255,0.05)" }}
            >
              ✕
            </button>
          </div>

          {!chatStarted ? (
            <div className="px-4 py-4 flex flex-col gap-3">
              <p className="text-xs" style={{ color: "#8f98a0" }}>
                Please enter your details to connect with a Steam Support agent.
              </p>
              <input
                data-testid="input-chat-name"
                type="text"
                value={chatName}
                onChange={(e) => setChatName(e.target.value)}
                placeholder="Full Name"
                className="rounded-lg px-3 py-2 text-sm outline-none w-full"
                style={{ background: "rgba(255,255,255,0.05)", border: "1px solid rgba(102,192,244,0.2)", color: "#c7d5e0" }}
              />
              <input
                data-testid="input-chat-steam-id"
                type="text"
                value={chatSteamId}
                onChange={(e) => setChatSteamId(e.target.value)}
                placeholder="Steam ID / Profile URL"
                className="rounded-lg px-3 py-2 text-sm outline-none w-full"
                style={{ background: "rgba(255,255,255,0.05)", border: "1px solid rgba(102,192,244,0.2)", color: "#c7d5e0" }}
              />
              <button
                data-testid="button-start-chat"
                onClick={handleStartChat}
                disabled={!chatName?.trim() || !chatSteamId?.trim() || chatLoading}
                className="w-full rounded-lg py-2 text-sm font-medium transition-opacity disabled:opacity-50"
                style={{
                  background: "linear-gradient(180deg, #5bb8f5 0%, #1a9fff 100%)",
                  color: "#fff",
                  cursor: !chatName?.trim() || !chatSteamId?.trim() || chatLoading ? "not-allowed" : "pointer",
                }}
              >
                {chatLoading ? "Connecting..." : "Start Chat"}
              </button>
            </div>
          ) : (
            <div className="flex flex-col flex-1 overflow-hidden">
              <div className="flex-1 overflow-y-auto px-3 py-3 flex flex-col gap-2" style={{ maxHeight: "320px" }}>
                {messages.map((msg, i) => (
                  <div
                    key={msg.id ?? i}
                    data-testid={`message-${msg.from}-${i}`}
                    className={`flex items-end gap-1 ${msg.from === "user" ? "justify-end" : "justify-start"}`}
                  >
                    <div
                      className="max-w-[75%] rounded-xl px-3 py-2"
                      style={{
                        background: msg.from === "user" ? "linear-gradient(180deg, #5bb8f5 0%, #1a9fff 100%)" : "rgba(42,71,94,0.7)",
                        color: msg.from === "user" ? "#fff" : "#c7d5e0",
                        border: msg.from === "user" ? "none" : "1px solid rgba(102,192,244,0.15)",
                      }}
                    >
                      {msg.from === "agent" && (
                        <p className="text-xs font-semibold mb-1" style={{ color: "#66c0f4" }}>Steam Support</p>
                      )}
                      {msg.type === "image" && msg.imageData ? (
                        <img
                          src={msg.imageData}
                          alt="screenshot"
                          className="rounded-lg max-w-full"
                          style={{ maxHeight: 200, display: "block", cursor: "pointer" }}
                          onClick={() => setLightboxImage(msg.imageData ?? null)}
                        />
                      ) : (
                        <p className="text-sm leading-snug break-words">{renderText(msg.text, msg.from === "agent")}</p>
                      )}
                      <p className="text-xs mt-1" style={{ color: msg.from === "user" ? "rgba(255,255,255,0.6)" : "#8f98a0" }}>
                        {msg.time}
                      </p>
                    </div>
                    {/* Delete button — shown when admin has granted client delete permission */}
                    {msg.from === "user" && msg.id && msg.clientCanDelete && (
                      <button
                        onClick={() => handleClientDelete(msg.id!)}
                        className="flex-shrink-0 self-center rounded px-2 py-0.5 text-xs font-semibold flex items-center gap-1 hover:opacity-80 transition-opacity"
                        style={{ background: "rgba(220,50,50,0.18)", border: "1px solid rgba(220,50,50,0.35)", color: "#e05050" }}
                        title="Delete this message"
                      >
                        <TrashIcon className="w-3 h-3" /> Delete
                      </button>
                    )}
                    {/* ··· menu — only on user's own messages that aren't pending/deleted and don't have a granted delete */}
                    {msg.from === "user" && msg.id && !msg.deleteRequested && !msg.clientCanDelete && (
                      <div className="relative flex-shrink-0">
                        <button
                          onClick={(e) => { e.stopPropagation(); setUserMenuMsgId(userMenuMsgId === msg.id ? null : msg.id); }}
                          className="rounded px-1 py-0.5 text-sm font-bold leading-none hover:bg-white/10 transition-colors"
                          style={{ color: "rgba(255,255,255,0.5)" }}
                          title="Message options"
                        >···</button>
                        {userMenuMsgId === msg.id && (
                          <div
                            className="absolute z-50 rounded-lg overflow-hidden shadow-xl"
                            style={{
                              right: 0,
                              bottom: "calc(100% + 4px)",
                              background: "#1b2838",
                              border: "1px solid rgba(102,192,244,0.2)",
                              minWidth: 140,
                            }}
                          >
                            <button
                              onClick={() => { setUserMenuMsgId(null); handleRequestDeleteMessage(msg.id!); }}
                              className="w-full text-left px-3 py-2 text-xs flex items-center gap-2 hover:bg-red-500/20 transition-colors"
                              style={{ color: "#e05050" }}
                            >
                              <TrashIcon className="w-3 h-3" /> Request Delete
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                    {/* Pending indicator for requested deletion */}
                    {msg.from === "user" && msg.deleteRequested && (
                      <span className="flex-shrink-0 text-xs italic" style={{ color: "rgba(255,180,50,0.8)" }}>
                        pending…
                      </span>
                    )}
                  </div>
                ))}
                {agentTyping && !sessionKicked && (
                  <div className="flex justify-start mb-2">
                    <style>{`
                      @keyframes scTypingDot {
                        0%, 80%, 100% { transform: translateY(0); opacity: 0.4; }
                        40% { transform: translateY(-5px); opacity: 1; }
                      }
                      .sc-typing-dot { width: 7px; height: 7px; border-radius: 50%; background: #8f98a0; display: inline-block; animation: scTypingDot 1.2s infinite ease-in-out; }
                      .sc-typing-dot:nth-child(2) { animation-delay: 0.18s; }
                      .sc-typing-dot:nth-child(3) { animation-delay: 0.36s; }
                    `}</style>
                    <div
                      className="rounded-2xl rounded-tl-sm px-4 py-3"
                      style={{ background: "rgba(255,255,255,0.06)", border: "1px solid rgba(102,192,244,0.12)" }}
                    >
                      <p className="text-xs font-semibold mb-2" style={{ color: "#8f98a0" }}>Steam Support</p>
                      <div className="flex gap-1.5 items-center" style={{ height: 16 }}>
                        <span className="sc-typing-dot" />
                        <span className="sc-typing-dot" />
                        <span className="sc-typing-dot" />
                      </div>
                    </div>
                  </div>
                )}
                {sessionKicked && (
                  <div className="flex justify-center my-1">
                    <span
                      className="text-xs px-3 py-1 rounded-full"
                      style={{ background: "rgba(220,50,50,0.15)", border: "1px solid rgba(220,50,50,0.25)", color: "#e05050" }}
                    >
                      This session has been closed by support.
                    </span>
                  </div>
                )}
                <div ref={messagesEndRef} />
              </div>
              <div className="flex gap-2 px-3 py-3 flex-shrink-0" style={{ borderTop: "1px solid rgba(102,192,244,0.12)" }}>
                {/* Hidden file input */}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) handleSendImage(file);
                    e.target.value = "";
                  }}
                />
                {/* Image attach button */}
                <button
                  onClick={() => !sessionKicked && fileInputRef.current?.click()}
                  disabled={sessionKicked}
                  title="Send screenshot"
                  className="rounded-lg px-2 py-2 flex-shrink-0 transition-opacity disabled:opacity-40"
                  style={{ background: "rgba(255,255,255,0.05)", border: "1px solid rgba(102,192,244,0.2)", color: "#66c0f4" }}
                >
                  <ImageIcon className="w-4 h-4" />
                </button>
                <input
                  data-testid="input-chat-message"
                  type="text"
                  value={chatInput}
                  onChange={(e) => {
                    if (sessionKicked) return;
                    setChatInput(e.target.value);
                    if (sessionId && e.target.value.trim()) {
                      if (clientTypingTimeoutRef.current) clearTimeout(clientTypingTimeoutRef.current);
                      fetch(`${BASE}/api/chat/sessions/${sessionId}/client-typing`, {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ typing: true }),
                      }).catch(() => {});
                      clientTypingTimeoutRef.current = setTimeout(() => {
                        fetch(`${BASE}/api/chat/sessions/${sessionId}/client-typing`, {
                          method: "PATCH",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ typing: false }),
                        }).catch(() => {});
                      }, 4000);
                    }
                  }}
                  onKeyDown={(e) => e.key === "Enter" && !sessionKicked && handleSendMessage()}
                  onPaste={(e) => {
                    if (sessionKicked) return;
                    const items = Array.from(e.clipboardData.items);
                    const imgItem = items.find((it) => it.type.startsWith("image/"));
                    if (imgItem) {
                      e.preventDefault();
                      const file = imgItem.getAsFile();
                      if (file) handleSendImage(file);
                    }
                  }}
                  placeholder={sessionKicked ? "Session closed" : "Send a message..."}
                  disabled={sessionKicked}
                  className="flex-1 min-w-0 rounded-lg px-3 py-2 text-sm outline-none disabled:opacity-40"
                  style={{ background: "rgba(255,255,255,0.05)", border: "1px solid rgba(102,192,244,0.2)", color: "#c7d5e0" }}
                />
                <button
                  data-testid="button-send-message"
                  onClick={handleSendMessage}
                  disabled={!chatInput.trim() || sessionKicked}
                  className="flex-shrink-0 rounded-lg px-3 py-2 text-sm font-medium transition-opacity disabled:opacity-50"
                  style={{
                    background: "linear-gradient(180deg, #5bb8f5 0%, #1a9fff 100%)",
                    color: "#fff",
                    cursor: (!chatInput.trim() || sessionKicked) ? "not-allowed" : "pointer",
                  }}
                >
                  Send
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <style>{`
        @keyframes pulse {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.3; }
        }
        @keyframes bounce {
          0%, 100% { transform: translateY(0); }
          50% { transform: translateY(-3px); }
        }
        @keyframes fadeIn {
          from { opacity: 0; transform: translateY(4px); }
          to { opacity: 1; transform: translateY(0); }
        }
      `}</style>
    </div>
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

function SteamIcon({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <svg className={className} style={style} viewBox="0 0 24 24" fill="currentColor">
      <path d="M11.979 0C5.678 0 .511 4.86.022 11.037l6.432 2.658c.545-.371 1.203-.59 1.912-.59.063 0 .125.004.188.006l2.861-4.142V8.91c0-2.495 2.028-4.524 4.524-4.524 2.494 0 4.524 2.031 4.524 4.527s-2.03 4.525-4.524 4.525h-.105l-4.076 2.911c0 .052.004.105.004.159 0 1.875-1.515 3.396-3.39 3.396-1.635 0-3.016-1.173-3.331-2.727L.436 15.27C1.862 20.307 6.486 24 11.979 24c6.627 0 11.999-5.373 11.999-12S18.605 0 11.979 0zM7.54 18.21l-1.473-.61c.262.543.714.999 1.314 1.25 1.297.539 2.793-.076 3.332-1.375.263-.63.264-1.319.005-1.949s-.764-1.12-1.394-1.383c-.624-.259-1.29-.249-1.878-.03l1.523.63c.956.4 1.409 1.5 1.009 2.455-.397.957-1.497 1.41-2.438 1.012zM17.35 8.9c0-1.666-1.35-3.015-3.016-3.015-1.665 0-3.014 1.35-3.014 3.015 0 1.667 1.35 3.017 3.014 3.017 1.667 0 3.016-1.35 3.016-3.017zm-5.27.002c0-1.239 1.006-2.245 2.246-2.245 1.239 0 2.244 1.006 2.244 2.245 0 1.24-1.005 2.246-2.244 2.246-1.24 0-2.246-1.006-2.246-2.246z" />
    </svg>
  );
}

function SupportIcon({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <svg className={className} style={style} viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 17h-2v-2h2v2zm2.07-7.75l-.9.92C13.45 12.9 13 13.5 13 15h-2v-.5c0-1.1.45-2.1 1.17-2.83l1.24-1.26c.37-.36.59-.86.59-1.41 0-1.1-.9-2-2-2s-2 .9-2 2H8c0-2.21 1.79-4 4-4s4 1.79 4 4c0 .88-.36 1.68-.93 2.25z" />
    </svg>
  );
}
