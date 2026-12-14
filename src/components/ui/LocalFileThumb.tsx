import { useEffect, useState } from "react";
import { FileTypeIcon, fileVisual, extensionOf } from "./FileTypeIcon";
import { getLocalFileBlob, type LocalFile } from "@/lib/local-files";
import { cn } from "@/lib/utils";

const PREVIEW_MAX_BYTES = 24 * 1024 * 1024;
const IMAGE_EXT = new Set(["jpg", "jpeg", "png", "gif", "webp", "avif", "bmp", "svg"]);

/**
 * Shows a real thumbnail for image files selected by the sender (read locally,
 * never uploaded). Falls back to a type icon while loading or for non-images.
 */
export function LocalFileThumb({ file, className }: { file: LocalFile; className?: string }) {
  const visual = fileVisual(file.name, file.type);
  const isImage = visual.kind === "image" && IMAGE_EXT.has(extensionOf(file.name));
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!isImage || file.size > PREVIEW_MAX_BYTES) {
      setUrl(null);
      return;
    }

    let cancelled = false;
    let objectUrl: string | null = null;

    const load = async () => {
      try {
        const blob = file.blob ?? (await getLocalFileBlob(file));
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      } catch {
        if (!cancelled) setUrl(null);
      }
    };
    void load();

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [file, isImage]);

  if (url) {
    return (
      <span
        className={cn(
          "relative inline-flex h-10 w-10 shrink-0 overflow-hidden rounded-xl border border-ink-600 bg-ink-800",
          className,
        )}
      >
        <img src={url} alt="" className="h-full w-full object-cover" />
      </span>
    );
  }

  return <FileTypeIcon name={file.name} mime={file.type} className={className} />;
}
