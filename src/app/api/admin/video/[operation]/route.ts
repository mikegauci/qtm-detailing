import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requireAdmin } from "@/lib/supabase/admin";
import {
  downloadReelDriveFile, findFolderByPath, getDriveVideoAccess, getDriveRootFolderName, getReelDriveThumbnails, listReelDriveFiles,
  listReelDriveFolders, listReelDriveMedia, saveReelToDrive,
} from "@/lib/google-drive";
import { DRIVE_PICK_LIMIT, findFolderForPrompt, pickCandidates, pickDriveMedia } from "@/lib/video/drive-reel";
import {
  ANIMATION_COST_USD, assetId, BUCKET, canEnhance, clipSchema, MAX_FILE_BYTES, neonCost, neonProblem, projectSchema, exceedsReelLimit,
  REEL_BUDGET_USD, formatUsd,
} from "@/lib/video/project";
import { planProject } from "@/lib/video/planning";
import { suggestMusic } from "@/lib/video/music";
import { renderNeonSource, renderVideo, videoThumbnail, type Overlays } from "@/lib/video/render";
import { checkAnimation, requireAnimationTicket, submitAnimation, submitNeon } from "@/lib/video/animation";
import { describeError, describeZodError } from "@/lib/video/errors";

export const runtime = "nodejs";
export const maxDuration = 300;

const MAX_DRIVE_STREAM_BYTES = 600_000_000;
const driveId = z.string().regex(/^[A-Za-z0-9_-]{1,160}$/);
const assetBody = z.object({ asset: assetId });
const projectBody = z.object({ project: projectSchema });
const ok = Response.json;
/** Text drawn in the browser (captions, intro line, call to action) as transparent PNGs. */
const overlayKey = z.string().regex(/^(intro|cta|caption:[\da-f-]{36})$/i);
const pngData = z.string().max(400_000).regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/);

function decodeOverlays(input: Record<string, string>): Overlays {
  return Object.fromEntries(Object.entries(input).map(([key, value]) => {
    const png = Buffer.from(value.slice(value.indexOf(",") + 1), "base64");
    if (png.subarray(1, 4).toString() !== "PNG") throw new Error("A caption image was damaged on the way to the server. Fix: export again.");
    return [key, png];
  }));
}

