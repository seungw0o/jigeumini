import "server-only";

import { regionOf, seoulStopId } from "@/shared/region";
import { isApiError } from "../errors";
import { getTransitRoutes } from "../kakao/kakao.server";
import {
  matchStop,
  normalizeSeoulStopName,
  pickServedCandidate,
  sameNameCandidates,
} from "../matching";
import { getSeoulArrivals, getSeoulStationsNear } from "../seoul/seoul.server";
import { findNearbyStops } from "../tago/tago.server";
import { stopKey, toPlannedRoutes } from "./plan";
import type {
  PlannedStop,
  RouteEnd,
  RoutePlan,
  StopMatch,
  StopMatchTarget,
} from "./types";

/** 지역이 붙은 정류장 ID(대전 BUS_NODE_ID, 서울 "seoul:<ARS>")와 ARS */
interface ResolvedStop {
  stopId: string;
  arsId: string | null;
}

/** complete가 false면 확인을 다 못 했다(서울 도착 정보 호출 일부 실패). match는 그때까지 고른 후보 */
interface StopResolution {
  match: ResolvedStop | null;
  complete: boolean;
}

/** 같은 메모 키를 쓰는 승차 정류장들. 한 번만 묻고 결과를 모두에 채운다 */
interface BoardGroup {
  stops: PlannedStop[];
  routeNos: string[];
}

// 정류장은 움직이지 않으니 매칭 결과를 프로세스 메모리에 둔다. 서버가 다시 뜨면 비고, 외부 캐시는 없다.
// null은 "주변에 같은 이름 정류장이 확실히 없음"이다. 호출 실패는 저장하지 않아 다음 요청에서 다시 묻는다.
// 서울은 같은 자리 승강장을 노선으로 가르므로 키에 노선 번호를 붙인다.
const stopMemo = new Map<string, ResolvedStop | null>();
const STOP_MEMO_LIMIT = 2000;
const SEOUL_SEARCH_RADIUS_M = 200;
const TAGO_PLAN_TIMEOUT_MS = 4000;
const TAGO_RETRY_TIMEOUT_MS = 8000;

export async function getRoutePlan(
  origin: RouteEnd,
  destination: RouteEnd,
): Promise<RoutePlan> {
  const result = await getTransitRoutes(
    {
      origin: origin.position,
      destination: destination.position,
      originName: origin.name,
      destinationName: destination.name,
    },
    { timeoutMs: 8000 },
  );
  const routes = toPlannedRoutes(result, origin, destination);

  const boards = new Map<string, BoardGroup>();
  for (const route of routes) {
    for (const leg of route.legs) {
      if (leg.kind === "bus") addBoard(boards, leg.board, leg.routeNos);
    }
  }
  await fillStops(boards, TAGO_PLAN_TIMEOUT_MS);

  return { origin, destination, routes };
}

/** 다시 시도할 때 매칭에 실패한 승차 정류장만 다시 묻는다(카카오는 부르지 않는다). 결과는 targets와 같은 순서 */
export async function matchStops(
  targets: StopMatchTarget[],
): Promise<StopMatch[]> {
  const stops = targets.map(({ name, position }): PlannedStop => ({
    name,
    position,
    nodeId: null,
    arsId: null,
  }));
  const boards = new Map<string, BoardGroup>();
  targets.forEach((target, i) => addBoard(boards, stops[i], target.routeNos));
  // 실측에서 TAGO가 4.0~5.4초 걸려 4초로는 다시 시도해도 대부분 실패했으므로 재시도 경로만 8초로 둔다
  await fillStops(boards, TAGO_RETRY_TIMEOUT_MS);
  return stops.map(({ nodeId, arsId, matchFailed }) => ({
    nodeId,
    arsId,
    matchFailed: matchFailed === true,
  }));
}

function addBoard(
  boards: Map<string, BoardGroup>,
  stop: PlannedStop,
  routeNos: string[],
): void {
  const key = memoKey(stop, routeNos);
  const group = boards.get(key) ?? { stops: [], routeNos };
  group.stops.push(stop);
  boards.set(key, group);
}

// 호출이 실패하거나(ApiError) 확인을 다 못 하면 matchFailed를 붙여, 경로는 그대로 돌려주고 다시 시도할 때 이 정류장만 다시 묻게 한다.
// ApiError가 아닌 에러는 코드 버그라 다시 물어도 나아지지 않으므로 그대로 던진다
async function fillStops(
  boards: Map<string, BoardGroup>,
  tagoTimeoutMs: number,
): Promise<void> {
  await Promise.all(
    [...boards.entries()].map(async ([key, group]) => {
      const { match, complete } = await resolveStop(
        key,
        group,
        tagoTimeoutMs,
      ).catch((error: unknown): StopResolution => {
        if (!isApiError(error)) throw error;
        return { match: null, complete: false };
      });
      for (const stop of group.stops) {
        stop.nodeId = match?.stopId ?? null;
        stop.arsId = match?.arsId ?? null;
        if (!complete) stop.matchFailed = true;
      }
    }),
  );
}

function memoKey(stop: PlannedStop, routeNos: string[]): string {
  const key = stopKey(stop);
  return regionOf(stop.position) === "seoul"
    ? `seoul|${key}|${[...routeNos].sort().join(",")}`
    : key;
}

async function resolveStop(
  key: string,
  group: BoardGroup,
  tagoTimeoutMs: number,
): Promise<StopResolution> {
  const target = group.stops[0];
  const { routeNos } = group;
  const cached = stopMemo.get(key);
  if (cached !== undefined) return { match: cached, complete: true };
  // 대전·서울 밖은 물어볼 곳이 없어 "확실히 없음"(complete)으로 둔다. 다시 물어도 결과가 같다
  const region = regionOf(target.position);
  let match: ResolvedStop | null = null;
  let complete = true;
  if (region === "daejeon") {
    const found = matchStop(
      target,
      await findNearbyStops(target.position, { timeoutMs: tagoTimeoutMs }),
    );
    match = found && { stopId: found.daejeonNodeId, arsId: found.arsId };
  } else if (region === "seoul") {
    const stations = await getSeoulStationsNear(
      target.position,
      SEOUL_SEARCH_RADIUS_M,
    );
    const candidates = sameNameCandidates(
      target,
      stations.map((s) => ({
        stopId: seoulStopId(s.arsId),
        arsId: s.arsId,
        name: s.name,
        position: s.position,
      })),
      normalizeSeoulStopName,
    );
    const picked = await pickServedCandidate(candidates, routeNos, (c) =>
      getSeoulArrivals(c.arsId ?? ""),
    );
    match = picked.candidate && {
      stopId: picked.candidate.stopId,
      arsId: picked.candidate.arsId,
    };
    complete = picked.complete;
  }
  if (!complete) return { match, complete };
  if (stopMemo.size >= STOP_MEMO_LIMIT) stopMemo.clear();
  stopMemo.set(key, match);
  return { match, complete };
}
