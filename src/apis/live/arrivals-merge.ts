// 도착 정보의 정류장별 병합, 유지, 다시 시도 대상 판정 순수 함수.
// 실패한 응답이 와도 유효 기간 안의 이전 성공 값과 그 값을 받은 시각은 그대로 두고,
// 다시 시도할 때는 마지막으로 실패했거나 아직 받지 못한 정류장만 고른다.

import { failedStopsOf } from "./stop-match";
import type {
  ArrivalsResponse,
  LiveError,
  RoutePlan,
  StopArrivals,
} from "./types";

// StaleBadge는 60초부터 오래된 정보로 표시한다. 이전 성공 값은 5분까지만 유지해
// 오랫동안 갱신되지 않은 시각으로 잘못 안내하지 않는다.
export const ARRIVALS_KEEP_MAX_MS = 5 * 60_000;

const NETWORK_ERROR: LiveError = {
  code: "NETWORK",
  message: "실시간 도착 정보를 불러오지 못했어요",
};

/** 정류장 하나의 성공한 도착 정보와 그 값을 받은 시각(epoch ms) */
export interface CachedStopArrivals {
  data: StopArrivals;
  fetchedAtMs: number;
}

/** 화면에 유지하는 정류장별 도착 정보 상태 */
export interface ArrivalsSnapshot {
  /** 가장 최근 성공 값(유효 기간 안). 이후 호출이 실패해도 유지된다 */
  good: Record<string, CachedStopArrivals>;
  /** 가장 최근 호출에서 받은 결과(ok: false 포함). 다시 시도 대상 판정에 쓴다 */
  latest: Record<string, StopArrivals>;
  /** 가장 최근 호출이 끝난 시각(epoch ms) */
  lastAttemptAtMs: number;
}

export interface ArrivalsView {
  record: Record<string, StopArrivals> | undefined;
  fetchedAtByStop: Record<string, number>;
  /** 화면에 표시 중인 유효한 도착 정보 중 가장 오래된 수신 시각(없으면 마지막 시도 시각, 시도 전이면 0) */
  staleAtMs: number;
  /** 가장 최근 응답 수신 시각(없으면 0) */
  latestAtMs: number;
}

/** 다시 시도한 뒤 화면에 남은 실패가 어떻게 바뀌었는지 */
export type RetryOutcome = "recovered" | "partial" | "failed";

/** 경로 안의 매칭된 승차 정류장 ID 목록(중복 제거, 정렬) */
export function nodeIdsOf(plan: RoutePlan | undefined): string[] {
  if (!plan) return [];
  const ids = new Set<string>();
  for (const route of plan.routes) {
    for (const leg of route.legs) {
      if (leg.kind === "bus" && leg.board.nodeId !== null)
        ids.add(leg.board.nodeId);
    }
  }
  return [...ids].sort();
}

function keepFreshGood(
  prev: ArrivalsSnapshot | undefined,
  nowMs: number,
): Record<string, CachedStopArrivals> {
  const good: Record<string, CachedStopArrivals> = {};
  if (!prev) return good;
  for (const [id, entry] of Object.entries(prev.good)) {
    if (nowMs - entry.fetchedAtMs < ARRIVALS_KEEP_MAX_MS) {
      good[id] = entry;
    }
  }
  return good;
}

/** 응답을 기존 상태에 합친다. 성공한 정류장만 새 시각으로 덮고, 실패한 정류장의 이전 성공 값은 시각째 유지한다 */
export function mergeArrivalsResponse(
  prev: ArrivalsSnapshot | undefined,
  requestedIds: string[],
  response: ArrivalsResponse,
  receivedAtMs: number,
): ArrivalsSnapshot {
  const good = keepFreshGood(prev, receivedAtMs);
  const latest: Record<string, StopArrivals> = { ...prev?.latest };
  for (const id of requestedIds) {
    const entry = response.stops[id];
    if (!entry) continue;
    latest[id] = entry;
    if (entry.ok) {
      good[id] = { data: entry, fetchedAtMs: receivedAtMs };
    }
  }
  return { good, latest, lastAttemptAtMs: receivedAtMs };
}

/** /api/arrivals 요청 자체가 실패했을 때 요청한 정류장만 실패로 표시하고, 기존 성공 값은 유지한다 */
export function mergeArrivalsRequestError(
  prev: ArrivalsSnapshot | undefined,
  requestedIds: string[],
  failedAtMs: number,
): ArrivalsSnapshot {
  const good = keepFreshGood(prev, failedAtMs);
  const latest: Record<string, StopArrivals> = { ...prev?.latest };
  for (const id of requestedIds) {
    latest[id] = { ok: false, error: NETWORK_ERROR };
  }
  return { good, latest, lastAttemptAtMs: failedAtMs };
}

