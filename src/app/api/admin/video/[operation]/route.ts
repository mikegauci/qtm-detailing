import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requireAdmin } from "@/lib/supabase/admin";
import { downloadReelDriveFile, findFolderByPath, getDriveRootFolderName, listReelDriveFiles, saveReelToDrive } from "@/lib/google-drive";
import { ANIMATION_COST_USD, assetId, BUCKET, canEnhance, MAX_FILE_BYTES, projectSchema, exceedsReelLimit, REEL_BUDGET_USD, formatUsd } from "@/lib/video/project";
import { planProject } from "@/lib/video/planning";
import { suggestMusic } from "@/lib/video/music";
import { renderVideo } from "@/lib/video/render";
import { checkAnimation, requireAnimationTicket, submitAnimation } from "@/lib/video/animation";
import { detectPlates } from "@/lib/video/plates";

export const runtime = "nodejs";
export const maxDuration = 300;

const driveId = z.string().regex(/^[A-Za-z0-9_-]{1,160}$/);
const assetBody = z.object({ asset: assetId });
const projectBody = z.object({ project: projectSchema });
const ok = Response.json;

export async function POST(request: Request, { params }: { params: Promise<{ operation: string }> }) {
  const { supabase, user } = await requireAdmin();
  const bucket = supabase.storage.from(BUCKET);
  const { operation } = await params;
  const path = (asset: string) => `${user.id}/${asset}`;
  async function signed(asset: string) {
    const { data, error } = await bucket.createSignedUrl(path(asset), 3600);
    if (error) throw new Error("Couldn't open this media file. Check the video storage setup.");
    return data.signedUrl;
  }
  async function read(asset: string) {
    const { data, error } = await bucket.download(path(asset));
    if (error) throw new Error("Couldn't read an imported media file.");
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
    if (monthly.error || perReel.error) throw new Error("Cost tracking isn't set up. Apply the video_ai_costs migration.");
    const sum = (rows: { amount_usd: number }[] | null) => (rows ?? []).reduce((total, row) => total + Number(row.amount_usd), 0);
    return { reel: sum(perReel.data), month: sum(monthly.data) };
  }
  async function record(reel: string, operation: "plan" | "animate" | "plates", amount: number) {
    if (amount <= 0) return;
    const { error } = await supabase.from("video_ai_costs").insert({ reel_id: reel, operation, amount_usd: Math.round(amount * 10000) / 10000 });
    if (error) console.error("QTM video cost not recorded", error.message);
  }
  async function store(data: Buffer, contentType: string, asset = randomUUID()) {
    if (!data.length || data.length > MAX_FILE_BYTES) throw new Error("Video files must be under 50 MB.");
    const { error } = await bucket.upload(path(asset), data, { contentType });
    if (error) throw new Error("Couldn't store the media file. Check the video storage setup.");
    return { asset, url: await signed(asset) };
  }

  try {
    if (Number(request.headers.get("content-length")) > 3_000_000) {
      return Response.json({ error: "The video request exceeds the supported size." }, { status: 413 });
    }
    const body: unknown = await request.json();
    switch (operation) {
      case "upload": {
        const { data, error } = await bucket.createSignedUploadUrl(path(randomUUID()));
        if (error) throw new Error("Couldn't prepare the upload. Check the video storage setup.");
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
      case "drive-import": {
        const { id } = z.object({ id: driveId }).parse(body);
        const file = await downloadReelDriveFile(id, MAX_FILE_BYTES);
        const media = await store(file.data, file.mimeType);
        return ok({ ...media, name: file.name, kind: file.mimeType.startsWith("image/") ? "image" : "video" });
      }
      case "costs": {
        const { reel } = z.object({ reel: assetId.optional() }).parse(body);
        return ok(await spend(reel));
      }
      case "draft": {
        const { project, selected, command, frames, reel } = projectBody.extend({
          reel: assetId,
          selected: assetId.nullable(), command: z.string().trim().min(1).max(400).optional(),
          frames: z.array(z.object({
            id: assetId,
            at: z.number().min(0).max(3600).nullable(),
            jpeg: z.string().max(150_000).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/),
          })).max(48).optional(),
        }).parse(body);
        if (!project.clips.length) throw new Error("Add at least one clip or photo.");
        const plan = await planProject(project, selected, command, frames);
        await record(reel, "plan", plan.cost);
        return ok({ ...plan, costs: await spend(reel).catch(() => null) });
      }
      case "plates": {
        const { reel, frames } = z.object({
          reel: assetId,
          frames: z.array(z.object({
            t: z.number().min(0).max(3600).nullable(),
            width: z.number().int().min(16).max(2048),
            height: z.number().int().min(16).max(2048),
            jpeg: z.string().max(600_000).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/),
          })).min(1).max(8),
        }).parse(body);
        const before = await spend(reel);
        if (before.reel >= REEL_BUDGET_USD) {
          throw new Error(`This reel has used its ${formatUsd(REEL_BUDGET_USD)} AI budget, so plates weren't checked automatically.`);
        }
        const result = await detectPlates(frames);
        await record(reel, "plates", result.cost);
        return ok({ boxes: result.boxes, detector: result.detector, costs: { reel: before.reel + result.cost, month: before.month + result.cost } });
      }
      case "animate": {
        const { asset, reel } = assetBody.extend({ reel: assetId }).parse(body);
        const { data } = await bucket.info(path(asset));
        if (!data?.contentType?.startsWith("image/")) throw new Error("Choose a still photo to animate.");
        const before = await spend(reel);
        if (before.reel + ANIMATION_COST_USD > REEL_BUDGET_USD + 1e-9) {
          throw new Error(`This reel has used ${formatUsd(before.reel)} of its ${formatUsd(REEL_BUDGET_USD)} AI budget.`);
        }
        const ticket = await submitAnimation(user.id, await signed(asset));
        await record(reel, "animate", ANIMATION_COST_USD);
        return ok({ ...ticket, costs: { reel: before.reel + ANIMATION_COST_USD, month: before.month + ANIMATION_COST_USD } });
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
          throw new Error("Couldn't store the generated clip. Reopen this draft to retry.");
        }
        return ok({ asset: id, url: await signed(id) });
      }
      case "render": {
        const { project, previous } = projectBody.extend({
          previous: z.array(z.string().max(120)).max(4).default([]),
        }).parse(body);
        if (!project.clips.length || exceedsReelLimit(project)) throw new Error("Choose a timeline between 0 and 60 seconds.");
        if (project.clips.some((clip) => clip.generated && !canEnhance(project, clip))) {
          throw new Error("AI motion clips need Enhance after shots on and an After tag. Remove them or change the setting.");
        }
        try {
          const output = await renderVideo(project, read);
          const exported = await store(output, "video/mp4");
          return ok({ ...exported, suggestions: suggestMusic(project, previous) });
        } catch (error) {
          console.error("QTM video render failed", error);
          throw new Error("Couldn't render this reel. Check the media formats and FFmpeg setup.");
        }
      }
      case "drive-save": {
        const { asset } = assetBody.parse(body);
        const { data } = await bucket.info(path(asset));
        if (data?.contentType !== "video/mp4") throw new Error("Export an MP4 before saving to Drive.");
        return ok(await saveReelToDrive(await read(asset), `QTM Reel ${asset.slice(0, 8)}.mp4`));
      }
      default:
        return Response.json({ error: "Unknown video operation." }, { status: 404 });
    }
  } catch (error) {
    if (error instanceof z.ZodError) {
      console.error(`QTM video ${operation} request rejected`, error.issues.slice(0, 5).map((issue) => `${issue.path.join(".")}: ${issue.message}`));
      return Response.json({ error: "Check the video settings and try again." }, { status: 400 });
    }
    const text = error instanceof Error ? error.message : "";
    const expected = text && !/http|\b[\da-f]{24,}\b/i.test(text) && text.length <= 165;
    return Response.json({ error: expected ? text : "The video operation failed. Try again." }, { status: 400 });
  }
}
