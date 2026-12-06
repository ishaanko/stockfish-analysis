import { Chessground } from "chessground";
import type { Api } from "chessground/api";
import type { DrawShape } from "chessground/draw";
import type { Key } from "chessground/types";
import { useEffect, useRef } from "react";
import type { Eval } from "../protocol";
import { formatEval, winPercent } from "./analysis";
import { cn } from "@/lib/utils";

export const uciSquares = (uci: string) => [uci.slice(0, 2), uci.slice(2, 4)] as [Key, Key];

type BoardProps = {
  fen: string;
  lastMove?: string;
  check: boolean;
  orientation: "white" | "black";
  arrows: { uci: string; brush: "paleBlue" | "green" }[];
};

/** View-only chessground board. */
export function Board({ fen, lastMove, check, orientation, arrows }: BoardProps) {
  const el = useRef<HTMLDivElement>(null);
  const api = useRef<Api | null>(null);

  useEffect(() => {
    const cg = Chessground(el.current!, {
      viewOnly: true,
      coordinates: true,
      animation: { duration: 120 },
      drawable: { enabled: false, visible: true },
    });
    api.current = cg;
    // Chessground caches square geometry; redraw when the container resizes.
    let frame = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => cg.redrawAll());
    });
    ro.observe(el.current!);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(frame);
      cg.destroy();
    };
  }, []);

  const arrowKey = arrows.map((a) => a.uci + a.brush).join();
  useEffect(() => {
    const turnColor = fen.split(" ")[1] === "w" ? "white" : "black";
    api.current?.set({
      fen,
      orientation,
      turnColor,
      lastMove: lastMove ? uciSquares(lastMove) : undefined,
      check: check ? turnColor : false,
    });
    const shapes: DrawShape[] = arrows.map((a) => {
      const [orig, dest] = uciSquares(a.uci);
      return { orig, dest, brush: a.brush };
    });
    api.current?.setAutoShapes(shapes);
  }, [fen, lastMove, check, orientation, arrowKey]);

  return <div ref={el} className="cg-wrap size-(--board) shrink-0" />;
}

/** Vertical eval bar, White's share filled from White's side of the board. */
export function EvalBar({ value, orientation }: { value: Eval | undefined; orientation: "white" | "black" }) {
  const win = value ? winPercent(value) : 50;
  const label = value ? formatEval(value).replace(/^[+-]/, "") : "";
  const whiteAhead = win >= 50;
  // The label sits at the leading side's end of the bar.
  const atBottom = whiteAhead === (orientation === "white");
  return (
    <div className="relative h-(--board) w-5 shrink-0 overflow-hidden bg-[#3b3b3b]">
      <div
        className={cn("absolute inset-x-0 bg-[#ececec] transition-[height] duration-200 ease-out", orientation === "white" ? "bottom-0" : "top-0")}
        style={{ height: `${win}%` }}
      />
      <span
        className={cn(
          "absolute inset-x-0 text-center font-mono text-[9px] font-bold tracking-tighter",
          atBottom ? "bottom-1" : "top-1",
          whiteAhead ? "text-black" : "text-white",
        )}
      >
        {label}
      </span>
    </div>
  );
}
