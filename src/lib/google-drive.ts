import { Readable } from "node:stream";
import { google } from "googleapis";
import { createClient } from "@/lib/supabase/server";

const PROVIDER = "google_drive";
const SCOPES = [
  "https://www.googleapis.com/auth/drive.readonly",
  "https://www.googleapis.com/auth/drive.file",
];

export const DRIVE_CONNECTION_EXPIRED_MESSAGE =
  "Google Drive connection expired. Reconnect in Settings to continue.";

export class DriveConnectionExpiredError extends Error {
  constructor(message = DRIVE_CONNECTION_EXPIRED_MESSAGE) {
    super(message);
    this.name = "DriveConnectionExpiredError";
  }
}

function isInvalidGrantError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;

  const error = err as {
    message?: string;
    cause?: { message?: string };
    response?: { data?: { error?: string } };
  };

  return (
    error.message === "invalid_grant" ||
    error.cause?.message === "invalid_grant" ||
    error.response?.data?.error === "invalid_grant"
  );
}

async function clearDriveConnection(): Promise<void> {
  const supabase = await createClient();
  await supabase.from("integration_tokens").delete().eq("provider", PROVIDER);
}

async function withDriveErrorHandling<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (isInvalidGrantError(err)) {
      await clearDriveConnection();
      throw new DriveConnectionExpiredError();
    }

    throw err;
  }
}

function getOAuthClient() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const redirectUri = process.env.GOOGLE_REDIRECT_URI;

  if (!clientId || !clientSecret || !redirectUri) {
    throw new Error(
      "Missing Google OAuth env vars: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI",
    );
  }

  return new google.auth.OAuth2(clientId, clientSecret, redirectUri);
}

export function getOAuthUrl(state?: string): string {
  const client = getOAuthClient();
  return client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: SCOPES,
    state,
  });
}

export async function exchangeCode(code: string) {
  const client = getOAuthClient();
  const { tokens } = await client.getToken(code);
  return tokens;
}

async function loadStoredTokens() {
  const supabase = await createClient();
  const { data } = await supabase
    .from("integration_tokens")
    .select("*")
    .eq("provider", PROVIDER)
    .maybeSingle();

  return data;
}

async function getAuthenticatedOAuthClient() {
  const client = getOAuthClient();
  const stored = await loadStoredTokens();

  if (!stored?.access_token) {
    throw new Error("Google Drive is not connected. Fix: connect it in Settings → Google Drive.");
  }

  client.setCredentials({
    access_token: stored.access_token,
    refresh_token: stored.refresh_token ?? undefined,
    expiry_date: stored.expires_at
      ? new Date(stored.expires_at).getTime()
      : undefined,
  });

  client.on("tokens", async (tokens) => {
    const supabase = await createClient();
    await supabase.from("integration_tokens").upsert({
      provider: PROVIDER,
      access_token: tokens.access_token ?? stored.access_token,
      refresh_token: tokens.refresh_token ?? stored.refresh_token,
      expires_at: tokens.expiry_date
        ? new Date(tokens.expiry_date).toISOString()
        : stored.expires_at,
      updated_at: new Date().toISOString(),
    });
  });

  return client;
}

async function getDriveClient() {
  const client = await getAuthenticatedOAuthClient();
  return google.drive({ version: "v3", auth: client });
}

export async function isDriveConnected(): Promise<boolean> {
  const stored = await loadStoredTokens();
  return Boolean(stored?.refresh_token || stored?.access_token);
}

export type DriveFolder = {
  id: string;
  name: string;
};

export type DriveImage = {
  id: string;
  name: string;
  mimeType: string;
  thumbnailLink?: string;
};

export async function listFolders(parentId?: string): Promise<DriveFolder[]> {
  return withDriveErrorHandling(async () => {
    const drive = await getDriveClient();
    const query = [
      "mimeType = 'application/vnd.google-apps.folder'",
      "trashed = false",
      parentId ? `'${parentId}' in parents` : "'root' in parents",
    ].join(" and ");

    const response = await drive.files.list({
      q: query,
      fields: "files(id, name)",
      orderBy: "name",
      pageSize: 100,
    });

    return (response.data.files ?? []).map((file) => ({
      id: file.id!,
      name: file.name ?? "Untitled folder",
    }));
  });
}

export function getDriveRootFolderName(): string {
  return process.env.GOOGLE_DRIVE_ROOT_FOLDER_NAME?.trim() || "QTM Detailing";
}

