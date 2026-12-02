/**
 * Suppliers word the same finish many ways on their certs. A Finish value
 * matching any of a finish's patterns is filed under its one name, so the
 * Certs filter finds them all together. Add patterns as new wordings turn up.
 */
const FINISHES: { name: string; patterns: RegExp[] }[] = [
  {
    // HDG, HDG 50 µm (coating test method...), HOT DIP GALV., Hot-dipped galvanised
    name: "HDG",
    patterns: [/\bHDG\b/i, /\bHOT[\s-]*DIP/i]
  },
  {
    // ZP, ELECTRO ZINC PLATED, Zinc plated, Electro-galvanised
    name: "ZP",
    patterns: [/\bZP\b/i, /\bZINC[\s-]*PLAT/i, /\bELECTRO[\s-]*(ZINC|GALV)/i]
  }
];

/** The finish's one name, or the value as read when it isn't a known finish. */
export const normaliseFinish = (value: string) =>
  FINISHES.find((f) => f.patterns.some((p) => p.test(value)))?.name ?? value;

/**
 * Sizes are filed as diameter X length, without the thread's M:
 * M.30X120, M30 x 120, M30×120mm -> 30X120. Anything else is kept as read.
 */
export const normaliseSize = (value: string) => {
  const size = value
    .toUpperCase()
    .replace(/\s+/g, "")
    .replace(/[×*]/g, "X")
    .replace(/^M\.?(?=\d)/, "")
    .replace(/MM$/, "");
  return /^\d+(\.\d+)?(X\d+(\.\d+)?)?$/.test(size) ? size : value;
};
