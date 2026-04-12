import { Router } from "express";

const router = Router();

const STEAM_API_KEY = process.env.STEAM_API_KEY;

function parseSteamInput(input: string): { type: "steamid64" | "vanity" | "unknown"; value: string } {
  const trimmed = input.trim();

  const profileMatch = trimmed.match(/steamcommunity\.com\/profiles\/(\d{17})/);
  if (profileMatch) {
    return { type: "steamid64", value: profileMatch[1] };
  }

  const vanityUrlMatch = trimmed.match(/steamcommunity\.com\/id\/([^/?\s]+)/);
  if (vanityUrlMatch) {
    return { type: "vanity", value: vanityUrlMatch[1] };
  }

  if (/^\d{17}$/.test(trimmed)) {
    return { type: "steamid64", value: trimmed };
  }

  if (/^[a-zA-Z0-9_-]{2,32}$/.test(trimmed)) {
    return { type: "vanity", value: trimmed };
  }

  return { type: "unknown", value: trimmed };
}

async function resolveVanityUrl(vanity: string): Promise<string | null> {
  const url = `https://api.steampowered.com/ISteamUser/ResolveVanityURL/v0001/?key=${STEAM_API_KEY}&vanityurl=${encodeURIComponent(vanity)}`;
  const res = await fetch(url);
  const data = await res.json() as { response: { success: number; steamid?: string } };
  if (data.response.success === 1 && data.response.steamid) {
    return data.response.steamid;
  }
  return null;
}

interface SteamPlayer {
  steamid: string;
  personaname: string;
  profileurl: string;
  avatarfull: string;
  personastate: number;
  realname?: string;
  loccountrycode?: string;
  timecreated?: number;
}

interface SteamBanInfo {
  CommunityBanned: boolean;
  VACBanned: boolean;
  NumberOfVACBans: number;
  DaysSinceLastBan: number;
  NumberOfGameBans: number;
  EconomyBan: string;
}

async function getPlayerSummary(steamid: string): Promise<SteamPlayer | null> {
  const url = `https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v0002/?key=${STEAM_API_KEY}&steamids=${steamid}`;
  const res = await fetch(url);
  const data = await res.json() as { response: { players: SteamPlayer[] } };
  if (data.response.players.length === 0) return null;
  return data.response.players[0];
}

async function getPlayerBans(steamid: string): Promise<SteamBanInfo | null> {
  const url = `https://api.steampowered.com/ISteamUser/GetPlayerBans/v1/?key=${STEAM_API_KEY}&steamids=${steamid}`;
  const res = await fetch(url);
  const data = await res.json() as { players: SteamBanInfo[] };
  if (!data.players || data.players.length === 0) return null;
  return data.players[0];
}

router.get("/steam/validate", async (req, res) => {
  const input = req.query["input"] as string | undefined;

  if (!input || !input.trim()) {
    res.status(400).json({ error: "Missing input parameter" });
    return;
  }

  if (!STEAM_API_KEY) {
    res.status(500).json({ error: "Steam API key not configured" });
    return;
  }

  try {
    const parsed = parseSteamInput(input);

    if (parsed.type === "unknown") {
      res.status(400).json({ error: "Could not parse Steam input. Enter a SteamID64, vanity URL, or full profile link." });
      return;
    }

    let steamid64 = parsed.value;

    if (parsed.type === "vanity") {
      const resolved = await resolveVanityUrl(parsed.value);
      if (!resolved) {
        res.status(404).json({ error: "Could not resolve vanity URL. No Steam account found." });
        return;
      }
      steamid64 = resolved;
    }

    // Fetch profile and bans in parallel
    const [profile, bans] = await Promise.all([
      getPlayerSummary(steamid64),
      getPlayerBans(steamid64),
    ]);

    if (!profile) {
      res.status(404).json({ error: "Steam profile not found." });
      return;
    }

    res.json({
      ...profile,
      vacBanned: bans?.VACBanned ?? false,
      communityBanned: bans?.CommunityBanned ?? false,
      numberOfVacBans: bans?.NumberOfVACBans ?? 0,
      numberOfGameBans: bans?.NumberOfGameBans ?? 0,
      daysSinceLastBan: bans?.DaysSinceLastBan ?? 0,
      economyBan: bans?.EconomyBan ?? "none",
    });
  } catch (err) {
    req.log.error({ err }, "Steam API error");
    res.status(500).json({ error: "Failed to fetch Steam profile. Please try again." });
  }
});

export default router;
