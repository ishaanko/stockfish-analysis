import { useEffect, useRef } from "react";
import type { Color, GameMove, LineMove } from "../protocol";
import {
  formatEval,
  GLYPH,
  type Judgement,
  type MoveReport,
  type PlayerSummary,
  type PositionEval,
} from "./analysis";
import { formatClock, formatSpent, linePrefix, moveNumber } from "./format";
import { cn } from "@/lib/utils";

export const judgementText = (j: Judgement | undefined) =>
  j === "best"
    ? "text-best"
    : j === "inaccuracy"
      ? "text-inaccuracy"
      : j === "mistake"
        ? "text-mistake"
        : j === "blunder"
          ? "text-blunder"
          : "";

const LABEL: Record<Judgement, string> = {
  best: "Best move",
  good: "Good",
  inaccuracy: "Inaccuracy",
  mistake: "Mistake",
  blunder: "Blunder",
};

/** Name, rating, live accuracy and clock for one side, shown above/below the board. */
export function PlayerStrip(props: {
  color: Color;
  name: string;
  elo?: string;
  accuracy: number | null;
  clock?: number;
  toMove: boolean;
}) {
  return (
    <div className="flex h-7 items-center gap-2">
      <span className={cn("size-2.5 rounded-full border", props.color === "w" ? "bg-white" : "bg-black border-neutral-500")} />
      <span className="truncate font-semibold">{props.name}</span>
      {props.elo && <span className="text-muted-foreground">{props.elo}</span>}
      {props.accuracy != null && <span className="font-mono text-muted-foreground">{props.accuracy.toFixed(1)}%</span>}
      {props.clock != null && (
        <span
          className={cn(
            "ml-auto rounded-sm px-1.5 py-0.5 font-mono text-[13px]",
            props.toMove ? "bg-foreground text-background" : "bg-secondary text-muted-foreground",
          )}
        >
          {formatClock(props.clock)}
        </span>
      )}
    </div>
  );
}

const COUNTED: Judgement[] = ["best", "inaccuracy", "mistake", "blunder"];