export async function findFolderByPath(path: string): Promise<DriveFolder | null> {
  return withDriveErrorHandling(async () => {
    const segments = path
      .split("/")
      .map((segment) => segment.trim())
      .filter(Boolean);

    if (segments.length === 0) return null;

    let parentId: string | undefined;
    let folder: DriveFolder | null = null;

    for (const name of segments) {
      folder = await findFolderByName(name, parentId);
      if (!folder) return null;
      parentId = folder.id;
    }

    return folder;
  });
}

async function findFolderByName(
  name: string,
  parentId?: string,
): Promise<DriveFolder | null> {
  const drive = await getDriveClient();
  const escapedName = name.replace(/'/g, "\\'");
  const query = [
    "mimeType = 'application/vnd.google-apps.folder'",
    "trashed = false",
    `name = '${escapedName}'`,
    parentId ? `'${parentId}' in parents` : "'root' in parents",
  ].join(" and ");

  const response = await drive.files.list({
    q: query,
    fields: "files(id, name)",
    pageSize: 1,
  });

  const file = response.data.files?.[0];
  if (!file?.id) return null;

  return {
    id: file.id,
    name: file.name ?? name,
  };
}

export async function listImagesInFolder(
  folderId: string,
): Promise<DriveImage[]> {
  return withDriveErrorHandling(async () => {
    const drive = await getDriveClient();
    const query = [
      `'${folderId}' in parents`,
      "trashed = false",
      "(mimeType contains 'image/')",
    ].join(" and ");

    const response = await drive.files.list({
      q: query,
      fields: "files(id, name, mimeType, thumbnailLink)",
      orderBy: "name",
      pageSize: 100,
    });

    return (response.data.files ?? []).map((file) => ({
      id: file.id!,
      name: file.name ?? "Untitled",
      mimeType: file.mimeType ?? "image/jpeg",
      thumbnailLink: file.thumbnailLink ?? undefined,
    }));
  });
}

export async function downloadFile(fileId: string): Promise<Buffer> {
  return withDriveErrorHandling(async () => {
    const drive = await getDriveClient();
    const response = await drive.files.get(
      { fileId, alt: "media" },
      { responseType: "arraybuffer" },
    );

    return Buffer.from(response.data as ArrayBuffer);
  });
}

export async function getFileThumbnail(
  fileId: string,
): Promise<{ data: Buffer; contentType: string } | null> {
  return withDriveErrorHandling(async () => {
    const auth = await getAuthenticatedOAuthClient();
    const drive = google.drive({ version: "v3", auth });
    const { data: file } = await drive.files.get({
      fileId,
      fields: "thumbnailLink,mimeType,size",
    });
    const accessToken = auth.credentials.access_token;

    if (file.thumbnailLink && accessToken) {
      const response = await fetch(file.thumbnailLink, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });

      if (response.ok) {
        const data = Buffer.from(await response.arrayBuffer());
        return {
          data,
          contentType: response.headers.get("content-type") ?? "image/jpeg",
        };
      }
    }

    if (file.mimeType?.startsWith("video/")) {
      const size = Number(file.size);
      if (!Number.isSafeInteger(size) || size <= 0 || size > 50_000_000) return null;
      try {
        const { makeVideoThumbnail } = await import("@/lib/video/ffmpeg");
        const data = await makeVideoThumbnail(await downloadFile(fileId));
        return data.length ? { data, contentType: "image/jpeg" } : null;
      } catch {
        return null;
      }
    }

    if (!file.mimeType?.startsWith("image/")) return null;
    try {
      const sharp = (await import("sharp")).default;
      const original = await downloadFile(fileId);
      const data = await sharp(original)
        .rotate()
        .resize(120, 120, { fit: "cover" })
        .jpeg({ quality: 75 })
        .toBuffer();

      return { data, contentType: "image/jpeg" };
    } catch {
      return null;
    }
  });
}

export async function saveDriveTokens(tokens: {
  access_token?: string | null;
  refresh_token?: string | null;
  expiry_date?: number | null;
}) {
  const supabase = await createClient();
  await supabase.from("integration_tokens").upsert({
    provider: PROVIDER,
    access_token: tokens.access_token ?? null,
    refresh_token: tokens.refresh_token ?? null,
    expires_at: tokens.expiry_date
      ? new Date(tokens.expiry_date).toISOString()
      : null,
    updated_at: new Date().toISOString(),
  });
}

