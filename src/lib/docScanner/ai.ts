import Anthropic from "@anthropic-ai/sdk";
import { cleanValue } from "./extract";
import type { DocTemplate, FieldResult, TemplateField } from "./types";

/**
 * Reads a template's fields off page 1 with Claude Haiku, for documents whose
 * layout shifts too much for boxes (picking lists). Server only - it needs
 * ANTHROPIC_API_KEY.
 */

const MODEL = "claude-haiku-5-5";

/** Haiku 5.5 list prices in dollars per million tokens, for prompts under 100K tokens. */
const INPUT_PRICE = 0.1;
const OUTPUT_PRICE = 0.5;

const SYSTEM = `You read scanned business documents for GWS, a fasteners wholesaler in Ireland.
You are given page 1 of one document and a list of fields. Copy each field's value exactly as it is printed, including any letters printed in front of a number.
Ignore handwriting - only printed text counts.
If a field isn't on the page, or you can't read it with confidence, give null rather than a guess.`;

/** Where on the page the box was drawn, in words the model can use. */
const describePlace = (field: TemplateField) => {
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
    field.kind === "date" ? "a date" : field.kind === "number" ? "a number" : null,
    describePlace(field)
  ]
    .filter(Boolean)
    .join("; ");

export type AiReading = {
  fields: Record<string, FieldResult>;
  inputTokens: number;
  outputTokens: number;
  /** In dollars, at list price. */
  cost: number;
};

export const readWithAi = async (image: string, template: DocTemplate): Promise<AiReading> => {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("AI reading isn't set up - ANTHROPIC_API_KEY is missing");

  const schema = {
    type: "object",
    properties: Object.fromEntries(
      template.fields.map((f) => [f.key, { anyOf: [{ type: "string" }, { type: "null" }] }])
    ),
    required: template.fields.map((f) => f.key),
    additionalProperties: false
  };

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
          {
            type: "text",
            text: `This is a ${template.name}. Read these fields:\n${template.fields.map(describeField).join("\n")}`
          }
        ]
      }
    ]
  });

  if (response.stop_reason === "refusal") throw new Error("The AI declined to read this document");
  if (response.stop_reason === "max_tokens") throw new Error("The AI's answer was cut off");

  const text = response.content.find((b) => b.type === "text");
  if (!text || text.type !== "text") throw new Error("The AI gave no answer");
  const values = JSON.parse(text.text) as Record<string, string | null>;

  const fields: Record<string, FieldResult> = {};
  for (const field of template.fields) {
    const { value, ok } = cleanValue(values[field.key] ?? "", field.kind, field.prefix);
    fields[field.key] = { value, box: null, ok: ok || (!field.required && value === "") };
  }

  const { input_tokens: inputTokens, output_tokens: outputTokens } = response.usage;
  return {
    fields,
    inputTokens,
    outputTokens,
    cost: (inputTokens * INPUT_PRICE + outputTokens * OUTPUT_PRICE) / 1_000_000
  };
};
