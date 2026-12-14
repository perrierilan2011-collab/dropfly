import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
} from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  Check,
  CheckCircle2,
  FolderOpen,
  FolderUp,
  Globe2,
  HardDrive,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  Plus,
  Settings2,
  ShieldCheck,
  Sparkles,
  UploadCloud,
  X,
} from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button, buttonClasses } from "@/components/ui/Button";
import { Field, Input, PasswordInput } from "@/components/ui/Input";
import { LocalFileThumb } from "@/components/ui/LocalFileThumb";
import { ShareLinkBox } from "@/components/share/CopyField";
import { ShareStateBadge } from "@/components/share/ShareCard";
import { useToast } from "@/context/ToastContext";
import { useHost } from "@/context/HostContext";
import { createShare, isSlugAvailable } from "@/lib/api";
import { formatBytes } from "@/lib/format";
import {
  filesToLocalFiles,
  localFilesFromDataTransfer,
  localFileFromFile,
  localFileKey,
  pickDirectoryWithHandles,
  pickFilesWithHandles,
  requestPersistentStorage,
  saveBundle,
  supportsDirectoryPicker,
  supportsFileSystemAccess,
  toCreateShareFileInput,
  type LocalFile,
} from "@/lib/local-files";
import {
  generateShareSlug,
  isValidSlug,
  secureRandomSlug,
  slugValidationError,
  suggestSlugFromName,
} from "@/lib/slug";
import {
  defaultExpiryLocal,
  fromDateTimeLocal,
  prettyShareUrl,
  shareUrl,
} from "@/lib/share-links";
import { deriveShareState } from "@/lib/share-state";
import { cn } from "@/lib/utils";

const MAX_FILES = 10_000;
const INITIAL_VISIBLE_FILES = 40;

type ExpiryMode = "never" | "1d" | "7d" | "30d" | "custom";
type SlugStatus = "idle" | "checking" | "available" | "taken" | "error";

interface CreatedShare {
  shareId: string;
  slug: string;
  name: string;
  persisted: boolean;
}

