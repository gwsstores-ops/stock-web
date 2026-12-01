import type { Box, DateOrder, DocTemplate, FieldResult, OcrWord, TemplateField } from "./types";

/**
 * Pulls a template's fields out of the words read from page 1.
 *
 * Each field's printed label (its anchor) is looked for near where it sat on
 * the sample. The value box keeps the same position relative to its label, so
 * a scan that is shifted or slightly enlarged still lands on the value. A
 * field whose label can't be found is placed using the shift and scale that
 * the labels that were found agree on.
 */

/** How alike two labels must be (0-1) to count as the same, allowing for OCR slips. */
const ANCHOR_MIN_SIMILARITY = 0.75;

/** How far (as a fraction of the page) a label may have moved from the sample. */
const ANCHOR_SEARCH_RADIUS = 0.15;

/** Fraction of a template's keywords that must be on a page to match it. */
const TEMPLATE_MIN_SCORE = 0.5;

/** A word must have its centre this close to the value box (fraction of page) to be part of it. */
const BOX_MARGIN = 0.003;

export const normalise = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

const levenshtein = (a: string, b: string) => {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);

  for (let i = 1; i <= a.length; i += 1) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const current = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = current;
    }
  }

  return row[b.length];
};

const similarity = (a: string, b: string) => {
  if (!a || !b) return 0;
  return 1 - levenshtein(a, b) / Math.max(a.length, b.length);
};

const centre = (box: Box) => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });

