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
