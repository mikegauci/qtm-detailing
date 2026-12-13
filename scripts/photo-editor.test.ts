import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { renderPhoto, adjustment } from "../src/lib/photos/studio";
import { publish } from "../src/lib/photos/meta";

test("before shots ignore every adjustment and Instagram exports are square", async () => {
  const input = await readFile("public/video-editor/nsx-front.jpg");
  const original = await renderPhoto(input, false, "original", false);
  for (const edit of adjustment.options.slice(1)) {
    assert.ok(original.equals(await renderPhoto(input, false, edit, false)));
    assert.ok(!original.equals(await renderPhoto(input, true, edit, false)));
  }
  const square = await sharp(
    await renderPhoto(input, true, "add contrast", true),
  ).metadata();
  assert.equal(square.width, 1080);
  assert.equal(square.height, 1080);
  assert.equal(square.format, "jpeg");
});

test("Meta posts the selected files in order and waits for Instagram", async (t) => {
  const previous = process.env;
  process.env = {
    ...previous,
    META_PAGE_ID: "123",
    META_PAGE_ACCESS_TOKEN: "fake",
    META_INSTAGRAM_ID: "456",
    META_INSTAGRAM_ACCESS_TOKEN: "fake",
  };
  t.after(() => {
    process.env = previous;
  });
  const calls: { path: string; data: URLSearchParams }[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (url: string, options: RequestInit) => {
      calls.push({
        path: new URL(url).pathname,
        data: options.body as URLSearchParams,
      });
      return Response.json({
        id: String(calls.length),
        status_code: "FINISHED",
      });
    },
  );
  const urls = ["https://example.org/a.jpg", "https://example.org/b.jpg"];
  await publish("Facebook", urls, "Test");
  assert.equal(calls[0].data.get("published"), "false");
  assert.equal(calls[2].data.get("attached_media[1]"), '{"media_fbid":"2"}');
  assert.ok(calls[2].path.endsWith("/123/feed"));
  calls.length = 0;
  await publish("Instagram", urls, "Test");
  assert.equal(calls[0].data.get("image_url"), urls[0]);
  assert.equal(calls[4].data.get("children"), "1,2");
  assert.equal(calls[4].data.get("caption"), "Test");
  assert.equal(calls[6].data.get("creation_id"), "5");
  assert.ok(calls[6].path.endsWith("/456/media_publish"));
  calls.length = 0;
  await publish("Instagram", urls.slice(0, 1), "Single");
  assert.equal(calls[0].data.get("caption"), "Single");
  assert.equal(calls[2].data.get("creation_id"), "1");
  calls.length = 0;
  await publish("Facebook", urls.slice(0, 1), "Single");
  assert.equal(calls[0].data.get("published"), "true");
  assert.equal(calls[0].data.get("message"), "Single");
});
