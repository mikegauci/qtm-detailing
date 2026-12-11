"use client";

import { Clapperboard, ImageIcon } from "lucide-react";
import { useImageLoadError } from "@/hooks/use-image-load-error";
import { cn } from "@/lib/utils";

type DriveThumbnailProps = {
  fileId: string;
  name: string;
  size?: "sm" | "lg";
  kind?: "image" | "video";
  decorative?: boolean;
};

export function DriveThumbnail({
  fileId,
  name,
  size = "lg",
  kind = "image",
  decorative = false,
}: DriveThumbnailProps) {
  const { hasError, onError } = useImageLoadError();
  const PlaceholderIcon = kind === "video" ? Clapperboard : ImageIcon;

  if (hasError) {
    return (
      <div
        className={cn(
          "flex w-full items-center justify-center rounded-lg bg-white/10",
          size === "lg" ? "aspect-square" : "h-12 w-12",
        )}
      >
        <PlaceholderIcon
          className={cn(
            "text-white/40",
            size === "lg" ? "h-8 w-8" : "h-5 w-5",
          )}
        />
      </div>
    );
  }

  return (
    <img
      src={`/api/google-drive/thumbnail/${encodeURIComponent(fileId)}`}
      alt={decorative ? "" : name}
      loading="lazy"
      className={cn(
        "rounded-lg object-cover bg-white/10",
        size === "lg" ? "aspect-square w-full" : "h-12 w-12 shrink-0",
      )}
      onError={onError}
    />
  );
}
