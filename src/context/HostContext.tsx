import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useAuth } from "./AuthContext";
import { useToast } from "./ToastContext";
import {
  EMPTY_HOST_SNAPSHOT,
  HostEngine,
  type HostLocalState,
  type HostSnapshot,
} from "@/lib/host-engine";
import type { HostPresence } from "@/lib/host-engine";
import { getFreshAccessToken } from "@/lib/supabase";
import type { LocalFile } from "@/lib/local-files";

interface HostContextValue {
  snapshot: HostSnapshot;
  refresh: () => Promise<void>;
  reconnect: () => void;
  attachLocalFiles: (shareId: string, files: LocalFile[], persisted: boolean) => Promise<void>;
  restoreAccess: (shareId: string) => Promise<{ restored: boolean; message: string | null }>;
  relinkFiles: (
    shareId: string,
    files: LocalFile[],
  ) => Promise<{ matched: number; total: number; persisted: boolean }>;
  noteFileRemoved: (shareId: string, fileId: string) => Promise<void>;
  clearLocalData: () => Promise<void>;
  getPresence: (shareId: string) => HostPresence | undefined;
  getLocalState: (shareId: string) => HostLocalState | undefined;
}

const HostContext = createContext<HostContextValue | null>(null);

export function HostProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { pushToast } = useToast();
  const [snapshot, setSnapshot] = useState<HostSnapshot>(EMPTY_HOST_SNAPSHOT);
  const engineRef = useRef<HostEngine | null>(null);

  useEffect(() => {
    if (!user?.id) {
      engineRef.current?.destroy();
      engineRef.current = null;
      setSnapshot(EMPTY_HOST_SNAPSHOT);
      return;
    }

    const engine = new HostEngine({
      userId: user.id,
      getToken: getFreshAccessToken,
      onChange: (next) => setSnapshot(next),
      onNotice: (notice) => {
        pushToast({
          tone: notice.tone,
          title: notice.tone === "error" ? "Hosting notice" : "Hosting",
          description: notice.message,
        });
      },
    });

    engineRef.current = engine;
    engine.start();

    return () => {
      engine.destroy();
      if (engineRef.current === engine) engineRef.current = null;
      setSnapshot(EMPTY_HOST_SNAPSHOT);
    };
  }, [user?.id, pushToast]);

  const refresh = useCallback(async () => {
    await engineRef.current?.refresh();
  }, []);

  const reconnect = useCallback(() => {
    engineRef.current?.reconnect();
  }, []);

  const attachLocalFiles = useCallback(
    async (shareId: string, files: LocalFile[], persisted: boolean) => {
      if (!engineRef.current) return;
      await engineRef.current.attachLocalFiles(shareId, files, persisted);
    },
    [],
  );

  const restoreAccess = useCallback(async (shareId: string) => {
    if (!engineRef.current) {
      return { restored: false, message: "Hosting is not active on this device." };
    }
    return engineRef.current.restoreAccess(shareId);
  }, []);

  const relinkFiles = useCallback(async (shareId: string, files: LocalFile[]) => {
    if (!engineRef.current) {
      return { matched: 0, total: 0, persisted: false };
    }
    return engineRef.current.relinkFiles(shareId, files);
  }, []);

  const noteFileRemoved = useCallback(async (shareId: string, fileId: string) => {
    await engineRef.current?.noteFileRemoved(shareId, fileId);
  }, []);

  const clearLocalData = useCallback(async () => {
    await engineRef.current?.clearLocalData();
  }, []);

  const value = useMemo<HostContextValue>(
    () => ({
      snapshot,
      refresh,
      reconnect,
      attachLocalFiles,
      restoreAccess,
      relinkFiles,
      noteFileRemoved,
      clearLocalData,
      getPresence: (shareId) => snapshot.presence[shareId],
      getLocalState: (shareId) => snapshot.local[shareId],
    }),
    [
      snapshot,
      refresh,
      reconnect,
      attachLocalFiles,
      restoreAccess,
      relinkFiles,
      noteFileRemoved,
      clearLocalData,
    ],
  );

  return <HostContext.Provider value={value}>{children}</HostContext.Provider>;
}

export function useHost(): HostContextValue {
  const context = useContext(HostContext);
  if (!context) throw new Error("useHost must be used inside HostProvider");
  return context;
}
