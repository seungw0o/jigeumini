import type { ReactNode } from "react";
import { regionOf, type Region } from "@/shared/region";
import { busColor, isLiveTimed, isTight } from "@/utils/format";
import { buildRibbon, formatShortClock } from "@/utils/ribbon";
import type { RibbonMark, RibbonSegment, TransitRoute } from "@/utils/types";

type Variant = "compact" | "full";

const LABEL_GAP = 6;
const INNER_PADDING = 4;
/** 도착 끝을 흐리게 처리하는 폭(px). 도착은 예상이라 딱 떨어지는 점으로 그리지 않는다 */
const ARRIVE_FADE_PX = 14;

/** nominal: 라벨이 들어갈지 판단하는 기준 폭(px). 390px 폰에서 경로 카드 본문 / 상세 패널 본문 폭 */
const VARIANT = {
  compact: {
    nominal: 326,
    bar: "h-6",
    text: "text-2xs leading-none",
    textPx: 11,
    bus: "text-2xs leading-none",
    busPx: 11,
  },
  full: {
    nominal: 358,
    bar: "h-7",
    text: "text-xs leading-none",
    textPx: 12,
    bus: "text-xs leading-none",
    busPx: 13,
  },
} as const;

const HATCH =
  "bg-bg bg-[image:repeating-linear-gradient(135deg,var(--color-border-strong)_0_1px,transparent_1px_5px)]";

/** Pretendard 기준 대략 폭: 한글 1em, 숫자·라틴 0.62em, 콜론 0.32em, 공백 0.3em */
function estimateWidth(text: string, fontPx: number, bold = false): number {
  let em = 0;
  for (const ch of text) {
    if (/[\u3131-\u318e\uac00-\ud7a3]/.test(ch)) em += 1;
    else if (ch === " ") em += 0.3;
    else if (ch === ":") em += 0.32;
    else em += 0.62;
  }
  return em * fontPx * (bold ? 1.06 : 1);
}

function toPct(offset: number, total: number): number {
  return total > 0 ? (offset / total) * 100 : 0;
}

/** leaveIn: 배지와 같은 route.leaveInMinutes. 빠듯하면(1 미만) 출발 전 구간에 숫자를 적지 않는다 */
function innerLabelCandidates(
  seg: RibbonSegment,
  variant: Variant,
  leaveIn: number | null,
): string[] {
  const m = `${seg.minutes}분`;
  switch (seg.kind) {
    case "before":
      return leaveIn === null ? [] : [`출발 전 ${leaveIn}분`, `${leaveIn}분`];
    case "walk":
      return variant === "full" ? [`도보 ${m}`, m] : [m];
    case "stop":
      return [];
    case "transfer":
      return variant === "full" ? [`환승 대기 ${m}`, `환승 ${m}`, m] : [m];
    case "bus":
      // 구간 폭이 모자라면 탑승 시간부터 줄이고, 마지막엔 번호만 남긴다
      return seg.routeNo
        ? [`${seg.routeNo} · ${m}`, `${seg.routeNo} ${m}`, seg.routeNo]
        : [m];
  }
}

const SEGMENT_CLASS: Record<RibbonSegment["kind"], string> = {
  before: "bg-brand text-fg font-semibold",
  walk: "bg-walk text-walk-fg font-medium",
  stop: `${HATCH} text-fg-muted font-medium`,
  transfer: `${HATCH} text-fg-secondary font-semibold`,
  bus: "text-fg-inverse font-bold",
};

