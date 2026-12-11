import { createHmac, timingSafeEqual } from "node:crypto";

const endpoint = "https://queue.fal.run/fal-ai/kling-video/v2.5-turbo/pro/image-to-video";
const requests = "https://queue.fal.run/fal-ai/kling-video/requests";

function key() {
  if (!process.env.FAL_KEY) throw new Error("AI photo motion isn't set up. Fix: add FAL_KEY in Vercel (Settings → Environment Variables) and redeploy.");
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

export function requireAnimationTicket(user: string, id: string, signature: string) {
  if (!/^[\da-f]{64}$/.test(signature) ||
      !timingSafeEqual(Buffer.from(signature), Buffer.from(sign(user, id)))) {
    throw new Error("This animation was started in another session. Fix: reload the page and animate the photo again.");
  }
}

export async function checkAnimation(id: string) {
  const status = await fal(`${requests}/${id}/status`);
  if (status.status !== "COMPLETED") return null;
  if (status.error) throw new Error("fal.ai couldn't animate this photo. Fix: try a different photo, or use Gentle photo zoom.");
  const { video } = await fal(`${requests}/${id}`);
  const url = new URL(video?.url);
  if (url.protocol !== "https:" || !url.hostname.endsWith(".fal.media")) {
    if (url.protocol !== "https:" || url.hostname !== "storage.googleapis.com" ||
        !url.pathname.startsWith("/falserverless/")) throw new Error("fal.ai returned the animation from an unexpected address, so it was blocked. Fix: try again; if it repeats, send this message to the developer.");
  }
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000), redirect: "error" });
  if (!response.ok) throw new Error(`The animated clip couldn't be downloaded from fal.ai (HTTP ${response.status}). Fix: reload the page to retry.`);
  const reader = response.body?.getReader();
  if (!reader) throw new Error("fal.ai returned an empty animation. Fix: animate the photo again.");
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > 50_000_000) {
      await reader.cancel();
      throw new Error("The animated clip is over 50 MB. Fix: animate the photo again; if it repeats, use Gentle photo zoom.");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, length);
}
