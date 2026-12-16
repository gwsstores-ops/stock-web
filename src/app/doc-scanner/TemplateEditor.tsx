"use client";

import { useEffect, useRef, useState } from "react";
import PageView, { type Overlay } from "./PageView";
import { extractWith, fileDocument, json, uploadFile } from "@/lib/docScanner/client";
import { findPhrase, suggestAnchor } from "@/lib/docScanner/extract";
import { readDocument, toPdf, type ReadProgress } from "@/lib/docScanner/read";
import {
  FIELD_PRESETS,
  fieldKey,
  type Box,
  type DateOrder,
  type DocTemplate,
  type FieldKind,
  type FieldResult,
  type OcrWord,
  type TemplateField,
  type TemplateReader
} from "@/lib/docScanner/types";

type TemplateEditorProps = {
  /** null for a new template. */
  id: number | null;
  onClose: () => void;
  onSaved: () => void;
};

type Test = {
  name: string;
  image: string;
  matchedBy: "words" | "ai" | null;
  fields: Record<string, FieldResult>;
  cost?: number;
};

const canvasToBlob = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not save the sample"))), "image/jpeg", 0.85)
  );

/**
 * Set up a kind of document: upload a sample, drag a box around each value,
 * name it, then try the template on other documents of the same kind. AI
 * templates can skip the boxes and just list the fields by name.
 */
