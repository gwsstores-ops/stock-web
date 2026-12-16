import Anthropic from "@anthropic-ai/sdk";
import { cleanValue } from "./extract";
import type { DocTemplate, FieldResult, TemplateField } from "./types";

/**
 * Reads page 1 with Claude Haiku: a template's fields, for documents whose
 * layout shifts too much for boxes (picking lists), and which template a page
 * is when none of their printed phrases matched. Server only - it needs
 * ANTHROPIC_API_KEY.
 */

const MODEL = "claude-haiku-5-5";

/** Haiku 5.5 list prices in dollars per million tokens, for prompts under 100K tokens. */
const INPUT_PRICE = 0.1;
const OUTPUT_PRICE = 0.5;

const SYSTEM = `You read scanned business documents for GWS, a fasteners wholesaler in Ireland.
You are given page 1 of one document. When asked for fields, copy each value exactly as it is printed, including any letters printed in front of a number.
Ignore handwriting - only printed text counts.
If something isn't on the page, or you can't read it with confidence, give null rather than a guess.`;

/** Where on the page the box was drawn, in words the model can use. */
const describePlace = (field: TemplateField) => {
  if (!field.box) return null;
  const across = field.box.x + field.box.w / 2;
  const down = field.box.y + field.box.h / 2;
  const side = across < 0.35 ? "left" : across > 0.65 ? "right" : "middle";
  const height = down < 0.25 ? "top" : down > 0.75 ? "bottom" : "middle";
  return `usually ${height} ${side} of the page`;
};

const describeField = (field: TemplateField) =>
  [
    `- ${field.key}: ${field.label}`,
    field.anchor?.text ? `printed next to "${field.anchor.text}"` : null,
    field.kind === "date"
      ? `a date${field.dateOrder === "mdy" ? " (numbers written month first, US style)" : ""}`
      : field.kind === "number"
        ? "a number"
        : null,
    describePlace(field)
  ]
    .filter(Boolean)
    .join("; ");

/** What a call used and cost, in dollars at list price. */
type Usage = { inputTokens: number; outputTokens: number; cost: number };

/** Shows Haiku page 1 and asks for an answer in the given JSON shape. */
const ask = async <T>(image: string, question: string, schema: Record<string, unknown>): Promise<{ answer: T } & Usage> => {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("AI reading isn't set up - ANTHROPIC_API_KEY is missing");

  const response = await new Anthropic().messages.create({
    model: MODEL,
    max_tokens: 4000,
    system: SYSTEM,
    output_config: { effort: "low", format: { type: "json_schema", schema } },
    messages: [
      {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: image } },
          { type: "text", text: question }
        ]
      }
    ]
  });

  if (response.stop_reason === "refusal") throw new Error("The AI declined to read this document");
  if (response.stop_reason === "max_tokens") throw new Error("The AI's answer was cut off");

  const text = response.content.find((b) => b.type === "text");
  if (!text || text.type !== "text") throw new Error("The AI gave no answer");

  const { input_tokens: inputTokens, output_tokens: outputTokens } = response.usage;
  return {
    answer: JSON.parse(text.text) as T,
    inputTokens,
    outputTokens,
    cost: (inputTokens * INPUT_PRICE + outputTokens * OUTPUT_PRICE) / 1_000_000
  };
};

export type AiReading = { fields: Record<string, FieldResult> } & Usage;

/** A value a person changed on the Review screen after it was read. */
export type Correction = { field_key: string; read_value: string; corrected_value: string };

/** Past mistakes on this kind of document, so they aren't made again. */
const describeCorrections = (template: DocTemplate, corrections: Correction[]) => {
  const labels = new Map(template.fields.map((f) => [f.key, f.label]));
  const lines = corrections
    .filter((c) => labels.has(c.field_key))
    .map(
      (c) =>
        `- ${labels.get(c.field_key)}: ${c.read_value ? `read as "${c.read_value}"` : "nothing was read"}, but it was "${c.corrected_value}"`
    );
  return lines.length
    ? `\n\nOn earlier documents of this kind, a person corrected these readings. Learn from them - look in the same place and read the value the same way. Where a person rewrote a value into their own short form (eg a long product description written as "ASS HDG 24X75"), write this page's value in that same form, using this page's own details. Never copy one of these values unchanged:\n${lines.join("\n")}`
    : "";
};

export const readWithAi = async (image: string, template: DocTemplate, corrections: Correction[] = []): Promise<AiReading> => {
  const { answer, ...usage } = await ask<Record<string, string | null>>(
    image,
    `This is a ${template.name}. Read these fields:\n${template.fields.map(describeField).join("\n")}${describeCorrections(template, corrections)}`,
    {
      type: "object",
      properties: Object.fromEntries(
        template.fields.map((f) => [f.key, { anyOf: [{ type: "string" }, { type: "null" }] }])
      ),
      required: template.fields.map((f) => f.key),
      additionalProperties: false
    }
  );

  const fields: Record<string, FieldResult> = {};
  for (const field of template.fields) {
    const { value, ok } = cleanValue(answer[field.key] ?? "", field);
    fields[field.key] = { value, box: null, ok: ok || (!field.required && value === "") };
  }

  return { fields, ...usage };
};

export type AiIdentity = { templateId: number | null } & Usage;

/** Which template a page is, for pages none of the templates' printed phrases matched. */
export const identifyWithAi = async (image: string, templates: DocTemplate[]): Promise<AiIdentity> => {
  const NONE = "none";
  const choices = templates
    .map((t) =>
      [
        `- ${t.id}: ${t.name}`,
        t.keywords.length ? `usually has the printed words ${t.keywords.map((k) => `"${k}"`).join(", ")}` : null,
        t.fields.length ? `shows ${t.fields.map((f) => f.label).join(", ")}` : null
      ]
        .filter(Boolean)
        .join("; ")
    )
    .join("\n");

  // The title first: GWS documents share a layout and many fields, so a
  // delivery note can look like a picking list until you read what it says it is.
  // Certs are the other way round - nearly all are titled "Inspection Certificate",
  // and the template names the supplier, so who issued it says which one it is.
  const { answer, ...usage } = await ask<{ title: string; issuer: string; template: string }>(
    image,
    `What kind of document is this page? First copy its printed title, then the company that issued it (from the letterhead, logo, stamp or signature block). Then answer with the number of the kind below that it is, or "${NONE}" if it isn't clearly one of them.
- Kinds named SALES... are GWS's own paperwork and share fields, so go by the title, not the fields.
- Kinds named CERT... are certificates; the rest of the name is the supplier (CERT DEEPAK 1 is from Deepak). Their titles are much the same, so go by the issuing company first, then by layout and title between kinds from the same supplier. A name with GWS in it is that supplier's cert re-headed with the GWS letterhead, so the supplier may not show - go by layout and printed words.
${choices}`,
    {
      type: "object",
      properties: {
        title: { type: "string" },
        issuer: { type: "string" },
        template: { type: "string", enum: [...templates.map((t) => String(t.id)), NONE] }
      },
      required: ["title", "issuer", "template"],
      additionalProperties: false
    }
  );

  const chosen = templates.find((t) => String(t.id) === answer.template);
  return { templateId: chosen?.id ?? null, ...usage };
};
