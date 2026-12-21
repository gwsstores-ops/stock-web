/** A rectangle on a page, as fractions of the page width and height (0-1). */
export type Box = { x: number; y: number; w: number; h: number };

export type OcrWord = {
  text: string;
  /** Tesseract's confidence, 0-100. Words from a PDF's text layer are 100. */
  conf: number;
  box: Box;
};

/**
 * How a value is tidied after it's read:
 * - text: as printed, with stray border marks trimmed off the ends
 * - number: the first run of digits, leading zeros dropped (SO0022928 -> 22928)
 * - date: turned into yyyy-mm-dd so it sorts and filters
 */
export type FieldKind = "text" | "number" | "date";

/**
 * Which comes first in a date written all in numbers: day (20/11/2026, as in
 * Ireland) or month (11/20/2026, as in the US). Dates with the month in words
 * are read either way.
 */
export type DateOrder = "dmy" | "mdy";

export type TemplateField = {
  key: string;
  label: string;
  kind: FieldKind;
  /** For dates in numbers only; day first when not set. */
  dateOrder?: DateOrder;
  required?: boolean;
  /**
   * The document's own number, e.g. the delivery note number. When a scanner
   * saves one file per page, a file with the same number as the one before
   * is joined onto it as its next page.
   */
  docNumber?: boolean;
  /**
   * The printed page number ("1/2", "Page 2 of 3"). With a document number,
   * pages are joined wherever they come in the upload and put in order, and
   * a page that's already filed is a duplicate.
   */
  pageNumber?: boolean;
  /** Where the value sits on the sample. AI templates can leave it out. */
  box?: Box;
  /**
   * The printed label beside the value ("Your Ref."). Scans never land in
   * exactly the same place, so the label is found first and the value box is
   * moved along with it. No box when the label wasn't found on the sample.
   */
  anchor?: { text: string; box?: Box };
};

export type DocTemplate = {
  id: number;
  name: string;
  /** Printed phrases that identify this kind of document. */
  keywords: string[];
  fields: TemplateField[];
  sample_path?: string | null;
  /**
   * How the fields are read: from the boxes on the sample, or by AI (Claude
   * Haiku) looking at the page, which copes with layouts that shift.
   */
  reader?: TemplateReader;
};

export type TemplateReader = "boxes" | "ai";

export type FieldResult = {
  value: string;
  /** Where the value was read from on page 1, for drawing it on the page. */
  box: Box | null;
  ok: boolean;
  /** How sure the OCR was of the words read (0-100). */
  conf?: number;
};

export type DocStatus = "indexed" | "review";

export type DocRecord = {
  id: number;
  template_id: number | null;
  template_name?: string | null;
  file_path: string;
  file_name: string;
  /** Bytes in storage. */
  file_size?: number;
  source: string;
  pages: number;
  status: DocStatus;
  fields: Record<string, FieldResult>;
  doc_date: string | null;
  created_at: string;
  /** Each page's printed page number, 0 when unknown. */
  page_labels?: number[];
};

/** How many of a template's latest corrections AI reading is shown. */
export const CORRECTIONS_SHOWN = 20;

/** A value put right on the Review screen, as listed on the Corrections tab. */
export type CorrectionRow = {
  id: number;
  template_id: number;
  document_id: number;
  field_key: string;
  read_value: string;
  corrected_value: string;
  updated_at: string;
  file_name: string | null;
};

/** Suggested field names when drawing boxes on a template. */
export const FIELD_PRESETS: { label: string; kind: FieldKind }[] = [
  { label: "Customer Ref (PO)", kind: "text" },
  { label: "SO Number", kind: "text" },
  { label: "Date", kind: "date" },
  { label: "Pick Note No", kind: "text" },
  { label: "Customer", kind: "text" },
  { label: "Customer No", kind: "text" },
  { label: "SO Entered By", kind: "text" },
  { label: "Shipped By", kind: "text" },
  { label: "Delivery Agent", kind: "text" },
  // Certs search by these three.
  { label: "Heat Number", kind: "text" },
  { label: "Size", kind: "text" },
  { label: "Finish", kind: "text" }
];

export const fieldKey = (label: string) =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