/** 도착 정보를 요청할 정류장 ID. "failedOnly"는 실패·미수신 정류장만, "all"은 매칭된 전체 정류장을 돌려준다 */
export function arrivalsTargetStopIds(
  nodeIds: string[],
  snapshot: ArrivalsSnapshot | undefined,
  requestFailed: boolean,
  mode: "failedOnly" | "all",
): string[] {
  if (mode === "all" || requestFailed || !snapshot) return [...nodeIds];
  return nodeIds.filter((id) => {
    const entry = snapshot.latest[id];
    return !entry || !entry.ok;
  });
}

/** 경로 계산과 StaleBadge에 넘길 도착 정보 뷰를 만든다 */
export function resolveArrivalsView(
  nodeIds: string[],
  snapshot: ArrivalsSnapshot | undefined,
  requestFailed: boolean,
  nowMs: number,
): ArrivalsView {
  const latestAtMs = snapshot?.lastAttemptAtMs ?? 0;
  if (nodeIds.length === 0) {
    return {
      record: {},
      fetchedAtByStop: {},
      staleAtMs: latestAtMs,
      latestAtMs,
    };
  }
  if (!snapshot && !requestFailed) {
    return {
      record: undefined,
      fetchedAtByStop: {},
      staleAtMs: 0,
      latestAtMs: 0,
    };
  }

  const record: Record<string, StopArrivals> = {};
  const fetchedAtByStop: Record<string, number> = {};
  let oldestGoodMs = Infinity;

  for (const id of nodeIds) {
    const good = snapshot?.good[id];
    if (good && nowMs - good.fetchedAtMs < ARRIVALS_KEEP_MAX_MS) {
      record[id] = good.data;
      fetchedAtByStop[id] = good.fetchedAtMs;
      if (good.fetchedAtMs < oldestGoodMs) oldestGoodMs = good.fetchedAtMs;
      continue;
    }
    const latest = snapshot?.latest[id];
    // 만료된 ok: true 값은 fetchedAtByStop 없이 record에 들어가면 다른 정류장의 최신 시각으로 재계산되므로 넣지 않는다.
    // 새 응답이 올 때까지 해당 정류장은 "실시간 정보 없음"으로 표시한다.
    if (latest && !latest.ok) {
      record[id] = latest;
    } else if (requestFailed) {
      record[id] = { ok: false, error: NETWORK_ERROR };
    }
  }

  return {
    record,
    fetchedAtByStop,
    staleAtMs: Number.isFinite(oldestGoodMs) ? oldestGoodMs : latestAtMs,
    latestAtMs,
  };
}

/** 다시 시도로 회복될 수 있는 실패(matchFailed 또는 도착 정보 ok: false/요청 실패)가 있는지 판정한다 */
export function canRetryLiveRoutes(
  plan: RoutePlan | undefined,
  snapshot: ArrivalsSnapshot | undefined,
  requestFailed: boolean,
): boolean {
  if (!plan) return false;
  if (failedStopsOf(plan).length > 0) return true;
  const nodeIds = nodeIdsOf(plan);
  if (nodeIds.length === 0) return false;
  if (requestFailed) return true;
  if (!snapshot) return false;
  return nodeIds.some((id) => snapshot.latest[id]?.ok === false);
}

/** 다시 시도 전/후 상태를 비교해 토스트에 쓸 결과를 돌려준다 */
export function computeRetryOutcome(params: {
  beforeSnapshot: ArrivalsSnapshot | undefined;
  beforeRequestFailed: boolean;
  afterPlan: RoutePlan | undefined;
  afterSnapshot: ArrivalsSnapshot | undefined;
}): RetryOutcome {
  const { beforeSnapshot, beforeRequestFailed, afterPlan, afterSnapshot } =
    params;
  const stillRetryable = canRetryLiveRoutes(afterPlan, afterSnapshot, false);
  if (!stillRetryable) return "recovered";

  const afterIds = nodeIdsOf(afterPlan);
  const recoveredAny = afterIds.some((id) => {
    const wasOk =
      !beforeRequestFailed && beforeSnapshot?.latest[id]?.ok === true;
    const isOk = afterSnapshot?.latest[id]?.ok === true;
    return !wasOk && isOk;
  });
  return recoveredAny ? "partial" : "failed";
}