function Segment({
  seg,
  offset,
  total,
  isLast,
  variant,
  leaveIn,
  region,
}: {
  seg: RibbonSegment;
  offset: number;
  total: number;
  isLast: boolean;
  variant: Variant;
  leaveIn: number | null;
  region: Region | null;
}) {
  const colors =
    seg.kind === "bus" && seg.busType ? busColor(seg.busType, region) : null;
  const size = VARIANT[variant];
  const isBus = seg.kind === "bus";
  const fontPx = isBus ? size.busPx : size.textPx;
  const widthPx =
    (seg.minutes / total) * size.nominal - (isLast ? ARRIVE_FADE_PX * 2 : 1);
  const label = innerLabelCandidates(seg, variant, leaveIn).find(
    (text) =>
      estimateWidth(text, fontPx, isBus || seg.kind === "before") +
        INNER_PADDING <=
      widthPx,
  );
  const widthPct = toPct(seg.minutes, total);

  return (
    <div
      className={`absolute inset-y-0 flex items-center justify-center overflow-hidden whitespace-nowrap tabular ${isBus ? size.bus : size.text} ${SEGMENT_CLASS[seg.kind]}`}
      style={{
        left: `${toPct(offset, total)}%`,
        width: isLast ? `${widthPct}%` : `calc(${widthPct}% - 1px)`,
        backgroundColor: colors?.color,
        color: colors?.fg,
      }}
    >
      {label}
    </div>
  );
}

type Anchor = "start" | "center" | "end";

interface LabelSpec {
  key: string;
  pct: number;
  width: number;
  anchors: Anchor[];
}

interface Placement {
  className: string;
  style: { left?: string | number; right?: string | number };
}

/** 우선순위 순서로 받은 라벨을 겹치지 않게 배치. 자리가 없으면 버린다. 양 끝은 컨테이너 안으로 붙인다 */
function placeLabels(
  specs: LabelSpec[],
  nominal: number,
): Map<string, Placement> {
  const taken: Array<[number, number]> = [];
  const placed = new Map<string, Placement>();
  for (const spec of specs) {
    const x = (spec.pct / 100) * nominal;
    for (const anchor of spec.anchors) {
      let left =
        anchor === "start"
          ? x
          : anchor === "center"
            ? x - spec.width / 2
            : x - spec.width;
      let placement: Placement;
      if (left <= 0) {
        left = 0;
        placement = { className: "", style: { left: 0 } };
      } else if (left + spec.width >= nominal) {
        left = nominal - spec.width;
        placement = { className: "", style: { right: 0 } };
      } else if (anchor === "start") {
        placement = { className: "", style: { left: `${spec.pct}%` } };
      } else if (anchor === "end") {
        placement = { className: "", style: { right: `${100 - spec.pct}%` } };
      } else {
        placement = {
          className: "-translate-x-1/2",
          style: { left: `${spec.pct}%` },
        };
      }
      const right = left + spec.width;
      if (taken.some(([l, r]) => left < r + LABEL_GAP && right + LABEL_GAP > l))
        continue;
      taken.push([left, right]);
      placed.set(spec.key, placement);
      break;
    }
  }
  return placed;
}

function markKey(mark: RibbonMark, index: number): string {
  return `${mark.kind}-${index}`;
}

function PlacedLabel({
  placement,
  className,
  children,
}: {
  placement: Placement;
  className: string;
  children: ReactNode;
}) {
  return (
    <span
      className={`absolute whitespace-nowrap ${placement.className} ${className}`}
      style={placement.style}
    >
      {children}
    </span>
  );
}

function CompactTimes({
  marks,
  total,
  nominal,
}: {
  marks: RibbonMark[];
  total: number;
  nominal: number;
}) {
  const now = marks.find((m) => m.kind === "now");
  const leave = marks.find((m) => m.kind === "leave");
  const arrive = marks.find((m) => m.kind === "arrive");
  const items: Array<{
    mark: RibbonMark;
    text: string;
    anchors: Anchor[];
    node: ReactNode;
  }> = [];
  if (arrive) {
    const time = formatShortClock(arrive.time);
    items.push({
      mark: arrive,
      text: `약 ${time} 도착`,
      anchors: ["end"],
      node: (
        <>
          <span className="text-fg-muted">약</span>{" "}
          <span className="font-semibold text-fg">{time}</span>{" "}
          <span className="text-fg-muted">도착</span>
        </>
      ),
    });
  }
  if (leave) {
    const time = formatShortClock(leave.time);
    const immediate = leave.offset === 0;
    items.push({
      mark: leave,
      text: immediate ? "지금 바로 출발" : `${time} 전에 출발`,
      anchors: ["start", "center", "end"],
      node: (
        <span className="text-brand-ink">
          {immediate ? (
            <span className="font-semibold">지금 바로 출발</span>
          ) : (
            <>
              <span className="font-semibold">{time}</span> 전에 출발
            </>
          )}
        </span>
      ),
    });
  }
  if (now) {
    const time = formatShortClock(now.time);
    items.push({
      mark: now,
      text: `지금 ${time}`,
      anchors: ["start"],
      node: (
        <>
          <span className="text-fg-muted">지금</span>{" "}
          <span className="text-fg-secondary">{time}</span>
        </>
      ),
    });
  }

  const placed = placeLabels(
    items.map((item) => ({
      key: item.mark.kind,
      pct: toPct(item.mark.offset, total),
      width: estimateWidth(item.text, 13, true),
      anchors: item.anchors,
    })),
    nominal,
  );

  return (
    <div className="relative mt-1.5 h-4.5 text-xs tabular">
      {items.map((item) => {
        const placement = placed.get(item.mark.kind);
        return placement ? (
          <PlacedLabel
            key={item.mark.kind}
            placement={placement}
            className="top-0"
          >
            {item.node}
          </PlacedLabel>
        ) : null;
      })}
    </div>
  );
}