export async function listReelDriveFiles(folderId: string, pageToken?: string) {
  return withDriveErrorHandling(async () => {
    const drive = await getDriveClient();
    const response = await drive.files.list({
      q: `'${folderId}' in parents and trashed = false and (mimeType contains 'image/' or mimeType contains 'video/' or mimeType = 'application/vnd.google-apps.folder')`,
      fields: "nextPageToken,files(id,name,mimeType,size)",
      orderBy: "folder,name",
      pageToken,
      pageSize: 60,
    });
    return { files: response.data.files ?? [], nextPageToken: response.data.nextPageToken };
  });
}

export async function downloadReelDriveFile(fileId: string, maxBytes: number) {
  return withDriveErrorHandling(async () => {
    const drive = await getDriveClient();
    const { data: file } = await drive.files.get({ fileId, fields: "name,mimeType,size,trashed" });
    if (file.trashed || !file.mimeType || !/^(image|video)\//.test(file.mimeType)) {
      throw new Error("That Drive file isn't a photo or video, or it's in the bin. Fix: pick a photo or video file.");
    }
    const size = Number(file.size);
    if (!Number.isSafeInteger(size) || size <= 0 || size > maxBytes) {
      throw new Error(`“${file.name}” is ${Number.isSafeInteger(size) ? `${Math.round(size / 1e6)} MB` : "an unknown size"}, over the 50 MB Drive import limit. Fix: download it to your phone and add it with Phone files, which compresses it first.`);
    }
    return { data: await downloadFile(fileId), name: file.name ?? "Drive media", mimeType: file.mimeType };
  });
}

/**
 * Let the owner's browser stream one large Drive video so it can be compressed on the phone. Returns the current
 * short-lived OAuth access token (about an hour) and the file details; the refresh token never leaves the server.
 */
export async function getDriveVideoAccess(fileId: string, maxBytes: number) {
  return withDriveErrorHandling(async () => {
    const client = await getAuthenticatedOAuthClient();
    const drive = google.drive({ version: "v3", auth: client });
    const { data: file } = await drive.files.get({ fileId, fields: "name,mimeType,size,trashed" });
    if (file.trashed || !file.mimeType?.startsWith("video/")) {
      throw new Error("That Drive file isn't a video, or it's in the bin. Fix: pick a video file.");
    }
    const size = Number(file.size);
    if (!Number.isSafeInteger(size) || size <= 0) throw new Error(`“${file.name}” has no readable size in Drive. Fix: download it to your phone and add it with Phone files.`);
    if (size > maxBytes) {
      throw new Error(`“${file.name}” is ${Math.round(size / 1e6)} MB, over the ${Math.round(maxBytes / 1e6)} MB limit for compressing from Drive. Fix: trim it on your phone, then add it with Phone files.`);
    }
    const { token } = await client.getAccessToken();
    if (!token) throw new Error("Google Drive didn't issue an access key. Fix: reconnect Google Drive in Settings.");
    return { token, expiresAt: client.credentials.expiry_date ?? null, name: file.name ?? "Drive video", mimeType: file.mimeType, size };
  });
}

export async function saveReelToDrive(video: Buffer, name: string) {
  return withDriveErrorHandling(async () => {
    const drive = await getDriveClient();
    try {
      const result = await drive.files.create({
        requestBody: { name, mimeType: "video/mp4" },
        media: { mimeType: "video/mp4", body: Readable.from([video]) },
        fields: "id,webViewLink",
      });
      return result.data;
    } catch (error) {
      if ((error as { response?: { status?: number } }).response?.status === 403) {
        throw new Error("Google Drive didn't allow saving videos. Fix: reconnect Google Drive in Settings → Google Drive and allow access when asked.");
      }
      throw error;
    }
  });
}

export type ReelDriveFolder = { id: string; name: string; path: string; modified: string | null };
export type ReelDriveMedia = { id: string; name: string; mimeType: string; size: number; modified: string | null; folder: string };

