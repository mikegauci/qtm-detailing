export type Platform = "Facebook" | "Instagram";

export function destinations() {
  return {
    Facebook:
      (process.env.META_PAGE_ACCESS_TOKEN && process.env.META_PAGE_ID) || "",
    Instagram:
      (process.env.META_INSTAGRAM_ACCESS_TOKEN &&
        process.env.META_INSTAGRAM_ID) ||
      "",
  };
}

export async function publish(
  platform: Platform,
  urls: string[],
  caption: string,
) {
  const facebook = platform === "Facebook";
  const token = facebook
    ? process.env.META_PAGE_ACCESS_TOKEN
    : process.env.META_INSTAGRAM_ACCESS_TOKEN;
  const account = destinations()[platform];
  if (!token || !/^\d+$/.test(account))
    throw new Error(
      "Check the Meta token and account ID for " + platform + ".",
    );
  const base = "https://graph.facebook.com/v27.0/";
  async function graph(path: string, fields?: Record<string, string>) {
    const res = await fetch(base + path, {
      method: fields ? "POST" : "GET",
      headers: { Authorization: "Bearer " + token },
      body: fields ? new URLSearchParams(fields) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(20000),
    });
    const data = await res.json();
    if (!res.ok || !data.id)
      throw new Error(
        data.error?.error_user_msg ||
          "Meta rejected the request. Check account permissions and media format.",
      );
    return data as { id: string; status_code?: string; post_id?: string };
  }
  if (facebook) {
    if (urls.length === 1) {
      const photo = await graph(account + "/photos", {
        url: urls[0],
        message: caption,
        published: "true",
      });
      return photo.post_id || photo.id;
    }
    const fields: Record<string, string> = { message: caption };
    for (const [index, url] of urls.entries()) {
      const photo = await graph(account + "/photos", {
        url,
        published: "false",
      });
      fields["attached_media[" + index + "]"] = JSON.stringify({
        media_fbid: photo.id,
      });
    }
    return (await graph(account + "/feed", fields)).id;
  }
  async function ready(id: string) {
    for (let i = 0; i < 15; i++) {
      const { status_code } = await graph(id + "?fields=status_code");
      if (status_code === "FINISHED") return;
      if (status_code !== "IN_PROGRESS") break;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
    throw new Error("Instagram could not finish processing the photos.");
  }
  const carousel = urls.length > 1;
  const children: string[] = [];
  for (const image_url of urls) {
    children.push(
      (
        await graph(
          account + "/media",
          carousel
            ? { image_url, is_carousel_item: "true" }
            : { image_url, caption },
        )
      ).id,
    );
  }
  await Promise.all(children.map(ready));
  let creation_id = children[0];
  if (carousel) {
    creation_id = (
      await graph(account + "/media", {
        media_type: "CAROUSEL",
        children: children.join(","),
        caption,
      })
    ).id;
    await ready(creation_id);
  }
  return (await graph(account + "/media_publish", { creation_id })).id;
}
