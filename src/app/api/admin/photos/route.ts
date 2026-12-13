import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requireAdmin } from "@/lib/supabase/admin";
import {
  downloadReelDriveFile,
  listReelDriveMedia,
  listReelDriveFolders,
  getDriveRootFolderName,
  findFolderByPath,
} from "@/lib/google-drive";
import { findFolderForPrompt } from "@/lib/video/drive-reel";
import { makeVideoThumbnail } from "@/lib/video/ffmpeg";
import { BUCKET, MAX_FILE_BYTES } from "@/lib/video/project";
import { adjustment, analyse, renderPhoto } from "@/lib/photos/studio";
import { destinations, publish } from "@/lib/photos/meta";

export const maxDuration = 300;
const id = z.string().regex(/^[\w-]{1,160}$/);
const platform = z.enum(["Facebook", "Instagram"]);
const brief = { notes: z.string().max(800), platform };
const body = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("pick"),
    folder: id.optional(),
    prompt: z.string().trim().max(600).default(""),
    clips: z.boolean().default(false),
    ...brief,
  }),
  z.object({
    action: z.literal("ideas"),
    sources: z
      .array(z.object({ id, name: z.string().max(1024) }))
      .min(1)
      .max(10),
    ...brief,
  }),
  z.object({
    action: z.literal("render"),
    id,
    still: z.boolean().default(false),
    after: z.boolean(),
    edit: adjustment,
    platform,
  }),
  z.object({
    action: z.literal("publish"),
    platform,
    account: z.string(),
    assets: z.array(z.uuid()).min(1).max(10),
    caption: z.string().max(2200),
  }),
  z.object({
    action: z.literal("discard"),
    assets: z.array(z.uuid()).min(1).max(10),
  }),
]);

export async function POST(request: Request) {
  const { supabase, user } = await requireAdmin();
  const bucket = supabase.storage.from(BUCKET);
  const path = (asset: string) => user.id + "/social/" + asset + ".jpg";
  const type = request.headers.get("content-type")?.split(";")[0];
  const fail = (error: string) => Response.json({ error }, { status: 400 });
  try {
    if (type === "image/jpeg") {
      const bytes = Buffer.from(await request.arrayBuffer());
      if (bytes.length > 4000000 || bytes[0] !== 255 || bytes[1] !== 216)
        return fail("Invalid photo upload.");
      const asset = randomUUID();
      const { error } = await bucket.upload(path(asset), bytes, {
        contentType: "image/jpeg",
      });
      if (error)
        return fail(
          "Could not stage photo. Check private video editor storage.",
        );
      return Response.json({ asset });
    }
    if (type !== "application/json") return fail("Expected JSON.");
    const input = body.parse(await request.json());
    switch (input.action) {
      case "pick": {
        let source = input.folder;
        if (!source) {
          if (!input.prompt)
            return fail("Pick a Drive folder or name a job in your prompt.");
          const root = await findFolderByPath(getDriveRootFolderName());
          if (!root)
            return fail(
              "Drive media folder not found. Pick a Drive folder manually.",
            );
          const match = await findFolderForPrompt(
            input.prompt,
            await listReelDriveFolders(root.id),
          );
          if (!match.folder)
            return fail(
              (match.why || "No clear folder match.") +
                " Pick a Drive folder manually.",
            );
          source = match.folder.id;
        }
        const { media, name } = await listReelDriveMedia(source);
        const photos = media.filter(
          (p) =>
            (p.mimeType.startsWith("image/") ||
              (input.clips &&
                /^video\/(mp4|quicktime|webm)$/.test(p.mimeType))) &&
            p.size > 0 &&
            p.size <= MAX_FILE_BYTES,
        );
        if (!photos.length)
          return fail(
            "No eligible shots found. Choose a folder with photos or enable clip stills (50 MB per file).",
          );
        const sample =
          photos.length <= 60
            ? photos
            : Array.from(
                { length: 60 },
                (_, i) => photos[Math.round((i * (photos.length - 1)) / 59)],
              );
        return Response.json({
          ...(await analyse(
            sample,
            input.notes,
            true,
            input.platform,
            input.prompt,
          )),
          folder: { id: source, name },
        });
      }
      case "ideas":
        return Response.json(
          await analyse(input.sources, input.notes, false, input.platform),
        );
      case "render": {
        const { data, mimeType } = await downloadReelDriveFile(
          input.id,
          MAX_FILE_BYTES,
        );
        const clip =
          input.still && /^video\/(mp4|quicktime|webm)$/.test(mimeType);
        if (!clip && !mimeType.startsWith("image/"))
          return fail("Choose a photo or supported clip.");
        const jpeg = await renderPhoto(
          clip ? await makeVideoThumbnail(data, "post") : data,
          input.after,
          input.edit,
          input.platform === "Instagram",
        );
        return new Response(new Uint8Array(jpeg), {
          headers: {
            "Content-Type": "image/jpeg",
            "Cache-Control": "private, no-store",
          },
        });
      }
      case "discard": {
        await bucket.remove(input.assets.map(path));
        return Response.json({ ok: true });
      }
      case "publish": {
        if (!input.account || destinations()[input.platform] !== input.account)
          return fail("Account changed. Reload the editor.");
        const urls = await Promise.all(
          input.assets.map(async (asset) => {
            const { data, error } = await bucket.createSignedUrl(
              path(asset),
              900,
            );
            if (error) throw new Error("Could not access a prepared photo.");
            return data.signedUrl;
          }),
        );
        return Response.json({
          id: await publish(input.platform, urls, input.caption),
        });
      }
    }
  } catch (e) {
    if (e instanceof z.ZodError)
      return fail("Check your selection and caption length.");
    return fail(e instanceof Error ? e.message : "Could not process photos.");
  }
}
