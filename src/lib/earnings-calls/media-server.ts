import { createHash, randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_GUESTBOOK_VALUES: Record<string, string> = {
  firstname: "Earnings",
  lastname: "Dashboard",
  email: "earnings-dashboard@users.noreply.github.com",
  institution: "Research",
  company: "Research",
  salutation: "Mr.",
};

export type MediaServerField = {
  data_name?: string;
  type?: string;
  mandatory?: boolean;
  container?: string;
  default_value?: unknown;
  value?: unknown;
  multiValues?: unknown;
  value_parameters?: unknown;
};

export function isMediaServerGuestbookInput(field: MediaServerField) {
  const dataName = field.data_name?.trim();
  return Boolean(
    dataName &&
    (!field.container || field.container === "GUESTBOOK") &&
    !["submit", "privacy-out"].includes(dataName) &&
    field.type !== "submit" &&
    !field.type?.endsWith("-out"),
  );
}

type MediaServerPlaylist = {
  hash?: string;
  items?: Array<{ hash?: string; title?: string }>;
};

type MediaServerPlayerPayload = {
  player_view_id?: string;
  language?: string;
  playlists?: MediaServerPlaylist[];
  authentication_required?: boolean;
  verification_needed?: boolean;
  captcha_challenge_url?: string;
  errors?: Array<{ text?: string; code?: number }>;
  placeholders?: Record<string, string> | Array<unknown>;
  design?: {
    content_containers?: Array<{ fields?: MediaServerField[] }>;
  };
};

type MediaServerItemPayload = {
  item?: {
    title?: string;
    clip?: {
      master_path?: string;
      meta_path?: string;
    };
  };
  errors?: Array<{ text?: string; code?: number }>;
};

export type ResolvedMediaServerReplay = {
  mediaUrl: string;
  title?: string;
  heldAt?: string;
};

function timeoutSignal(milliseconds: number) {
  return AbortSignal.timeout(Math.max(250, milliseconds));
}

function randomLinkId() {
  return randomBytes(8).toString("hex");
}

function resolutionCachePath(replayUrl: string) {
  const root = process.env.MEDIA_SERVER_CACHE_DIR?.trim()
    || path.join(process.env.ASR_CACHE_DIR?.trim() || path.join(process.cwd(), ".cache", "earnings-calls", "asr"), "media-server");
  const key = createHash("sha256").update(replayUrl).digest("hex");
  return path.join(root, `${key}.json`);
}

async function readResolutionCache(replayUrl: string) {
  try {
    const payload = JSON.parse(await fs.readFile(resolutionCachePath(replayUrl), "utf8")) as ResolvedMediaServerReplay;
    const mediaUrl = new URL(payload.mediaUrl);
    return mediaUrl.protocol === "https:" ? payload : null;
  } catch {
    return null;
  }
}

async function writeResolutionCache(replayUrl: string, payload: ResolvedMediaServerReplay) {
  const filePath = resolutionCachePath(replayUrl);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await fs.writeFile(temporaryPath, `${JSON.stringify(payload, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
    await fs.rename(temporaryPath, filePath);
  } finally {
    await fs.rm(temporaryPath, { force: true });
  }
}

function cookieValues(response: Response) {
  const values = response.headers.getSetCookie?.() ?? [];
  return values.map((value) => value.split(";", 1)[0]).filter(Boolean);
}

function mergeCookies(current: string[], response: Response) {
  const merged = new Map(current.map((value) => [value.split("=", 1)[0], value]));
  for (const value of cookieValues(response)) merged.set(value.split("=", 1)[0], value);
  return [...merged.values()];
}

function playerErrors(payload: { errors?: Array<{ text?: string; code?: number }> }) {
  return (payload.errors ?? [])
    .map((error) => error.text?.replace(/\\n/g, " ").trim() || (error.code ? `code ${error.code}` : "unknown error"))
    .filter(Boolean);
}

function assertNoPlayerErrors(payload: { errors?: Array<{ text?: string; code?: number }> }, context: string) {
  const errors = playerErrors(payload);
  if (errors.length) throw new Error(`${context}: ${errors.join("; ")}`);
}

function guestbookValue(dataName: string) {
  const envName = `MEDIA_SERVER_GUESTBOOK_${dataName.replace(/[^a-z0-9]+/gi, "_").toUpperCase()}`;
  return process.env[envName]?.trim() || DEFAULT_GUESTBOOK_VALUES[dataName.toLowerCase()] || "";
}

async function postPlayerForm<T>(url: string, form: FormData, cookies: string[], timeoutMs: number) {
  const response = await fetch(url, {
    method: "POST",
    headers: cookies.length ? { Cookie: cookies.join("; ") } : undefined,
    body: form,
    signal: timeoutSignal(timeoutMs),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Media Server returned HTTP ${response.status}`);
  return { payload: (await response.json()) as T, cookies: mergeCookies(cookies, response) };
}

export function parseMediaServerLanding(html: string) {
  const version = html.match(/MMC\.player\.Env\.VERSIONTIME\s*=\s*['"]([^'"]+)['"]/i)?.[1];
  const playerHash = html.match(/MMC\.player\.Env\.PLAYER_HASH\s*=\s*['"]([^'"]+)['"]/i)?.[1];
  if (!version || !playerHash) return null;
  return { version, playerHash };
}

export function mediaServerItemMedia(payload: MediaServerItemPayload) {
  const value = payload.item?.clip?.master_path || payload.item?.clip?.meta_path;
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function selectedPlaylist(payload: MediaServerPlayerPayload) {
  for (const playlist of payload.playlists ?? []) {
    const item = playlist.items?.find((candidate) => candidate.hash);
    if (playlist.hash && item?.hash) return { playlistHash: playlist.hash, itemHash: item.hash, title: item.title };
  }
  return null;
}

function initialForm(replayUrl: string) {
  const form = new FormData();
  const target = new URL(replayUrl);
  form.append("omit_control_elements", "true");
  form.append("token", "");
  form.append("tech_data[referer]", replayUrl);
  form.append("tech_data[domain]", target.hostname);
  form.append("tech_data[screen_height]", "900");
  form.append("tech_data[screen_width]", "1440");
  return form;
}

function guestbookForm(payload: MediaServerPlayerPayload) {
  if (payload.captcha_challenge_url) throw new Error("Media Server guestbook requires CAPTCHA");
  const form = new FormData();
  form.append("tstmp", String(Date.now()));
  form.append("player_view_id", payload.player_view_id ?? "");
  form.append("menu", "data");
  form.append("show_request", "true");
  form.append("omit_control_elements", "true");
  form.append("request_key", String(Math.floor(Date.now() / 1_000) & 65_535));
  const fields = payload.design?.content_containers?.flatMap((container) => container.fields ?? []) ?? [];
  const missing: string[] = [];
  for (const field of fields) {
    const dataName = field.data_name?.trim();
    if (!dataName || !isMediaServerGuestbookInput(field)) continue;
    const value = guestbookValue(dataName);
    if (value) form.append(`user_data[${dataName}]`, value);
    else if (field.mandatory) missing.push(dataName);
  }
  if (missing.length) {
    throw new Error(`Media Server guestbook values are required: ${missing.join(", ")}`);
  }
  return form;
}

async function resolveMediaServerReplayLive(
  replayUrl: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<ResolvedMediaServerReplay> {
  const landingUrl = new URL(replayUrl);
  if (landingUrl.protocol !== "https:" || !landingUrl.hostname.endsWith("media-server.com")) {
    throw new Error("Unsupported Media Server replay URL");
  }
  const landingResponse = await fetch(landingUrl, {
    headers: { Accept: "text/html,application/xhtml+xml" },
    signal: timeoutSignal(timeoutMs),
    cache: "no-store",
  });
  if (!landingResponse.ok) throw new Error(`Media Server landing page returned HTTP ${landingResponse.status}`);
  let cookies = cookieValues(landingResponse);
  const landing = parseMediaServerLanding(await landingResponse.text());
  if (!landing) throw new Error("Media Server landing page did not expose player metadata");
  const base = `${landingUrl.origin}/version/${landing.version}/mmc/d/linkrnd`;
  const initialUrl = `${base}/${randomLinkId()}/p/${landing.playerHash}/load_content/true/html5/true/?nogzip=true`;
  const initialResult = await postPlayerForm<MediaServerPlayerPayload>(
    initialUrl,
    initialForm(landingUrl.toString()),
    cookies,
    timeoutMs,
  );
  let payload = initialResult.payload;
  cookies = initialResult.cookies;
  assertNoPlayerErrors(payload, "Media Server player initialization failed");

  if (payload.authentication_required) {
    const language = payload.language ? `lan/${payload.language}/` : "";
    const authUrl = `${base}/${randomLinkId()}/p/${landing.playerHash}/load_content/true/html5/true/${language}?nogzip=true`;
    const authResult = await postPlayerForm<MediaServerPlayerPayload>(
      authUrl,
      guestbookForm(payload),
      cookies,
      timeoutMs,
    );
    payload = authResult.payload;
    cookies = authResult.cookies;
    assertNoPlayerErrors(payload, "Media Server guestbook registration failed");
    if (payload.verification_needed) throw new Error("Media Server guestbook requires email verification");
  }

  const selected = selectedPlaylist(payload);
  if (!selected) throw new Error("Media Server replay did not expose a playlist item");
  const language = payload.language || "en";
  const itemUrl = `${base}/${randomLinkId()}/bw/2000/i/${selected.itemHash}/pl/${selected.playlistHash}/lan/${language}/html5/true/?_dc=${Date.now()}`;
  const itemForm = new FormData();
  itemForm.append("tstmp", String(Date.now()));
  itemForm.append("player_view_id", payload.player_view_id ?? "");
  const itemResult = await postPlayerForm<MediaServerItemPayload>(itemUrl, itemForm, cookies, timeoutMs);
  assertNoPlayerErrors(itemResult.payload, "Media Server item load failed");
  const mediaUrl = mediaServerItemMedia(itemResult.payload);
  if (!mediaUrl) throw new Error("Media Server item did not expose an HTTPS media stream");
  const placeholders = !Array.isArray(payload.placeholders) ? payload.placeholders : undefined;
  return {
    mediaUrl,
    title: itemResult.payload.item?.title || selected.title,
    heldAt: placeholders?.["event.startTime"] || placeholders?.startTime,
  };
}

export async function resolveMediaServerReplay(
  replayUrl: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<ResolvedMediaServerReplay> {
  try {
    const resolved = await resolveMediaServerReplayLive(replayUrl, timeoutMs);
    await writeResolutionCache(replayUrl, resolved);
    return resolved;
  } catch (error) {
    const cached = await readResolutionCache(replayUrl);
    if (cached) return cached;
    throw error;
  }
}
