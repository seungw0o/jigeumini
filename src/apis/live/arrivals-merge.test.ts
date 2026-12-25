import { describe, expect, test } from "vitest";
import type { DaejeonArrival } from "../daejeon/types";
import {
  ARRIVALS_KEEP_MAX_MS,
  arrivalsTargetStopIds,
  canRetryLiveRoutes,
  computeRetryOutcome,
  mergeArrivalsRequestError,
  mergeArrivalsResponse,
  resolveArrivalsView,
} from "./arrivals-merge";
import type {
  ArrivalsResponse,
  PlannedBusLeg,
  PlannedStop,
  RoutePlan,
  StopArrivals,
} from "./types";

const POS = { lat: 36.39, lng: 127.36 };
const T1 = 1_000_000;
const T2 = T1 + 25_000;

const arrival = (routeNo: string, etaSeconds: number): DaejeonArrival => ({
  routeCd: `30000${routeNo}`,
  routeNo,
  routeType: "trunk",
  destination: "종점",
  stopNodeId: "8001318",
  arsId: "43420",
  stopName: "정류장",
  plateNo: null,
  lastStopNodeId: null,
  runType: "normal",
  state: {
    kind: "approaching",
    phase: "minutesAway",
    etaSeconds,
    stopsAway: 3,
  },
  infoAt: null,
});

const ok = (...arrivals: DaejeonArrival[]): StopArrivals => ({
  ok: true,
  arrivals,
});
const fail: StopArrivals = {
  ok: false,
  error: { code: "TIMEOUT", message: "timeout" },
};

function response(
  stops: Record<string, StopArrivals>,
  iso = "2026-12-23T04:00:00Z",
): ArrivalsResponse {
  return { fetchedAt: iso, stops };
}

function stop(name: string, extra: Partial<PlannedStop> = {}): PlannedStop {
  return { name, position: POS, nodeId: null, arsId: null, ...extra };
}

function plan(...boards: PlannedStop[]): RoutePlan {
  const end = { name: "끝", position: POS };
  return {
    origin: end,
    destination: end,
    routes: boards.map((board, i) => ({
      id: `l${i}`,
      fare: 1500,
      transferCount: 0,
      totalSeconds: 900,
      legs: [
        {
          kind: "bus",
          routeNos: ["318"],
          busType: "trunk",
          seconds: 600,
          distanceM: 3000,
          stopCount: 5,
          board,
          alight: stop("하차"),
          path: [POS],
        } satisfies PlannedBusLeg,
      ],
    })),
  };
}