function expiryFromMode(mode: ExpiryMode, customLocal: string): string | null {
  if (mode === "never") return null;
  if (mode === "custom") return fromDateTimeLocal(customLocal);
  const days = mode === "1d" ? 1 : mode === "7d" ? 7 : 30;
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

export default function CreateShare() {
  const navigate = useNavigate();
  const { pushToast } = useToast();
  const { attachLocalFiles } = useHost();

  const [files, setFiles] = useState<LocalFile[]>([]);
  const [dragging, setDragging] = useState(false);
  const [picking, setPicking] = useState<"files" | "folder" | null>(null);
  const [showAllFiles, setShowAllFiles] = useState(false);

  const [name, setName] = useState("");
  const [useCustomSlug, setUseCustomSlug] = useState(false);
  const [customSlug, setCustomSlug] = useState("");
  const [slugStatus, setSlugStatus] = useState<SlugStatus>("idle");
  const [slugMessage, setSlugMessage] = useState<string | null>(null);

  const [passwordEnabled, setPasswordEnabled] = useState(false);
  const [password, setPassword] = useState("");

  const [expiryMode, setExpiryMode] = useState<ExpiryMode>("7d");
  const [customExpiry, setCustomExpiry] = useState(() => defaultExpiryLocal(7));

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedShare | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const dirInputRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const filesRef = useRef<LocalFile[]>([]);

  useEffect(() => {
    filesRef.current = files;
  }, [files]);

  const replaceFiles = useCallback((next: LocalFile[]) => {
    filesRef.current = next;
    setFiles(next);
  }, []);

  const totalSize = useMemo(() => files.reduce((sum, file) => sum + file.size, 0), [files]);
  const hasBlobFiles = useMemo(() => files.some((file) => file.source === "blob"), [files]);
  const hasHandleFiles = useMemo(() => files.some((file) => file.source === "handle"), [files]);

  const autoSlug = useMemo(() => generateShareSlug(name || "drop"), [name]);
  const effectiveSlug = useCustomSlug ? customSlug.trim().toLowerCase() : autoSlug;
  const slugPreview = effectiveSlug || autoSlug;
  const baseHost = shareUrl("x").replace(/\/d\/x$/, "");

  /* ───────────────────────────── file adding ───────────────────────────── */

  const addFiles = useCallback(
    (incoming: LocalFile[]) => {
      if (incoming.length === 0) return;
      const current = filesRef.current;
      const seen = new Set(current.map(localFileKey));
      const unique = incoming.filter((file) => {
        const key = localFileKey(file);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      const skipped = incoming.length - unique.length;

      if (current.length + unique.length > MAX_FILES) {
        pushToast({
          tone: "error",
          title: "Too many files",
          description: `A share can list at most ${MAX_FILES.toLocaleString()} files. Remove some or split into multiple shares.`,
        });
        return;
      }

      if (unique.length === 0) {
        pushToast({
          tone: "info",
          title: "Already added",
          description: "Those files are already in this share.",
        });
        return;
      }

      if (skipped > 0) {
        pushToast({
          tone: "info",
          title: `${skipped} duplicate${skipped === 1 ? "" : "s"} skipped`,
          description: "Files with the same path, name and size are only added once.",
        });
      }

      const next = [...current, ...unique];
      filesRef.current = next;
      setFiles(next);
      void requestPersistentStorage();
    },
    [pushToast],
  );

  const errorMessage = (cause: unknown, fallback: string) =>
    cause instanceof Error ? cause.message : fallback;

  const handlePickFiles = async () => {
    if (picking) return;
    setFormError(null);
    if (!supportsFileSystemAccess()) {
      fileInputRef.current?.click();
      return;
    }
    setPicking("files");
    try {
      const picked = await pickFilesWithHandles();
      addFiles(picked);
    } catch (cause) {
      pushToast({
        tone: "error",
        title: "Could not add files",
        description: errorMessage(cause, "The file picker failed."),
      });
    } finally {
      setPicking(null);
    }
  };

  const handlePickFolder = async () => {
    if (picking) return;
    setFormError(null);
    if (!supportsDirectoryPicker()) {
      dirInputRef.current?.click();
      return;
    }
    setPicking("folder");
    try {
      const picked = await pickDirectoryWithHandles();
      addFiles(picked);
    } catch (cause) {
      pushToast({
        tone: "error",
        title: "Could not add folder",
        description: errorMessage(cause, "The folder picker failed."),
      });
    } finally {
      setPicking(null);
    }
  };

  const handleFileInput = (list: FileList | null) => {
    if (!list || list.length === 0) return;
    try {
      addFiles(filesToLocalFiles(list));
    } catch (cause) {
      pushToast({
        tone: "error",
        title: "Could not add files",
        description: errorMessage(cause, "Those files could not be read."),
      });
    }
  };

  const handleDirInput = (list: FileList | null) => {
    if (!list || list.length === 0) return;
    try {
      const mapped = Array.from(list).map((file) =>
        localFileFromFile(file, {
          relativePath: file.webkitRelativePath || null,
        }),
      );
      addFiles(mapped);
    } catch (cause) {
      pushToast({
        tone: "error",
        title: "Could not add folder",
        description: errorMessage(cause, "That folder could not be read."),
      });
    }
  };

  /* ───────────────────────────── drag & drop ───────────────────────────── */

  useEffect(() => {
    const prevent = (event: globalThis.DragEvent) => {
      if (event.dataTransfer && Array.from(event.dataTransfer.types).includes("Files")) {
        event.preventDefault();
      }
    };
    window.addEventListener("dragover", prevent);
    window.addEventListener("drop", prevent);
    return () => {
      window.removeEventListener("dragover", prevent);
      window.removeEventListener("drop", prevent);
    };
  }, []);

  const onDragEnter = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (!event.dataTransfer.types.includes("Files")) return;
    dragDepth.current += 1;
    setDragging(true);
  };

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  };

  const onDragLeave = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  };

  const onDrop = async (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    if (!event.dataTransfer) return;
    try {
      const dropped = await localFilesFromDataTransfer(event.dataTransfer);
      addFiles(dropped);
    } catch (cause) {
      pushToast({
        tone: "error",
        title: "Could not read dropped items",
        description: errorMessage(cause, "Try selecting the files with the buttons instead."),
      });
    }
  };

  const removeFile = (id: string) => {
    replaceFiles(filesRef.current.filter((file) => file.id !== id));
  };

  /* ───────────────────────────── slug availability ───────────────────────────── */

  useEffect(() => {
    if (!useCustomSlug) {
      setSlugStatus("idle");
      setSlugMessage(null);
      return;
    }
    const slug = customSlug.trim().toLowerCase();
    const validation = slugValidationError(slug);
    if (validation) {
      setSlugStatus("idle");
      setSlugMessage(slug ? validation : null);
      return;
    }

    let cancelled = false;
    setSlugStatus("checking");
    setSlugMessage(null);

    const timer = window.setTimeout(() => {
      void isSlugAvailable(slug)
        .then((available) => {
          if (cancelled) return;
          setSlugStatus(available ? "available" : "taken");
          setSlugMessage(
            available ? "This link is available." : "That link is already taken. Pick another.",
          );
        })
        .catch(() => {
          if (cancelled) return;
          setSlugStatus("error");
          setSlugMessage("Could not check availability right now — we'll verify when you create the share.");
        });
    }, 450);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [customSlug, useCustomSlug]);

  /* ───────────────────────────── submit ───────────────────────────── */

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    setFormError(null);

    const trimmedName = name.trim();
    if (!trimmedName) {
      setFormError("Give this share a name so recipients know what it is.");
      return;
    }
    if (trimmedName.length > 120) {
      setFormError("Share name must be at most 120 characters.");
      return;
    }
    if (files.length === 0) {
      setFormError("Add at least one file or folder before creating the share.");
      return;
    }
    if (files.length > MAX_FILES) {
      setFormError(`A share can contain at most ${MAX_FILES.toLocaleString()} files.`);
      return;
    }

    let slug = autoSlug;
    if (useCustomSlug) {
      slug = customSlug.trim().toLowerCase();
      const validation = slugValidationError(slug);
      if (validation) {
        setFormError(validation);
        return;
      }
      if (slugStatus === "taken") {
        setFormError("That link is already taken. Pick another.");
        return;
      }
    }

    let finalPassword: string | null = null;
    if (passwordEnabled) {
      if (password.length < 4) {
        setFormError("Password must be at least 4 characters (or turn it off).");
        return;
      }
      if (password.length > 128) {
        setFormError("Password must be at most 128 characters.");
        return;
      }
      finalPassword = password;
    }

    const expiresAt = expiryFromMode(expiryMode, customExpiry);
    if (expiryMode === "custom" && !expiresAt) {
      setFormError("Choose a valid expiry date and time.");
      return;
    }
    if (expiresAt && new Date(expiresAt).getTime() <= Date.now()) {
      setFormError("The expiry date must be in the future.");
      return;
    }

    setSubmitting(true);
    try {
      const result = await createShare({
        name: trimmedName,
        slug,
        expiresAt,
        password: finalPassword,
        files: files.map(toCreateShareFileInput),
      });

      let persisted = true;
      try {
        await saveBundle(result.id, files);
      } catch (cause) {
        persisted = false;
        console.warn("[DROPly] Local persistence failed", cause);
      }

      await attachLocalFiles(result.id, files, persisted);
      void requestPersistentStorage();

      setCreated({
        shareId: result.id,
        slug: result.slug,
        name: result.name,
        persisted,
      });
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (cause) {
      setFormError(errorMessage(cause, "Could not create the share. Please try again."));
    } finally {
      setSubmitting(false);
    }
  };

  if (created) {
    return (
      <CreatedView
        created={created}
        onAnother={() => {
          setCreated(null);
          replaceFiles([]);
          setName("");
          setCustomSlug("");
          setUseCustomSlug(false);
          setPassword("");
          setPasswordEnabled(false);
          setExpiryMode("7d");
          setCustomExpiry(defaultExpiryLocal(7));
          setFormError(null);
        }}
        onManage={() => navigate(`/app/shares/${created.shareId}`)}
      />
    );
  }

  const visibleFiles = showAllFiles ? files : files.slice(0, INITIAL_VISIBLE_FILES);
  const slugInvalid = useCustomSlug && Boolean(customSlug.trim()) && !isValidSlug(customSlug.trim().toLowerCase());

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="New share"
        title="Create a direct link"
        description="Files are read straight from this device when someone downloads. Nothing is uploaded — DROPly only saves the link and file metadata."
        actions={
          <Link to="/app/shares" className={buttonClasses({ variant: "ghost", size: "md" })}>
            <ArrowLeft className="h-4 w-4" />
            Back to shares
          </Link>
        }
      />

      <form onSubmit={(event) => void handleSubmit(event)} noValidate>
        <div className="grid items-start gap-6 xl:grid-cols-[1.35fr_1fr]">
          {/* ───────────── Left column: files & details ───────────── */}
          <div className="space-y-6">
            {formError && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-danger/25 bg-danger/[0.06] p-3.5 text-sm text-danger"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="leading-relaxed">{formError}</span>
              </div>
            )}

            <section className="rounded-2xl border border-ink-600/80 bg-ink-850/70 p-5">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-base font-semibold tracking-tight text-white">
                    1. Add files
                  </h2>
                  <p className="mt-0.5 text-xs text-muted">
                    Files and folders stay on your device. No size limit is imposed by DROPly.
                  </p>
                </div>
                {files.length > 0 && (
                  <span className="shrink-0 rounded-full border border-ink-600 bg-ink-900 px-2.5 py-1 font-mono text-[11px] text-violet-200">
                    {files.length.toLocaleString()} / {MAX_FILES.toLocaleString()}
                  </span>
                )}
              </div>

              <div
                onDragEnter={onDragEnter}
                onDragOver={onDragOver}
                onDragLeave={onDragLeave}
                onDrop={(event) => void onDrop(event)}
                className={cn(
                  "mt-4 rounded-2xl border border-dashed p-6 text-center transition-all duration-200 sm:p-8",
                  dragging
                    ? "border-violet-400 bg-violet-500/[0.09]"
                    : "border-ink-500 bg-ink-950/50 hover:border-ink-400",
                )}
              >
                <div
                  className={cn(
                    "mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border transition-colors",
                    dragging
                      ? "border-violet-400/40 bg-violet-500/20 text-violet-100"
                      : "border-ink-600 bg-ink-800 text-violet-300",
                  )}
                >
                  {dragging ? (
                    <UploadCloud className="h-5 w-5" />
                  ) : (
                    <HardDrive className="h-5 w-5" />
                  )}
                </div>
                <p className="mt-4 font-display text-[15px] font-semibold text-white">
                  {dragging ? "Drop to add them to this share" : "Drop files or folders here"}
                </p>
                <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted">
                  They are never uploaded. DROPly keeps a local reference on this device only.
                </p>
                <div className="mt-5 flex flex-col justify-center gap-2 sm:flex-row">
                  <Button
                    variant="primary"
                    size="md"
                    onClick={() => void handlePickFiles()}
                    loading={picking === "files"}
                    leftIcon={<Plus className="h-4 w-4" />}
                  >
                    Choose files
                  </Button>
                  <Button
                    variant="secondary"
                    size="md"
                    onClick={() => void handlePickFolder()}
                    loading={picking === "folder"}
                    leftIcon={<FolderUp className="h-4 w-4" />}
                  >
                    Choose folder
                  </Button>
                </div>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(event) => {
                  handleFileInput(event.target.files);
                  event.target.value = "";
                }}
              />
              <input
                ref={dirInputRef}
                type="file"
                multiple
                className="hidden"
                {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
                onChange={(event) => {
                  handleDirInput(event.target.files);
                  event.target.value = "";
                }}
              />

              {files.length > 0 && (
                <>
                  <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-muted">
                      <span className="font-medium text-white">{files.length.toLocaleString()}</span>{" "}
                      file{files.length === 1 ? "" : "s"} ·{" "}
                      <span className="font-mono text-white/90">{formatBytes(totalSize)}</span> total
                    </p>
                    <button
                      type="button"
                      onClick={() => replaceFiles([])}
                      className="rounded-lg px-2 py-1 text-[11px] font-medium text-muted transition-colors hover:bg-white/[0.05] hover:text-danger"
                    >
                      Remove all
                    </button>
                  </div>

                  <ul className="mt-3 max-h-[420px] space-y-1 overflow-y-auto pr-1">
                    {visibleFiles.map((file) => (
                      <li
                        key={file.id}
                        className="group flex items-center gap-3 rounded-xl border border-transparent px-2 py-1.5 transition-colors hover:border-ink-600 hover:bg-ink-900/60"
                      >
                        <LocalFileThumb file={file} className="h-9 w-9" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[13px] font-medium text-white" title={file.relativePath ?? file.name}>
                            {file.relativePath ? (
                              <>
                                <span className="text-muted">{file.relativePath.replace(/[^/\\]+$/, "")}</span>
                                {file.name}
                              </>
                            ) : (
                              file.name
                            )}
                          </p>
                          <p className="mt-0.5 flex items-center gap-2 text-[11px] text-muted">
                            <span className="font-mono">{formatBytes(file.size)}</span>
                            <span
                              className={cn(
                                "rounded px-1.5 py-px text-[10px]",
                                file.source === "handle"
                                  ? "bg-success/10 text-success"
                                  : "bg-ink-700/70 text-muted",
                              )}
                            >
                              {file.source === "handle" ? "Local handle" : "Browser cache"}
                            </span>
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => removeFile(file.id)}
                          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted/70 transition-colors hover:bg-danger/10 hover:text-danger"
                          aria-label={`Remove ${file.name}`}
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>

                  {files.length > INITIAL_VISIBLE_FILES && (
                    <button
                      type="button"
                      onClick={() => setShowAllFiles((value) => !value)}
                      className="mt-2 w-full rounded-xl border border-ink-600 bg-ink-900/60 py-2 text-xs font-medium text-muted transition-colors hover:border-ink-500 hover:text-white"
                    >
                      {showAllFiles
                        ? "Show fewer files"
                        : `Show all ${files.length.toLocaleString()} files`}
                    </button>
                  )}

                  {(hasBlobFiles || hasHandleFiles) && (
                    <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-ink-600/70 bg-ink-900/50 px-3 py-2.5">
                      <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-violet-300" />
                      <p className="text-[11px] leading-relaxed text-muted">
                        {hasHandleFiles && !hasBlobFiles
                          ? "These files were picked as local handles. This browser can re-open them after a restart once you allow access again."
                          : hasHandleFiles && hasBlobFiles
                            ? "Some files use local handles; others are kept in this browser's private cache (IndexedDB) so they can be hosted after a restart. Large cached files may exceed browser storage quotas."
                            : "These files are kept in this browser's private cache (IndexedDB) so the link can still be hosted after a restart. Very large selections may exceed browser storage quotas — we'll tell you if that happens."}
                      </p>
                    </div>
                  )}
                </>
              )}
            </section>

            <section className="rounded-2xl border border-ink-600/80 bg-ink-850/70 p-5">
              <h2 className="font-display text-base font-semibold tracking-tight text-white">
                2. Share details
              </h2>
              <p className="mt-0.5 text-xs text-muted">
                Recipients see this name and the file list on the download page.
              </p>

              <div className="mt-4 space-y-4">
                <Field
                  label="Share name"
                  htmlFor="share-name"
                  hint="For example: “Studio delivery” or “Summer photos”."
                >
                  <Input
                    id="share-name"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder="Untitled drop"
                    maxLength={120}
                    autoFocus
                  />
                </Field>

                <div className="rounded-xl border border-ink-600/70 bg-ink-900/40 p-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <Link2 className="h-4 w-4 text-violet-300" />
                      <div>
                        <p className="text-[13px] font-medium text-white">Custom link</p>
                        <p className="text-[11px] text-muted">
                          {useCustomSlug
                            ? "Pick something short and memorable."
                            : "By default a random suffix keeps your link unguessable."}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={useCustomSlug}
                      aria-label="Use a custom link"
                      onClick={() => {
                        setUseCustomSlug((value) => !value);
                        if (!useCustomSlug && !customSlug) {
                          setCustomSlug(suggestSlugFromName(name));
                        }
                      }}
                      className={cn(
                        "relative h-6 w-11 shrink-0 rounded-full border transition-colors duration-200",
                        useCustomSlug
                          ? "border-violet-400/50 bg-violet-500"
                          : "border-ink-500 bg-ink-700",
                      )}
                    >
                      <span
                        className={cn(
                          "absolute top-1/2 h-[18px] w-[18px] -translate-y-1/2 rounded-full bg-white shadow transition-all duration-200",
                          useCustomSlug ? "left-[22px]" : "left-0.5",
                        )}
                      />
                    </button>
                  </div>

                  {useCustomSlug ? (
                    <div className="mt-3.5 space-y-2">
                      <div className="flex items-center rounded-xl border border-ink-600 bg-ink-950/80 pl-3 focus-within:border-violet-500/70 focus-within:ring-2 focus-within:ring-violet-500/15">
                        <span className="hidden shrink-0 select-none font-mono text-xs text-muted sm:inline">
                          {baseHost}/d/
                        </span>
                        <span className="shrink-0 select-none font-mono text-xs text-muted sm:hidden">
                          /d/
                        </span>
                        <input
                          value={customSlug}
                          onChange={(event) => setCustomSlug(event.target.value.toLowerCase())}
                          placeholder="my-cool-drop"
                          maxLength={60}
                          spellCheck={false}
                          autoCapitalize="none"
                          autoCorrect="off"
                          aria-label="Custom link slug"
                          className="h-10 min-w-0 flex-1 bg-transparent px-1.5 font-mono text-xs text-white outline-none placeholder:text-muted/40"
                        />
                        {slugStatus === "checking" && (
                          <Loader2 className="mr-3 h-3.5 w-3.5 shrink-0 animate-spin text-muted" />
                        )}
                        {slugStatus === "available" && (
                          <CheckCircle2 className="mr-3 h-3.5 w-3.5 shrink-0 text-success" />
                        )}
                        {slugStatus === "taken" && (
                          <AlertCircle className="mr-3 h-3.5 w-3.5 shrink-0 text-danger" />
                        )}
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p
                          className={cn(
                            "text-[11px] leading-relaxed",
                            slugStatus === "taken" || slugInvalid
                              ? "text-danger"
                              : slugStatus === "available"
                                ? "text-success"
                                : "text-muted",
                          )}
                        >
                          {slugMessage ??
                            "Lowercase letters, numbers and dashes. 2–60 characters."}
                        </p>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => setCustomSlug(suggestSlugFromName(name))}
                            className="rounded-md border border-ink-600 bg-ink-800 px-2 py-1 text-[10px] font-medium text-muted transition-colors hover:text-white"
                          >
                            From name
                          </button>
                          <button
                            type="button"
                            onClick={() => setCustomSlug(secureRandomSlug(14))}
                            className="rounded-md border border-ink-600 bg-ink-800 px-2 py-1 text-[10px] font-medium text-muted transition-colors hover:text-white"
                          >
                            Random
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-3 space-y-1.5">
                      <div className="flex items-center gap-2 rounded-xl border border-ink-600 bg-ink-950/80 px-3 py-2.5">
                        <Globe2 className="h-3.5 w-3.5 shrink-0 text-muted" />
                        <span className="min-w-0 flex-1 truncate font-mono text-xs text-white/90">
                          {prettyShareUrl(slugPreview)}
                        </span>
                        <span className="shrink-0 rounded-md border border-success/20 bg-success/10 px-1.5 py-0.5 text-[10px] font-medium text-success">
                          Unguessable
                        </span>
                      </div>
                      <p className="text-[11px] leading-relaxed text-muted">
                        The random suffix is generated securely. You can change the link later from
                        Manage share.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </section>
          </div>

          {/* ───────────── Right column: protection, expiry, summary ───────────── */}
          <div className="space-y-6 xl:sticky xl:top-20">
            <section className="rounded-2xl border border-ink-600/80 bg-ink-850/70 p-5">
              <h2 className="flex items-center gap-2 font-display text-base font-semibold tracking-tight text-white">
                <KeyRound className="h-4 w-4 text-violet-300" />
                3. Protection
              </h2>
              <p className="mt-0.5 text-xs text-muted">
                Optional. Recipients enter it on the download page before a transfer starts.
              </p>

              <div className="mt-4 space-y-3">
                <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-ink-600/80 bg-ink-900/50 p-3">
                  <span className="flex items-center gap-2.5">
                    <Lock className="h-4 w-4 text-muted" />
                    <span>
                      <span className="block text-[13px] font-medium text-white">
                        Require a password
                      </span>
                      <span className="block text-[11px] text-muted">
                        Hashed with bcrypt, checked before every transfer.
                      </span>
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    checked={passwordEnabled}
                    onChange={(event) => setPasswordEnabled(event.target.checked)}
                    className="h-4 w-4 shrink-0 accent-violet-500"
                  />
                </label>

                {passwordEnabled && (
                  <Field label="Share password" htmlFor="share-password" hint="4 to 128 characters.">
                    <PasswordInput
                      id="share-password"
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      placeholder="Enter a password"
                      autoComplete="new-password"
                      maxLength={128}
                    />
                  </Field>
                )}
              </div>

              <div className="my-5 h-px bg-ink-600/70" />

              <h3 className="flex items-center gap-2 text-[13px] font-medium text-white">
                <CalendarClock className="h-4 w-4 text-violet-300" />
                Expiration
              </h3>
              <div className="mt-3 grid grid-cols-3 gap-1.5">
                {(
                  [
                    ["1d", "1 day"],
                    ["7d", "7 days"],
                    ["30d", "30 days"],
                    ["never", "Never"],
                    ["custom", "Custom"],
                  ] as Array<[ExpiryMode, string]>
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setExpiryMode(mode)}
                    className={cn(
                      "rounded-lg border px-2 py-2 text-[12px] font-medium transition-all",
                      expiryMode === mode
                        ? "border-violet-500/40 bg-violet-500/10 text-white"
                        : "border-ink-600 bg-ink-900/50 text-muted hover:border-ink-500 hover:text-white",
                      mode === "custom" && "col-span-1",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {expiryMode === "custom" && (
                <div className="mt-3">
                  <Field label="Expires at" htmlFor="share-expiry">
                    <Input
                      id="share-expiry"
                      type="datetime-local"
                      value={customExpiry}
                      onChange={(event) => setCustomExpiry(event.target.value)}
                    />
                  </Field>
                </div>
              )}

              <p className="mt-3 text-[11px] leading-relaxed text-muted">
                {expiryMode === "never"
                  ? "This link stays valid until you pause or delete it."
                  : "When the date passes the link stops working for everyone, even while you are online."}
              </p>
            </section>

            <section className="rounded-2xl border border-violet-500/20 bg-gradient-to-b from-violet-500/[0.07] to-ink-850 p-5">
              <h2 className="flex items-center gap-2 font-display text-base font-semibold tracking-tight text-white">
                <Sparkles className="h-4 w-4 text-violet-300" />
                Summary
              </h2>

              <dl className="mt-4 space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted">Files</dt>
                  <dd className="text-white">
                    {files.length.toLocaleString()} · {formatBytes(totalSize)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted">Link</dt>
                  <dd className="min-w-0 truncate font-mono text-violet-200">
                    /d/{slugPreview}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted">Password</dt>
                  <dd className="text-white">{passwordEnabled ? "Required" : "None"}</dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted">Expires</dt>
                  <dd className="text-white">
                    {expiryMode === "never"
                      ? "Never"
                      : expiryMode === "custom"
                        ? fromDateTimeLocal(customExpiry)
                          ? new Date(fromDateTimeLocal(customExpiry)!).toLocaleString()
                          : "Choose a date"
                        : expiryMode === "1d"
                          ? "In 1 day"
                          : expiryMode === "7d"
                            ? "In 7 days"
                            : "In 30 days"}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted">Hosted from</dt>
                  <dd className="inline-flex items-center gap-1.5 text-white">
                    <span className="h-1.5 w-1.5 rounded-full bg-success" />
                    This browser
                  </dd>
                </div>
              </dl>

              <Button
                type="submit"
                variant="primary"
                size="lg"
                loading={submitting}
                disabled={files.length === 0 || !name.trim()}
                className="mt-5 w-full"
                rightIcon={!submitting ? <ArrowRight className="h-4 w-4" /> : undefined}
              >
                {submitting ? "Creating link…" : "Create share link"}
              </Button>

              <p className="mt-3 flex items-start gap-1.5 text-[11px] leading-relaxed text-muted/80">
                <ShieldCheck className="mt-0.5 h-3 w-3 shrink-0 text-violet-300" />
                Keep this tab open while sharing. The link is saved and returns online when you
                reopen DROPly with these files.
              </p>
            </section>
          </div>
        </div>
      </form>
    </div>
  );
}

/* ───────────────────────────── created view ───────────────────────────── */

function CreatedView({
  created,
  onAnother,
  onManage,
}: {
  created: CreatedShare;
  onAnother: () => void;
  onManage: () => void;
}) {
  const { snapshot } = useHost();
  const share = snapshot.shares.find((item) => item.id === created.shareId);
  const state = share ? deriveShareState(share, snapshot) : null;
  const url = shareUrl(created.slug);

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="overflow-hidden rounded-3xl border border-violet-500/20 bg-ink-850 shadow-soft">
        <div className="relative border-b border-ink-600/70 px-6 py-8 text-center sm:px-10">
          <div className="pointer-events-none absolute inset-0 bg-grid opacity-40 [mask-image:radial-gradient(ellipse_at_center,black,transparent_75%)]" />
          <div className="relative">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-success/25 bg-success/10 text-success">
              <CheckCircle2 className="h-7 w-7" />
            </div>
            <p className="mt-4 eyebrow">Share created</p>
            <h1 className="mt-1.5 font-display text-2xl font-semibold tracking-tight text-white sm:text-3xl">
              {created.name}
            </h1>
            <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted">
              Your files are still on this device. Share this link with anyone — they can
              download while this browser is hosting.
            </p>
          </div>
        </div>

        <div className="space-y-5 p-6 sm:p-8">
          <div>
            <div className="mb-2 flex items-center justify-between gap-3">
              <p className="kv-label">Share link</p>
              {state && <ShareStateBadge state={state} />}
            </div>
            <ShareLinkBox url={url} />
            {share && (
              <p className="mt-2 text-xs leading-relaxed text-muted">
                {state?.kind === "online"
                  ? "The signaling server confirms this browser is hosting the share. Anyone with the link can download now."
                  : state?.detail ??
                    "Verifying your files with the signaling server. The link will go online in a moment."}
              </p>
            )}
          </div>

          {!created.persisted && (
            <div className="flex items-start gap-2.5 rounded-xl border border-warning/20 bg-warning/[0.05] p-3.5 text-xs leading-relaxed text-warning/90">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Your browser could not save these files locally (usually a storage quota limit).
                The share works while this tab stays open, but it will be offline after a
                restart until you re-link the files.
              </span>
            </div>
          )}

          <div className="grid gap-2 sm:grid-cols-3">
            <button
              type="button"
              onClick={onManage}
              className={buttonClasses({ variant: "primary", size: "md" })}
            >
              <Settings2 className="h-4 w-4" />
              Manage share
            </button>
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              className={buttonClasses({ variant: "secondary", size: "md" })}
            >
              <FolderOpen className="h-4 w-4" />
              Preview page
            </a>
            <button
              type="button"
              onClick={onAnother}
              className={buttonClasses({ variant: "secondary", size: "md" })}
            >
              <Plus className="h-4 w-4" />
              New share
            </button>
          </div>

          <div className="rounded-xl border border-ink-600/70 bg-ink-900/50 p-4">
            <p className="flex items-center gap-2 text-xs font-medium text-white">
              <Check className="h-3.5 w-3.5 text-success" /> What happens next
            </p>
            <ul className="mt-2 space-y-1.5 text-[11px] leading-relaxed text-muted">
              <li>• Keep this tab open (in the background is fine) while people download.</li>
              <li>• If you close it, the page switches to “Host offline” — the link is not lost.</li>
              <li>• Reopen DROPly on this device and the link goes back online automatically.</li>
              <li>• Watch live downloads and state in Dashboard → My shares.</li>
            </ul>
          </div>
        </div>
      </div>

      <div className="flex justify-center">
        <Link to="/app" className={buttonClasses({ variant: "ghost", size: "sm" })}>
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to overview
        </Link>
      </div>
    </div>
  );
}

