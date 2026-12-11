import OpenAI from "openai";
import type { z } from "zod";

const STEPS: Record<string, string> = {
  upload: "Preparing the upload",
  sign: "Opening a media file",
  costs: "Loading AI costs",
  draft: "Planning the reel",
  plates: "Checking number plates",
  animate: "Animating the photo",
  "animation-status": "Checking the photo animation",
  render: "Rendering the reel",
  "drive-list": "Opening Google Drive",
  "drive-import": "Importing from Google Drive",
  "drive-stream": "Opening the Drive video",
  "drive-save": "Saving to Google Drive",
};

const RELOAD = "Fix: reload the page and try again. If it keeps happening, send this message to the developer.";

/** Remove links and long IDs so storage URLs and tokens never reach the screen. */
function clean(text: string) {
  return text.replace(/https?:\/\/\S+/g, "[link]").replace(/\b[\da-f]{24,}\b/gi, "[id]").slice(0, 400);
}

type Body = { project?: { clips?: { name?: string }[] }; frames?: { id?: string }[] } | null;

function clipLabel(body: Body, index: number) {
  const name = body?.project?.clips?.[index]?.name;
  return `Clip ${index + 1}${name ? ` “${name}”` : ""}`;
}

function describeIssue(issue: z.core.$ZodIssue, body: Body) {
  const [root, second, index, field] = issue.path;
  if (root === "project" && second === "clips" && typeof index === "number") {
    const clip = clipLabel(body, index);
    switch (field) {
      case "length": return `${clip} has a duration outside 0.25–60 seconds. Fix: set its duration between 0.25 and 60 seconds.`;
      case "start": return `${clip} has a trim start outside the video. Fix: move Trim start back to the beginning.`;
      case "name": return `${clip} has a file name over 200 characters. Fix: rename the file shorter and add it again.`;
      case "blur": return `${clip} has too many blur boxes (60 max). Fix: remove some in the number-plate check.`;
      case undefined: return `${clip} is trimmed past the end of its video (start + duration × speed is longer than the clip). Fix: shorten its duration, move Trim start earlier, or set Speed to Normal.`;
      default: return `${clip} has an invalid ${String(field)} (${issue.message}). ${RELOAD}`;
    }
  }
  if (root === "project" && second === "clips") return `The reel has more than 24 clips. Fix: remove some clips from the timeline.`;
  if (root === "project" && second === undefined) return `Two clips on the timeline have the same ID. Fix: remove the last clip you added and add it again.`;
  if (root === "frames" && typeof second === "number") {
    const id = body?.frames?.[second]?.id;
    const clipIndex = id ? (body?.project?.clips as { id?: string }[] | undefined)?.findIndex((clip) => clip.id === id) ?? -1 : -1;
    const which = clipIndex >= 0 ? ` from ${clipLabel(body, clipIndex)}` : "";
    return `A preview frame${which} was too large to send to the AI. ${RELOAD}`;
  }
  if (root === "frames") return `Too many frames were sent to the AI. Fix: remove some clips, then try again.`;
  if (root === "command") return `The edit command must be 1–400 characters. Fix: shorten what you typed.`;
  if (root === "reel" || root === "selected" || root === "asset") return `The editor sent an out-of-date reference (${String(root)}). ${RELOAD}`;
  return `The editor sent an invalid ${issue.path.join(".") || "request"} (${issue.message}). ${RELOAD}`;
}

export function describeZodError(operation: string, error: z.ZodError, body: unknown) {
  const step = STEPS[operation] ?? "The video request";
  const details = [...new Set(error.issues.slice(0, 3).map((issue) => describeIssue(issue, body as Body)))];
  return `${step} failed. ${details.join(" ")}`;
}

export function describeError(operation: string, error: unknown) {
  const step = STEPS[operation] ?? "The video request";
  if (error instanceof OpenAI.APIConnectionTimeoutError) {
    return `${step} failed: OpenAI took too long to respond. Fix: try again, or use fewer clips.`;
  }
  if (error instanceof OpenAI.APIConnectionError) {
    return `${step} failed: the server couldn't reach OpenAI. Fix: try again in a minute.`;
  }
  if (error instanceof OpenAI.APIError) {
    if (error.status === 401) return `${step} failed: OpenAI rejected the API key. Fix: update OPENAI_API_KEY in Vercel (Settings → Environment Variables) and redeploy.`;
    if (error.status === 429) return `${step} failed: OpenAI is rate-limiting or the account is out of credit. Fix: check billing at platform.openai.com, or wait a minute and retry.`;
    if (error.status === 404) return `${step} failed: the OpenAI model isn't available to this account. Fix: set OPENAI_VIDEO_MODEL in Vercel to a model you have access to.`;
    if ((error.status ?? 0) >= 500) return `${step} failed: OpenAI is having problems (HTTP ${error.status}). Fix: try again in a few minutes.`;
    return `${step} failed: OpenAI refused the request (HTTP ${error.status}: ${clean(error.message)}). ${RELOAD}`;
  }
  if (error instanceof Error) {
    // Errors thrown by this app already explain the fix; anything else is unexpected.
    if (error.constructor === Error || /Fix:/.test(error.message)) return clean(error.message);
    if (error.name === "DriveConnectionExpiredError") {
      return `${step} failed: the Google Drive connection expired. Fix: reconnect it in Settings → Google Drive.`;
    }
    const status = (error as { status?: number; response?: { status?: number } }).response?.status ?? (error as { status?: number }).status;
    if (operation.startsWith("drive") && status) {
      if (status === 404) return `${step} failed: the file or folder no longer exists in Google Drive. Fix: refresh the Drive list and pick another file.`;
      if (status === 403) return `${step} failed: Google Drive denied access. Fix: reconnect Google Drive in Settings and allow access.`;
      return `${step} failed: Google Drive returned HTTP ${status}. Fix: try again in a minute.`;
    }
    return `${step} failed unexpectedly (${error.name}: ${clean(error.message)}). Fix: try again. If it repeats, send this message to the developer.`;
  }
  return `${step} failed unexpectedly. Fix: try again. If it repeats, send this message to the developer.`;
}
