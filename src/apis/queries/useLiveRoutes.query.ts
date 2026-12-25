import {
  arrivalsTargetStopIds,
  canRetryLiveRoutes,
  computeRetryOutcome,
  mergeArrivalsRequestError,
  mergeArrivalsResponse,
  nodeIdsOf,
  resolveArrivalsView,
  type ArrivalsSnapshot,
  type RetryOutcome,
} from "@/apis/live/arrivals-merge";
import { failedStopsOf, mergeStopMatches } from "@/apis/live/stop-match";
import type {
  LiveError,
  RouteEnd,
  RoutePlan,
  StopMatchRequest,
  StopMatchResponse,
  StopMatchTarget,
} from "@/apis/live/types";
import { useNow } from "@/hooks/useNow";
import { estimateRoutes, kstClock } from "@/shared/estimate";
import {
  routePairQuery,
  type FailFlag,
  type RoutePair,
} from "@/utils/routeQuery";
import type { TransitRoute } from "@/utils/types";
import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { fetchJson } from "./fetchJson";
import {
  arrivalsQueryKey,
  fetchArrivals,
  useArrivals,
} from "./useArrivals.query";
import { useMargins } from "./useMargins.query";
import { routePlanQueryOptions, useRoutePlan } from "./useRoutePlan.query";

interface LiveRoutesResult {
  status: "idle" | "loading" | "error" | "ready";
  error: LiveError | null;
  origin: RouteEnd | null;
  destination: RouteEnd | null;
  plan: RoutePlan | undefined;
  routes: TransitRoute[];
  /** 현재 시각 "HH:MM" (KST) */
  baseTime: string;
  /** 화면의 유효 도착 정보 중 가장 오래된 수신 시각(epoch ms). 아직 없으면 0. 지난 초는 StaleBadge가 1초마다 센다 */
  fetchedAtMs: number;
  /** 다시 시도로 회복될 수 있는 실패(matchFailed 또는 도착 정보 ok: false/요청 실패)가 있는지 */
  canRetry: boolean;
  /** 매칭 실패 정류장을 다시 매칭한 뒤 모든 정류장의 도착 정보를 다시 받는다(헤더 새로고침 버튼). 실패한 정류장의 이전 성공 값은 유지한다 */
  refresh: () => Promise<unknown>;
  /** 실패한 정류장만 다시 매칭하고, 도착 정보가 실패했거나 없는 정류장만 다시 받는다("다시 시도" 버튼) */
  retry: () => Promise<RetryOutcome>;
  isRefreshing: boolean;
}

function rematchStops(stops: StopMatchTarget[]): Promise<StopMatchResponse> {
  return fetchJson<StopMatchResponse>("/api/stops/match", undefined, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ stops } satisfies StopMatchRequest),
  });
}

