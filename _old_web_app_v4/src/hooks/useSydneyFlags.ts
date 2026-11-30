import { useQuery } from "@tanstack/react-query";
import { sydneyApi } from "../lib/sydneyApi";
// B7: feature-flag map for Sydney capabilities. Controls whose flag is off
// must be hidden — never show a button that cannot work.
export function useSydneyFlags() {
  const q = useQuery({
    queryKey: ["sydney-config"],
    queryFn: () => sydneyApi.sydneyConfig().catch(() => null),
    staleTime: 60000,
  });
  const flags = q.data?.flags ?? {};
  return {
    loading: q.isLoading,
    on: (name: string) => flags[name] === true,
    any: (...names: string[]) => names.some((n) => flags[n] === true),
  };
}
