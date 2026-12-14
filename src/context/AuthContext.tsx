import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { Session, User } from "@supabase/supabase-js";
import { ensureProfile, fetchProfile, signOutEverywhere } from "@/lib/api";
import type { ProfileRow } from "@/lib/database.types";
import { consumeAuthNext, rememberAuthNext } from "@/lib/auth-navigation";
import { getSupabase } from "@/lib/supabase";

interface SignUpInput {
  email: string;
  password: string;
  displayName?: string;
  nextPath?: string;
}

interface SignUpResult {
  /** True when Supabase requires the user to click a confirmation email. */
  needsEmailConfirmation: boolean;
}

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  profile: ProfileRow | null;
  loading: boolean;
  profileLoading: boolean;
  profileError: string | null;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (input: SignUpInput) => Promise<SignUpResult>;
  requestPasswordReset: (email: string) => Promise<void>;
  resendConfirmation: (email: string) => Promise<void>;
  updatePassword: (password: string) => Promise<void>;
  signOut: () => Promise<void>;
  signOutAll: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  setProfile: (profile: ProfileRow | null) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function sanitizeNextPath(nextPath?: string): string {
  if (!nextPath) return "";
  if (!nextPath.startsWith("/") || nextPath.startsWith("//")) return "";
  return nextPath;
}

function callbackUrl(): string {
  return `${window.location.origin}/auth/callback`;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfileState] = useState<ProfileRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  useEffect(() => {
    const supabase = getSupabase();
    let active = true;

    void supabase.auth.getSession().then(({ data, error }) => {
      if (!active) return;
      if (error) {
        setProfileError(error.message);
      }
      setSession(data.session);
      setUser(data.session?.user ?? null);
      setLoading(false);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!active) return;
      setSession(nextSession);
      setUser(nextSession?.user ?? null);
      setLoading(false);
      if (!nextSession) {
        setProfileState(null);
        setProfileError(null);
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!user) {
      setProfileState(null);
      setProfileLoading(false);
      return;
    }

    let active = true;
    setProfileLoading(true);
    setProfileError(null);

    void ensureProfile(user)
      .then((nextProfile) => {
        if (!active) return;
        setProfileState(nextProfile);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setProfileError(
          error instanceof Error ? error.message : "Could not load your profile.",
        );
      })
      .finally(() => {
        if (active) setProfileLoading(false);
      });

    return () => {
      active = false;
    };
  }, [user]);

  const signIn = useCallback(async (email: string, password: string) => {
    const supabase = getSupabase();
    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error) throw error;
  }, []);

  const signUp = useCallback(async (input: SignUpInput): Promise<SignUpResult> => {
    const supabase = getSupabase();
    const displayName = input.displayName?.trim() ?? "";
    const email = input.email.trim();
    const emailLocal = email.split("@")[0]?.trim() ?? "";
    const username =
      emailLocal.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64) ||
      "droply-user";
    const next = sanitizeNextPath(input.nextPath);
    rememberAuthNext(next);

    const { data, error } = await supabase.auth.signUp({
      email,
      password: input.password,
      options: {
        data: {
          username,
          ...(displayName ? { full_name: displayName, display_name: displayName } : {}),
        },
        emailRedirectTo: callbackUrl(),
      },
    });
    if (error) throw error;

    if (data.session) consumeAuthNext();
    return { needsEmailConfirmation: !data.session };
  }, []);

  const requestPasswordReset = useCallback(async (email: string) => {
    const supabase = getSupabase();
    rememberAuthNext("/reset-password");
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: callbackUrl(),
    });
    if (error) throw error;
  }, []);

  const resendConfirmation = useCallback(async (email: string) => {
    const supabase = getSupabase();
    const { error } = await supabase.auth.resend({
      type: "signup",
      email: email.trim(),
      options: { emailRedirectTo: callbackUrl() },
    });
    if (error) throw error;
  }, []);

  const updatePassword = useCallback(async (password: string) => {
    const supabase = getSupabase();
    const { error } = await supabase.auth.updateUser({ password });
    if (error) throw error;
  }, []);

  const signOut = useCallback(async () => {
    const supabase = getSupabase();
    const { error } = await supabase.auth.signOut({ scope: "local" });
    if (error) throw new Error(error.message);
    setSession(null);
    setUser(null);
    setProfileState(null);
  }, []);

  const signOutAll = useCallback(async () => {
    await signOutEverywhere();
    setSession(null);
    setUser(null);
    setProfileState(null);
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!user) return;
    const nextProfile = await fetchProfile(user.id);
    if (nextProfile) setProfileState(nextProfile);
  }, [user]);

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user,
      profile,
      loading,
      profileLoading,
      profileError,
      signIn,
      signUp,
      requestPasswordReset,
      resendConfirmation,
      updatePassword,
      signOut,
      signOutAll,
      refreshProfile,
      setProfile: setProfileState,
    }),
    [
      session,
      user,
      profile,
      loading,
      profileLoading,
      profileError,
      signIn,
      signUp,
      requestPasswordReset,
      resendConfirmation,
      updatePassword,
      signOut,
      signOutAll,
      refreshProfile,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider");
  return context;
}
