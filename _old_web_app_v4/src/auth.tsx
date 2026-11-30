import { createContext, useContext, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, setCsrf, setAdminKey, type User } from "./api";

interface AuthState { user: User | null; loading: boolean; refresh: () => Promise<void>; logout: () => Promise<void> }
const Ctx = createContext<AuthState>({ user: null, loading: true, refresh: async () => {}, logout: async () => {} });
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const me = useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      const r = await api<{ user: User | null; csrf_token: string | null }>("/api/auth/me");
      setCsrf(r.csrf_token);
      return r.user;
    },
    staleTime: 60_000,
  });
  const value: AuthState = {
    user: me.data ?? null,
    loading: me.isLoading,
    refresh: async () => { await qc.invalidateQueries({ queryKey: ["me"] }); },
    logout: async () => {
      try { await api("/api/auth/logout", { method: "POST" }); } catch { /* already gone */ }
      setCsrf(null); setAdminKey(null);
      qc.clear();
      await qc.invalidateQueries({ queryKey: ["me"] });
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