export async function POST(request: Request, { params }: { params: Promise<{ operation: string }> }) {
  const { supabase, user } = await requireAdmin();
  const bucket = supabase.storage.from(BUCKET);
  const { operation } = await params;
  const path = (asset: string) => `${user.id}/${asset}`;
  async function signed(asset: string) {
    const { data, error } = await bucket.createSignedUrl(path(asset), 3600);
    if (error) throw new Error(`A media file couldn't be opened from storage (${error.message}). Fix: remove that clip from the timeline and add it again.`);
    return data.signedUrl;
  }
  async function read(asset: string) {
    const { data, error } = await bucket.download(path(asset));
    if (error) throw new Error(`A media file couldn't be downloaded from storage (${error.message}). Fix: remove that clip from the timeline and add it again.`);
    return Buffer.from(await data.arrayBuffer());
  }
  async function spend(reel?: string) {
    const month = new Date();
    month.setUTCDate(1);
    month.setUTCHours(0, 0, 0, 0);
    const [monthly, perReel] = await Promise.all([
      supabase.from("video_ai_costs").select("amount_usd").gte("created_at", month.toISOString()),
      reel ? supabase.from("video_ai_costs").select("amount_usd").eq("reel_id", reel) : Promise.resolve({ data: [], error: null }),
    ]);
    if (monthly.error || perReel.error) throw new Error("AI cost tracking couldn't be read from the database. Fix: apply the video_ai_costs Supabase migration, then reload.");
    const sum = (rows: { amount_usd: number }[] | null) => (rows ?? []).reduce((total, row) => total + Number(row.amount_usd), 0);
    return { reel: sum(perReel.data), month: sum(monthly.data) };
  }
  async function record(reel: string, operation: "plan" | "animate" | "neon", amount: number) {
    if (amount <= 0) return;
    const { error } = await supabase.from("video_ai_costs").insert({ reel_id: reel, operation, amount_usd: Math.round(amount * 10000) / 10000 });
    if (error) console.error("QTM video cost not recorded", error.message);
  }
  async function store(data: Buffer, contentType: string, asset = randomUUID()) {
    if (!data.length) throw new Error("The file is empty. Fix: check the original file plays, then add it again.");
    if (data.length > MAX_FILE_BYTES) {
      throw new Error(`The file is ${(data.length / 1e6).toFixed(0)} MB, over the 50 MB limit. Fix: add it from Phone files instead, so it's compressed first.`);
    }
    const { error } = await bucket.upload(path(asset), data, { contentType });
    if (error) throw new Error(`The file couldn't be saved to storage (${error.message}). Fix: check your connection and try again.`);
    return { asset, url: await signed(asset) };
  }

  let body: unknown = null;
  try {
    const length = Number(request.headers.get("content-length"));
    if (length > 3_000_000) {
      return Response.json({
        error: `The request was ${(length / 1e6).toFixed(1)} MB, over the 3 MB limit. Fix: remove some clips, or split the reel into two.`,
      }, { status: 413 });
    }
    body = await request.json();
    switch (operation) {
      case "upload": {
        const { data, error } = await bucket.createSignedUploadUrl(path(randomUUID()));
        if (error) throw new Error(`Storage refused the upload (${error.message}). Fix: reload the page and sign in again, then retry.`);
        return ok({ asset: data.path.split("/").at(-1), url: data.signedUrl });
      }
      case "sign": {
        const { asset } = assetBody.parse(body);
        return ok({ url: await signed(asset) });
      }
      case "drive-list": {
        const { folder, page } = z.object({ folder: driveId.optional(), page: z.string().max(4096).optional() }).parse(body);
        const root = folder ?? (await findFolderByPath(getDriveRootFolderName()))?.id ?? "root";
        return ok(await listReelDriveFiles(root, page));
      }
      case "drive-gather": {
        // A reel straight from Drive: find the folder (picked, or named in the prompt), then the AI picks the best files.
        const { folder, prompt, reel } = z.object({
          folder: driveId.optional(), prompt: z.string().trim().max(600), reel: assetId,
        }).parse(body);
        let cost = 0;
        let source = folder;
        if (!source) {
          if (!prompt) throw new Error("No Drive folder was chosen. Fix: tap Pick Drive folder, or name the folder in your prompt.");
          const root = (await findFolderByPath(getDriveRootFolderName()))?.id ?? "root";
          const found = await findFolderForPrompt(prompt, await listReelDriveFolders(root));
          cost += found.cost;
          if (!found.folder) {
            await record(reel, "plan", cost);
            throw new Error(`Couldn't tell which Drive folder you mean${found.why ? ` (${found.why.replace(/\.$/, "")})` : ""}. Fix: write the folder's name as it appears in Drive, or tap Pick Drive folder.`);
          }
          source = found.folder.id;
        }
        const listed = await listReelDriveMedia(source);
        const name = listed.name.trim();
        // Files too big to copy (photos over 50 MB, videos over the phone-compression limit) are never offered.
        const media = listed.media.filter((file) => file.size <= (file.mimeType.startsWith("video/") ? MAX_DRIVE_STREAM_BYTES : MAX_FILE_BYTES));
        const tooLarge = listed.media.length - media.length;
        if (!media.length) {
          await record(reel, "plan", cost);
          throw new Error(tooLarge
            ? `Every file in the Drive folder “${name}” is too big to copy (videos over ${MAX_DRIVE_STREAM_BYTES / 1e6} MB, photos over 50 MB). Fix: trim the videos on your phone and add them with Phone files.`
            : `The Drive folder “${name}” has no photos or videos. Fix: pick the folder that holds the job's media.`);
        }
        const candidates = pickCandidates(media);
        const picked = await pickDriveMedia(media, await getReelDriveThumbnails(candidates.map((file) => file.id)), prompt);
        cost += picked.cost;
        await record(reel, "plan", cost);
        const byId = new Map(media.map((file) => [file.id, file]));
        return ok({
          folder: { id: source, name }, total: media.length, tooLarge, limit: DRIVE_PICK_LIMIT,
          files: picked.ids.map((id) => byId.get(id)!).filter(Boolean),
          costs: await spend(reel).catch(() => null),
        });
      }
      case "drive-import": {
        const { id } = z.object({ id: driveId }).parse(body);
        const file = await downloadReelDriveFile(id, MAX_FILE_BYTES);
        const media = await store(file.data, file.mimeType);
        return ok({ ...media, name: file.name, kind: file.mimeType.startsWith("image/") ? "image" : "video" });
      }
      case "drive-stream": {
        // Videos over 50 MB are compressed in the browser, which streams them from Drive itself.
        const { id } = z.object({ id: driveId }).parse(body);
        return ok(await getDriveVideoAccess(id, MAX_DRIVE_STREAM_BYTES));
      }
      case "costs": {
        const { reel } = z.object({ reel: assetId.optional() }).parse(body);
        return ok(await spend(reel));
      }
      case "draft": {
        const { project, selected, command, frames, reel, brief, targetSeconds } = projectBody.extend({
          reel: assetId,
          brief: z.string().trim().max(600).optional(),
          targetSeconds: z.number().int().min(10).max(60).optional(),
          selected: assetId.nullable(), command: z.string().trim().min(1).max(400).optional(),
          frames: z.array(z.object({
            id: assetId,
            at: z.number().min(0).max(3600).nullable(),
            jpeg: z.string().max(150_000).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/),
          })).max(48).optional(),
        }).parse(body);
        if (!project.clips.length) throw new Error("The timeline is empty. Fix: add photos or clips before using AI.");
        const plan = await planProject(project, selected, command, frames, brief || undefined, targetSeconds);
        await record(reel, "plan", plan.cost);
        return ok({ ...plan, costs: await spend(reel).catch(() => null) });
      }
      case "animate": {
        const { asset, reel } = assetBody.extend({ reel: assetId }).parse(body);
        const { data } = await bucket.info(path(asset));
        if (!data?.contentType?.startsWith("image/")) throw new Error("Only photos can be animated, and this clip is a video. Fix: select a photo on the timeline first.");
        const before = await spend(reel);
        if (before.reel + ANIMATION_COST_USD > REEL_BUDGET_USD + 1e-9) {
          throw new Error(`This reel has used ${formatUsd(before.reel)} of its ${formatUsd(REEL_BUDGET_USD)} AI budget, and animating costs ${formatUsd(ANIMATION_COST_USD)}. Fix: keep the still photo, or start a new reel.`);
        }
        const ticket = await submitAnimation(user.id, await signed(asset));
        await record(reel, "animate", ANIMATION_COST_USD);
        return ok({ ...ticket, costs: { reel: before.reel + ANIMATION_COST_USD, month: before.month + ANIMATION_COST_USD } });
      }
      case "neon": {
        const { clip, reel, enhanceAfter } = z.object({ clip: clipSchema, reel: assetId, enhanceAfter: z.boolean() }).parse(body);
        const problem = neonProblem({ enhanceAfter }, clip);
        if (problem) throw new Error(`“${clip.name}” can't get neon streaks: ${problem}. Fix: pick an after shot and turn on Enhance after shots.`);
        const cost = neonCost(clip);
        const before = await spend(reel);
        if (before.reel + cost > REEL_BUDGET_USD + 1e-9) {
          throw new Error(`This reel has used ${formatUsd(before.reel)} of its ${formatUsd(REEL_BUDGET_USD)} AI budget, and neon streaks on this shot cost ${formatUsd(cost)}. Fix: use a shorter shot, or start a new reel.`);
        }
        const segment = await renderNeonSource(clip, await read(clip.asset));
        const source = await store(segment, "video/mp4");
        const ticket = await submitNeon(user.id, source.url);
        await record(reel, "neon", cost);
        return ok({ ...ticket, costs: { reel: before.reel + cost, month: before.month + cost } });
      }
      case "animation-status": {
        const { id, signature } = z.object({ id: assetId, signature: z.string().length(64) }).parse(body);
        requireAnimationTicket(user.id, id, signature);
        const { data: existing } = await bucket.info(path(id));
        if (existing) return ok({ asset: id, url: await signed(id) });
        const data = await checkAnimation(id);
        if (!data) return ok({ pending: true });
        const { error } = await bucket.upload(path(id), data, { contentType: "video/mp4" });
        if (error && !(await bucket.info(path(id))).data) {
          throw new Error("The animated clip was made but couldn't be saved to storage. Fix: reload the page; the editor will retry saving it.");
        }
        return ok({ asset: id, url: await signed(id) });
      }
      case "render": {
        const { project, previous, overlays } = projectBody.extend({
          previous: z.array(z.string().max(120)).max(4).default([]),
          overlays: z.record(overlayKey, pngData).default({}),
        }).parse(body);
        if (Object.keys(overlays).length > 30) throw new Error("There are too many captions. Fix: keep captions on 12 shots or fewer.");
        if (!project.clips.length) throw new Error("The timeline is empty. Fix: add photos or clips first.");
        if (exceedsReelLimit(project)) throw new Error("The reel is longer than 60 seconds. Fix: shorten some clips or remove a few (the end card adds 2 seconds).");
        if (project.clips.some((clip) => clip.generated && !canEnhance(project, clip))) {
          throw new Error("An AI-made clip is on the timeline but isn't an after shot, and before shots must stay original. Fix: remove that clip, or tap Start over to make the reel again.");
        }
        try {
          const { video, thumbnail } = await renderVideo(project, read, decodeOverlays(overlays));
          const exported = await store(video, "video/mp4");
          return ok({ ...exported, thumbnail, suggestions: suggestMusic(project, previous) });
        } catch (error) {
          console.error("QTM video render failed", error);
          throw error;
        }
      }
      case "thumbnail": {
        // A still for a saved version that was exported before versions kept one.
        const { asset, at } = z.object({ asset: assetId, at: z.number().min(0).max(120).default(2.6) }).parse(body);
        return ok({ thumbnail: await videoThumbnail(await read(asset), at) });
      }
      case "delete": {
        // Deletes exported reels (saved versions). Only rendered MP4s in this owner's folder can be removed this way.
        const { assets } = z.object({ assets: z.array(assetId).min(1).max(30) }).parse(body);
        const infos = await Promise.all(assets.map((asset) => bucket.info(path(asset)).then(({ data }) => ({ asset, type: data?.contentType }))));
        const removable = infos.filter((item) => item.type === "video/mp4" || item.type === undefined).map((item) => path(item.asset));
        if (removable.length) {
          const { error } = await bucket.remove(removable);
          if (error) throw new Error(`The version couldn't be deleted from storage (${error.message}). Fix: check your connection and try again.`);
        }
        return ok({ deleted: removable.length });
      }
      case "drive-save": {
        const { asset } = assetBody.parse(body);
        const { data } = await bucket.info(path(asset));
        if (data?.contentType !== "video/mp4") throw new Error("There's no rendered reel to save. Fix: tap Export first, then Save to Drive.");
        return ok(await saveReelToDrive(await read(asset), `QTM Reel ${asset.slice(0, 8)}.mp4`));
      }
      default:
        return Response.json({ error: "Unknown video operation." }, { status: 404 });
    }
  } catch (error) {
    if (error instanceof z.ZodError) {
      console.error(`QTM video ${operation} request rejected`, error.issues.slice(0, 5).map((issue) => `${issue.path.join(".")}: ${issue.message}`));
      return Response.json({ error: describeZodError(operation, error, body) }, { status: 400 });
    }
    console.error(`QTM video ${operation} failed`, error);
    return Response.json({ error: describeError(operation, error) }, { status: 400 });
  }
}
