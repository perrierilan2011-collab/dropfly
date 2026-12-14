import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  ArrowRight,
  ArrowDown,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  FileArchive,
  FileImage,
  Film,
  FolderTree,
  HardDrive,
  KeyRound,
  LayoutDashboard,
  Link2,
  Lock,
  Pause,
  RefreshCw,
  Server,
  ShieldCheck,
  Sparkles,
  Timer,
  WifiOff,
  Zap,
} from "lucide-react";
import { PublicNav, SiteFooter } from "@/components/layout/PublicLayout";
import { buttonClasses } from "@/components/ui/Button";
import { Badge, StatusDot } from "@/components/ui/Badge";
import { Reveal } from "@/components/ui/Reveal";
import { LogoMark } from "@/components/ui/Logo";
import { DiscordIcon } from "@/components/ui/icons";
import { useAuth } from "@/context/AuthContext";
import { cn } from "@/lib/utils";

function useHashScroll() {
  const location = useLocation();
  useEffect(() => {
    if (location.hash) {
      const id = decodeURIComponent(location.hash.slice(1));
      const timer = window.setTimeout(() => {
        document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 60);
      return () => window.clearTimeout(timer);
    }
    window.scrollTo({ top: 0, behavior: "auto" });
    return undefined;
  }, [location.key, location.hash]);
}

export default function Landing() {
  useHashScroll();
  const { session } = useAuth();
  const primaryHref = session ? "/app/shares/new" : "/login?next=/app/shares/new";

  return (
    <div className="min-h-screen overflow-x-clip">
      <PublicNav />
      <main>
        {/* ───────────────────────────── Hero ───────────────────────────── */}
        <section className="relative overflow-hidden">
          <div className="pointer-events-none absolute inset-0 -z-10">
            <div className="absolute inset-0 bg-grid mask-fade-radial opacity-70" />
            <div className="absolute -right-40 -top-24 h-[520px] w-[520px] rounded-full bg-violet-600/10 blur-[120px]" />
            <div className="absolute -left-40 top-40 h-[420px] w-[420px] rounded-full bg-violet-700/[0.07] blur-[110px]" />
          </div>

          <div className="mx-auto grid w-full max-w-7xl items-center gap-14 px-4 pb-20 pt-14 sm:px-6 lg:grid-cols-[1.02fr_0.98fr] lg:gap-12 lg:px-8 lg:pb-28 lg:pt-24">
            <div className="relative z-10">
              <div className="inline-flex animate-fade-up items-center gap-2 rounded-full border border-violet-500/20 bg-violet-500/[0.07] px-3 py-1.5 text-xs font-medium text-violet-200">
                <Sparkles className="h-3.5 w-3.5" />
                Peer-to-peer file sharing, without the cloud
              </div>

              <h1 className="mt-6 animate-fade-up font-display text-[2.75rem] font-semibold leading-[0.98] tracking-[-0.035em] text-white [animation-delay:60ms] sm:text-6xl lg:text-[4.15rem]">
                Send files.
                <br />
                <span className="text-gradient">Not to the cloud.</span>
              </h1>

              <p className="mt-6 max-w-xl animate-fade-up text-[17px] leading-relaxed text-muted [animation-delay:120ms] sm:text-lg">
                DROPly moves your files straight from your computer to your recipient&apos;s —
                encrypted, chunked and resumable over WebRTC.{" "}
                <span className="text-white/90">We never store a single byte.</span>
              </p>

              <div className="mt-8 flex animate-fade-up flex-col gap-3 [animation-delay:180ms] sm:flex-row">
                <Link to={primaryHref} className={buttonClasses({ variant: "primary", size: "lg" })}>
                  {session ? "Open your dashboard" : "Start sharing free"}
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <Link to="/#how-it-works" className={buttonClasses({ variant: "secondary", size: "lg" })}>
                  See how it works
                  <ArrowDown className="h-4 w-4" />
                </Link>
              </div>

              <div className="mt-7 flex animate-fade-up flex-wrap items-center gap-x-5 gap-y-2 text-[13px] text-muted [animation-delay:240ms]">
                <span className="inline-flex items-center gap-1.5">
                  <DiscordIcon className="h-3.5 w-3.5 text-violet-300" />
                  Sign in with Discord
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-success" />
                  No file storage
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-success" />
                  Free to use
                </span>
              </div>
            </div>

            <div className="relative">
              <HeroVisual />
            </div>
          </div>
        </section>

        {/* ───────────────────────────── Trust strip ───────────────────────────── */}
        <section className="border-y border-ink-600/50 bg-ink-900/30">
          <div className="mx-auto grid w-full max-w-7xl grid-cols-2 gap-x-6 gap-y-6 px-4 py-8 sm:px-6 lg:grid-cols-4 lg:px-8">
            {[
              {
                icon: HardDrive,
                title: "Zero file storage",
                detail: "No upload endpoint. No buckets.",
              },
              {
                icon: Lock,
                title: "Encrypted transport",
                detail: "DTLS-SRTP on every DataChannel.",
              },
              {
                icon: RefreshCw,
                title: "Chunked & resumable",
                detail: "64 KB frames with backpressure.",
              },
              {
                icon: Link2,
                title: "Links you control",
                detail: "Custom slugs, passwords, expiry.",
              },
            ].map((item) => (
              <div key={item.title} className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-ink-600 bg-ink-800/80 text-violet-300">
                  <item.icon className="h-4 w-4" strokeWidth={1.9} />
                </div>
                <div>
                  <p className="text-sm font-medium text-white">{item.title}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted">{item.detail}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* ───────────────────────────── How it works ───────────────────────────── */}
        <section id="how-it-works" className="scroll-mt-24 py-20 lg:py-28">
          <div className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
            <Reveal className="mx-auto max-w-2xl text-center">
              <p className="eyebrow">How it works</p>
              <h2 className="mt-3 font-display text-3xl font-semibold tracking-tight text-white sm:text-4xl">
                Three steps. Zero copies.
              </h2>
              <p className="mt-4 text-[15px] leading-relaxed text-muted">
                A traditional transfer service uploads your file, stores it, then serves it back.
                DROPly removes the middle entirely.
              </p>
            </Reveal>

            <div className="relative mt-14 grid gap-5 lg:grid-cols-3">
              <div className="pointer-events-none absolute left-[16%] right-[16%] top-[52px] hidden h-px bg-gradient-to-r from-transparent via-violet-500/25 to-transparent lg:block" />
              {[
                {
                  step: "01",
                  icon: HardDrive,
                  title: "Add your files",
                  body: (
                    <>
                      Drop files or whole folders. They stay on your computer — referenced as
                      local browser handles or cached blobs. There is no upload bar because{" "}
                      <span className="text-white/90">there is no upload</span>.
                    </>
                  ),
                  tag: "Files stay local",
                },
                {
                  step: "02",
                  icon: Link2,
                  title: "Claim your link",
                  body: (
                    <>
                      Pick a custom slug like{" "}
                      <code className="rounded bg-ink-900 px-1.5 py-0.5 font-mono text-[12px] text-violet-200">
                        /d/backup-2026
                      </code>
                      , optionally lock it with a password and set an expiry. The link is the only
                      thing DROPly remembers.
                    </>
                  ),
                  tag: "Only metadata is saved",
                },
                {
                  step: "03",
                  icon: Zap,
                  title: "Download direct",
                  body: (
                    <>
                      When the host is online, WebRTC connects both browsers and bytes stream
                      straight from disk to disk. Interrupted? It resumes from the exact byte
                      already received.
                    </>
                  ),
                  tag: "Peer-to-peer bytes",
                },
              ].map((item, index) => (
                <Reveal key={item.step} delay={index * 90}>
                  <div className="card card-hover relative h-full p-6">
                    <div className="flex items-center justify-between">
                      <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-violet-500/25 bg-violet-500/10 text-violet-200">
                        <item.icon className="h-5 w-5" strokeWidth={1.8} />
                      </div>
                      <span className="font-display text-sm font-medium text-violet-300/60">
                        {item.step}
                      </span>
                    </div>
                    <h3 className="mt-5 font-display text-lg font-semibold tracking-tight text-white">
                      {item.title}
                    </h3>
                    <p className="mt-2.5 text-sm leading-relaxed text-muted">{item.body}</p>
                    <div className="mt-5 inline-flex items-center gap-1.5 text-[11px] font-medium text-violet-200/80">
                      <Check className="h-3.5 w-3.5" />
                      {item.tag}
                    </div>
                  </div>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* ───────────────────────────── Availability ───────────────────────────── */}
        <section id="availability" className="scroll-mt-24 border-y border-ink-600/50 bg-ink-900/25 py-20 lg:py-28">
          <div className="mx-auto grid w-full max-w-7xl items-center gap-14 px-4 sm:px-6 lg:grid-cols-[0.9fr_1.1fr] lg:px-8">
            <Reveal>
              <p className="eyebrow">Availability that tells the truth</p>
              <h2 className="mt-3 font-display text-3xl font-semibold tracking-tight text-white sm:text-4xl">
                Offline is not
                <br />
                a dead link.
              </h2>
              <p className="mt-4 max-w-lg text-[15px] leading-relaxed text-muted">
                Every DROPly share has three honest states. When your computer sleeps, the link
                stays exactly where it is and tells recipients the truth:{" "}
                <span className="text-white/90">host offline</span>. Reopen DROPly, and the link
                comes back online on its own.
              </p>

              <div className="mt-7 space-y-3">
                {[
                  {
                    tone: "success" as const,
                    label: "ONLINE",
                    text: "The sender's browser is connected and verified by a live heartbeat.",
                  },
                  {
                    tone: "warning" as const,
                    label: "OFFLINE",
                    text: "The link is kept. Downloads pause until the sender reconnects.",
                  },
                  {
                    tone: "muted" as const,
                    label: "EXPIRED",
                    text: "Deleted or past its expiry date. Unreachable for everyone.",
                  },
                ].map((row) => (
                  <div key={row.label} className="flex items-start gap-3">
                    <StatusDot tone={row.tone} pulse={row.tone !== "muted"} className="mt-1.5" />
                    <div>
                      <p className="font-display text-xs font-semibold tracking-[0.14em] text-white">
                        {row.label}
                      </p>
                      <p className="mt-0.5 text-sm leading-relaxed text-muted">{row.text}</p>
                    </div>
                  </div>
                ))}
              </div>

              <p className="mt-6 flex items-start gap-2 text-xs leading-relaxed text-muted/80">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-violet-300" />
                We never show a share as online unless the host actually holds a verified
                connection to the signaling server and still has its files.
              </p>
            </Reveal>

            <Reveal delay={100}>
              <AvailabilityPreview />
            </Reveal>
          </div>
        </section>

        {/* ───────────────────────────── Features ───────────────────────────── */}
        <section id="features" className="scroll-mt-24 py-20 lg:py-28">
          <div className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
            <Reveal className="mx-auto max-w-2xl text-center">
              <p className="eyebrow">Built for real transfers</p>
              <h2 className="mt-3 font-display text-3xl font-semibold tracking-tight text-white sm:text-4xl">
                Small details that make it dependable.
              </h2>
              <p className="mt-4 text-[15px] leading-relaxed text-muted">
                No size theater, no fake progress bars. Just an engineering-first sharing tool
                that behaves well on real networks.
              </p>
            </Reveal>

            <div className="mt-14 grid gap-5 md:grid-cols-2 lg:grid-cols-6">
              <Reveal className="lg:col-span-3">
                <FeatureCard
                  icon={Link2}
                  title="A link worth remembering"
                  body="Choose your own slug, change it from the dashboard, and keep it until you delete the drop or it expires. Default links carry a cryptographically random suffix so they cannot be guessed."
                >
                  <div className="mt-5 rounded-xl border border-ink-600 bg-ink-950/80 p-2.5">
                    <div className="flex items-center gap-1 overflow-hidden rounded-lg bg-ink-900 px-3 py-2 font-mono text-[12px]">
                      <span className="text-muted/70">droply.app/d/</span>
                      <span className="text-violet-200">mes-photos</span>
                      <span className="ml-auto inline-flex items-center gap-1 rounded-md border border-ink-600 bg-ink-800 px-1.5 py-0.5 text-[10px] text-muted">
                        <Copy className="h-2.5 w-2.5" /> Copy
                      </span>
                    </div>
                  </div>
                </FeatureCard>
              </Reveal>

              <Reveal delay={70} className="lg:col-span-3">
                <FeatureCard
                  icon={Zap}
                  title="Streamed in 64 KB chunks"
                  body="Files are read as a stream, sliced into 64 KB frames and paced with DataChannel backpressure. A 40 GB file never sits in the sender's memory — and DROPly imposes no fixed size cap."
                >
                  <div className="mt-5 space-y-2.5 rounded-xl border border-ink-600 bg-ink-950/80 p-4">
                    <div className="flex items-center justify-between text-[11px] text-muted">
                      <span className="font-mono text-violet-200">final-cut-v4.mp4</span>
                      <span className="tabular">72% · 86.4 MB/s</span>
                    </div>
                    <div className="relative h-1.5 overflow-hidden rounded-full bg-ink-700">
                      <div className="h-full w-[72%] rounded-full bg-gradient-to-r from-violet-600 to-violet-400" />
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-muted/70">
                      <span>3.4 GB of 4.8 GB</span>
                      <span className="inline-flex items-center gap-1">
                        <Lock className="h-2.5 w-2.5" /> DTLS encrypted
                      </span>
                    </div>
                  </div>
                </FeatureCard>
              </Reveal>

              <Reveal className="lg:col-span-2">
                <FeatureCard
                  icon={KeyRound}
                  title="Passwords, hashed properly"
                  body="Lock any drop with an optional password. It is bcrypt-hashed inside Postgres and checked server-side before every transfer, with rate limiting against guessing."
                >
                  <div className="mt-5 flex items-center gap-2 rounded-xl border border-ink-600 bg-ink-950/80 px-3 py-2.5 font-mono text-sm text-muted">
                    <Lock className="h-3.5 w-3.5 text-violet-300" />
                    <span className="tracking-[0.3em] text-white/80">••••••••</span>
                    <span className="ml-auto rounded-md border border-success/20 bg-success/10 px-1.5 py-0.5 text-[10px] font-sans text-success">
                      Unlocked
                    </span>
                  </div>
                </FeatureCard>
              </Reveal>

              <Reveal delay={70} className="lg:col-span-2">
                <FeatureCard
                  icon={RefreshCw}
                  title="Resume from the exact byte"
                  body="Connection dropped or host went offline mid-download? The recipient keeps its partial data and continues from the last confirmed offset as soon as the host is back."
                >
                  <div className="mt-5 flex items-center gap-3 rounded-xl border border-warning/15 bg-warning/[0.05] px-3 py-2.5 text-xs text-warning/90">
                    <Pause className="h-3.5 w-3.5" />
                    Host offline — waiting to resume at 3.4 GB
                  </div>
                </FeatureCard>
              </Reveal>

              <Reveal delay={140} className="lg:col-span-2">
                <FeatureCard
                  icon={DiscordIcon}
                  title="Discord is your account"
                  body="Sign in with Discord to see your avatar, username and dashboard. No extra password to forget, no email forms. Recipients never need an account."
                >
                  <div className="mt-5 flex items-center gap-2.5 rounded-xl border border-ink-600 bg-ink-950/80 px-3 py-2.5">
                    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-violet-500/20 text-violet-200">
                      <DiscordIcon className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-white">Signed in with Discord</p>
                      <p className="truncate text-[10px] text-muted">OAuth2 · hosted by Supabase Auth</p>
                    </div>
                  </div>
                </FeatureCard>
              </Reveal>

              <Reveal className="lg:col-span-3">
                <FeatureCard
                  icon={FolderTree}
                  title="Folders stay folders"
                  body="Drop a directory and DROPly keeps its tree. Recipients streaming to a folder get the same structure recreated on their disk; downloads show relative paths everywhere."
                >
                  <div className="mt-5 space-y-1.5 rounded-xl border border-ink-600 bg-ink-950/80 p-3 font-mono text-[11px] text-muted">
                    <p className="text-violet-200">mes-photos/</p>
                    <p className="pl-3">├─ 2026-ete/ · 42 files</p>
                    <p className="pl-3">│&nbsp;&nbsp;├─ plage-01.jpg</p>
                    <p className="pl-3">│&nbsp;&nbsp;└─ coucher-soleil.jpg</p>
                    <p className="pl-3">└─ dossier-source.zip</p>
                  </div>
                </FeatureCard>
              </Reveal>

              <Reveal delay={70} className="lg:col-span-3">
                <FeatureCard
                  icon={LayoutDashboard}
                  title="A calm dashboard for every drop"
                  body="Track online and offline shares, downloads, expiry dates and local availability. Restore file permissions, re-link missing files or change a link in a couple of clicks."
                >
                  <div className="mt-5 grid grid-cols-3 gap-2">
                    {[
                      ["Online", "3", "text-success"],
                      ["Offline", "1", "text-warning"],
                      ["Downloads", "128", "text-violet-200"],
                    ].map(([label, value, tone]) => (
                      <div key={label} className="rounded-xl border border-ink-600 bg-ink-950/80 px-3 py-2.5">
                        <p className={cn("font-display text-lg font-semibold", tone)}>{value}</p>
                        <p className="text-[10px] text-muted">{label}</p>
                      </div>
                    ))}
                  </div>
                </FeatureCard>
              </Reveal>
            </div>
          </div>
        </section>

        {/* ───────────────────────────── Security ───────────────────────────── */}
        <section id="security" className="scroll-mt-24 border-y border-ink-600/50 bg-ink-900/25 py-20 lg:py-28">
          <div className="mx-auto grid w-full max-w-7xl items-center gap-14 px-4 sm:px-6 lg:grid-cols-2 lg:px-8">
            <Reveal>
              <p className="eyebrow">Security model</p>
              <h2 className="mt-3 font-display text-3xl font-semibold tracking-tight text-white sm:text-4xl">
                The server never
                <br />
                sees your file.
              </h2>
              <p className="mt-4 max-w-lg text-[15px] leading-relaxed text-muted">
                DROPly&apos;s backend knows who you are, what your link is called and which
                files you listed — their names and sizes. Not their bytes. Never their bytes.
              </p>

              <ul className="mt-7 space-y-3.5">
                {[
                  "WebRTC DataChannels are encrypted in transit with DTLS-SRTP by the browser.",
                  "Share passwords are bcrypt-hashed with pgcrypto; hashes never leave Postgres.",
                  "Supabase Row Level Security protects every share, file row, download and profile.",
                  "Signaling verifies ownership, expiry, passwords and requested file IDs before every transfer.",
                  "No storage buckets, no file upload endpoints, no hidden copies.",
                ].map((point) => (
                  <li key={point} className="flex items-start gap-3 text-sm leading-relaxed text-muted">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-success/20 bg-success/10 text-success">
                      <Check className="h-3 w-3" />
                    </span>
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            </Reveal>

            <Reveal delay={100}>
              <div className="card overflow-hidden p-5 sm:p-6">
                <div className="mb-5 flex items-center justify-between">
                  <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted">
                    Data plane vs control plane
                  </p>
                  <Badge variant="success" dot>
                    No file bytes on servers
                  </Badge>
                </div>

                <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
                  <PlaneNode icon={HardDrive} title="Sender browser" lines={["Local files", "DataChannel sender"]} tone="violet" />
                  <div className="flex flex-col items-center gap-2 px-1">
                    <span className="hidden text-[10px] font-medium uppercase tracking-[0.12em] text-violet-300 sm:block">
                      Bytes
                    </span>
                    <div className="relative flex h-10 w-16 items-center justify-center sm:w-24">
                      <div className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-gradient-to-r from-violet-500/30 via-violet-400 to-violet-500/30" />
                      <span className="relative flex h-8 w-8 items-center justify-center rounded-full border border-violet-400/40 bg-ink-850 text-violet-200">
                        <Lock className="h-3.5 w-3.5" />
                      </span>
                    </div>
                    <span className="text-center text-[10px] leading-tight text-muted">
                      WebRTC
                      <br />
                      DTLS-SRTP
                    </span>
                  </div>
                  <PlaneNode icon={HardDrive} title="Recipient browser" lines={["Direct download", "DataChannel receiver"]} tone="violet" />
                </div>

                <div className="my-5 flex items-center gap-3">
                  <div className="h-px flex-1 bg-ink-600" />
                  <span className="rounded-full border border-ink-600 bg-ink-900 px-2.5 py-0.5 text-[10px] font-medium uppercase tracking-[0.12em] text-muted">
                    Control plane only
                  </span>
                  <div className="h-px flex-1 bg-ink-600" />
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <PlaneNode
                    icon={Server}
                    title="DROPly signaling"
                    lines={["Presence heartbeat", "SDP / ICE relay", "Transfer authorization"]}
                    tone="neutral"
                    small
                  />
                  <PlaneNode
                    icon={ShieldCheck}
                    title="Supabase"
                    lines={["Discord OAuth + profiles", "Share & file metadata", "RLS + RPC validation"]}
                    tone="neutral"
                    small
                  />
                </div>

                <div className="mt-5 flex items-center gap-2 rounded-xl border border-ink-600 bg-ink-950/70 px-3 py-2.5 text-xs text-muted">
                  <Lock className="h-3.5 w-3.5 shrink-0 text-violet-300" />
                  Even DROPly operators cannot read a file in transit — the keys live in the two
                  browsers.
                </div>
              </div>
            </Reveal>
          </div>
        </section>

        {/* ───────────────────────────── FAQ ───────────────────────────── */}
        <section id="faq" className="scroll-mt-24 py-20 lg:py-28">
          <div className="mx-auto w-full max-w-3xl px-4 sm:px-6 lg:px-8">
            <Reveal className="text-center">
              <p className="eyebrow">Questions, answered plainly</p>
              <h2 className="mt-3 font-display text-3xl font-semibold tracking-tight text-white sm:text-4xl">
                Everything you might ask.
              </h2>
            </Reveal>

            <Reveal delay={80} className="mt-10 space-y-3">
              {faqs.map((item) => (
                <details
                  key={item.q}
                  className="group rounded-2xl border border-ink-600/80 bg-ink-850/70 px-5 transition-colors open:border-ink-500 open:bg-ink-850"
                >
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-4 text-left text-[15px] font-medium text-white outline-none [&::-webkit-details-marker]:hidden">
                    {item.q}
                    <ChevronDown className="h-4 w-4 shrink-0 text-muted transition-transform duration-300 group-open:rotate-180" />
                  </summary>
                  <div className="pb-5 pr-8 text-sm leading-relaxed text-muted">{item.a}</div>
                </details>
              ))}
            </Reveal>
          </div>
        </section>

        {/* ───────────────────────────── Final CTA ───────────────────────────── */}
        <section className="pb-24">
          <div className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
            <Reveal>
              <div className="relative overflow-hidden rounded-3xl border border-violet-500/20 bg-ink-850 px-6 py-14 text-center sm:px-12 sm:py-16">
                <div className="pointer-events-none absolute inset-0 bg-grid opacity-50 [mask-image:radial-gradient(ellipse_at_center,black,transparent_78%)]" />
                <div className="pointer-events-none absolute -top-32 left-1/2 h-64 w-[560px] -translate-x-1/2 rounded-full bg-violet-600/15 blur-[100px]" />
                <div className="relative">
                  <LogoMark className="mx-auto h-12 w-12" />
                  <h2 className="mt-6 font-display text-3xl font-semibold tracking-tight text-white sm:text-4xl">
                    Ready to drop the cloud?
                  </h2>
                  <p className="mx-auto mt-3 max-w-lg text-[15px] leading-relaxed text-muted">
                    Create a link, close the tab only when you are done sharing, and let the bytes
                    travel direct. It takes less than a minute.
                  </p>
                  <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
                    <Link to={primaryHref} className={buttonClasses({ variant: "primary", size: "lg" })}>
                      {session ? "Create a new share" : "Continue with Discord"}
                      {!session && <DiscordIcon className="h-4 w-4" />}
                      {session && <ArrowRight className="h-4 w-4" />}
                    </Link>
                    <Link to="/#security" className={buttonClasses({ variant: "secondary", size: "lg" })}>
                      Read the security model
                    </Link>
                  </div>
                  <p className="mt-4 text-xs text-muted/70">
                    Recipients never need an account. Only the sender signs in.
                  </p>
                </div>
              </div>
            </Reveal>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}

/* ───────────────────────────── Hero visual ───────────────────────────── */

function HeroVisual() {
  return (
    <div
      className="relative mx-auto w-full max-w-[560px] animate-fade-up [animation-delay:200ms]"
      role="img"
      aria-label="Illustration of a DROPly share page showing a direct transfer in progress between a sender and a recipient."
    >
      <div className="pointer-events-none absolute -inset-8 -z-10 rounded-[3rem] bg-radial-violet blur-2xl" />

      <div className="relative rounded-[26px] border border-ink-600/90 bg-ink-850/90 p-3 shadow-soft backdrop-blur-xl sm:p-4">
        {/* Browser-like top bar */}
        <div className="flex items-center gap-2 rounded-2xl border border-ink-600/70 bg-ink-950/70 px-3 py-2.5">
          <div className="flex gap-1.5" aria-hidden="true">
            <span className="h-2.5 w-2.5 rounded-full bg-ink-600" />
            <span className="h-2.5 w-2.5 rounded-full bg-ink-600" />
            <span className="h-2.5 w-2.5 rounded-full bg-ink-600" />
          </div>
          <div className="mx-auto flex min-w-0 items-center gap-2 rounded-lg border border-ink-600 bg-ink-900 px-2.5 py-1 font-mono text-[11px] text-muted">
            <Lock className="h-2.5 w-2.5 text-success" />
            <span className="truncate">
              droply.app/d/<span className="text-violet-200">studio-delivery-k7x2m9</span>
            </span>
          </div>
          <Copy className="h-3.5 w-3.5 shrink-0 text-muted/70" />
        </div>

        <div className="px-2 pb-2 pt-5 sm:px-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-muted/70">
                Shared by Alex
              </p>
              <h3 className="mt-1 font-display text-xl font-semibold tracking-tight text-white">
                Studio delivery
              </h3>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-success/20 bg-success/10 px-2.5 py-1 text-[11px] font-medium text-success">
              <StatusDot tone="success" />
              Host online
            </span>
          </div>

          <div className="mt-5 space-y-2.5">
            {/* Active file */}
            <div className="rounded-2xl border border-violet-500/25 bg-violet-500/[0.055] p-3.5">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-fuchsia-400/20 bg-fuchsia-400/10 text-fuchsia-300">
                  <Film className="h-[18px] w-[18px]" strokeWidth={1.8} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-[13px] font-medium text-white">final-cut-v4.mp4</p>
                    <span className="shrink-0 font-mono text-[11px] tabular text-violet-200">72%</span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-muted">4.8 GB · streaming direct</p>
                </div>
              </div>
              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-ink-700/80">
                <div className="relative h-full w-[72%] overflow-hidden rounded-full bg-gradient-to-r from-violet-600 to-violet-400">
                  <div className="absolute inset-0 animate-[shimmer_2s_linear_infinite] bg-gradient-to-r from-transparent via-white/25 to-transparent" />
                </div>
              </div>
              <div className="mt-2.5 flex items-center justify-between text-[11px] text-muted">
                <span className="inline-flex items-center gap-1.5">
                  <Zap className="h-3 w-3 text-violet-300" />
                  86.4 MB/s
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Timer className="h-3 w-3" />
                  16s left
                </span>
              </div>
            </div>

            {/* Completed file */}
            <div className="flex items-center gap-3 rounded-2xl border border-ink-600/80 bg-ink-900/60 p-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-sky-400/20 bg-sky-400/10 text-sky-300">
                <FileImage className="h-[18px] w-[18px]" strokeWidth={1.8} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-medium text-white">cover-art.png</p>
                <p className="mt-0.5 text-[11px] text-muted">18.2 MB</p>
              </div>
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-success">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Saved
              </span>
            </div>

            {/* Pending file */}
            <div className="flex items-center gap-3 rounded-2xl border border-ink-600/80 bg-ink-900/60 p-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-orange-400/20 bg-orange-400/10 text-orange-300">
                <FileArchive className="h-[18px] w-[18px]" strokeWidth={1.8} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-medium text-white">project-files.zip</p>
                <p className="mt-0.5 text-[11px] text-muted">1.1 GB</p>
              </div>
              <span className="text-[11px] text-muted">Queued</span>
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between gap-3 rounded-2xl border border-ink-600/70 bg-ink-950/60 px-3.5 py-3">
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-full border border-violet-400/30 bg-violet-500/15 font-display text-[10px] font-semibold text-violet-200">
                A
              </span>
              <div className="h-px w-5 bg-gradient-to-r from-violet-400/50 to-violet-400" />
              <span className="flex h-7 w-7 items-center justify-center rounded-full border border-ink-600 bg-ink-800 text-[10px] font-semibold text-white">
                M
              </span>
            </div>
            <div className="text-right">
              <p className="text-[11px] font-medium text-white">Direct peer-to-peer connection</p>
              <p className="text-[10px] text-muted">Encrypted · no server in the middle</p>
            </div>
          </div>
        </div>
      </div>

      {/* Floating notes */}
      <div className="absolute -right-2 -top-5 hidden animate-float items-center gap-2.5 rounded-2xl border border-ink-600 bg-ink-850/95 px-3.5 py-2.5 shadow-soft backdrop-blur-xl sm:flex lg:-right-8">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-success/20 bg-success/10 text-success">
          <HardDrive className="h-4 w-4" />
        </span>
        <div>
          <p className="text-[11px] font-medium text-white">0 bytes uploaded</p>
          <p className="text-[10px] text-muted">Files stay on the sender&apos;s disk</p>
        </div>
      </div>

      <div className="absolute -bottom-6 -left-2 hidden animate-float items-center gap-2.5 rounded-2xl border border-ink-600 bg-ink-850/95 px-3.5 py-2.5 shadow-soft backdrop-blur-xl [animation-delay:1.2s] sm:flex lg:-left-8">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-warning/20 bg-warning/10 text-warning">
          <WifiOff className="h-4 w-4" />
        </span>
        <div>
          <p className="text-[11px] font-medium text-white">Host offline?</p>
          <p className="text-[10px] text-muted">The link waits, it doesn&apos;t break</p>
        </div>
      </div>
    </div>
  );
}

/* ───────────────────────────── Availability preview ───────────────────────────── */

type PreviewState = "online" | "offline" | "expired";

function AvailabilityPreview() {
  const [state, setState] = useState<PreviewState>("online");

  const tabs: Array<{ id: PreviewState; label: string }> = [
    { id: "online", label: "Online" },
    { id: "offline", label: "Host offline" },
    { id: "expired", label: "Expired" },
  ];

  return (
    <div className="card overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-ink-600/70 bg-ink-900/50 px-4 py-3">
        <div className="flex items-center gap-2">
          <LogoMark className="h-7 w-7" />
          <div>
            <p className="text-xs font-medium text-white">Share preview</p>
            <p className="font-mono text-[10px] text-muted">droply.app/d/mes-photos</p>
          </div>
        </div>
        <div className="flex rounded-lg border border-ink-600 bg-ink-950/70 p-0.5" role="tablist" aria-label="Share state preview">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={state === tab.id}
              onClick={() => setState(tab.id)}
              className={cn(
                "rounded-md px-2.5 py-1.5 text-[11px] font-medium transition-all",
                state === tab.id
                  ? "bg-ink-700 text-white shadow-sm"
                  : "text-muted hover:text-white",
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="p-5 sm:p-6">
        {state === "online" && (
          <div className="animate-fade-in">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[11px] uppercase tracking-[0.14em] text-muted">Shared by Alex</p>
                <h3 className="mt-0.5 font-display text-lg font-semibold text-white">Summer photos</h3>
              </div>
              <Badge variant="success" dot>
                Host online
              </Badge>
            </div>

            <div className="mt-4 space-y-2">
              {[
                { name: "plage-01.jpg", size: "6.2 MB" },
                { name: "coucher-soleil.jpg", size: "8.9 MB" },
              ].map((file) => (
                <div
                  key={file.name}
                  className="flex items-center gap-3 rounded-xl border border-ink-600/80 bg-ink-900/60 px-3 py-2.5"
                >
                  <FileImage className="h-4 w-4 text-sky-300" />
                  <span className="min-w-0 flex-1 truncate text-xs text-white">{file.name}</span>
                  <span className="text-[11px] text-muted">{file.size}</span>
                  <span className="rounded-lg bg-violet-500 px-2.5 py-1 text-[11px] font-medium text-white">
                    Download
                  </span>
                </div>
              ))}
            </div>

            <div className="mt-4 flex items-center gap-2 rounded-xl border border-success/15 bg-success/[0.05] px-3 py-2.5 text-xs text-success/90">
              <Zap className="h-3.5 w-3.5" />
              Download starts instantly — bytes travel directly from Alex&apos;s browser.
            </div>
          </div>
        )}

        {state === "offline" && (
          <div className="animate-fade-in">
            <div className="rounded-2xl border border-ink-600/80 bg-ink-900/50 px-5 py-7 text-center">
              <div className="relative mx-auto flex h-14 w-14 items-center justify-center">
                <span className="absolute inset-0 rounded-full border border-warning/20" />
                <span className="absolute inset-2 rounded-full border border-warning/15" />
                <WifiOff className="relative h-5 w-5 text-warning" />
              </div>
              <p className="mt-4 font-display text-sm font-semibold tracking-[0.22em] text-white">
                HOST OFFLINE
              </p>
              <p className="mx-auto mt-2 max-w-xs text-sm leading-relaxed text-muted">
                The owner of these files is currently offline.
              </p>
              <p className="mx-auto mt-1.5 max-w-xs text-xs leading-relaxed text-muted/75">
                The download will become available when the owner reconnects to DROPly.
              </p>
              <div className="mt-5 inline-flex items-center gap-2 rounded-full border border-ink-600 bg-ink-950/70 px-3 py-1.5 text-[11px] text-muted">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-warning" />
                Checking availability automatically
              </div>
            </div>
            <p className="mt-3 text-center text-[11px] text-muted/70">
              The link is untouched. Reopening DROPly flips it back to online.
            </p>
          </div>
        )}

        {state === "expired" && (
          <div className="animate-fade-in">
            <div className="rounded-2xl border border-ink-600/80 bg-ink-900/50 px-5 py-7 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-ink-600 bg-ink-800/70 text-muted">
                <Clock className="h-5 w-5" />
              </div>
              <p className="mt-4 font-display text-lg font-semibold text-white">This share has expired</p>
              <p className="mx-auto mt-2 max-w-xs text-sm leading-relaxed text-muted">
                The owner deleted it or its expiry date passed. Old links stop working for
                everyone.
              </p>
              <div className="mt-5 inline-flex items-center gap-2 rounded-full border border-ink-600 bg-ink-950/70 px-3 py-1.5 text-[11px] text-muted">
                <Clock className="h-3 w-3" />
                Expired 3 days ago
              </div>
            </div>
            <p className="mt-3 text-center text-[11px] text-muted/70">
              Expiry is enforced by the server, not just hidden in the interface.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

/* ───────────────────────────── Feature card ───────────────────────────── */

function FeatureCard({
  icon: Icon,
  title,
  body,
  children,
}: {
  icon: typeof Link2 | typeof DiscordIcon;
  title: string;
  body: string;
  children?: ReactNode;
}) {
  return (
    <div className="card card-hover flex h-full flex-col p-6">
      <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-violet-500/20 bg-violet-500/[0.08] text-violet-200">
        <Icon className="h-[18px] w-[18px]" strokeWidth={1.8} />
      </div>
      <h3 className="mt-4 font-display text-[17px] font-semibold tracking-tight text-white">
        {title}
      </h3>
      <p className="mt-2 flex-1 text-sm leading-relaxed text-muted">{body}</p>
      {children}
    </div>
  );
}

function PlaneNode({
  icon: Icon,
  title,
  lines,
  tone,
  small = false,
}: {
  icon: typeof HardDrive;
  title: string;
  lines: string[];
  tone: "violet" | "neutral";
  small?: boolean;
}) {
  return (
    <div
      className={cn(
        "rounded-2xl border p-3.5",
        tone === "violet"
          ? "border-violet-500/25 bg-violet-500/[0.06]"
          : "border-ink-600 bg-ink-900/60",
      )}
    >
      <div className="flex items-center gap-2">
        <span
          className={cn(
            "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border",
            tone === "violet"
              ? "border-violet-500/25 bg-violet-500/10 text-violet-200"
              : "border-ink-600 bg-ink-800 text-muted",
          )}
        >
          <Icon className="h-4 w-4" strokeWidth={1.8} />
        </span>
        <p className={cn("font-display font-semibold text-white", small ? "text-xs" : "text-[13px]")}>
          {title}
        </p>
      </div>
      <ul className={cn("mt-2.5 space-y-1 text-muted", small ? "text-[11px]" : "text-xs")}>
        {lines.map((line) => (
          <li key={line} className="flex items-center gap-1.5">
            <span className="h-1 w-1 rounded-full bg-muted/50" />
            {line}
          </li>
        ))}
      </ul>
    </div>
  );
}

const faqs = [
  {
    q: "Are my files uploaded to DROPly?",
    a: "No. DROPly has no upload endpoint and no storage bucket. When you create a share, your browser keeps a local reference to the files (a File System Access handle or a blob in local IndexedDB). The server stores only the share name, custom link, optional password hash, file names and sizes. File bytes travel over an encrypted WebRTC DataChannel directly to the recipient.",
  },
  {
    q: "Why does the sender need to keep DROPly open?",
    a: "A browser can only read your files while the page that holds them is open. If you close the tab or put your computer to sleep, the share switches to HOST OFFLINE and downloads pause — the link itself is kept. When you open DROPly again, it verifies that your files are still readable and reconnects your active shares automatically. On Chromium browsers you may need to click “Restore access” once if the browser asks for permission again.",
  },
  {
    q: "Is there a file size limit?",
    a: "DROPly's code imposes no fixed file size limit and uses streaming, 64 KB chunks and DataChannel backpressure so files are never loaded whole by the sender. Real technical limits still apply: browsers cap local persistence (IndexedDB quota) and directories can hold millions of files; Firefox and Safari recipients assemble files in memory instead of streaming to disk; and very restrictive networks may need an optional TURN relay. The interface tells you when a limitation applies.",
  },
  {
    q: "What happens if the connection drops mid-transfer?",
    a: "The recipient keeps the bytes already written and automatically retries. Every new attempt sends the exact byte offset it already has, and the host streams the rest from that offset. If the host went offline, the page waits and resumes as soon as the host reconnects — no need to restart the download.",
  },
  {
    q: "Do recipients need a DROPly or Discord account?",
    a: "No. Only senders sign in with Discord. Anyone with the link — and the password if you set one — can download while your host browser is online.",
  },
  {
    q: "Which browsers work best?",
    a: "Chrome and Edge on desktop are the best experience: they stream downloads straight to disk with the File System Access API and can re-open existing files from disk after a browser restart. Firefox and Safari can still host and download, but files are kept as local browser blobs and recipients assemble downloads in memory before saving. The app clearly indicates the mode in use.",
  },
  {
    q: "Is DROPly really free?",
    a: "Yes. It is designed around free tiers: Supabase free for auth and metadata, Netlify free for the frontend, and a free WebSocket host for the lightweight signaling server. There are no paid APIs, subscriptions or file storage fees. An optional TURN relay is only needed for difficult networks and can be self-hosted.",
  },
  {
    q: "How secure are password-protected shares?",
    a: "Passwords are hashed with bcrypt (pgcrypto) inside Postgres and are never readable by clients. Unlocking a share and starting every transfer are verified server-side, with per-share and per-IP throttling. Links use random slugs by default; if you choose a short custom slug, add a password for anything sensitive.",
  },
];
