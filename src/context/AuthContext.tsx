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
import { rememberOAuthNext } from "@/lib/oauth";
import { getSupabase } from "@/lib/supabase";

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  profile: ProfileRow | null;
  loading: boolean;
  profileLoading: boolean;
  profileError: string | null;
  signInWithDiscord: (nextPath?: string) => Promise<void>;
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

  const signInWithDiscord = useCallback(async (nextPath?: string) => {
    const supabase = getSupabase();
    const next = sanitizeNextPath(nextPath);
    // Keep the callback URL free of query params (except the ones Supabase
    // appends) so it matches an exact "/auth/callback" allow-list entry.
    rememberOAuthNext(next);
    const redirectTo = `${window.location.origin}/auth/callback`;

    const { error } = await supabase.auth.signInWithOAuth({
      provider: "discord",
      options: {
        redirectTo,
        scopes: "identify email",
      },
    });

    if (error) throw new Error(error.message);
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
      signInWithDiscord,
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
      signInWithDiscord,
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