export default function TemplateEditor({ id, onClose, onSaved }: TemplateEditorProps) {
  const [name, setName] = useState("");
  const [keywords, setKeywords] = useState("");
  const [reader, setReader] = useState<TemplateReader>("boxes");
  const [fields, setFields] = useState<TemplateField[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [image, setImage] = useState<string | null>(null);
  const [words, setWords] = useState<OcrWord[]>([]);
  const [samplePath, setSamplePath] = useState<string | null>(null);
  const [showWords, setShowWords] = useState(false);
  const [test, setTest] = useState<Test | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  // The name it was opened with, so "Save as new template" can insist on a different one.
  const [openedName, setOpenedName] = useState("");
  // A newly read sample, uploaded when the template is saved.
  const newSample = useRef<HTMLCanvasElement | null>(null);
  // Its file, which can also be filed as a document of this template on saving.
  const [sampleFile, setSampleFile] = useState<File | null>(null);
  const [fileSample, setFileSample] = useState(true);
  const sampleInput = useRef<HTMLInputElement>(null);
  const testInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (id === null) return;
    let active = true;

    (async () => {
      try {
        const { template } = await json<{
          template: DocTemplate & { sample_words: OcrWord[] | null; sample_url: string | null };
        }>(await fetch(`/api/doc-scanner/templates/${id}`));
        if (!active) return;
        setName(template.name);
        setOpenedName(template.name);
        setKeywords(template.keywords.join("\n"));
        setReader(template.reader ?? "boxes");
        setFields(template.fields);
        setWords(template.sample_words ?? []);
        setImage(template.sample_url);
        setSamplePath(template.sample_path ?? null);
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : "Could not open the template");
      }
    })();

    return () => {
      active = false;
    };
  }, [id]);

  const progress = (p: ReadProgress) =>
    setBusy(p.stage === "ocr" ? `Reading page ${p.page} of ${p.pages}…` : "Opening…");

  const loadSample = async (file: File) => {
    setBusy("Opening…");
    setError("");
    try {
      const read = await readDocument(await toPdf(file), progress);
      await read.close();
      newSample.current = read.image;
      setSampleFile(file);
      setImage(read.image.toDataURL("image/jpeg", 0.85));
      setWords(read.words);
      setTest(null);
      if (!name) setName(file.name.replace(/\.[^.]+$/, ""));
      // Boxes drawn on another sample would land in the wrong place on this one.
      if (fields.length) {
        setFields((current) => current.map((f) => reanchor(f, read.words)));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read the sample");
    } finally {
      setBusy("");
    }
  };

  /** Finds a field's label again on the current sample, e.g. after it's renamed. */
  const reanchor = (field: TemplateField, sampleWords = words): TemplateField => {
    const text = field.anchor?.text.trim();
    if (!text) return { ...field, anchor: undefined };
    // Anywhere on the page, preferring the copy nearest the value box.
    const match = findPhrase(sampleWords, text, field.box, Infinity);
    return { ...field, anchor: { text, box: match?.box } };
  };

  const addField = (box?: Box) => {
    const used = new Set(fields.map((f) => f.label));
    const preset = FIELD_PRESETS.find((p) => !used.has(p.label)) ?? { label: `Field ${fields.length + 1}`, kind: "text" as FieldKind };
    const anchor = box ? (suggestAnchor(words, box) ?? undefined) : undefined;
    const field: TemplateField = {
      key: fieldKey(preset.label),
      label: preset.label,
      kind: preset.kind,
      box,
      anchor
    };
    setFields((current) => [...current, field]);
    setSelected(fields.length);
  };

  const updateField = (index: number, change: Partial<TemplateField>) =>
    setFields((current) => current.map((f, i) => (i === index ? { ...f, ...change } : f)));

  /** The one field that's the document's number or page number; "" for none. */
  const markField = (flag: "docNumber" | "pageNumber", key: string) =>
    setFields((current) => current.map((f) => ({ ...f, [flag]: f.key === key || undefined })));

  const setLabel = (index: number, label: string) => {
    const preset = FIELD_PRESETS.find((p) => p.label === label);
    updateField(index, {
      label,
      key: fieldKey(label),
      ...(preset ? { kind: preset.kind } : {})
    });
  };

  const buildTemplate = (): DocTemplate => {
    const typed = keywords.split("\n").map((k) => k.trim()).filter(Boolean);
    // Without keywords of its own, a template is recognised by its field labels.
    const fallback = [...new Set(fields.map((f) => f.anchor?.text.trim()).filter((t): t is string => Boolean(t)))];
    return { id: id ?? 0, name: name.trim(), keywords: typed.length ? typed : fallback, fields, reader };
  };

  const runTest = async (file: File) => {
    setBusy("Opening…");
    setError("");
    try {
      const { read, matchedBy, fields: found, cost } = await extractWith(await toPdf(file), buildTemplate(), progress);
      setTest({ name: file.name, image: read.image.toDataURL("image/jpeg", 0.8), matchedBy, fields: found, cost });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read the document");
    } finally {
      setBusy("");
    }
  };

  /** Saves the template, or with asNew a separate copy of it - the one that was opened stays as it was. */
  const save = async (asNew = false) => {
    const keys = fields.map((f) => f.key);
    const create = id === null || asNew;
    if (!name.trim()) return setError("Give the template a name");
    if (asNew && name.trim().toLowerCase() === openedName.trim().toLowerCase()) {
      return setError("Change the name first, so the new template can be told apart from this one");
    }
    if (!image && reader !== "ai") return setError("Upload a sample first");
    if (!fields.length) return setError(reader === "ai" ? "Add at least one field" : "Draw at least one box");
    if (keys.some((k) => !k)) return setError("Every field needs a name");
    if (new Set(keys).size !== keys.length) return setError("Two fields have the same name");

    setBusy("Saving…");
    setError("");
    try {
      const template = buildTemplate();
      const body: Record<string, unknown> = { name: template.name, keywords: template.keywords, fields, reader };

      if (newSample.current) {
        const blob = await canvasToBlob(newSample.current);
        body.sample_path = await uploadFile(blob, `${fieldKey(template.name) || "sample"}.jpg`, "samples");
        body.sample_words = words;
      } else if (!samplePath && image) {
        body.sample_words = words;
      } else if (asNew && samplePath) {
        body.copy_sample_of = id;
      }

      const saved = await json<{ id?: number }>(
        await fetch(create ? "/api/doc-scanner/templates" : `/api/doc-scanner/templates/${id}`, {
          method: create ? "POST" : "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body)
        })
      );
      onSaved();

      const savedId = create ? saved.id : id;
      if (sampleFile && fileSample && savedId) {
        try {
          setBusy("Filing the sample…");
          await fileDocument(await toPdf(sampleFile), "upload", [], undefined, null, { ...template, id: savedId });
        } catch (err) {
          // The template is saved; saving again would make a second one.
          setError(
            `Template saved, but the sample couldn't be filed (${err instanceof Error ? err.message : "failed"}). Close this and upload it through Add.`
          );
          return;
        }
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
    } finally {
      setBusy("");
    }
  };

  const remove = async () => {
    if (id === null) return onClose();
    setBusy("Deleting…");
    try {
      await json(await fetch(`/api/doc-scanner/templates/${id}`, { method: "DELETE" }));
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete");
      setBusy("");
    }
  };

  const overlays: Overlay[] = [
    ...(showWords ? words.map((w) => ({ box: w.box, variant: "word" as const })) : []),
    ...fields.flatMap((f, i) => [
      ...(f.anchor?.box && i === selected ? [{ box: f.anchor.box, variant: "anchor" as const }] : []),
      ...(f.box ? [{ box: f.box, label: f.label, variant: i === selected ? ("new" as const) : ("field" as const) }] : [])
    ])
  ];

  const testOverlays: Overlay[] = test
    ? fields
        .filter((f) => test.fields[f.key]?.box)
        .map((f) => ({ box: test.fields[f.key].box!, label: f.label, variant: test.fields[f.key].ok ? "field" : "bad" }))
    : [];

  return (
    <section className="panel">
      <div className="section-heading">
        <div>
          <p className="section-kicker">{id === null ? "New template" : "Edit template"}</p>
          <h2>{name || "Untitled"}</h2>
          <p>
            {reader === "ai"
              ? "List the values to read. Boxes on the sample are optional - they just hint where to look."
              : "Drag a box around each value on the sample - just the value, not its printed label."}
          </p>
        </div>
        <button type="button" className="button button-secondary" onClick={onClose}>
          Close
        </button>
      </div>

      {error && (
        <p className="helper-text" role="alert" style={{ color: "#a51620" }}>
          {error}
        </p>
      )}
      {busy && <p className="helper-text">{busy}</p>}

      <div className="ds-split ds-split-editor">
        <div>
          {image ? (
            <PageView src={image} overlays={overlays} onDraw={busy ? undefined : addField} />
          ) : (
            <div className="ds-drop">
              <span className="helper-text" style={{ margin: 0 }}>
                {reader === "ai" ? "A sample is optional when reading with AI" : "Start with a good, typical example"}
              </span>
              <button type="button" className="button button-primary" onClick={() => sampleInput.current?.click()} disabled={Boolean(busy)}>
                Upload sample
              </button>
            </div>
          )}

          {image && (
            <div className="ds-inline" style={{ marginTop: 10 }}>
              <label className="ds-inline helper-text" style={{ margin: 0 }}>
                <input type="checkbox" checked={showWords} onChange={(e) => setShowWords(e.target.checked)} />
                Show the words it read
              </label>
              <button type="button" className="button button-secondary" onClick={() => sampleInput.current?.click()} disabled={Boolean(busy)}>
                Change sample
              </button>
            </div>
          )}
          <input
            ref={sampleInput}
            type="file"
            accept="application/pdf,image/*"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) loadSample(file);
              e.target.value = "";
            }}
          />
        </div>

        <div className="form-stack">
          <label className="field">
            <span className="field-label">Template name</span>
            <input className="control" value={name} onChange={(e) => setName(e.target.value)} placeholder="Delivery Note" />
          </label>

          <label className="ds-inline helper-text" style={{ margin: 0, alignItems: "flex-start" }}>
            <input
              type="checkbox"
              checked={reader === "ai"}
              onChange={(e) => {
                setReader(e.target.checked ? "ai" : "boxes");
                setTest(null);
              }}
            />
            <span>
              <strong>Read with AI (Claude Haiku)</strong> - for documents whose layout shifts. You just name the
              values; boxes and labels are optional hints. Costs about $0.0005 a page.
            </span>
          </label>

          {fields.length === 0 && image && reader !== "ai" && (
            <p className="helper-text">No boxes yet - drag on the page to draw one.</p>
          )}

          {fields.map((field, i) => (
            <div key={i} className="ds-field-row" onFocus={() => setSelected(i)} style={i === selected ? { borderColor: "var(--blue-700)" } : undefined}>
              <label className="field">
                <span className="field-label">Name</span>
                <input className="control" list="ds-field-presets" value={field.label} onChange={(e) => setLabel(i, e.target.value)} />
              </label>
              <div className="ds-inline">
                <label className="field" style={{ flex: 1 }}>
                  <span className="field-label">Type</span>
                  <select className="control" value={field.kind} onChange={(e) => updateField(i, { kind: e.target.value as FieldKind })}>
                    <option value="text">Text</option>
                    <option value="number">Number</option>
                    <option value="date">Date</option>
                  </select>
                </label>
                {field.kind === "date" && (
                  <label className="field" style={{ flex: 1.4 }}>
                    <span className="field-label">Written as</span>
                    <select
                      className="control"
                      value={field.dateOrder ?? "dmy"}
                      onChange={(e) => updateField(i, { dateOrder: e.target.value as DateOrder })}
                    >
                      <option value="dmy">Day first - 20/11/2026</option>
                      <option value="mdy">Month first (US) - 11/20/2026</option>
                    </select>
                  </label>
                )}
              </div>
              <label className="field">
                <span className="field-label">Printed label beside it</span>
                <input
                  className="control"
                  value={field.anchor?.text ?? ""}
                  onChange={(e) =>
                    updateField(i, { anchor: { text: e.target.value, box: field.anchor?.box } })
                  }
                  onBlur={() => updateField(i, reanchor(fields[i]))}
                  placeholder="e.g. Your Ref."
                />
              </label>
              {reader !== "ai" && field.anchor?.text.trim() && !field.anchor.box && words.length > 0 && (
                <p className="helper-text" style={{ margin: 0, color: "#a51620" }}>
                  Not found on the sample. Type it exactly as printed, or leave it blank.
                </p>
              )}
              <div className="ds-inline" style={{ justifyContent: "space-between" }}>
                <label className="ds-inline helper-text" style={{ margin: 0 }}>
                  <input type="checkbox" checked={Boolean(field.required)} onChange={(e) => updateField(i, { required: e.target.checked })} />
                  Must be filled in
                </label>
                <button
                  type="button"
                  className="button button-danger"
                  style={{ minHeight: 36 }}
                  onClick={() => {
                    setFields((current) => current.filter((_, j) => j !== i));
                    setSelected(null);
                  }}
                >
                  Remove
                </button>
              </div>
            </div>
          ))}
          {reader === "ai" && (
            <button type="button" className="button button-secondary" onClick={() => addField()} disabled={Boolean(busy)}>
              + Add field
            </button>
          )}
          <datalist id="ds-field-presets">
            {FIELD_PRESETS.map((p) => (
              <option key={p.label} value={p.label} />
            ))}
          </datalist>

          {fields.length > 0 && (
            <>
              <div className="ds-inline">
                <label className="field" style={{ flex: 1 }}>
                  <span className="field-label">Document number</span>
                  <select className="control" value={fields.find((f) => f.docNumber)?.key ?? ""} onChange={(e) => markField("docNumber", e.target.value)}>
                    <option value="">None</option>
                    {fields.map((f) => (
                      <option key={f.key} value={f.key}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field" style={{ flex: 1 }}>
                  <span className="field-label">Page number</span>
                  <select className="control" value={fields.find((f) => f.pageNumber)?.key ?? ""} onChange={(e) => markField("pageNumber", e.target.value)}>
                    <option value="">None</option>
                    {fields.map((f) => (
                      <option key={f.key} value={f.key}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <p className="helper-text" style={{ margin: 0 }}>
                For scanners that save each page as its own file: pages with the same document number are joined into
                one document, in page number order.
              </p>
            </>
          )}

          <label className="field">
            <span className="field-label">Recognised by (one phrase per line)</span>
            <textarea
              className="control"
              style={{ minHeight: 90, paddingTop: 10 }}
              value={keywords}
              onChange={(e) => setKeywords(e.target.value)}
              placeholder={"Printed words only this kind of document has, e.g.\nSales Delivery Note\nLeave empty to use the labels above"}
            />
          </label>
          <p className="helper-text" style={{ margin: 0 }}>
            When no template&apos;s phrases are found on a page, the AI looks at it and picks the template.
          </p>

          <button type="button" className="button button-secondary" onClick={() => testInput.current?.click()} disabled={Boolean(busy) || !fields.length}>
            Try it on another document
          </button>
          <input
            ref={testInput}
            type="file"
            accept="application/pdf,image/*"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) runTest(file);
              e.target.value = "";
            }}
          />

          {sampleFile && (
            <label className="ds-inline helper-text" style={{ margin: 0 }}>
              <input type="checkbox" checked={fileSample} onChange={(e) => setFileSample(e.target.checked)} />
              Also file the sample as a document, so it can be searched
            </label>
          )}
          <button type="button" className="button button-primary" onClick={() => save()} disabled={Boolean(busy)}>
            Save template
          </button>
          {id !== null && (
            <button type="button" className="button button-secondary" onClick={() => save(true)} disabled={Boolean(busy)}>
              Save as new template
            </button>
          )}
          {id !== null &&
            (confirmDelete ? (
              <div className="ds-inline">
                <button type="button" className="button button-danger" onClick={remove}>
                  Yes, delete template
                </button>
                <button type="button" className="button button-secondary" onClick={() => setConfirmDelete(false)}>
                  Keep it
                </button>
              </div>
            ) : (
              <button type="button" className="button button-danger" onClick={() => setConfirmDelete(true)}>
                Delete template
              </button>
            ))}
        </div>
      </div>

      {test && (
        <div style={{ marginTop: 20 }}>
          <div className="section-heading">
            <div>
              <p className="section-kicker">Test</p>
              <h3>{test.name}</h3>
              <p>
                {test.matchedBy === "words"
                  ? "Recognised as this template."
                  : test.matchedBy === "ai"
                    ? "Recognised as this template by AI - its 'Recognised by' phrases weren't found."
                    : "Not recognised as this template - check the 'Recognised by' phrases."}
                {test.cost !== undefined && ` Read by AI for $${test.cost.toFixed(4)}.`}
              </p>
            </div>
          </div>
          <div className="ds-split">
            <PageView src={test.image} overlays={testOverlays} />
            <div className="ds-list">
              {fields.map((f) => {
                const r = test.fields[f.key];
                return (
                  <div key={f.key} className="ds-item">
                    <span className="ds-item-top">
                      <span>{f.label}</span>
                      <span className={`ds-chip ${r?.ok ? "ds-chip-ok" : "ds-chip-error"}`}>{r?.ok ? "OK" : "Check"}</span>
                    </span>
                    <span className="ds-item-meta">{r?.value || "(empty)"}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