function fullPriority(mark: RibbonMark, boardIndex: number): number {
  if (mark.kind === "arrive") return 0;
  if (mark.kind === "leave") return 1;
  if (mark.kind === "board") return boardIndex === 0 ? 2 : 3 + boardIndex;
  return 100;
}

function Caption({ mark }: { mark: RibbonMark }) {
  switch (mark.kind) {
    case "now":
      return <span className="text-fg-muted">지금</span>;
    case "leave":
      return (
        <span className="font-semibold text-brand-ink">
          {mark.offset === 0 ? "지금 출발" : "출발"}
        </span>
      );
    case "board":
      return (
        <>
          <span className="font-bold text-fg-secondary">{mark.routeNo}</span>{" "}
          <span className="text-fg-muted">탑승</span>
        </>
      );
    case "arrive":
      return <span className="font-semibold text-fg">도착 예상</span>;
  }
}

function captionText(mark: RibbonMark): string {
  const leave = mark.offset === 0 ? "지금 출발" : "출발";
  return {
    now: "지금",
    leave,
    board: `${mark.routeNo} 탑승`,
    arrive: "도착 예상",
  }[mark.kind];
}

function fullTimeText(mark: RibbonMark): string {
  const time = formatShortClock(mark.time);
  if (mark.kind === "leave" && mark.offset > 0) return `${time} 전`;
  if (mark.kind === "arrive") return `약 ${time}`;
  return time;
}

const TIME_TONE: Record<RibbonMark["kind"], string> = {
  now: "text-fg-secondary",
  leave: "font-semibold text-brand-ink",
  board: "text-fg-secondary",
  arrive: "font-semibold text-fg",
};

function layoutFullLabels(marks: RibbonMark[], total: number, nominal: number) {
  let boardIndex = 0;
  const entries = marks.map((mark, i) => {
    const key = markKey(mark, i);
    const priority = fullPriority(
      mark,
      mark.kind === "board" ? boardIndex++ : 0,
    );
    const time = fullTimeText(mark);
    const width = Math.max(
      estimateWidth(captionText(mark), 11, true),
      estimateWidth(time, 12, true),
    );
    return { key, mark, priority, time, width };
  });
  const placed = placeLabels(
    [...entries]
      .sort((a, b) => a.priority - b.priority)
      .map((e) => ({
        key: e.key,
        pct: toPct(e.mark.offset, total),
        width: e.width,
        anchors: ["center", "start", "end"] as Anchor[],
      })),
    nominal,
  );
  return { entries, placed };
}

function Tick({ pct }: { pct: number }) {
  const style =
    pct <= 0 ? { left: 0 } : pct >= 100 ? { right: 0 } : { left: `${pct}%` };
  return (
    <span
      className={`absolute top-0 h-1 w-px bg-fg-subtle ${pct > 0 && pct < 100 ? "-translate-x-1/2" : ""}`}
      style={style}
    />
  );
}

