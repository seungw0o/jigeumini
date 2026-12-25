import type { RoutePlan } from "@/apis/live/types";
import {
  routePairQuery,
  type FailFlag,
  type RoutePair,
} from "@/utils/routeQuery";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { fetchJson, type LiveFetchError } from "./fetchJson";

// 다시 시도(useLiveRoutes)가 다시 매칭한 정류장을 같은 캐시 항목에 합칠 수 있도록 키를 여기서 만든다
export function routePlanQueryOptions(
  pair: RoutePair | null,
  options?: { fail?: FailFlag | null; enabled?: boolean },
) {
  const pairQuery = pair ? routePairQuery(pair) : "";
  const forceFail = options?.fail === "routes";
  return queryOptions<RoutePlan, LiveFetchError>({
    queryKey: ["routePlan", pairQuery, forceFail],
    queryFn: ({ signal }) =>
      fetchJson<RoutePlan>(
        `/api/routes?${pairQuery}${forceFail ? "&fail=routes" : ""}`,
        signal,
      ),
    enabled: pair !== null && options?.enabled !== false,
    // 카카오 경로 기하는 세션 동안 그대로 쓴다
    staleTime: Infinity,
    gcTime: 30 * 60_000,
  });
}

export function useRoutePlan(
  pair: RoutePair | null,
  options?: { fail?: FailFlag | null; enabled?: boolean },
) {
  return useQuery(routePlanQueryOptions(pair, options));
}