const union = (boxes: Box[]): Box => {
  const x0 = Math.min(...boxes.map((b) => b.x));
  const y0 = Math.min(...boxes.map((b) => b.y));
  const x1 = Math.max(...boxes.map((b) => b.x + b.w));
  const y1 = Math.max(...boxes.map((b) => b.y + b.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
};

/** Groups words into printed lines, top to bottom, each left to right. */
export const toLines = (words: OcrWord[]): OcrWord[][] => {
  // Border lines and smudges read as tall "words"; they'd join rows together.
  const heights = words.map((w) => w.box.h).sort((a, b) => a - b);
  const typical = heights[Math.floor(heights.length / 2)] ?? 0;
  const sorted = words
    .filter((w) => w.box.h <= typical * 2.5)
    .sort((a, b) => centre(a.box).y - centre(b.box).y);
  const lines: OcrWord[][] = [];

  const middle = (line: OcrWord[]) => line.reduce((s, w) => s + centre(w.box).y, 0) / line.length;

  for (const word of sorted) {
    const y = centre(word.box).y;
    // The smaller height, so a tall border mark doesn't join two rows together.
    const line = lines.find(
      (l) => Math.abs(middle(l) - y) < Math.min(l[0].box.h, word.box.h) * 0.6
    );
    if (line) line.push(word);
    else lines.push([word]);
  }

  for (const line of lines) line.sort((a, b) => a.box.x - b.box.x);
  return lines.sort((a, b) => centre(a[0].box).y - centre(b[0].box).y);
};

/** Marks and specks OCR picks up from table borders, not real text. */
const isJunk = (word: OcrWord) =>
  /^[|!\[\]{}()_~—–\-.,:;'"`*§»«‘’“”]+$/.test(word.text) ||
  (word.conf < 50 && normalise(word.text).length <= 2) ||
  (word.conf < 70 && normalise(word.text).length <= 1);

type PhraseMatch = { box: Box; words: OcrWord[]; score: number };

/** Most words apart that still count as one phrase, as a fraction of the page width. */
const PHRASE_MAX_GAP = 0.04;

/**
 * Each word followed by the words just to its right at the same height - a
 * local version of a line, which stays right where noise near a logo or a
 * border throws whole-line grouping out.
 */
const wordRuns = (words: OcrWord[], length: number) => {
  const text = words.filter((w) => !isJunk(w));

  return text.map((start) => {
    const cy = centre(start.box).y;
    const level = text
      .filter((w) => w.box.x > start.box.x && Math.abs(centre(w.box).y - cy) < Math.max(w.box.h, start.box.h) * 0.5)
      .sort((a, b) => a.box.x - b.box.x);

    const run = [start];
    for (const next of level) {
      if (run.length >= length) break;
      const last = run[run.length - 1];
      if (next.box.x - (last.box.x + last.box.w) > PHRASE_MAX_GAP) break;
      run.push(next);
    }
    return run;
  });
};

/**
 * Finds a printed phrase, e.g. "Source Order No.". Runs of neighbouring words
 * are compared to it with spaces and punctuation ignored, so one misread
 * letter or a word lost to a border line still matches.
 */
export const findPhrase = (
  words: OcrWord[],
  phrase: string,
  near?: Box,
  radius = ANCHOR_SEARCH_RADIUS
): PhraseMatch | null => {
  const target = normalise(phrase);
  if (!target) return null;

  const parts = phrase.trim().split(/\s+/);
  const tokens = parts.length;
  const expected = near ? centre(near) : null;
  let best: PhraseMatch | null = null;

  // When OCR loses one word of a label ("Your Ref." read as just "Your"), the
  // rest still counts if it's long enough to mean something, scored a little lower.
  const partials =
    tokens > 1 && expected
      ? [normalise(parts.slice(1).join("")), normalise(parts.slice(0, -1).join(""))].filter(
          (p) => p.length >= 4
        )
      : [];

  for (const longest of wordRuns(words, tokens + 1)) {
    for (let count = Math.max(1, tokens - 1); count <= tokens + 1; count += 1) {
      const run = longest.slice(0, count);
      if (run.length < count) break;

      const read = normalise(run.map((w) => w.text).join(""));
      const score = Math.max(
        similarity(read, target),
        ...partials.map((p) => similarity(read, p) * 0.9)
      );
      if (score < ANCHOR_MIN_SIMILARITY) continue;

      const box = union(run.map((w) => w.box));
      let ranked = score;

      if (expected) {
        const c = centre(box);
        const distance = Math.hypot(c.x - expected.x, c.y - expected.y);
        if (distance > radius) continue;
        // Among equally good readings, the one nearest the sample wins.
        ranked -= distance;
      }

      if (!best || ranked > best.score) best = { box, words: run, score: ranked };
    }
  }

  return best;
};

export const matchTemplate = (words: OcrWord[], templates: DocTemplate[]) => {
  let best: { template: DocTemplate; score: number } | null = null;

  for (const template of templates) {
    if (template.keywords.length === 0) continue;
    const found = template.keywords.filter((k) => findPhrase(words, k)).length;
    const score = found / template.keywords.length;
    if (score >= TEMPLATE_MIN_SCORE && (!best || score > best.score)) best = { template, score };
  }

  return best?.template ?? null;
};

/** Least-squares fit of one axis: found = scale * sample + shift. */
const fitAxis = (pairs: [number, number][]) => {
  const n = pairs.length;
  const mx = pairs.reduce((s, [a]) => s + a, 0) / n;
  const my = pairs.reduce((s, [, b]) => s + b, 0) / n;
  const spread = pairs.reduce((s, [a]) => s + (a - mx) ** 2, 0);

  // Labels all in one column or row say nothing about scale.
  if (n < 2 || spread < 0.01) return { scale: 1, shift: my - mx };

  const scale = pairs.reduce((s, [a, b]) => s + (a - mx) * (b - my), 0) / spread;
  // A wild scale means a label was matched in the wrong place.
  if (scale < 0.85 || scale > 1.15) return { scale: 1, shift: my - mx };

  return { scale, shift: my - scale * mx };
};

/** Letters OCR commonly reads in place of others in a printed prefix. */
const LOOKALIKES: Record<string, string> = {
  S: "S5$",
  O: "O0Q",
  I: "I1l|",
  B: "B8",
  Z: "Z2",
  G: "G6"
};

const escape = (c: string) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The prefix at the start of the value or of a word in it, e.g. "_ SPN0030760". */
const findPrefix = (value: string, prefix: string) => {
  const pattern = [...prefix.toUpperCase()]
    .map((c) => `[${[...(LOOKALIKES[c] ?? c)].map(escape).join("")}]`)
    .join("");
  return value.match(new RegExp(`(?:^|[^A-Z0-9])${pattern}`, "i"));
};

/** Whether a reading includes the field's printed prefix - good evidence it's the real value. */
export const hasPrefix = (value: string, prefix?: string) => Boolean(prefix && findPrefix(value, prefix));

/** Drops the prefix and anything read before it, e.g. a speck: "i 500023052" -> "0023052". */
const stripPrefix = (value: string, prefix?: string) => {
  if (!prefix) return value;
  const match = findPrefix(value, prefix);
  return match ? value.slice(match.index! + match[0].length) : value;
};

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

const toIsoDate = (raw: string, order: DateOrder = "dmy"): string | null => {
  const text = raw.trim();
  const pad = (n: number) => String(n).padStart(2, "0");
  const year = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));
  const valid = (y: number, m: number, d: number) =>
    m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 2000 && y <= 2100
      ? `${y}-${pad(m)}-${pad(d)}`
      : null;

  // 20 Nov 2026, 20-Nov-26, 20th November 2026
  const named = text.match(/(\d{1,2})(?:st|nd|rd|th)?[\s\-./]*([a-z]{3})[a-z]*[\s\-./,]*(\d{2,4})/i);
  if (named) {
    const month = MONTHS.findIndex((m) => similarity(m, named[2].toLowerCase()) >= 0.66) + 1;
    if (month) return valid(year(named[3]), month, Number(named[1]));
  }

  // Nov 20, 2026 - the month spelt right, since any word could come before a number
  const monthFirst = text.match(/([a-z]{3})[a-z]*\.?[\s\-./]*(\d{1,2})(?:st|nd|rd|th)?[\s\-./,]+(\d{2,4})/i);
  if (monthFirst) {
    const month = MONTHS.indexOf(monthFirst[1].toLowerCase()) + 1;
    if (month) return valid(year(monthFirst[3]), month, Number(monthFirst[2]));
  }

  // 2026-11-20
  const iso = text.match(/(\d{4})[\-./](\d{1,2})[\-./](\d{1,2})/);
  if (iso) return valid(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  // 20/11/26 or 11/20/26 - whichever the template says, unless the numbers
  // can only be the other way round (no month 20).
  const numbers = text.match(/(\d{1,2})[\-./\s]+(\d{1,2})[\-./\s]+(\d{2,4})/);
  if (numbers) {
    const [first, second] = [Number(numbers[1]), Number(numbers[2])];
    const monthIsFirst = order === "mdy" ? first <= 12 || second > 12 : second > 12 && first <= 12;
    return monthIsFirst
      ? valid(year(numbers[3]), first, second)
      : valid(year(numbers[3]), second, first);
  }

  return null;
};

/** Tidies a value read off the page. ok is false when it doesn't look right. */
export const cleanValue = (raw: string, { kind, prefix, dateOrder }: Pick<TemplateField, "kind" | "prefix" | "dateOrder">) => {
  const text = stripPrefix(raw.replace(/\s+/g, " ").trim(), prefix)
    .replace(/^[\s|!\[\]{}()_~*:;,.'"`§]+|[\s|!\[\]{}()_~*:;,'"`§#\-—–]+$/g, "")
    // A full stop after a number is a speck or the end of a sentence.
    .replace(/(\d)\.$/, "$1")
    .trim();

  if (kind === "number") {
    // Inside a number, O and I are almost always misread 0 and 1.
    const digits = text.replace(/[Oo]/g, "0").replace(/[Il|]/g, "1").match(/\d+/)?.[0] ?? "";
    const value = digits.replace(/^0+(?=\d)/, "");
    return { value, ok: value !== "" };
  }

  if (kind === "date") {
    const iso = toIsoDate(text, dateOrder);
    return { value: iso ?? text, ok: iso !== null };
  }

  return { value: text, ok: text !== "" };
};

export const extractFields = (
  words: OcrWord[],
  template: DocTemplate
): Record<string, FieldResult> => {
  const anchors = new Map<string, PhraseMatch>();

  for (const field of template.fields) {
    if (!field.box || !field.anchor?.box) continue;
    const match = findPhrase(words, field.anchor.text, field.anchor.box);
    if (match) anchors.set(field.key, match);
  }

  const found = template.fields.filter((f) => anchors.has(f.key));
  const fitX = fitAxis(found.map((f) => [labelEdge(f, f.anchor!.box!), labelEdge(f, anchors.get(f.key)!.box)]));
  const fitY = fitAxis(found.map((f) => [centre(f.anchor!.box!).y, centre(anchors.get(f.key)!.box).y]));

  const anchorWords = new Set([...anchors.values()].flatMap((m) => m.words));
  const results: Record<string, FieldResult> = {};

  for (const field of template.fields) {
    if (!field.box) {
      results[field.key] = { value: "", box: null, ok: false, conf: 0 };
      continue;
    }
    const target = stopAtNextLabel(
      placeBox(field, field.box, anchors.get(field.key), fitX, fitY),
      anchors.get(field.key),
      anchors
    );

    const inside = words.filter((w) => {
      if (anchorWords.has(w) || isJunk(w)) return false;
      const c = centre(w.box);
      return (
        c.x >= target.x - BOX_MARGIN &&
        c.x <= target.x + target.w + BOX_MARGIN &&
        c.y >= target.y - BOX_MARGIN &&
        c.y <= target.y + target.h + BOX_MARGIN
      );
    });

    const raw = toLines(inside)
      .map((line) => line.map((w) => w.text).join(" "))
      .join(" ");
    const { value, ok } = cleanValue(raw, field);

    results[field.key] = {
      value,
      box: target,
      ok: ok || (!field.required && value === ""),
      conf: inside.length ? Math.round(inside.reduce((s, w) => s + w.conf, 0) / inside.length) : 0
    };
  }

  return results;
};

type Fit = { scale: number; shift: number };

/**
 * The end of a label that its value is measured from: the right-hand end when
 * the value follows the label on its line. OCR often loses or adds a mark at
 * the start of a label ("icking Note No.", "(Entered By") but the end where
 * the value begins stays put.
 */
const labelEdge = (field: TemplateField, label: Box) =>
  field.box && field.anchor?.box && field.box.x >= field.anchor.box.x + field.anchor.box.w - 0.01
    ? label.x + label.w
    : label.x;

/**
 * Cuts a value box off where the next label down in the same column starts.
 * A box drawn round a two-line customer would otherwise take in the Ref line
 * below a one-line customer.
 */
const stopAtNextLabel = (target: Box, own: PhraseMatch | undefined, anchors: Map<string, PhraseMatch>): Box => {
  if (!own) return target;
  const ownBottom = own.box.y + own.box.h;
  const below = [...anchors.values()]
    .filter((other) => other !== own)
    .filter((other) => other.box.x < own.box.x + own.box.w && other.box.x + other.box.w > own.box.x)
    .map((other) => other.box.y)
    .filter((top) => top >= ownBottom - own.box.h * 0.3 && top > target.y && top < target.y + target.h);
  if (!below.length) return target;
  return { ...target, h: Math.min(...below) - target.y };
};

const placeBox = (field: TemplateField, box: Box, anchor: PhraseMatch | undefined, fitX: Fit, fitY: Fit): Box => {
  if (anchor && field.anchor?.box) {
    // Same position relative to its own label as on the sample - measured from
    // the label's middle, since a smudge can make OCR's box for it too tall.
    const sampleMiddle = centre(field.anchor.box).y;
    const foundMiddle = centre(anchor.box).y;
    return {
      x: labelEdge(field, anchor.box) + (box.x - labelEdge(field, field.anchor.box)) * fitX.scale,
      y: foundMiddle + (box.y - sampleMiddle) * fitY.scale,
      w: box.w * fitX.scale,
      h: box.h * fitY.scale
    };
  }

  return {
    x: box.x * fitX.scale + fitX.shift,
    y: box.y * fitY.scale + fitY.shift,
    w: box.w * fitX.scale,
    h: box.h * fitY.scale
  };
};

/**
 * Suggests the label for a box just drawn on a sample: the words just left of
 * it on the same line, or failing that the line just above it.
 */
export const suggestAnchor = (words: OcrWord[], box: Box): { text: string; box: Box } | null => {
  const text = words.filter((w) => !isJunk(w) && normalise(w.text).length > 0);
  const lines = toLines(text);
  const cy = centre(box).y;

  // Words level with the middle of the box and wholly to its left.
  const left = text
    .filter((w) => Math.abs(centre(w.box).y - cy) < w.box.h * 0.6)
    .filter((w) => w.box.x + w.box.w <= box.x + 0.002)
    .sort((a, b) => a.box.x - b.box.x);

  // Only the run of words nearest the box, not everything across the page.
  const run: OcrWord[] = [];
  for (let i = left.length - 1; i >= 0; i -= 1) {
    // The label can sit well left of a right-aligned value, but its own words are close together.
    const edge = run[0] ? run[0].box.x : box.x;
    if (edge - (left[i].box.x + left[i].box.w) > (run[0] ? 0.03 : 0.25)) break;
    run.unshift(left[i]);
  }
  if (run.length) return { text: run.map((w) => w.text).join(" "), box: union(run.map((w) => w.box)) };

  const above = lines
    .filter((line) => centre(line[0].box).y < box.y)
    .map((line) =>
      line.filter((w) => w.box.x + w.box.w >= box.x - 0.02 && w.box.x <= box.x + box.w)
    )
    .filter((line) => line.length > 0)
    .pop();

  if (above && box.y - Math.max(...above.map((w) => w.box.y + w.box.h)) < 0.05) {
    return { text: above.map((w) => w.text).join(" "), box: union(above.map((w) => w.box)) };
  }

  return null;
};
