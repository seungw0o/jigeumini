import { describe, expect, test } from "vitest";
import {
  failedStopsOf,
  MAX_STOP_MATCH_TARGETS,
  mergeStopMatches,
  parseStopMatchRequest,
} from "./stop-match";
import type {
  PlannedBusLeg,
  PlannedStop,
  RoutePlan,
  StopMatchTarget,
} from "./types";

const POS = { lat: 36.39, lng: 127.36 };
const TARGET: StopMatchTarget = {
  name: "대덕대학교",
  position: POS,
  routeNos: ["318"],
};

function stop(name: string, extra: Partial<PlannedStop> = {}): PlannedStop {
  return { name, position: POS, nodeId: null, arsId: null, ...extra };
}

function bus(board: PlannedStop, routeNos = ["318"]): PlannedBusLeg {
  return {
    kind: "bus",
    routeNos,
    busType: "trunk",
    seconds: 600,
    distanceM: 3000,
    stopCount: 5,
    board,
    alight: stop("하차"),
    path: [POS],
  };
}

function plan(...legs: PlannedBusLeg[]): RoutePlan {
  const end = { name: "끝", position: POS };
  return {
    origin: end,
    destination: end,
    routes: legs.map((leg, i) => ({
      id: `l${i}`,
      fare: 1500,
      transferCount: 0,
      totalSeconds: 900,
      legs: [leg],
    })),
  };
}

const boards = (p: RoutePlan) =>
  p.routes.map((route) => (route.legs[0] as PlannedBusLeg).board);

describe("parseStopMatchRequest", () => {
  test("accepts stops with name, position and routeNos", () => {
    expect(parseStopMatchRequest({ stops: [TARGET] })).toEqual([TARGET]);
  });

  test("rejects an empty list and more than the cap", () => {
    expect(parseStopMatchRequest({ stops: [] })).toBeNull();
    const many = Array.from(
      { length: MAX_STOP_MATCH_TARGETS + 1 },
      () => TARGET,
    );
    expect(parseStopMatchRequest({ stops: many })).toBeNull();
    expect(
      parseStopMatchRequest({ stops: many.slice(0, MAX_STOP_MATCH_TARGETS) }),
    ).toHaveLength(MAX_STOP_MATCH_TARGETS);
  });

  test("accepts up to 30 routeNos and rejects 31", () => {
    const routes = (count: number) =>
      Array.from({ length: count }, (_, i) => String(100 + i));
    const eleven = { ...TARGET, routeNos: routes(11) };
    const thirty = { ...TARGET, routeNos: routes(30) };
    const thirtyOne = { ...TARGET, routeNos: routes(31) };
    expect(parseStopMatchRequest({ stops: [eleven] })).toEqual([eleven]);
    expect(parseStopMatchRequest({ stops: [thirty] })).toEqual([thirty]);
    expect(parseStopMatchRequest({ stops: [thirtyOne] })).toBeNull();
  });

  test("rejects a bad shape anywhere in the list", () => {
    for (const bad of [
      null,
      { stops: "x" },
      { stops: [{ ...TARGET, name: " " }] },
      { stops: [{ ...TARGET, position: { lat: 91, lng: 127 } }] },
      { stops: [{ ...TARGET, position: { lat: "36", lng: 127 } }] },
      { stops: [{ ...TARGET, routeNos: [] }] },
      { stops: [{ ...TARGET, routeNos: [318] }] },
      { stops: [TARGET, { name: "A" }] },
    ])
      expect(parseStopMatchRequest(bad)).toBeNull();
  });
});

describe("failedStopsOf", () => {
  test("lists failed boarding stops once, skipping matched and confirmed-none stops", () => {
    const failed = stop("대덕대학교", { matchFailed: true });
    const targets = failedStopsOf(
      plan(
        bus(failed),
        bus({ ...failed }),
        bus(failed, ["606"]),
        bus(stop("매칭됨", { nodeId: "8001318" })),
        bus(stop("없음")),
      ),
    );
    expect(targets).toEqual([TARGET, { ...TARGET, routeNos: ["606"] }]);
  });
});

describe("mergeStopMatches", () => {
  const failed = stop("대덕대학교", { matchFailed: true });

  test("fills every leg of the stop and keeps route order and ids", () => {
    const before = plan(
      bus(stop("다른곳", { nodeId: "8000001" })),
      bus(failed),
      bus(failed),
    );
    const after = mergeStopMatches(
      before,
      [TARGET],
      [{ nodeId: "8001318", arsId: "43420", matchFailed: false }],
    );
    expect(after.routes.map((route) => route.id)).toEqual(["l0", "l1", "l2"]);
    expect(boards(after)).toEqual([
      stop("다른곳", { nodeId: "8000001" }),
      stop("대덕대학교", {
        nodeId: "8001318",
        arsId: "43420",
        matchFailed: false,
      }),
      stop("대덕대학교", {
        nodeId: "8001318",
        arsId: "43420",
        matchFailed: false,
      }),
    ]);
    expect(boards(before)[1]).toEqual(failed);
  });

  test("keeps the stop as it was when the lookup failed again", () => {
    const provisional = stop("서울역", {
      nodeId: "seoul:02004",
      arsId: "02004",
      matchFailed: true,
    });
    const target = { ...TARGET, name: "서울역" };
    const before = plan(bus(provisional), bus(failed));
    const after = mergeStopMatches(
      before,
      [target, TARGET],
      [
        { nodeId: null, arsId: null, matchFailed: true },
        { nodeId: null, arsId: null, matchFailed: true },
      ],
    );
    expect(after).toEqual(before);
  });

  test("stores confirmed-none so the stop is not asked again", () => {
    const after = mergeStopMatches(
      plan(bus(failed)),
      [TARGET],
      [{ nodeId: null, arsId: null, matchFailed: false }],
    );
    expect(failedStopsOf(after)).toEqual([]);
    expect(boards(after)[0].nodeId).toBeNull();
  });
});
