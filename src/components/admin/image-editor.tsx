"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ArrowDown,
  ArrowUp,
  Copy,
  FolderOpen,
  Share2,
  Sparkles,
  X,
} from "lucide-react";
import { DriveThumbnail } from "./drive-thumbnail";
import { DriveBrowser } from "./drive-browser";
import type { Photo } from "@/lib/photos/studio";
import type { Platform } from "@/lib/photos/meta";
import type { DriveFolder } from "@/types/drive";
import { toast } from "sonner";

type Listing = {
  files: (DriveFolder & { mimeType: string })[];
  nextPageToken?: string;
};
type Suggestions = {
  folder?: DriveFolder;
  photos: Photo[];
  captions: string[];
  reviewed: number;
};
const button =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-white/15 px-3 text-sm font-medium transition enabled:hover:bg-white/10 active:scale-[.98] disabled:opacity-40";
const primary =
  button + " bg-brand-cyan-400 text-black enabled:hover:bg-brand-cyan-300";
const panel =
  "min-w-0 space-y-4 rounded-xl border border-white/10 bg-white/[.03] p-4";
const field =
  "w-full rounded-lg border border-white/15 bg-black/30 p-3 text-sm";
async function request(payload: unknown, url = "/api/admin/photos") {
  const file = payload instanceof File;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": file ? "image/jpeg" : "application/json" },
    body: file ? payload : JSON.stringify(payload),
  });
  if (res.redirected) throw new Error("Please sign in again.");
  if (!res.ok)
    throw new Error(
      (await res.json().catch(() => null))?.error ||
        "Request failed. Check your connection.",
    );
  return res;
}
async function api<T>(payload: unknown, url?: string): Promise<T> {
  return (await request(payload, url)).json();
}

function Preview({ file }: { file: File }) {
  return (
    <a
      ref={(element) => {
        if (!element) return;
        const url = URL.createObjectURL(file);
        element.href = url;
        element.querySelector("img")!.src = url;
        return () => URL.revokeObjectURL(url);
      }}
      className="block overflow-hidden rounded-lg bg-black"
      download={file.name}
      title="Download photo"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img alt={file.name} className="max-h-[55vh] w-full object-contain" />
    </a>
  );
}

