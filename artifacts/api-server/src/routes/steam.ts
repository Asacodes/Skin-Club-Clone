import { Router } from "express";

const router = Router();

const ADMIN_PASSWORD = "sltg0000";

// In-memory store of admin-flagged banned Steam IDs
export const bannedSteamIds = new Set<string>();

function extractXmlTag(xml: string, tag: string): string {
  const cdataMatch = xml.match(new RegExp(`<${tag}><\\!\\[CDATA\\[([\\s\\S]*?)\\]\\]><\\/${tag}>`));
  if (cdataMatch) return cdataMatch[1].trim();
  const plainMatch = xml.match(new RegExp(`<${tag}>([^<]*)<\\/${tag}>`));
  if (plainMatch) return plainMatch[1].trim();
  return "";
}

async function fetchSteamXmlProfile(urlPath: string): Promise<{
  steamid: string;
  personaname: string;
  profileurl: string;
  avatar: string;
  avatarmedium: string;
  avatarfull: string;
  personastate: number;
  realname?: string;
  loccountrycode?: string;
  timecreated?: number;
  vacBanned: boolean;
  communityBanned: boolean;
  numberOfVacBans: number;
  numberOfGameBans: number;
  daysSinceLastBan: number;
  economyBan: string;
} | null> {
  const url = `https://steamcommunity.com${urlPath}?xml=1`;
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; SteamValidator/1.0)" },
  });

  if (!res.ok) return null;

  const xml = await res.text();

  if (xml.includes("<error>") || !xml.includes("<steamID64>")) return null;

  const steamid = extractXmlTag(xml, "steamID64");
  const personaname = extractXmlTag(xml, "steamID");
  const avatarFull = extractXmlTag(xml, "avatarFull");
  const avatarMedium = extractXmlTag(xml, "avatarMedium");
  const avatarIcon = extractXmlTag(xml, "avatarIcon");
  const realname = extractXmlTag(xml, "realname");
  const location = extractXmlTag(xml, "location");
  const vacBannedRaw = extractXmlTag(xml, "vacBanned");
  const tradeBanState = extractXmlTag(xml, "tradeBanState");
  const onlineState = extractXmlTag(xml, "onlineState");
  const customUrl = extractXmlTag(xml, "customURL");

  const profileurl = customUrl
    ? `https://steamcommunity.com/id/${customUrl}/`
    : `https://steamcommunity.com/profiles/${steamid}/`;

  const onlineStateMap: Record<string, number> = {
    online: 1, busy: 2, away: 3, snooze: 4, offline: 0,
  };
  const personastate = onlineStateMap[onlineState.toLowerCase()] ?? 0;

  const vacBanned = vacBannedRaw === "1";
  const communityBanned = tradeBanState.toLowerCase() === "banned";
  const economyBan = tradeBanState === "None" ? "none" : tradeBanState === "Probation" ? "probation" : "banned";
  const numberOfVacBans = vacBanned ? 1 : 0;

  return {
    steamid,
    personaname,
    profileurl,
    avatar: avatarIcon,
    avatarmedium: avatarMedium,
    avatarfull: avatarFull,
    personastate,
    ...(realname ? { realname } : {}),
    ...(location ? { loccountrycode: location } : {}),
    vacBanned,
    communityBanned,
    numberOfVacBans,
    numberOfGameBans: 0,
    daysSinceLastBan: 0,
    economyBan,
  };
}

// ── Public: validate Steam account ──────────────────────────────────────────
router.get("/steam/validate", async (req, res) => {
  const input = (req.query["input"] as string | undefined)?.trim();

  if (!input) {
    res.status(400).json({ error: "Missing input parameter" });
    return;
  }

  try {
    let urlPath: string;

    const profileMatch = input.match(/steamcommunity\.com\/profiles\/(\d{17})/i);
    if (profileMatch) {
      urlPath = `/profiles/${profileMatch[1]}`;
    } else {
      const vanityUrlMatch = input.match(/steamcommunity\.com\/id\/([^/?#\s]+)/i);
      if (vanityUrlMatch) {
        urlPath = `/id/${vanityUrlMatch[1]}`;
      } else if (/^\d{17}$/.test(input)) {
        urlPath = `/profiles/${input}`;
      } else if (/^[a-zA-Z0-9_-]{2,32}$/.test(input)) {
        urlPath = `/id/${input}`;
      } else {
        res.status(400).json({ error: "Could not parse Steam input. Enter a SteamID64, vanity URL, or full profile link." });
        return;
      }
    }

    const profile = await fetchSteamXmlProfile(urlPath);

    if (!profile) {
      res.status(404).json({ error: "Steam profile not found. Please check the input and try again." });
      return;
    }

    // Admin-flagged override: mark as community banned if in the banned list
    const adminBanned = bannedSteamIds.has(profile.steamid);
    if (adminBanned) {
      profile.communityBanned = true;
      profile.economyBan = "banned";
    }

    res.json(profile);
  } catch (err) {
    req.log.error({ err }, "Steam XML fetch error");
    res.status(500).json({ error: "Failed to fetch Steam profile. Please try again." });
  }
});

// ── Admin: list all flagged banned Steam IDs ─────────────────────────────────
router.get("/admin/banned-ids", (req, res) => {
  if (req.headers["x-admin-password"] !== ADMIN_PASSWORD) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  res.json({ bannedIds: Array.from(bannedSteamIds) });
});

// ── Admin: add a Steam ID to the banned list ─────────────────────────────────
router.post("/admin/banned-ids", (req, res) => {
  if (req.headers["x-admin-password"] !== ADMIN_PASSWORD) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const { steamId } = req.body as { steamId?: string };
  if (!steamId || !/^\d{17}$/.test(steamId.trim())) {
    res.status(400).json({ error: "Invalid SteamID64 (must be 17 digits)" });
    return;
  }
  bannedSteamIds.add(steamId.trim());
  res.json({ ok: true, bannedIds: Array.from(bannedSteamIds) });
});

// ── Admin: remove a Steam ID from the banned list ────────────────────────────
router.delete("/admin/banned-ids/:steamId", (req, res) => {
  if (req.headers["x-admin-password"] !== ADMIN_PASSWORD) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  bannedSteamIds.delete(req.params.steamId);
  res.json({ ok: true, bannedIds: Array.from(bannedSteamIds) });
});

export default router;
