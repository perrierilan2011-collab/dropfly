import { useEffect } from "react";
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ErrorBoundary } from "@/components/layout/ErrorBoundary";
import { AppShell } from "@/components/layout/AppShell";
import {
  ProtectedRoute,
  PublicOnlyRoute,
} from "@/components/layout/RouteGuards";
import { AuthProvider } from "@/context/AuthContext";
import { HostProvider } from "@/context/HostContext";
import { ToastProvider } from "@/context/ToastContext";
import { isConfigured } from "@/lib/env";
import SetupRequired from "@/pages/SetupRequired";
import Landing from "@/pages/Landing";
import Login from "@/pages/Login";
import AuthCallback from "@/pages/AuthCallback";
import AuthError from "@/pages/AuthError";
import ResetPassword from "@/pages/ResetPassword";
import PublicShare from "@/pages/PublicShare";
import ExpiredShare from "@/pages/ExpiredShare";
import NotFound from "@/pages/NotFound";
import Dashboard from "@/pages/Dashboard";
import SharesList from "@/pages/SharesList";
import CreateShare from "@/pages/CreateShare";
import ManageShare from "@/pages/ManageShare";
import Settings from "@/pages/Settings";
import Profile from "@/pages/Profile";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function ScrollToTop() {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    if (!hash) window.scrollTo({ top: 0, behavior: "auto" });
  }, [pathname, hash]);
  return null;
}

/**
 * Supabase can fall back to the Site URL root when the requested redirect is
 * rejected or dropped. If an email confirmation or recovery `code`/`error`
 * lands on `/` or `/login`, forward it to the callback route so verification
 * still completes instead of silently returning to the landing page.
 */
function AuthResultRedirect() {
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    if (location.pathname === "/auth/callback") return;
    if (location.pathname !== "/" && location.pathname !== "/login") return;
    const params = new URLSearchParams(location.search);
    const isAuthResult =
      params.has("code") ||
      params.has("error") ||
      params.has("error_code") ||
      params.has("error_description");
    if (!isAuthResult) return;
    navigate(`/auth/callback${location.search}${location.hash}`, { replace: true });
  }, [location.pathname, location.search, location.hash, navigate]);

  return null;
}

export function App() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          {!isConfigured ? (
            <SetupRequired />
          ) : (
            <ToastProvider>
              <AuthProvider>
                <ScrollToTop />
                <AuthResultRedirect />
                <Routes>
                  <Route path="/" element={<Landing />} />
                  <Route
                    path="/login"
                    element={
                      <PublicOnlyRoute>
                        <Login />
                      </PublicOnlyRoute>
                    }
                  />
                  <Route path="/auth/callback" element={<AuthCallback />} />
                  <Route path="/auth/error" element={<AuthError />} />
                  <Route path="/reset-password" element={<ResetPassword />} />
                  <Route path="/d/:slug" element={<PublicShare />} />
                  <Route path="/expired" element={<ExpiredShare />} />
                  <Route path="/login/error" element={<Navigate to="/auth/error" replace />} />

                  <Route element={<ProtectedRoute />}>
                    <Route
                      element={
                        <HostProvider>
                          <AppShell />
                        </HostProvider>
                      }
                    >
                      <Route path="/app" element={<Dashboard />} />
                      <Route path="/app/shares" element={<SharesList />} />
                      <Route path="/app/shares/new" element={<CreateShare />} />
                      <Route path="/app/shares/:shareId" element={<ManageShare />} />
                      <Route path="/app/settings" element={<Settings />} />
                      <Route path="/app/profile" element={<Profile />} />
                    </Route>
                  </Route>

                  <Route path="*" element={<NotFound />} />
                </Routes>
              </AuthProvider>
            </ToastProvider>
          )}
        </BrowserRouter>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}

export default App;
