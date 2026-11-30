"use client";

import { useRef, useState, type PointerEvent } from "react";
import type { Box } from "@/lib/docScanner/types";

export type Overlay = {
  box: Box;
  label?: string;
  variant?: "field" | "anchor" | "bad" | "word" | "new";
};

type PageViewProps = {
  src: string;
  overlays?: Overlay[];
  /** When given, dragging on the page draws a box and hands it back. */
  onDraw?: (box: Box) => void;
};

const MIN_BOX = 0.004;

/** A page image with boxes drawn over it, optionally letting you draw new ones. */
export default function PageView({ src, overlays = [], onDraw }: PageViewProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [start, setStart] = useState<{ x: number; y: number } | null>(null);
  const [current, setCurrent] = useState<Box | null>(null);

  const point = (e: PointerEvent) => {
    const rect = ref.current!.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height))
    };
  };

  const toBox = (a: { x: number; y: number }, b: { x: number; y: number }): Box => ({
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(a.x - b.x),
    h: Math.abs(a.y - b.y)
  });

  const handleDown = (e: PointerEvent) => {
    if (!onDraw) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = point(e);
    setStart(p);
    setCurrent({ ...p, w: 0, h: 0 });
  };

  const handleMove = (e: PointerEvent) => {
    if (start) setCurrent(toBox(start, point(e)));
  };

  const handleUp = (e: PointerEvent) => {
    if (!start) return;
    const box = toBox(start, point(e));
    setStart(null);
    setCurrent(null);
    if (box.w > MIN_BOX && box.h > MIN_BOX) onDraw?.(box);
  };

  const shown = current ? [...overlays, { box: current, variant: "new" as const }] : overlays;

  return (
    <div
      ref={ref}
      className="ds-page"
      data-drawing={Boolean(onDraw)}
      onPointerDown={handleDown}
      onPointerMove={handleMove}
      onPointerUp={handleUp}
      onPointerCancel={() => {
        setStart(null);
        setCurrent(null);
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- a rendered page, not a static asset */}
      <img src={src} alt="Page 1" draggable={false} />
      {shown.map((o, i) => (
        <div
          key={i}
          className={`ds-box${o.variant && o.variant !== "field" ? ` ds-box-${o.variant}` : ""}`}
          style={{
            left: `${o.box.x * 100}%`,
            top: `${o.box.y * 100}%`,
            width: `${o.box.w * 100}%`,
            height: `${o.box.h * 100}%`
          }}
        >
          {o.label && <span className="ds-box-label">{o.label}</span>}
        </div>
      ))}
    </div>
  );
}