/** Every folder under the reel media root, a few levels deep, for finding the folder a prompt names. */
export async function listReelDriveFolders(rootId: string, maxDepth = 3, maxFolders = 400) {
  return withDriveErrorHandling(async () => {
    const drive = await getDriveClient();
    const found: ReelDriveFolder[] = [];
    let level: { id: string; path: string }[] = [{ id: rootId, path: "" }];
    for (let depth = 0; depth < maxDepth && level.length && found.length < maxFolders; depth++) {
      const next: { id: string; path: string }[] = [];
      for (const parent of level) {
        let pageToken: string | undefined;
        do {
          const response = await drive.files.list({
            q: `'${parent.id}' in parents and trashed = false and mimeType = 'application/vnd.google-apps.folder'`,
            fields: "nextPageToken,files(id,name,modifiedTime)",
            pageSize: 200,
            pageToken,
          });
          for (const file of response.data.files ?? []) {
            if (!file.id || found.length >= maxFolders) continue;
            const path = parent.path ? `${parent.path} / ${file.name ?? "Untitled"}` : file.name ?? "Untitled";
            found.push({ id: file.id, name: file.name ?? "Untitled", path, modified: file.modifiedTime ?? null });
            next.push({ id: file.id, path });
          }
          pageToken = response.data.nextPageToken ?? undefined;
        } while (pageToken && found.length < maxFolders);
      }
      level = next;
    }
    return found;
  });
}

/** Photos and videos in a folder and its subfolders (for example Before and After folders inside a job folder). */
export async function listReelDriveMedia(folderId: string, maxFiles = 200) {
  return withDriveErrorHandling(async () => {
    const drive = await getDriveClient();
    const { data: root } = await drive.files.get({ fileId: folderId, fields: "id,name,mimeType,trashed" });
    if (root.trashed || root.mimeType !== "application/vnd.google-apps.folder") {
      throw new Error("That Drive folder is missing or in the bin. Fix: pick another folder.");
    }
    const media: ReelDriveMedia[] = [];
    let level: { id: string; path: string }[] = [{ id: folderId, path: "" }];
    for (let depth = 0; depth < 3 && level.length && media.length < maxFiles; depth++) {
      const next: { id: string; path: string }[] = [];
      for (const parent of level) {
        let pageToken: string | undefined;
        do {
          const response = await drive.files.list({
            q: `'${parent.id}' in parents and trashed = false and (mimeType contains 'image/' or mimeType contains 'video/' or mimeType = 'application/vnd.google-apps.folder')`,
            fields: "nextPageToken,files(id,name,mimeType,size,modifiedTime)",
            orderBy: "name",
            pageSize: 200,
            pageToken,
          });
          for (const file of response.data.files ?? []) {
            if (!file.id || !file.mimeType) continue;
            if (file.mimeType === "application/vnd.google-apps.folder") {
              next.push({ id: file.id, path: parent.path ? `${parent.path} / ${file.name}` : file.name ?? "" });
            } else if (media.length < maxFiles) {
              media.push({
                id: file.id, name: file.name ?? "Drive media", mimeType: file.mimeType,
                size: Number(file.size) || 0, modified: file.modifiedTime ?? null, folder: parent.path,
              });
            }
          }
          pageToken = response.data.nextPageToken ?? undefined;
        } while (pageToken && media.length < maxFiles);
      }
      level = next;
    }
    return { name: root.name ?? "Drive folder", media };
  });
}

/** Small JPEG previews of Drive files, so the AI can see them without downloading the originals. */
export async function getReelDriveThumbnails(ids: string[]) {
  return withDriveErrorHandling(async () => {
    const auth = await getAuthenticatedOAuthClient();
    const drive = google.drive({ version: "v3", auth });
    const { token } = await auth.getAccessToken();
    const sharp = (await import("sharp")).default;
    const results = new Map<string, string>();
    const queue = [...ids];
    async function worker() {
      for (let id = queue.shift(); id; id = queue.shift()) {
        try {
          const { data } = await drive.files.get({ fileId: id, fields: "thumbnailLink" });
          if (!data.thumbnailLink || !token) continue;
          const response = await fetch(data.thumbnailLink.replace(/=s\d+$/, "=s320"), { headers: { Authorization: `Bearer ${token}` } });
          if (!response.ok) continue;
          const jpeg = await sharp(Buffer.from(await response.arrayBuffer())).rotate()
            .resize(256, 256, { fit: "inside" }).jpeg({ quality: 70 }).toBuffer();
          results.set(id, `data:image/jpeg;base64,${jpeg.toString("base64")}`);
        } catch {
          // A file without a preview is still offered to the AI by name.
        }
      }
    }
    await Promise.all(Array.from({ length: 6 }, worker));
    return results;
  });
}
