// 다시 시도할 때 매칭에 실패한 승차 정류장만 다시 묻는 POST /api/stops/match의 순수 함수.
// 서버는 요청 본문을 검사하고, 클라이언트는 보낼 정류장을 고르고 결과를 캐시된 RoutePlan에 합친다.

import type { LatLng } from "@/utils/types";
import type {
  PlannedStop,
  RoutePlan,
  StopMatch,
  StopMatchTarget,
} from "./types";

/** 요청 하나에 담을 수 있는 정류장 수. 정류장마다 바깥 API를 부르므로 막아 둔다(서울은 정류장당 최대 5번) */
export const MAX_STOP_MATCH_TARGETS = 20;
const MAX_STOP_NAME_LENGTH = 100;
const MAX_ROUTE_NOS = 30;
const MAX_ROUTE_NO_LENGTH = 20;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.length <= max;
const isNumberIn = (
  value: unknown,
  min: number,
  max: number,
): value is number =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= min &&
  value <= max;

/** 요청 본문 { stops: [{ name, position: { lat, lng }, routeNos }] }. 모양이 틀리거나 정류장이 0개, 또는 너무 많으면 null */
export function parseStopMatchRequest(body: unknown): StopMatchTarget[] | null {
  if (!isRecord(body) || !Array.isArray(body.stops)) return null;
  const { stops } = body;
  if (stops.length === 0 || stops.length > MAX_STOP_MATCH_TARGETS) return null;
  const targets = stops.map(parseTarget);
  return targets.every((target) => target !== null) ? targets : null;
}

function parseTarget(value: unknown): StopMatchTarget | null {
  if (!isRecord(value) || !isText(value.name, MAX_STOP_NAME_LENGTH))
    return null;
  const { position, routeNos } = value;
  if (
    !isRecord(position) ||
    !isNumberIn(position.lat, -90, 90) ||
    !isNumberIn(position.lng, -180, 180)
  )
    return null;
  if (
    !Array.isArray(routeNos) ||
    routeNos.length === 0 ||
    routeNos.length > MAX_ROUTE_NOS ||
    !routeNos.every((no) => isText(no, MAX_ROUTE_NO_LENGTH))
  )
    return null;
  return {
    name: value.name,
    position: { lat: position.lat, lng: position.lng },
    routeNos,
  };
}

// 같은 승차 정류장(이름, 좌표, 노선)이 여러 경로에 나오므로 한 번만 보내고, 결과를 다시 같은 키로 찾아 채운다
function targetKey(
  stop: { name: string; position: LatLng },
  routeNos: string[],
) {
  return `${stop.name}@${stop.position.lat},${stop.position.lng}|${routeNos.join(",")}`;
}

/** 매칭에 실패한 승차 정류장을 중복 없이, 최대 MAX_STOP_MATCH_TARGETS개. 나머지는 다음에 누를 때 묻는다 */
export function failedStopsOf(plan: RoutePlan): StopMatchTarget[] {
  const targets = new Map<string, StopMatchTarget>();
  for (const route of plan.routes) {
    for (const leg of route.legs) {
      if (leg.kind !== "bus" || !leg.board.matchFailed) continue;
      const { name, position } = leg.board;
      targets.set(targetKey(leg.board, leg.routeNos), {
        name,
        position,
        routeNos: leg.routeNos,
      });
    }
  }
  return [...targets.values()].slice(0, MAX_STOP_MATCH_TARGETS);
}

/** 다시 매칭한 결과를 승차 정류장에 채운다. 경로 순서와 id는 그대로 두고,
 * 또 호출이 실패해 아무것도 못 받은 정류장은 원래 값(서울은 확인 못 한 가장 가까운 후보일 수 있다)을 남긴다 */
export function mergeStopMatches(
  plan: RoutePlan,
  targets: StopMatchTarget[],
  matches: StopMatch[],
): RoutePlan {
  const byKey = new Map<string, StopMatch | undefined>(
    targets.map((target, i) => [
      targetKey(target, target.routeNos),
      matches[i],
    ]),
  );
  const merged = (board: PlannedStop, routeNos: string[]): PlannedStop => {
    const match = board.matchFailed
      ? byKey.get(targetKey(board, routeNos))
      : undefined;
    if (!match || (match.matchFailed && match.nodeId === null)) return board;
    return { ...board, ...match };
  };
  return {
    ...plan,
    routes: plan.routes.map((route) => ({
      ...route,
      legs: route.legs.map((leg) =>
        leg.kind === "bus"
          ? { ...leg, board: merged(leg.board, leg.routeNos) }
          : leg,
      ),
    })),
  };
}
