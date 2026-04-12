import { Router } from "express";

const router = Router();

const STEAM_API_KEY = process.env.STEAM_API_KEY;

function parseSteamInput(input: string): { type: "steamid64" | "vanity" | "unknown"; value: string } {
  const trimmed = input.trim();

  // Full profile URL with numeric ID: steamcommunity.com/profiles/76561197960287930
  const profileMatch = trimmed.match(/steamcommunity\.com\/profiles\/(\d{17})/);
  if (profileMatch) {
    return { type: "steamid64", value: profileMatch[1] };
  }

  // Full profile URL with vanity: steamcommunity.com/id/gaben
  const vanityUrlMatch = trimmed.match(/steamcommunity\.com\/id\/([^/?\s]+)/);
  if (vanityUrlMatch) {
    return { type: "vanity", value: vanityUrlMatch[1] };
  }

  // Raw SteamID64 (17-digit number)
  if (/^\d{17}$/.test(trimmed)) {
    return { type: "steamid64", value: trimmed };
  }

  // Otherwise treat as vanity name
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

async function getPlayerSummary(steamid: string) {
  const url = `https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v0002/?key=${STEAM_API_KEY}&steamids=${steamid}`;
  const res = await fetch(url);
  const data = await res.json() as { response: { players: unknown[] } };
  if (data.response.players.length === 0) return null;
  return data.response.players[0];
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

    const profile = await getPlayerSummary(steamid64);
    if (!profile) {
      res.status(404).json({ error: "Steam profile not found." });
      return;
    }

    res.json(profile);
  } catch (err) {
    req.log.error({ err }, "Steam API error");
    res.status(500).json({ error: "Failed to fetch Steam profile. Please try again." });
  }
});

export default router;
