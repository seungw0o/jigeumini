import { matchStops } from "@/apis/live/plan.server";
import {
  MAX_STOP_MATCH_TARGETS,
  parseStopMatchRequest,
} from "@/apis/live/stop-match";
import type { LiveErrorResponse, StopMatchResponse } from "@/apis/live/types";

const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  const body: unknown = await request.json().catch(() => null);
  const targets = parseStopMatchRequest(body);
  if (!targets) {
    return Response.json(
      {
        error: {
          code: "BAD_REQUEST",
          message: `stops must list 1-${MAX_STOP_MATCH_TARGETS} stops with name, position and routeNos`,
        },
      } satisfies LiveErrorResponse,
      { status: 400, headers: NO_STORE },
    );
  }

  const stops = await matchStops(targets);
  return Response.json({ stops } satisfies StopMatchResponse, {
    headers: NO_STORE,
  });
}
