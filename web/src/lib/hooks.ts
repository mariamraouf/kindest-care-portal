import { useMutation, useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { api } from "./api";
import { useToast } from "../components/ui";

export function useGet<T>(key: QueryKey, url: string | null, opts: { refetchInterval?: number } = {}) {
  return useQuery({ queryKey: key, queryFn: () => api.get<T>(url!), enabled: !!url, ...opts });
}

/** A mutation that shows a toast, and refreshes the given queries when it succeeds. */
export function useAction<TVars = void, TOut = unknown>(
  fn: (v: TVars) => Promise<TOut>,
  opts: { invalidate?: QueryKey[]; success?: string | ((out: TOut) => string); onSuccess?: (out: TOut) => void } = {},
) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: fn,
    onSuccess: (out) => {
      for (const k of opts.invalidate ?? []) qc.invalidateQueries({ queryKey: k });
      if (opts.success) toast(typeof opts.success === "function" ? opts.success(out) : opts.success);
      opts.onSuccess?.(out);
    },
    onError: (e) => toast((e as Error).message, true),
  });
}

export { api };