export function useLiveRoutes(
  pair: RoutePair | null,
  options?: { fail?: FailFlag | null; enabled?: boolean },
): LiveRoutesResult {
  const enabled = pair !== null && options?.enabled !== false;
  const pairQuery = pair ? routePairQuery(pair) : "";
  const queryClient = useQueryClient();
  const [rematching, setRematching] = useState(false);

  const planQuery = useRoutePlan(pair, options);
  const plan = planQuery.data;
  const planKey = routePlanQueryOptions(pair, options).queryKey;
  const nodeIds = useMemo(() => nodeIdsOf(plan), [plan]);
  const arrivalsQuery = useArrivals(
    pairQuery,
    nodeIds,
    () => nodeIdsOf(queryClient.getQueryData(planKey)),
    {
      fail: options?.fail,
      enabled: enabled && !rematching,
    },
  );
  const margins = useMargins();

  const arrivals = arrivalsQuery.data;
  const latestAtMs = arrivals?.lastAttemptAtMs ?? 0;
  // ETA는 서버 시계 대신 클라이언트가 응답을 받은 시각에 맞춘다
  const nowMs = Math.max(useNow(10_000), latestAtMs);
  const requestFailed = arrivalsQuery.isError;

  const arrivalsView = useMemo(
    () => resolveArrivalsView(nodeIds, arrivals, requestFailed, nowMs),
    [nodeIds, arrivals, requestFailed, nowMs],
  );

  const routes = useMemo(() => {
    if (!plan) return [];
    return estimateRoutes(
      plan.routes,
      arrivalsView.record,
      {
        fetchedAtMs: arrivalsView.staleAtMs || nowMs,
        nowMs,
        fetchedAtByStop: arrivalsView.fetchedAtByStop,
      },
      margins,
    );
  }, [plan, arrivalsView, nowMs, margins]);

  const canRetry = useMemo(
    () => canRetryLiveRoutes(plan, arrivals, requestFailed),
    [plan, arrivals, requestFailed],
  );

  let status: LiveRoutesResult["status"] = "ready";
  if (!enabled) status = "idle";
  else if (planQuery.isError) status = "error";
  else if (!plan) status = "loading";

  const { refetch: refetchPlan } = planQuery;
  const planFailed = planQuery.isError;

  // 경로는 받았는데 매칭 실패 정류장이 있으면 다시 매칭해 캐시에 합친 뒤,
  // mode에 따라 실패·미수신 정류장만(retry) 또는 매칭된 전체 정류장(refresh)의 도착 정보를 받는다.
  async function runRefresh(mode: "failedOnly" | "all"): Promise<RetryOutcome> {
    if (planFailed) {
      const result = await refetchPlan();
      return result.isSuccess ? "recovered" : "failed";
    }
    const arrivalsKey = arrivalsQueryKey(pairQuery, options?.fail);
    const beforeSnapshot =
      queryClient.getQueryData<ArrivalsSnapshot>(arrivalsKey);
    const beforeRequestFailed = requestFailed;
    const currentPlan = queryClient.getQueryData(planKey);
    const failed = currentPlan ? failedStopsOf(currentPlan) : [];

    setRematching(true);
    try {
      if (failed.length > 0) {
        try {
          const { stops } = await rematchStops(failed);
          queryClient.setQueryData(
            planKey,
            (current) => current && mergeStopMatches(current, failed, stops),
          );
        } catch (error) {
          // 또 실패해도 화면의 경로는 그대로 두고 도착 정보 조회는 이어 간다. matchFailed는 남아 다음에 다시 묻는다
          console.error(
            "stop rematch failed:",
            error instanceof Error ? error.message : error,
          );
        }
      }
      const afterPlan = queryClient.getQueryData(planKey);
      const ids = nodeIdsOf(afterPlan);
      const targetIds = arrivalsTargetStopIds(
        ids,
        queryClient.getQueryData<ArrivalsSnapshot>(arrivalsKey),
        beforeRequestFailed,
        mode,
      );
      if (targetIds.length > 0) {
        try {
          const response = await fetchArrivals(targetIds, options);
          queryClient.setQueryData<ArrivalsSnapshot>(arrivalsKey, (current) =>
            mergeArrivalsResponse(current, targetIds, response, Date.now()),
          );
        } catch {
          queryClient.setQueryData<ArrivalsSnapshot>(arrivalsKey, (current) =>
            mergeArrivalsRequestError(current, targetIds, Date.now()),
          );
        }
      }
      return computeRetryOutcome({
        beforeSnapshot,
        beforeRequestFailed,
        afterPlan,
        afterSnapshot: queryClient.getQueryData<ArrivalsSnapshot>(arrivalsKey),
      });
    } finally {
      setRematching(false);
    }
  }

  return {
    status,
    error: planQuery.error
      ? { code: planQuery.error.code, message: planQuery.error.message }
      : null,
    origin: plan?.origin ?? pair?.origin ?? null,
    destination: plan?.destination ?? pair?.destination ?? null,
    plan,
    routes,
    baseTime: kstClock(nowMs),
    fetchedAtMs: arrivalsView.staleAtMs,
    canRetry,
    refresh: () => runRefresh("all"),
    retry: () => runRefresh("failedOnly"),
    isRefreshing:
      rematching || arrivalsQuery.isFetching || planQuery.isFetching,
  };
}