describe("mergeArrivalsResponse and resolveArrivalsView", () => {
  test("keeps a good stop and its own received time when a later fetch fails for that stop", () => {
    const first = mergeArrivalsResponse(
      undefined,
      ["A", "B"],
      response({ A: ok(arrival("318", 600)), B: fail }),
      T1,
    );
    const second = mergeArrivalsResponse(
      first,
      ["A", "B"],
      response({ A: fail, B: ok(arrival("604", 300)) }),
      T2,
    );

    const view = resolveArrivalsView(["A", "B"], second, false, T2);
    expect(view.record?.A).toEqual(ok(arrival("318", 600)));
    expect(view.record?.B).toEqual(ok(arrival("604", 300)));
    expect(view.fetchedAtByStop).toEqual({ A: T1, B: T2 });
    expect(view.staleAtMs).toBe(T1);
    expect(view.latestAtMs).toBe(T2);
    expect(second.latest.A.ok).toBe(false);
    expect(second.latest.B.ok).toBe(true);
  });

  test("keeps good stops when the whole /api/arrivals request fails", () => {
    const first = mergeArrivalsResponse(
      undefined,
      ["A", "B"],
      response({ A: ok(arrival("318", 600)), B: ok(arrival("604", 300)) }),
      T1,
    );
    const failed = mergeArrivalsRequestError(first, ["B"], T2);
    const view = resolveArrivalsView(["A", "B"], failed, false, T2);

    expect(view.record?.A).toEqual(ok(arrival("318", 600)));
    expect(view.record?.B).toEqual(ok(arrival("604", 300)));
    expect(view.fetchedAtByStop).toEqual({ A: T1, B: T1 });
    expect(failed.latest.A.ok).toBe(true);
    expect(failed.latest.B.ok).toBe(false);
  });

  test("expires a kept good stop after ARRIVALS_KEEP_MAX_MS and falls back to the latest error", () => {
    const first = mergeArrivalsResponse(
      undefined,
      ["A"],
      response({ A: ok(arrival("318", 600)) }),
      T1,
    );
    const expiredAt = T1 + ARRIVALS_KEEP_MAX_MS;
    const second = mergeArrivalsResponse(
      first,
      ["A"],
      response({ A: fail }),
      expiredAt,
    );

    const view = resolveArrivalsView(["A"], second, false, expiredAt);
    expect(view.record?.A).toEqual(fail);
    expect(view.fetchedAtByStop).toEqual({});
    expect(view.staleAtMs).toBe(expiredAt);
  });

  test("never exposes an expired ok stop without its own received time", () => {
    const first = mergeArrivalsResponse(
      undefined,
      ["A"],
      response({ A: ok(arrival("318", 600)) }),
      T1,
    );
    const refreshedAt = T1 + ARRIVALS_KEEP_MAX_MS;
    const withFreshB = mergeArrivalsResponse(
      first,
      ["B"],
      response({ B: ok(arrival("604", 300)) }),
      refreshedAt,
    );

    const view = resolveArrivalsView(
      ["A", "B"],
      withFreshB,
      false,
      refreshedAt,
    );
    expect(view.record?.A).toBeUndefined();
    expect(view.fetchedAtByStop.A).toBeUndefined();
    expect(view.record?.B).toEqual(ok(arrival("604", 300)));
    expect(view.fetchedAtByStop.B).toBe(refreshedAt);
    expect(view.staleAtMs).toBe(refreshedAt);
  });

  test("keeps already received stops visible while newly matched stops have not arrived yet", () => {
    const first = mergeArrivalsResponse(
      undefined,
      ["A"],
      response({ A: ok(arrival("318", 600)) }),
      T1,
    );
    const view = resolveArrivalsView(["A", "B"], first, false, T2);
    expect(view.record?.A).toEqual(ok(arrival("318", 600)));
    expect(view.record?.B).toBeUndefined();
    expect(view.fetchedAtByStop).toEqual({ A: T1 });
    expect(view.staleAtMs).toBe(T1);
  });
});

describe("arrivalsTargetStopIds", () => {
  test("requests only stops that failed or were never received (including newly matched ones)", () => {
    const snapshot = mergeArrivalsResponse(
      undefined,
      ["A", "B"],
      response({ A: ok(arrival("318", 600)), B: fail }),
      T1,
    );
    expect(
      arrivalsTargetStopIds(["A", "B", "C"], snapshot, false, "failedOnly"),
    ).toEqual(["B", "C"]);
  });

  test("requests every matched stop in all mode and none when no stop is matched", () => {
    const snapshot = mergeArrivalsResponse(
      undefined,
      ["A", "B"],
      response({ A: ok(arrival("318", 600)), B: fail }),
      T1,
    );
    expect(
      arrivalsTargetStopIds(["A", "B", "C"], snapshot, false, "all"),
    ).toEqual(["A", "B", "C"]);
    expect(arrivalsTargetStopIds([], snapshot, false, "all")).toEqual([]);
    expect(arrivalsTargetStopIds([], snapshot, true, "failedOnly")).toEqual([]);
  });

  test("requests a stop whose latest refresh failed even when an old good value is kept", () => {
    const first = mergeArrivalsResponse(
      undefined,
      ["A", "B"],
      response({ A: ok(arrival("318", 600)), B: ok(arrival("604", 300)) }),
      T1,
    );
    const second = mergeArrivalsResponse(
      first,
      ["A", "B"],
      response({ A: fail, B: ok(arrival("604", 280)) }),
      T2,
    );
    expect(
      arrivalsTargetStopIds(["A", "B"], second, false, "failedOnly"),
    ).toEqual(["A"]);
  });

  test("requests every stop when the query itself failed", () => {
    expect(
      arrivalsTargetStopIds(["A", "B"], undefined, true, "failedOnly"),
    ).toEqual(["A", "B"]);
  });
});

