import { areaLabel } from "@/lib/areas";
import { isMixedPallet } from "@/lib/palletId";

// Draws the "simple list" PNG from the search results: item heading, then one block per
// warehouse (GWS is left out) with location on the left and qty right-aligned. Mixed pallets
// get a " *" after the qty and a "* Mixed pallet" footnote.

export type SimpleListRow = {
  area: string;
  location: string | null;
  pallet_id: string | null;
  qty: number | null;
  /** How many lines share this pallet ID at this location (2+ = mixed pallet). */
  pallet_lines?: number;
};

const WAREHOUSES = ["W3", "W4"];
const WIDTH = 600;
const SCALE = 2; // draw at 2x so the image stays sharp on phones
const FONT = "'DejaVu Sans', Arial, Helvetica, sans-serif";

export const simpleListGroups = (rows: SimpleListRow[]) =>
  WAREHOUSES.map(area => ({
    title: areaLabel(area),
    rows: rows
      .filter(r => r.area === area)
      .sort((a, b) => (a.location ?? "").localeCompare(b.location ?? ""))
      .map(r => ({
        location: r.location ?? "—",
        qty: (r.qty ?? 0).toLocaleString("en-GB"),
        mix: isMixedPallet(r.pallet_lines)
      }))
  })).filter(g => g.rows.length > 0);

export type SimpleListItem = { heading: string; rows: SimpleListRow[] };

// One item, or a picked list of several: each item's heading is followed by its warehouse blocks.
export function drawSimpleList(items: SimpleListItem[]): HTMLCanvasElement {
  const sections = items.map(i => ({ heading: i.heading, groups: simpleListGroups(i.rows) }));
  const hasMix = sections.some(s => s.groups.some(g => g.rows.some(r => r.mix)));

  // Same spacing as the skill's reference script, measured in one pass so the canvas fits.
  let height = 30;
  sections.forEach((s, i) => {
    if (i > 0) height += 30;
    height += 75;
    for (const g of s.groups) height += 48 + g.rows.length * 42 + 18;
  });
  if (hasMix) height += 55;
  height += 10;

  const canvas = document.createElement("canvas");
  canvas.width = WIDTH * SCALE;
  canvas.height = height * SCALE;
  const ctx = canvas.getContext("2d")!;
  ctx.scale(SCALE, SCALE);
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, WIDTH, height);
  ctx.textBaseline = "top";
  ctx.fillStyle = "#000";

  let y = 30;
  sections.forEach((s, i) => {
    // A heavier rule between items in a picked list
    if (i > 0) {
      ctx.strokeStyle = "#000";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(40, y + 5);
      ctx.lineTo(WIDTH - 40, y + 5);
      ctx.stroke();
      y += 30;
    }

    // Long item names shrink until they fit the width.
    let headingSize = 40;
    ctx.font = `bold ${headingSize}px ${FONT}`;
    while (headingSize > 20 && ctx.measureText(s.heading).width > WIDTH - 80) {
      headingSize -= 2;
      ctx.font = `bold ${headingSize}px ${FONT}`;
    }
    ctx.textAlign = "left";
    ctx.fillText(s.heading, 40, y);
    y += 75;

    for (const g of s.groups) {
      ctx.font = `bold 30px ${FONT}`;
      ctx.textAlign = "left";
      ctx.fillText(g.title, 40, y);
      y += 48;

      ctx.font = `30px ${FONT}`;
      for (const r of g.rows) {
        ctx.textAlign = "left";
        ctx.fillText(r.location, 60, y);
        ctx.textAlign = "right";
        ctx.fillText(r.qty, 480, y);
        if (r.mix) {
          ctx.textAlign = "left";
          ctx.fillText("*", 490, y);
        }
        y += 42;
        ctx.strokeStyle = "rgb(210,210,210)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(55, y - 4.5);
        ctx.lineTo(520, y - 4.5);
        ctx.stroke();
      }
      y += 18;
    }
  });

  if (hasMix) {
    ctx.textAlign = "left";
    ctx.font = `24px ${FONT}`;
    ctx.fillStyle = "rgb(80,80,80)";
    ctx.fillText("* Mixed pallet", 40, y + 5);
  }

  return canvas;
}
