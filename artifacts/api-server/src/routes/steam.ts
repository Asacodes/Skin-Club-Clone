import { Router } from "express";

const router = Router();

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
  const privacyState = extractXmlTag(xml, "privacyState");

  const profileurl = customUrl
    ? `https://steamcommunity.com/id/${customUrl}/`
    : `https://steamcommunity.com/profiles/${steamid}/`;

  const onlineStateMap: Record<string, number> = {
    online: 1,
    busy: 2,
    away: 3,
    snooze: 4,
    offline: 0,
  };
  const personastate = onlineStateMap[onlineState.toLowerCase()] ?? 0;

  const vacBanned = vacBannedRaw === "1";
  const communityBanned = tradeBanState.toLowerCase() === "banned";
  const economyBan = tradeBanState === "None" ? "none" : tradeBanState === "Probation" ? "probation" : "banned";

  // Infer basic ban counts from XML data (XML doesn't expose full counts, but we can set 1 if banned)
  const numberOfVacBans = vacBanned ? 1 : 0;

  const result = {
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

  return result;
}

router.get("/steam/validate", async (req, res) => {
  const input = (req.query["input"] as string | undefined)?.trim();

  if (!input) {
    res.status(400).json({ error: "Missing input parameter" });
    return;
  }

  try {
    let urlPath: string;

    // Full profile URL: steamcommunity.com/profiles/76561198...
    const profileMatch = input.match(/steamcommunity\.com\/profiles\/(\d{17})/i);
    if (profileMatch) {
      urlPath = `/profiles/${profileMatch[1]}`;
    } else {
      // Vanity URL: steamcommunity.com/id/username
      const vanityUrlMatch = input.match(/steamcommunity\.com\/id\/([^/?#\s]+)/i);
      if (vanityUrlMatch) {
        urlPath = `/id/${vanityUrlMatch[1]}`;
      } else if (/^\d{17}$/.test(input)) {
        // Raw SteamID64
        urlPath = `/profiles/${input}`;
      } else if (/^[a-zA-Z0-9_-]{2,32}$/.test(input)) {
        // Vanity username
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

    res.json(profile);
  } catch (err) {
    req.log.error({ err }, "Steam XML fetch error");
    res.status(500).json({ error: "Failed to fetch Steam profile. Please try again." });
  }
});

export default router;
