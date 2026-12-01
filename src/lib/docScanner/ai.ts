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
    field.prefix ? `the value starts with "${field.prefix}"` : null,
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

export const readWithAi = async (image: string, template: DocTemplate): Promise<AiReading> => {
  const { answer, ...usage } = await ask<Record<string, string | null>>(
    image,
    `This is a ${template.name}. Read these fields:\n${template.fields.map(describeField).join("\n")}`,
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
  const { answer, ...usage } = await ask<{ title: string; template: string }>(
    image,
    `What kind of document is this page? First copy its printed title. Then answer with the number of the kind below that the title says it is, or "${NONE}" if it isn't clearly one of them. Similar documents share fields, so go by the title, not the fields.\n${choices}`,
    {
      type: "object",
      properties: {
        title: { type: "string" },
        template: { type: "string", enum: [...templates.map((t) => String(t.id)), NONE] }
      },
      required: ["title", "template"],
      additionalProperties: false
    }
  );

  const chosen = templates.find((t) => String(t.id) === answer.template);
  return { templateId: chosen?.id ?? null, ...usage };
};
