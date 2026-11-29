import { createContext, useContext, useEffect, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./api";
import type { Me } from "./types";
import { setAgencyTimezone } from "./format";

type AuthValue = { me: Me | null; loading: boolean; can: (cap: string) => boolean; refresh: () => void };
const AuthCtx = createContext<AuthValue>({ me: null, loading: true, can: () => false, refresh: () => {} });
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      try {
        return await api.get<Me>("/auth/me");
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    refetchInterval: 60_000,
  });
  useEffect(() => {
    const onOut = () => qc.setQueryData(["me"], null);
    window.addEventListener("kcs:signed-out", onOut);
    return () => window.removeEventListener("kcs:signed-out", onOut);
  }, [qc]);
  const me = q.data ?? null;
  if (me?.timezone) setAgencyTimezone(me.timezone);
  return (
    <AuthCtx.Provider value={{ me, loading: q.isLoading, can: (c) => !!me?.capabilities.includes(c), refresh: () => qc.invalidateQueries({ queryKey: ["me"] }) }}>
      {children}
    </AuthCtx.Provider>
  );
}