/** Per-player accuracy, ACPL and judgement counts. Counts jump to that player's next such move. */
export function Summary(props: {
  names: Record<Color, string>;
  summary: Record<Color, PlayerSummary>;
  onJump: (color: Color, j: Judgement) => void;
}) {
  return (
    <table className="w-full text-right">
      <thead className="text-muted-foreground">
        <tr className="[&>th]:pb-1 [&>th]:font-normal">
          <th />
          <th>Accuracy</th>
          <th>ACPL</th>
          <th className="text-best">Best</th>
          <th className="text-inaccuracy">?!</th>
          <th className="text-mistake">?</th>
          <th className="text-blunder">??</th>
        </tr>
      </thead>
      <tbody>
        {(["w", "b"] as const).map((c) => {
          const s = props.summary[c];
          return (
            <tr key={c}>
              <td className="max-w-0 truncate pr-2 text-left">{props.names[c]}</td>
              <td className="w-20 font-mono text-[15px] font-bold">{s.accuracy != null ? s.accuracy.toFixed(1) : "-"}</td>
              <td className="w-14 font-mono">{s.acpl ?? "-"}</td>
              {COUNTED.map((j) => (
                <td key={j} className="w-10">
                  <button
                    type="button"
                    disabled={!s.counts[j]}
                    onClick={() => props.onJump(c, j)}
                    className={cn(
                      "w-8 rounded-sm py-0.5 text-right font-mono hover:bg-accent disabled:text-neutral-600 disabled:hover:bg-transparent",
                      s.counts[j] ? judgementText(j) : "",
                    )}
                  >
                    {s.counts[j]}
                  </button>
                </td>
              ))}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** A clickable engine line; `active` highlights the move being previewed. */
function Line(props: { fen: string; line: LineMove[]; active: number | null; onPick: (idx: number) => void }) {
  return (
    <div className="flex flex-wrap gap-x-0.5 font-mono text-xs leading-5">
      {props.line.map((m, k) => (
        <button
          key={k}
          type="button"
          onClick={() => props.onPick(k)}
          className={cn(
            "rounded-sm px-1 hover:bg-accent",
            k === props.active ? "bg-cursor text-white" : k === 0 ? "text-foreground" : "text-muted-foreground",
          )}
        >
          <span className="mr-0.5 text-neutral-500">{linePrefix(props.fen, k)}</span>
          {m.san}
        </button>
      ))}
    </div>
  );
}

/** Eval and engine line for the shown position, plus the verdict on the move that led here. */
export function EnginePanel(props: {
  position: PositionEval | undefined;
  positionFen: string;
  move: { label: string; report: MoveReport | undefined } | null;
  /** Line from the position before the current move (to show the better alternative). */
  previous: { fen: string; line: LineMove[] } | null;
  preview: { which: "current" | "previous"; idx: number } | null;
  onPreview: (which: "current" | "previous", idx: number) => void;
}) {
  const { position, move, preview } = props;
  const report = move?.report;
  const showBest = report && report.judgement !== "best" && report.judgement !== "good" && report.best;
  return (
    <div className="flex min-h-24 flex-col gap-1 border-y py-2">
      <div className="flex items-baseline gap-2">
        <span className="font-mono text-xl font-bold">{position ? formatEval(position.eval) : "..."}</span>
        {position && <span className="text-muted-foreground">depth {position.depth}</span>}
        {move && (
          <span className="ml-auto truncate">
            <span className="font-mono">{move.label}</span>
            {report && report.judgement !== "good" && (
              <span className={cn("ml-1.5 font-medium", judgementText(report.judgement))}>
                {GLYPH[report.judgement]} {LABEL[report.judgement]}
              </span>
            )}
          </span>
        )}
      </div>
      {showBest && props.previous && (
        <div className="flex items-baseline gap-1.5">
          <span className="shrink-0 text-best">Best was</span>
          <Line
            fen={props.previous.fen}
            line={props.previous.line.slice(0, 6)}
            active={preview?.which === "previous" ? preview.idx : null}
            onPick={(i) => props.onPreview("previous", i)}
          />
        </div>
      )}
      {position && position.pv.length > 0 && (
        <Line
          fen={props.positionFen}
          line={position.pv}
          active={preview?.which === "current" ? preview.idx : null}
          onPick={(i) => props.onPreview("current", i)}
        />
      )}
    </div>
  );
}

/** Two-column move list with judgement glyphs, evals and time spent. */
export function MoveList(props: {
  moves: GameMove[];
  startFen: string;
  evals: (PositionEval | undefined)[];
  reports: (MoveReport | undefined)[];
  spent: (number | undefined)[];
  ply: number;
  onSelect: (ply: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  // Keep the current move visible without scrolling the page.
  useEffect(() => {
    const box = ref.current;
    const cur = box?.querySelector<HTMLElement>("[data-cur]");
    if (!box || !cur) return;
    const top = cur.offsetTop - box.offsetTop;
    if (top < box.scrollTop + 24) box.scrollTop = Math.max(0, top - 48);
    else if (top + cur.offsetHeight > box.scrollTop + box.clientHeight - 24)
      box.scrollTop = top + cur.offsetHeight - box.clientHeight + 48;
  }, [props.ply]);

  const cells: React.ReactNode[] = [];
  props.moves.forEach((m, i) => {
    if (m.color === "w" || i === 0) {
      cells.push(
        <span key={`n${i}`} className="py-1 pr-2 text-right font-mono text-neutral-500">
          {moveNumber(i, props.startFen)}
        </span>,
      );
      if (m.color === "b") cells.push(<span key="pad" />);
    }
    const r = props.reports[i];
    const e = props.evals[i + 1];
    const j = r && r.judgement !== "good" && r.judgement !== "best" ? r.judgement : undefined;
    const cur = props.ply === i + 1;
    cells.push(
      <button
        key={i}
        type="button"
        data-cur={cur || undefined}
        onClick={() => props.onSelect(i + 1)}
        className={cn(
          "flex items-baseline gap-2 rounded-sm px-2 py-1 text-left hover:bg-accent",
          cur && "bg-cursor/30 hover:bg-cursor/40",
        )}
      >
        <span className={cn("font-medium", judgementText(j))}>
          {m.san}
          {j && GLYPH[j]}
        </span>
        {props.spent[i] != null && (
          <span className="ml-auto text-[10px] text-neutral-500">{formatSpent(props.spent[i]!)}</span>
        )}
        <span className={cn("w-10 text-right font-mono text-[11px] text-muted-foreground", props.spent[i] == null && "ml-auto")}>
          {e ? formatEval(e.eval) : ""}
        </span>
      </button>,
    );
  });

  return (
    <div ref={ref} className="grid min-h-0 flex-1 auto-rows-min grid-cols-[2.25rem_1fr_1fr] overflow-y-auto pr-1 [scrollbar-color:#333_transparent] [scrollbar-width:thin]">
      {cells}
    </div>
  );
}