export function ImageEditor({
  connected,
  ai,
  accounts,
}: {
  connected: boolean;
  ai: boolean;
  accounts: Record<Platform, string>;
}) {
  const [pickedFrom, setPickedFrom] = useState("");
  const [source, setSource] = useState<DriveFolder>();
  const [prompt, setPrompt] = useState("");
  const [clips, setClips] = useState(false);
  const [picking, setPicking] = useState(false);
  const [trail, setTrail] = useState<DriveFolder[]>([]);
  const [listing, setListing] = useState<Listing>();
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [notes, setNotes] = useState("");
  const [ideas, setIdeas] = useState<string[]>([]);
  const [caption, setCaption] = useState("");
  const [platform, setPlatform] = useState<Platform>("Facebook");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [posted, setPosted] = useState("");
  const [enhance, setEnhance] = useState(false);
  const folder = trail.at(-1);
  const account = accounts[platform];
  async function run(label: string, task: () => Promise<void>) {
    setError("");
    setBusy(label);
    try {
      await task();
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError"))
        setError(e instanceof Error ? e.message : "Please try again.");
    } finally {
      setBusy("");
    }
  }
  function browse(stack: DriveFolder[], page?: string, foldersOnly = picking) {
    void run("Opening Drive…", async () => {
      const result = await api<Listing>(
        { folder: stack.at(-1)?.id, page },
        "/api/admin/video/drive-list",
      );
      setListing(
        page && listing
          ? { ...result, files: [...listing.files, ...result.files] }
          : result,
      );
      setTrail(stack);
      setPicking(foldersOnly);
    });
  }
  function select(next: Photo[]) {
    setPhotos(next);
    setPickedFrom("");
    setIdeas([]);
  }
  function suggest(pick: boolean) {
    if (
      pick &&
      photos.length &&
      !confirm("Replace your selected photos with AI picks?")
    )
      return;
    void run(pick ? "Choosing photos…" : "Writing captions…", async () => {
      const result = await api<Suggestions>({
        action: pick ? "pick" : "ideas",
        folder: source?.id,
        prompt,
        clips,
        notes,
        platform,
        sources: photos,
      });
      if (pick) {
        setPhotos(result.photos);
        setListing(undefined);
        setPicking(false);
        setPickedFrom(result.folder?.name ?? "");
        toast.success(
          "Selected " +
            result.photos.length +
            " from " +
            result.reviewed +
            " previews in " +
            result.folder?.name +
            ".",
        );
      } else {
        setPhotos(
          photos.map((p) => ({
            ...p,
            edit:
              result.photos.find((item) => item.id === p.id)?.edit ??
              "original",
          })),
        );
      }
      setIdeas(result.captions);
    });
  }
  function move(index: number, offset: number) {
    const next = [...photos];
    next.splice(index + offset, 0, ...next.splice(index, 1));
    setPhotos(next);
  }
  function review() {
    void run("Preparing photos…", async () => {
      const prepared: File[] = [];
      for (const [index, p] of photos.entries()) {
        setBusy("Preparing " + (index + 1) + " of " + photos.length + "…");
        const res = await request({
          action: "render",
          id: p.id,
          still: p.still,
          after: p.after,
          edit: enhance ? p.edit : "original",
          platform,
        });
        prepared.push(
          new File([await res.blob()], "QTM-" + (index + 1) + ".jpg", {
            type: "image/jpeg",
          }),
        );
      }
      setFiles(prepared);
      setPosted("");
    });
  }
  function publish() {
    if (
      !confirm(
        "Publish " +
          files.length +
          " photo(s) now to " +
          platform +
          " account " +
          account +
          "?",
      )
    )
      return;
    void run("Posting to " + platform + "…", async () => {
      const assets: string[] = [];
      try {
        for (const file of files)
          assets.push((await api<{ asset: string }>(file)).asset);
        const result = await api<{ id: string }>({
          action: "publish",
          platform,
          account,
          caption,
          assets,
        });
        setPosted(result.id);
      } catch (e) {
        throw new Error(
          (e instanceof Error ? e.message : "Posting failed.") +
            " Check " +
            platform +
            " before retrying to avoid duplicate posts.",
        );
      } finally {
        if (assets.length)
          await request({ action: "discard", assets }).catch(() => {});
      }
    });
  }
  const canShare =
    files.length > 0 &&
    typeof navigator !== "undefined" &&
    navigator.canShare?.({ files });
  return (
    <div className="space-y-5 pb-8" aria-busy={!!busy}>
      <header>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
          Image Editor
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          Let AI choose up to 10 shots from a Google Drive job, or select photos
          yourself.
        </p>
      </header>
      <fieldset
        disabled={!!busy}
        className="min-w-0 space-y-4 disabled:opacity-70"
      >
        {files.length ? (
          <div className="mx-auto max-w-2xl space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold">
                {platform} preview · {files.length} photos
              </h2>
              <button
                className={button}
                onClick={() => {
                  setFiles([]);
                  setError("");
                }}
              >
                Back to edit
              </button>
            </div>
            <p className="whitespace-pre-wrap break-words text-sm">{caption}</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {files.map((file, i) => (
                <div key={file.name} className={i === 0 ? "sm:col-span-2" : ""}>
                  <Preview file={file} />
                </div>
              ))}
            </div>
            <p className="text-sm text-zinc-400">
              Check number plates, faces and crops. Tap any photo to download
              it.
            </p>
            <div className="flex flex-wrap gap-2">
              {canShare && (
                <button
                  className={button}
                  onClick={() =>
                    void run("Sharing…", () => navigator.share({ files }))
                  }
                >
                  <Share2 size={16} /> Share photos
                </button>
              )}
              {caption && (
                <button
                  className={button}
                  onClick={() =>
                    void run("Copying…", async () => {
                      await navigator.clipboard.writeText(caption);
                      toast.success("Caption copied");
                    })
                  }
                >
                  <Copy size={16} /> Copy caption
                </button>
              )}
              {account && !posted && (
                <button className={primary} onClick={publish}>
                  Publish to {platform}
                </button>
              )}
            </div>
            {posted ? (
              <p role="status" className="text-emerald-300">
                Published to {platform} · {posted}
              </p>
            ) : account ? (
              <p className="text-sm">
                Destination · {platform} {account}
              </p>
            ) : (
              <p className="text-sm text-amber-200">
                Direct publishing needs Meta setup. Download or share the photos
                and paste the caption in {platform}.
              </p>
            )}
          </div>
        ) : (
          <>
            <div className="grid items-start gap-4 xl:grid-cols-2">
              <section className={panel}>
                <h2 className="font-semibold">
                  Create a post from Google Drive
                </h2>
                {!connected ? (
                  <Link href="/admin/settings/google-drive" className={button}>
                    Connect Drive
                  </Link>
                ) : (
                  <>
                    {ai && (
                      <>
                        <label className="block space-y-2 text-sm">
                          <span>Which shots should AI choose?</span>
                          <textarea
                            className={field}
                            rows={3}
                            maxLength={600}
                            value={prompt}
                            onChange={(e) => setPrompt(e.target.value)}
                            placeholder={
                              source
                                ? "Choose 6 after shots. Start with the full car, then show the wheels and paintwork."
                                : "Use the Golf GTI folder. Choose 6 after shots, including the wheels and paintwork."
                            }
                          />
                        </label>
                        {source ? (
                          <div className="flex items-center gap-2 rounded-lg border border-sky-400/30 bg-sky-400/10 px-3 text-sm">
                            <FolderOpen size={16} />
                            <span className="min-w-0 flex-1 truncate">
                              {source.name}
                            </span>
                            <button
                              aria-label="Remove Drive folder"
                              className={button}
                              onClick={() => setSource(undefined)}
                            >
                              <X size={16} />
                            </button>
                          </div>
                        ) : (
                          <p className="text-sm text-zinc-400">
                            Name the job in your prompt or choose its folder
                            below. AI reviews up to 60 previews, including
                            subfolders.
                          </p>
                        )}
                        {!picking && (
                          <button
                            className={button + " w-full"}
                            onClick={() => browse([], undefined, true)}
                          >
                            <FolderOpen size={16} />
                            {source
                              ? "Change Drive folder"
                              : "Use a Drive folder"}
                          </button>
                        )}
                        {picking && (
                          <div className="space-y-2 rounded-lg border border-white/10 p-2">
                            <div className="flex items-center justify-between gap-2">
                              <button
                                className={button}
                                onClick={() => {
                                  if (folder) browse(trail.slice(0, -1));
                                  else {
                                    setPicking(false);
                                    setListing(undefined);
                                  }
                                }}
                              >
                                {folder ? "Back" : "Close"}
                              </button>
                              <span className="truncate text-sm">
                                {folder?.name ?? "Google Drive"}
                              </span>
                            </div>
                            {folder && (
                              <button
                                className={primary + " w-full"}
                                onClick={() => {
                                  setSource(folder);
                                  setPicking(false);
                                  setListing(undefined);
                                }}
                              >
                                Use this folder
                              </button>
                            )}
                            <ul className="max-h-64 overflow-auto">
                              {listing?.files
                                .filter((f) => f.mimeType.endsWith(".folder"))
                                .map((f) => (
                                  <li key={f.id}>
                                    <button
                                      className={
                                        button +
                                        " w-full justify-start border-transparent"
                                      }
                                      onClick={() => browse([...trail, f])}
                                    >
                                      <FolderOpen className="size-4 shrink-0" />
                                      <span className="truncate">{f.name}</span>
                                    </button>
                                  </li>
                                ))}
                            </ul>
                            {!folder &&
                              !listing?.files.some((f) =>
                                f.mimeType.endsWith(".folder"),
                              ) && (
                                <p className="text-sm">
                                  No folders on this page.
                                </p>
                              )}
                            {listing?.nextPageToken && (
                              <button
                                className={button}
                                onClick={() =>
                                  browse(trail, listing.nextPageToken)
                                }
                              >
                                Show more
                              </button>
                            )}
                          </div>
                        )}
                        <label className="flex min-h-11 items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            checked={clips}
                            onChange={(e) => setClips(e.target.checked)}
                          />
                          Include stills from short clips (up to 50 MB)
                        </label>
                        {clips && (
                          <p className="text-xs text-zinc-400">
                            AI sees the Drive thumbnail. Check the extracted
                            frame in Preview before sharing.
                          </p>
                        )}
                        <button
                          className={primary + " w-full"}
                          disabled={picking || (!source && !prompt.trim())}
                          onClick={() => suggest(true)}
                        >
                          <Sparkles size={16} /> Create AI post
                        </button>
                      </>
                    )}
                    {!picking && (
                      <button
                        className={button + " w-full"}
                        onClick={() =>
                          listing
                            ? setListing(undefined)
                            : browse([], undefined, false)
                        }
                      >
                        {listing
                          ? "Close photo browser"
                          : "Select photos manually"}
                      </button>
                    )}
                  </>
                )}
                {listing && !picking && (
                  <DriveBrowser
                    folders={listing.files.filter((f) =>
                      f.mimeType.endsWith(".folder"),
                    )}
                    images={listing.files.filter((f) =>
                      f.mimeType.startsWith("image/"),
                    )}
                    currentFolder={folder ?? { id: "root", name: "Drive" }}
                    folderStack={trail}
                    loadingDrive={false}
                    canGoBack={!!folder}
                    onGoBack={() => browse(trail.slice(0, -1))}
                    onOpenFolder={(f) => browse([...trail, f])}
                    renderImage={({ id, name }) => {
                      const index = photos.findIndex((p) => p.id === id);
                      return (
                        <button
                          key={id}
                          aria-label={name}
                          aria-pressed={index >= 0}
                          disabled={index < 0 && photos.length === 10}
                          className="relative overflow-hidden rounded-lg border-2 border-transparent transition hover:border-white/60 disabled:opacity-40 aria-pressed:border-brand-cyan-400"
                          onClick={() =>
                            select(
                              index >= 0
                                ? photos.filter((p) => p.id !== id)
                                : [
                                    ...photos,
                                    {
                                      id,
                                      name,
                                      after: false,
                                      edit: "original",
                                    },
                                  ],
                            )
                          }
                        >
                          <DriveThumbnail fileId={id} name={name} />
                          {index >= 0 && (
                            <span className="absolute left-1 top-1 rounded-full bg-brand-cyan-400 px-2 text-black">
                              {index + 1}
                            </span>
                          )}
                        </button>
                      );
                    }}
                  />
                )}
                {!picking && listing?.nextPageToken && (
                  <button
                    className={button}
                    onClick={() => browse(trail, listing.nextPageToken)}
                  >
                    Show more
                  </button>
                )}
              </section>
              <section className={panel}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-semibold">Your post</h2>
                  <div className="flex gap-1">
                    {(["Facebook", "Instagram"] as const).map((item) => (
                      <button
                        key={item}
                        className={
                          button +
                          " aria-pressed:bg-white/15 aria-pressed:text-brand-cyan-300"
                        }
                        aria-pressed={item === platform}
                        onClick={() => {
                          setPlatform(item);
                          setIdeas([]);
                        }}
                      >
                        {item}
                      </button>
                    ))}
                  </div>
                </div>
                <p className="text-sm text-zinc-400">
                  {platform === "Instagram"
                    ? "Square centre crop · 1080 × 1080"
                    : "Original proportions · up to 1080 × 1350"}
                  {!account && " · Manual sharing until Meta is configured"}
                </p>
                <label className="block space-y-2 text-sm">
                  <span>Job details for AI</span>
                  <textarea
                    className={field}
                    rows={2}
                    placeholder="Vehicle, work completed, products and booking details"
                    value={notes}
                    maxLength={800}
                    onChange={(e) => {
                      setNotes(e.target.value);
                      setIdeas([]);
                    }}
                  />
                </label>
                <h3 className="text-sm font-semibold">
                  Selected photos · {photos.length}/10
                </h3>
                {pickedFrom && (
                  <p className="break-words text-sm text-brand-cyan-300">
                    AI picks from {pickedFrom}
                  </p>
                )}
                {!photos.length && (
                  <p className="text-sm text-zinc-400">
                    The first photo will be your cover.
                  </p>
                )}
                {photos.map((p, i) => (
                  <div
                    className="flex flex-wrap items-center gap-2 border-t border-white/10 pt-2"
                    key={p.id}
                  >
                    <DriveThumbnail fileId={p.id} name={p.name} size="sm" />
                    <div className="min-w-24 flex-1 text-sm">
                      <p className="truncate">
                        {i === 0 ? "Cover" : i + 1} ·{" "}
                        {p.still && "Clip still · "}
                        {p.name}
                      </p>
                      <label className="flex min-h-9 items-center gap-2">
                        <input
                          type="checkbox"
                          checked={p.after}
                          onChange={() =>
                            setPhotos(
                              photos.map((item) =>
                                item === p ? { ...p, after: !p.after } : item,
                              ),
                            )
                          }
                        />{" "}
                        After {p.after && enhance && " · " + p.edit}
                      </label>
                    </div>
                    <div className="flex gap-1">
                      <button
                        className={button}
                        aria-label={"Move earlier " + p.name}
                        disabled={!i}
                        onClick={() => move(i, -1)}
                      >
                        <ArrowUp size={16} />
                      </button>
                      <button
                        className={button}
                        aria-label={"Move later " + p.name}
                        disabled={i === photos.length - 1}
                        onClick={() => move(i, 1)}
                      >
                        <ArrowDown size={16} />
                      </button>
                      <button
                        className={button}
                        aria-label={"Remove " + p.name}
                        onClick={() =>
                          select(photos.filter((item) => item !== p))
                        }
                      >
                        <X size={16} />
                      </button>
                    </div>
                  </div>
                ))}
                {ai ? (
                  <>
                    <button
                      disabled={!photos.length}
                      className={button + " w-full"}
                      onClick={() => suggest(false)}
                    >
                      <Sparkles size={16} /> Suggest captions &amp; edits
                    </button>
                    <label className="flex min-h-11 items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={enhance}
                        onChange={() => setEnhance(!enhance)}
                      />{" "}
                      Apply AI adjustments to after shots only
                    </label>
                    {enhance && (
                      <p className="text-xs text-zinc-400">
                        Check the After boxes above. For manual picks, run
                        Suggest captions &amp; edits first. AI may keep the
                        original lighting.
                      </p>
                    )}
                  </>
                ) : (
                  <p className="text-sm text-amber-200">
                    Add OPENAI_API_KEY to enable AI picks, edits and captions.
                  </p>
                )}
                {ideas.map((idea, i) => (
                  <button
                    key={i}
                    className="block w-full whitespace-pre-wrap rounded-lg border border-white/15 p-3 text-left text-sm hover:bg-white/5"
                    onClick={() => setCaption(idea.slice(0, 2200))}
                  >
                    <span className="mb-1 block text-xs text-brand-cyan-300">
                      Use idea {i + 1}
                    </span>
                    {idea}
                  </button>
                ))}
                <label className="block space-y-2 text-sm">
                  <span>Caption · {caption.length}/2200</span>
                  <textarea
                    rows={5}
                    className={field}
                    maxLength={2200}
                    placeholder="Write a caption or choose an idea"
                    value={caption}
                    onChange={(e) => setCaption(e.target.value)}
                  />
                </label>
                <button
                  className={primary + " w-full"}
                  disabled={!photos.length}
                  onClick={review}
                >
                  Preview {platform} post
                </button>
              </section>
            </div>
          </>
        )}
      </fieldset>
      {(busy || error) && (
        <p
          role="status"
          className={
            "sticky bottom-4 rounded-lg border border-white/15 bg-zinc-900 p-3 text-sm " +
            (error ? "text-red-300" : "text-white")
          }
        >
          {busy || error}
        </p>
      )}
    </div>
  );
}