describe("canRetryLiveRoutes", () => {
  test("returns true for matchFailed stops", () => {
    const p = plan(
      stop("정상", { nodeId: "A" }),
      stop("실패", { matchFailed: true }),
    );
    const snapshot = mergeArrivalsResponse(
      undefined,
      ["A"],
      response({ A: ok(arrival("318", 600)) }),
      T1,
    );
    expect(canRetryLiveRoutes(p, snapshot, false)).toBe(true);
  });

  test("returns true for partial arrivals ok: false and full request error", () => {
    const p = plan(
      stop("정상", { nodeId: "A" }),
      stop("실패", { nodeId: "B" }),
    );
    const snapshot = mergeArrivalsResponse(
      undefined,
      ["A", "B"],
      response({ A: ok(arrival("318", 600)), B: fail }),
      T1,
    );
    expect(canRetryLiveRoutes(p, snapshot, false)).toBe(true);
    expect(canRetryLiveRoutes(p, undefined, true)).toBe(true);
  });

  test("returns false for noBus, confirmed-none, and Seoul stop answering without the route", () => {
    const p = plan(
      stop("없음"),
      stop("대전노선없음", { nodeId: "8001318" }),
      stop("서울광역버스", { nodeId: "seoul:02004" }),
    );
    const snapshot = mergeArrivalsResponse(
      undefined,
      ["8001318", "seoul:02004"],
      response({
        "8001318": ok(),
        "seoul:02004": ok(arrival("421", 600)),
      }),
      T1,
    );
    expect(canRetryLiveRoutes(p, snapshot, false)).toBe(false);
  });
});

describe("computeRetryOutcome", () => {
  const p = plan(stop("A", { nodeId: "A" }), stop("B", { nodeId: "B" }));

  test("reports recovered when all failures clear", () => {
    const before = mergeArrivalsResponse(
      undefined,
      ["A", "B"],
      response({ A: fail, B: fail }),
      T1,
    );
    const after = mergeArrivalsResponse(
      before,
      ["A", "B"],
      response({ A: ok(arrival("318", 600)), B: ok(arrival("604", 300)) }),
      T2,
    );
    expect(
      computeRetryOutcome({
        beforeSnapshot: before,
        beforeRequestFailed: false,
        afterPlan: p,
        afterSnapshot: after,
      }),
    ).toBe("recovered");
  });

  test("reports partial when some stops recovered and others still failed", () => {
    const before = mergeArrivalsResponse(
      undefined,
      ["A", "B"],
      response({ A: fail, B: fail }),
      T1,
    );
    const after = mergeArrivalsResponse(
      before,
      ["A", "B"],
      response({ A: ok(arrival("318", 600)), B: fail }),
      T2,
    );
    expect(
      computeRetryOutcome({
        beforeSnapshot: before,
        beforeRequestFailed: false,
        afterPlan: p,
        afterSnapshot: after,
      }),
    ).toBe("partial");
  });

  test("reports failed when nothing recovered", () => {
    const before = mergeArrivalsResponse(
      undefined,
      ["A", "B"],
      response({ A: ok(arrival("318", 600)), B: fail }),
      T1,
    );
    const after = mergeArrivalsResponse(
      before,
      ["B"],
      response({ B: fail }),
      T2,
    );
    expect(
      computeRetryOutcome({
        beforeSnapshot: before,
        beforeRequestFailed: false,
        afterPlan: p,
        afterSnapshot: after,
      }),
    ).toBe("failed");
  });
});
