import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  CalendarDays,
  Check,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  HardDrive,
  Pencil,
  Plus,
  Radio,
  Settings,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { PageHeader, SectionTitle } from "@/components/layout/PageHeader";
import { Avatar } from "@/components/ui/Avatar";
import { Badge } from "@/components/ui/Badge";
import { Button, buttonClasses } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Input";
import { DiscordIcon } from "@/components/ui/icons";
import { EmptyState } from "@/components/ui/EmptyState";
import { useAuth } from "@/context/AuthContext";
import { useHost } from "@/context/HostContext";
import { useToast } from "@/context/ToastContext";
import { updateProfile } from "@/lib/api";
import { formatBytes, formatDate, formatNumber, totalFileSize } from "@/lib/format";
import { deriveShareState } from "@/lib/share-state";

function errorMessage(cause: unknown, fallback: string): string {
  return cause instanceof Error ? cause.message : fallback;
}

export default function Profile() {
  const { profile, profileLoading, profileError, user, setProfile } = useAuth();
  const { snapshot } = useHost();
  const { pushToast } = useToast();

  const [name, setName] = useState(profile?.display_name ?? profile?.username ?? "");
  const [showOnShare, setShowOnShare] = useState(profile?.show_display_name ?? true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const initializedFor = useRef<string | null>(null);

  // Profile data loads asynchronously after this page mounts. Seed the form the
  // first time a profile is available (but don't clobber unsaved edits later).
  useEffect(() => {
    if (!profile || initializedFor.current === profile.id) return;
    initializedFor.current = profile.id;
    setName(profile.display_name ?? profile.username ?? "");
    setShowOnShare(profile.show_display_name);
  }, [profile]);

  const displayName = profile?.display_name || profile?.username || "DROPly user";

  const stats = useMemo(() => {
    const totalBytes = snapshot.shares.reduce(
      (sum, share) => sum + totalFileSize(share.share_files),
      0,
    );
    const online = snapshot.shares.filter(
      (share) => deriveShareState(share, snapshot).kind === "online",
    ).length;
    const downloads = snapshot.shares.reduce(
      (sum, share) => sum + Number(share.download_count || 0),
      0,
    );
    return { totalBytes, online, downloads, shares: snapshot.shares.length };
  }, [snapshot]);

  const dirty =
    name.trim() !== (profile?.display_name ?? profile?.username ?? "") ||
    showOnShare !== (profile?.show_display_name ?? true);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!user || saving) return;
    setFormError(null);
    const trimmed = name.trim();
    if (trimmed.length < 1 || trimmed.length > 80) {
      setFormError("Display name must be between 1 and 80 characters.");
      return;
    }
    setSaving(true);
    try {
      const updated = await updateProfile(user.id, {
        display_name: trimmed,
        show_display_name: showOnShare,
      });
      setProfile(updated);
      pushToast({
        tone: "success",
        title: "Profile updated",
        description: "Your public share pages now use this display preference.",
      });
    } catch (cause) {
      setFormError(errorMessage(cause, "Could not update your profile."));
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    setName(profile?.display_name ?? profile?.username ?? "");
    setShowOnShare(profile?.show_display_name ?? true);
    setFormError(null);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Profile"
        title="Your account"
        description="Your Discord identity powers your dashboard and how senders are shown on public links."
        actions={
          <Link to="/app/settings" className={buttonClasses({ variant: "secondary", size: "md" })}>
            <Settings className="h-4 w-4" />
            Settings
          </Link>
        }
      />

      {profileError && (
        <div className="rounded-xl border border-danger/25 bg-danger/[0.06] p-3.5 text-sm text-danger">
          {profileError}
        </div>
      )}

      <div className="grid items-start gap-6 xl:grid-cols-[1.25fr_1fr]">
        <div className="space-y-6">
          {/* Identity card */}
          <section className="overflow-hidden rounded-2xl border border-ink-600/80 bg-ink-850/70">
            <div className="relative border-b border-ink-600/60 px-5 py-6 sm:px-6">
              <div className="pointer-events-none absolute inset-0 bg-grid opacity-30 [mask-image:linear-gradient(to_bottom,black,transparent)]" />
              <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center">
                <Avatar
                  src={profile?.avatar_url}
                  name={displayName}
                  className="h-16 w-16 text-lg"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="font-display text-xl font-semibold tracking-tight text-white">
                      {displayName}
                    </h1>
                    <Badge variant="violet">
                      <DiscordIcon className="h-3 w-3" />
                      Discord
                    </Badge>
                  </div>
                  <p className="mt-1 truncate text-sm text-muted">
                    {profile?.username ? `@${profile.username}` : user?.email ?? "Connected account"}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted/80">
                    <span className="inline-flex items-center gap-1.5">
                      <CalendarDays className="h-3 w-3" />
                      Joined {profile ? formatDate(profile.created_at) : "—"}
                    </span>
                    {user?.email && (
                      <span className="inline-flex items-center gap-1.5">
                        <ShieldCheck className="h-3 w-3" />
                        {user.email}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="p-5 sm:p-6">
              {profileLoading || !profile ? (
                <div className="space-y-3">
                  <div className="h-10 animate-pulse rounded-xl bg-ink-800/70" />
                  <div className="h-10 animate-pulse rounded-xl bg-ink-800/70" />
                  <div className="h-16 animate-pulse rounded-xl bg-ink-800/70" />
                </div>
              ) : (
                <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
                  {formError && (
                    <p className="rounded-xl border border-danger/25 bg-danger/[0.06] p-3 text-xs text-danger" role="alert">
                      {formError}
                    </p>
                  )}

                  <Field
                    label="Display name"
                    htmlFor="display-name"
                    hint="Shown on your dashboard. On public pages only when enabled below."
                  >
                    <Input
                      id="display-name"
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      maxLength={80}
                      placeholder="Your name"
                    />
                  </Field>

                  <div className="rounded-xl border border-ink-600/80 bg-ink-900/50 p-3.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-2.5">
                        {showOnShare ? (
                          <Eye className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" />
                        ) : (
                          <EyeOff className="mt-0.5 h-4 w-4 shrink-0 text-muted" />
                        )}
                        <div>
                          <p className="text-[13px] font-medium text-white">
                            Show my name on public share pages
                          </p>
                          <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
                            {showOnShare
                              ? "Recipients see your display name and Discord avatar next to “Shared by”."
                              : "Recipients see “Private sender” instead. Your avatar is hidden too."}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={showOnShare}
                        aria-label="Show my name on public share pages"
                        onClick={() => setShowOnShare((value) => !value)}
                        className={`relative h-6 w-11 shrink-0 rounded-full border transition-colors duration-200 ${
                          showOnShare
                            ? "border-violet-400/50 bg-violet-500"
                            : "border-ink-500 bg-ink-700"
                        }`}
                      >
                        <span
                          className={`absolute top-1/2 h-[18px] w-[18px] -translate-y-1/2 rounded-full bg-white shadow transition-all duration-200 ${
                            showOnShare ? "left-[22px]" : "left-0.5"
                          }`}
                        />
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="submit"
                      variant="primary"
                      size="md"
                      loading={saving}
                      disabled={!dirty}
                      leftIcon={<Check className="h-4 w-4" />}
                    >
                      Save profile
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="md"
                      disabled={!dirty || saving}
                      onClick={handleReset}
                    >
                      Reset
                    </Button>
                  </div>

                  <p className="text-[11px] leading-relaxed text-muted/70">
                    Your Discord username and avatar are synced automatically at sign-in. DROPly does
                    not have access to your Discord password, servers or DMs.
                  </p>
                </form>
              )}
            </div>
          </section>

          {/* Public preview */}
          <section className="rounded-2xl border border-ink-600/80 bg-ink-850/70 p-5 sm:p-6">
            <SectionTitle
              title="Public page preview"
              description="How the sender block looks to recipients."
            />
            <div className="mt-4 flex items-center gap-3 rounded-xl border border-ink-600/70 bg-ink-900/60 p-4">
              {showOnShare && profile?.avatar_url ? (
                <Avatar src={profile.avatar_url} name={displayName} className="h-11 w-11" />
              ) : (
                <span className="flex h-11 w-11 items-center justify-center rounded-full border border-ink-600 bg-ink-800 text-muted">
                  <UserRound className="h-5 w-5" />
                </span>
              )}
              <div>
                <p className="text-[11px] uppercase tracking-[0.14em] text-muted/70">Shared by</p>
                <p className="mt-0.5 text-sm font-medium text-white">
                  {showOnShare ? name.trim() || displayName : "Private sender"}
                </p>
              </div>
              <Badge variant="neutral" className="ml-auto">
                Preview
              </Badge>
            </div>
          </section>
        </div>

        <div className="space-y-6">
          {/* Stats */}
          <section className="rounded-2xl border border-ink-600/80 bg-ink-850/70 p-5 sm:p-6">
            <SectionTitle title="Your sharing at a glance" description="Live from your dashboard." />
            <div className="mt-4 grid grid-cols-2 gap-2.5">
              {[
                {
                  label: "Shares",
                  value: formatNumber(stats.shares),
                  icon: FolderOpen,
                },
                {
                  label: "Online now",
                  value: String(stats.online),
                  icon: Radio,
                },
                {
                  label: "Downloads",
                  value: formatNumber(stats.downloads),
                  icon: Download,
                },
                {
                  label: "Shared size",
                  value: stats.totalBytes > 0 ? formatBytes(stats.totalBytes) : "0 B",
                  icon: HardDrive,
                },
              ].map((stat) => (
                <div key={stat.label} className="rounded-xl border border-ink-600/70 bg-ink-900/50 p-3">
                  <stat.icon className="h-3.5 w-3.5 text-violet-300" />
                  <p className="mt-2 font-display text-lg font-semibold text-white">{stat.value}</p>
                  <p className="text-[10px] text-muted">{stat.label}</p>
                </div>
              ))}
            </div>

            <div className="mt-4 grid gap-2">
              <Link
                to="/app/shares/new"
                className={buttonClasses({ variant: "primary", size: "md", className: "w-full" })}
              >
                <Plus className="h-4 w-4" />
                New share
              </Link>
              <Link
                to="/app/shares"
                className={buttonClasses({ variant: "secondary", size: "md", className: "w-full" })}
              >
                <FolderOpen className="h-4 w-4" />
                Manage shares
                <ArrowRight className="ml-auto h-4 w-4" />
              </Link>
            </div>
          </section>

          {/* Privacy */}
          <section className="rounded-2xl border border-ink-600/80 bg-ink-850/70 p-5 sm:p-6">
            <SectionTitle title="What DROPly stores" description="Account data, never file bytes." />
            <ul className="mt-4 space-y-2.5 text-[11px] leading-relaxed text-muted">
              {[
                "Discord identity: username, display name, avatar URL and Discord ID.",
                "Share metadata: name, custom slug, file names, sizes and relative paths.",
                "Optional bcrypt password hashes and expiry dates.",
                "Download counts and timestamps.",
              ].map((item) => (
                <li key={item} className="flex gap-2">
                  <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-violet-400/70" />
                  {item}
                </li>
              ))}
            </ul>
            <div className="mt-4 flex items-start gap-2 rounded-xl border border-success/15 bg-success/[0.04] p-3">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
              <p className="text-[11px] leading-relaxed text-muted">
                File contents are never uploaded, stored or inspected. Downloads flow browser to
                browser over encrypted WebRTC.
              </p>
            </div>
          </section>

          {snapshot.loaded && snapshot.shares.length === 0 && (
            <div className="rounded-2xl border border-ink-600/80 bg-ink-850/60">
              <EmptyState
                icon={<Pencil className="h-5 w-5" />}
                title="No shares yet"
                description="Once you create one, its live state and download count will appear here."
                action={
                  <Link to="/app/shares/new" className={buttonClasses({ variant: "primary", size: "sm" })}>
                    Create a share
                  </Link>
                }
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