function describe(seg: RibbonSegment, leaveIn: number | null): string {
  switch (seg.kind) {
    case "before":
      return leaveIn === null
        ? `${formatShortClock(seg.end)} 전에 출발`
        : `출발 전 ${leaveIn}분, ${formatShortClock(seg.end)} 전에 출발`;
    case "walk":
      return `도보 ${seg.minutes}분`;
    case "stop":
      return `${seg.stopName ?? "정류장"}에 여유 있게 도착`;
    case "transfer":
      return `환승 대기 ${seg.minutes}분`;
    case "bus":
      return `${seg.routeNo}번 ${formatShortClock(seg.start)}쯤 탑승, ${seg.minutes}분`;
  }
}

export function TimeRibbon({
  route,
  now,
  variant = "compact",
  className,
}: {
  route: TransitRoute;
  now: string;
  variant?: Variant;
  className?: string;
}) {
  const built = buildRibbon(route, now);
  const timed = isLiveTimed(route);
  const ribbon = timed
    ? built
    : { ...built, marks: built.marks.filter((m) => m.kind !== "leave") };
  const total = ribbon.totalMinutes;
  const size = VARIANT[variant];

  let offset = 0;
  const positioned = ribbon.segments.map((seg) => {
    const start = offset;
    offset += seg.minutes;
    return { seg, start };
  });

  const full =
    variant === "full"
      ? layoutFullLabels(ribbon.marks, total, size.nominal)
      : null;
  const hasBefore = ribbon.segments[0]?.kind === "before";
  const leaveIn = isTight(route) ? null : route.leaveInMinutes;
  const firstBus = route.legs.find((leg) => leg.kind === "bus");
  const region = firstBus ? regionOf(firstBus.boardStop.position) : null;

  return (
    <div className={`tracking-normal ${className ?? ""}`}>
      <div aria-hidden="true">
        {full && (
          <div className="relative mb-1 h-3.5 text-2xs">
            {full.entries.map((e) => {
              const placement = full.placed.get(e.key);
              return placement ? (
                <PlacedLabel
                  key={e.key}
                  placement={placement}
                  className="top-0"
                >
                  <Caption mark={e.mark} />
                </PlacedLabel>
              ) : null;
            })}
          </div>
        )}

        <div className={`relative ${size.bar}`}>
          <div
            className="absolute inset-0 overflow-hidden rounded-full bg-surface"
            style={{
              maskImage: `linear-gradient(to right, currentColor calc(100% - ${ARRIVE_FADE_PX}px), transparent)`,
            }}
          >
            {total > 0 &&
              positioned.map(({ seg, start }, i) => (
                <Segment
                  key={`${seg.kind}-${seg.start}`}
                  seg={seg}
                  offset={start}
                  total={total}
                  isLast={i === positioned.length - 1}
                  variant={variant}
                  leaveIn={leaveIn}
                  region={region}
                />
              ))}
          </div>
          <span className="absolute top-1/2 left-0 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-fg ring-2 ring-surface" />
        </div>

        {full ? (
          <div className="relative mt-0.5 h-5.5 text-xs leading-4 tabular">
            {full.entries
              .filter((e) => e.mark.kind !== "now" && e.mark.kind !== "arrive")
              .map((e) => (
                <Tick key={`tick-${e.key}`} pct={toPct(e.mark.offset, total)} />
              ))}
            {full.entries.map((e) => {
              const placement = full.placed.get(e.key);
              return placement ? (
                <PlacedLabel
                  key={e.key}
                  placement={placement}
                  className={`top-1.5 ${TIME_TONE[e.mark.kind]}`}
                >
                  {e.time}
                </PlacedLabel>
              ) : null;
            })}
          </div>
        ) : (
          <CompactTimes
            marks={ribbon.marks}
            total={total}
            nominal={size.nominal}
          />
        )}
      </div>

      <ol className="sr-only">
        <li>지금 {formatShortClock(ribbon.now)}</li>
        {timed && !hasBefore && <li>지금 바로 출발</li>}
        {ribbon.segments.map((seg) => (
          <li key={`${seg.kind}-${seg.start}`}>{describe(seg, leaveIn)}</li>
        ))}
        <li>약 {formatShortClock(route.arriveAt)} 도착 예상</li>
      </ol>
    </div>
  );
}
