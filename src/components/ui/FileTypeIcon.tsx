import {
  File,
  FileArchive,
  FileAudio,
  FileCode2,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Presentation,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

export interface FileVisual {
  Icon: LucideIcon;
  tone: string;
  kind: "image" | "video" | "audio" | "archive" | "code" | "sheet" | "slides" | "doc" | "file";
}

const CODE_EXT = new Set([
  "js", "jsx", "ts", "tsx", "json", "html", "css", "scss", "py", "rb", "go", "rs", "java", "c", "cpp", "h", "cs", "php", "sh", "yml", "yaml", "xml", "sql", "toml", "md",
]);
const ARCHIVE_EXT = new Set(["zip", "rar", "7z", "tar", "gz", "bz2", "xz", "iso", "dmg"]);
const SHEET_EXT = new Set(["xls", "xlsx", "csv", "ods", "numbers"]);
const SLIDES_EXT = new Set(["ppt", "pptx", "key", "odp"]);
const DOC_EXT = new Set(["pdf", "doc", "docx", "txt", "rtf", "odt", "pages", "epub"]);
const IMAGE_EXT = new Set(["jpg", "jpeg", "png", "gif", "webp", "svg", "bmp", "avif", "heic", "heif", "ico", "tiff"]);
const VIDEO_EXT = new Set(["mp4", "mov", "mkv", "webm", "avi", "m4v", "mpg", "mpeg", "flv", "wmv"]);
const AUDIO_EXT = new Set(["mp3", "wav", "flac", "aac", "ogg", "m4a", "opus", "wma"]);

export function extensionOf(name: string): string {
  const base = name.split("/").pop() ?? name;
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot + 1).toLowerCase();
}

export function fileVisual(name: string, mime?: string | null): FileVisual {
  const ext = extensionOf(name);
  const type = (mime ?? "").toLowerCase();

  if (type.startsWith("image/") || IMAGE_EXT.has(ext)) {
    return { Icon: FileImage, tone: "text-sky-300 bg-sky-400/10 border-sky-400/20", kind: "image" };
  }
  if (type.startsWith("video/") || VIDEO_EXT.has(ext)) {
    return { Icon: FileVideo, tone: "text-fuchsia-300 bg-fuchsia-400/10 border-fuchsia-400/20", kind: "video" };
  }
  if (type.startsWith("audio/") || AUDIO_EXT.has(ext)) {
    return { Icon: FileAudio, tone: "text-amber-300 bg-amber-400/10 border-amber-400/20", kind: "audio" };
  }
  if (ARCHIVE_EXT.has(ext) || type.includes("zip") || type.includes("compressed")) {
    return { Icon: FileArchive, tone: "text-orange-300 bg-orange-400/10 border-orange-400/20", kind: "archive" };
  }
  if (CODE_EXT.has(ext) || type.includes("javascript") || type.includes("json")) {
    return { Icon: FileCode2, tone: "text-emerald-300 bg-emerald-400/10 border-emerald-400/20", kind: "code" };
  }
  if (SHEET_EXT.has(ext)) {
    return { Icon: FileSpreadsheet, tone: "text-green-300 bg-green-400/10 border-green-400/20", kind: "sheet" };
  }
  if (SLIDES_EXT.has(ext)) {
    return { Icon: Presentation, tone: "text-orange-300 bg-orange-400/10 border-orange-400/20", kind: "slides" };
  }
  if (DOC_EXT.has(ext) || type.startsWith("text/") || type.includes("pdf")) {
    return { Icon: FileText, tone: "text-violet-300 bg-violet-400/10 border-violet-400/20", kind: "doc" };
  }
  return { Icon: File, tone: "text-muted bg-ink-700/60 border-ink-600", kind: "file" };
}

export function FileTypeIcon({
  name,
  mime,
  className,
  iconClassName,
}: {
  name: string;
  mime?: string | null;
  className?: string;
  iconClassName?: string;
}) {
  const visual = fileVisual(name, mime);
  return (
    <span
      className={cn(
        "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border",
        visual.tone,
        className,
      )}
      aria-hidden="true"
    >
      <visual.Icon className={cn("h-[18px] w-[18px]", iconClassName)} strokeWidth={1.8} />
    </span>
  );
}
