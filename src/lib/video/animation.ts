import { createHmac, timingSafeEqual } from "node:crypto";

const endpoint = "https://queue.fal.run/fal-ai/kling-video/v2.5-turbo/pro/image-to-video";
const neonEndpoint = "https://queue.fal.run/fal-ai/kling-video/o1/video-to-video/edit";
const requests = "https://queue.fal.run/fal-ai/kling-video/requests";

function key() {
  if (!process.env.FAL_KEY) throw new Error("AI photo motion and neon streaks aren't set up. Fix: add FAL_KEY in Vercel (Settings → Environment Variables) and redeploy.");
  return process.env.FAL_KEY;
}

export function falProblem(status: number) {
  if (status === 401 || status === 403) return "fal.ai rejected the API key. Fix: update FAL_KEY in Vercel (Settings → Environment Variables) and redeploy.";
  if (status === 402) return "The fal.ai account is out of credit. Fix: add credit at fal.ai/dashboard/billing.";
  if (status === 429) return "fal.ai is rate-limiting requests. Fix: wait a minute and try again.";
  if (status >= 500) return `fal.ai is having problems (HTTP ${status}). Fix: try again in a few minutes.`;
  return `fal.ai refused the request (HTTP ${status}). Fix: try again; if it repeats, send this message to the developer.`;
}

function sign(user: string, request: string) {
  return createHmac("sha256", key()).update(`${user}:${request}`).digest("hex");
}

async function fal(url: string, body?: object) {
  const response = await fetch(url, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Key ${key()}`, "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(falProblem(response.status));
  return response.json();
}

export async function submitAnimation(user: string, imageUrl: string) {
  const { request_id: id } = await fal(endpoint, {
    image_url: imageUrl,
    duration: "5",
    prompt: "Gently glide the camera into this existing car-detail photo at a realistic speed. Preserve the subject, geometry, logos, paint, interior, reflections and lighting, no new objects.",
    negative_prompt: "warping, alteration, changing car or condition, repainting, new objects, text, morphing",
  });
  if (typeof id !== "string" || !/^[\da-f-]{36}$/i.test(id)) throw new Error("fal.ai didn't start the animation. Fix: try again in a minute.");
  return { id, signature: sign(user, id) };
}

/** Ask Kling O1 to add neon light streaks to a shot. */
export async function submitNeon(user: string, videoUrl: string) {
  const { request_id: id } = await fal(neonEndpoint, {
    video_url: videoUrl,
    keep_audio: false,
    prompt: "Add glowing purple and electric-cyan neon light streaks that sweep along this car's body lines, edges and contours, like long-exposure light painting, with a soft neon glow reflecting on the paint. " +
      "Keep everything else exactly as it is: the same car, shape, paint colour, badges, wheels, interior, condition, background, lighting and camera movement. " +
      "Do not add text, logos, people or new objects, and do not change the car.",
  });
  if (typeof id !== "string" || !/^[\da-f-]{36}$/i.test(id)) throw new Error("fal.ai didn't start the neon streaks. Fix: try again in a minute.");
  return { id, signature: sign(user, id) };
}

export function requireAnimationTicket(user: string, id: string, signature: string) {
  if (!/^[\da-f]{64}$/.test(signature) ||
      !timingSafeEqual(Buffer.from(signature), Buffer.from(sign(user, id)))) {
    throw new Error("This AI clip was started in another session. Fix: reload the page and try again.");
  }
}

export async function checkAnimation(id: string) {
  const status = await fal(`${requests}/${id}/status`);
  if (status.status !== "COMPLETED") return null;
  if (status.error) throw new Error("fal.ai couldn't make this AI clip. Fix: try a different shot.");
  const { video } = await fal(`${requests}/${id}`);
  const url = new URL(video?.url);
  if (url.protocol !== "https:" || !url.hostname.endsWith(".fal.media")) {
    if (url.protocol !== "https:" || url.hostname !== "storage.googleapis.com" ||
        !url.pathname.startsWith("/falserverless/")) throw new Error("fal.ai returned the clip from an unexpected address, so it was blocked. Fix: try again; if it repeats, send this message to the developer.");
  }
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000), redirect: "error" });
  if (!response.ok) throw new Error(`The AI clip couldn't be downloaded from fal.ai (HTTP ${response.status}). Fix: reload the page to retry.`);
  const reader = response.body?.getReader();
  if (!reader) throw new Error("fal.ai returned an empty clip. Fix: try again.");
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > 50_000_000) {
      await reader.cancel();
      throw new Error("The AI clip is over 50 MB. Fix: try again with a shorter shot.");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, length);
}
