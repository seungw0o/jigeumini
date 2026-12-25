import {
  mergeArrivalsResponse,
  type ArrivalsSnapshot,
} from "@/apis/live/arrivals-merge";
import type { ArrivalsResponse } from "@/apis/live/types";
import type { FailFlag } from "@/utils/routeQuery";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchJson } from "./fetchJson";

const ARRIVALS_REFRESH_MS = 25_000;

export function arrivalsQueryKey(pairQuery: string, fail?: FailFlag | null) {
  return ["arrivals", pairQuery, fail === "arrivals"] as const;
}

export function fetchArrivals(
  nodeIds: string[],
  options?: { fail?: FailFlag | null },
  signal?: AbortSignal,
): Promise<ArrivalsResponse> {
  const ids = [...new Set(nodeIds)].sort();
  const forceFail = options?.fail === "arrivals";
  return fetchJson<ArrivalsResponse>(
    `/api/arrivals?stops=${ids.join(",")}${forceFail ? "&fail=arrivals" : ""}`,
    signal,
  );
}

// 정류장 ID 목록이 아니라 경로 검색(pairQuery)을 키로 써서, 다시 시도로 새 정류장이 매칭돼도
// 이미 받아 둔 도착 정보가 비지 않고 그대로 남는다.
export function useArrivals(
  pairQuery: string,
  nodeIds: string[],
  getLatestNodeIds: () => string[],
  options?: { fail?: FailFlag | null; enabled?: boolean },
) {
  const queryClient = useQueryClient();
  const queryKey = arrivalsQueryKey(pairQuery, options?.fail);
  return useQuery<ArrivalsSnapshot>({
    queryKey,
    queryFn: async ({ signal }) => {
      const ids = getLatestNodeIds();
      const response = await fetchArrivals(ids, options, signal);
      const current = queryClient.getQueryData<ArrivalsSnapshot>(queryKey);
      return mergeArrivalsResponse(current, ids, response, Date.now());
    },
    enabled:
      pairQuery.length > 0 && nodeIds.length > 0 && options?.enabled !== false,
    refetchInterval: ARRIVALS_REFRESH_MS,
    refetchIntervalInBackground: false,
    staleTime: 20_000,
  });
}
