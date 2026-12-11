import { createHmac, timingSafeEqual } from "node:crypto";

const endpoint = "https://queue.fal.run/fal-ai/kling-video/v2.5-turbo/pro/image-to-video";
const requests = "https://queue.fal.run/fal-ai/kling-video/requests";

function key() {
  if (!process.env.FAL_KEY) throw new Error("Set FAL_KEY to enable AI photo animation.");
  return process.env.FAL_KEY;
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
  if (!response.ok) throw new Error("fal.ai couldn't process this request. Check the provider account and try again.");
  return response.json();
}

export async function submitAnimation(user: string, imageUrl: string) {
  const { request_id: id } = await fal(endpoint, {
    image_url: imageUrl,
    duration: "5",
    prompt: "Gently glide the camera into this existing car-detail photo at a realistic speed. Preserve the subject, geometry, logos, paint, interior, reflections and lighting, no new objects.",
    negative_prompt: "warping, alteration, changing car or condition, repainting, new objects, text, morphing",
  });
  if (typeof id !== "string" || !/^[\da-f-]{36}$/i.test(id)) throw new Error("fal.ai did not return a job ID.");
  return { id, signature: sign(user, id) };
}

export function requireAnimationTicket(user: string, id: string, signature: string) {
  if (!/^[\da-f]{64}$/.test(signature) ||
      !timingSafeEqual(Buffer.from(signature), Buffer.from(sign(user, id)))) {
    throw new Error("This photo animation does not belong to your session.");
  }
}

export async function checkAnimation(id: string) {
  const status = await fal(`${requests}/${id}/status`);
  if (status.status !== "COMPLETED") return null;
  if (status.error) throw new Error("fal.ai could not complete the photo animation.");
  const { video } = await fal(`${requests}/${id}`);
  const url = new URL(video?.url);
  if (url.protocol !== "https:" || !url.hostname.endsWith(".fal.media")) {
    if (url.protocol !== "https:" || url.hostname !== "storage.googleapis.com" ||
        !url.pathname.startsWith("/falserverless/")) throw new Error("fal.ai returned an unexpected video URL.");
  }
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000), redirect: "error" });
  if (!response.ok) throw new Error("Couldn't download the generated clip.");
  const reader = response.body?.getReader();
  if (!reader) throw new Error("The generated clip was empty.");
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > 50_000_000) {
      await reader.cancel();
      throw new Error("The generated clip exceeds 50 MB.");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, length);
}
