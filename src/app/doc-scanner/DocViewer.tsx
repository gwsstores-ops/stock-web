"use client";

import { useEffect, useState } from "react";
import PageView, { type Overlay } from "./PageView";
import { extractWith, json } from "@/lib/docScanner/client";
import { cleanValue } from "@/lib/docScanner/extract";
import { downloadAsFile, renderFirstPage } from "@/lib/docScanner/read";
import type { DocRecord, DocTemplate, FieldResult, TemplateField } from "@/lib/docScanner/types";

/** Dates typed in here are day first, as people in Ireland write them, whatever order the document uses. */
const typed = (field: TemplateField): TemplateField => ({ ...field, dateOrder: "dmy" });

type DocViewerProps = {
  id: number;
  templates: DocTemplate[];
  onClose: () => void;
  /** Called after a save or delete, so lists can refresh. */
  onChanged: () => void;
  /** Just shows the values, for looking documents up rather than correcting them. */
  readOnly?: boolean;
  /** Offers an Edit button on a read-only document, for Admin. */
  canEdit?: boolean;
};

/** A stored yyyy-mm-dd date as people here read it, e.g. 20/11/2026. */
const showValue = (value: string, field: TemplateField | null) => {
  const iso = field?.kind === "date" ? value.match(/^(\d{4})-(\d{2})-(\d{2})$/) : null;
  return iso ? `${iso[3]}/${iso[2]}/${iso[1]}` : value;
};

/** One filed document: page 1 with its field boxes, and the values to check or correct. */
export default function DocViewer({
  id,
  templates,
  onClose,
  onChanged,
  readOnly = false,
  canEdit = false
}: DocViewerProps) {
  const [doc, setDoc] = useState<DocRecord | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [image, setImage] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, FieldResult>>({});
  const [templateId, setTemplateId] = useState<number | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    let active = true;
    setDoc(null);
    setImage(null);
    setEditing(false);
    setError("");

    (async () => {
      try {
        const data = await json<{ doc: DocRecord; url: string | null }>(
          await fetch(`/api/doc-scanner/docs/${id}`)
        );
        if (!active) return;
        setDoc(data.doc);
        setUrl(data.url);
        setFields(data.doc.fields ?? {});
        setTemplateId(data.doc.template_id);
        if (data.url) {
          const src = await renderFirstPage(data.url);
          if (active) setImage(src);
        }
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : "Could not open the document");
      }
    })();

    return () => {
      active = false;
    };
  }, [id]);

  const template = templates.find((t) => t.id === templateId) ?? null;

  // The template's fields in order, plus any values kept from an older template.
  const rows = [
    ...(template?.fields.map((f) => ({ key: f.key, label: f.label, field: f })) ?? []),
    ...Object.keys(fields)
      .filter((key) => !template?.fields.some((f) => f.key === key))
      .map((key) => ({ key, label: key.replace(/_/g, " "), field: null }))
  ];

  const overlays: Overlay[] = rows
    .filter((r) => fields[r.key]?.box)
    .map((r) => ({
      box: fields[r.key].box!,
      label: r.label,
      variant: fields[r.key].ok ? "field" : "bad"
    }));

  const setValue = (key: string, value: string) => {
    const field = template?.fields.find((f) => f.key === key);
    const ok = field ? cleanValue(value, typed(field)).ok || (!field.required && value === "") : true;
    setFields((current) => ({ ...current, [key]: { box: current[key]?.box ?? null, value, ok } }));
  };

  const reread = async () => {
    if (!url || !doc || !template) return;
    setBusy("Reading the document again…");
    setError("");
    try {
      const file = await downloadAsFile(url, doc.file_name);
      setFields((await extractWith(file, template)).fields);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read the document");
    } finally {
      setBusy("");
    }
  };

  const save = async (status: "indexed" | "review") => {
    setBusy("Saving…");
    setError("");

    // Typed dates, numbers, finishes and sizes are tidied the same way as read ones (20/11/26 -> 2026-11-20).
    const tidied = Object.fromEntries(
      Object.entries(fields).map(([key, result]) => {
        const field = template?.fields.find((f) => f.key === key);
        if (!field || (field.kind === "text" && !["finish", "size"].includes(field.key)) || !result.value) return [key, result];
        const clean = cleanValue(result.value, typed(field));
        return [key, clean.ok ? { ...result, value: clean.value } : result];
      })
    );

    try {
      await json(
        await fetch(`/api/doc-scanner/docs/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fields: tidied, template_id: templateId, status })
        })
      );
      onChanged();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
    } finally {
      setBusy("");
    }
  };

  const remove = async () => {
    setBusy("Deleting…");
    try {
      await json(await fetch(`/api/doc-scanner/docs/${id}`, { method: "DELETE" }));
      onChanged();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete");
      setBusy("");
    }
  };

  return (
    <section className="panel">
      <div className="section-heading">
        <div>
          <p className="section-kicker">{doc?.status === "review" ? "Needs checking" : "Filed"}</p>
          <h2>{doc?.file_name ?? "Opening…"}</h2>
          {doc && (
            <p>
              {doc.pages} page{doc.pages === 1 ? "" : "s"} · added{" "}
              {new Date(doc.created_at).toLocaleDateString("en-IE")} · {doc.source}
            </p>
          )}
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

      <div className="ds-split">
        <div>
          {image ? (
            <PageView src={image} overlays={overlays} />
          ) : (
            <p className="helper-text">{url === null && doc ? "The file is missing." : "Loading page…"}</p>
          )}
          {url && (
            <a className="button button-secondary button-block" href={url} target="_blank" rel="noreferrer"
              style={{ marginTop: 10, display: "grid", placeItems: "center" }}>
              Open PDF
            </a>
          )}
        </div>

        {readOnly && !editing ? (
          <div className="form-stack">
            <div className="field">
              <span className="field-label">Document type</span>
              <span className="ds-value">{template?.name ?? "Not recognised"}</span>
            </div>
            {rows.map((row) => (
              <div key={row.key} className="field">
                <span className="field-label">{row.label}</span>
                <span className="ds-value">{showValue(fields[row.key]?.value ?? "", row.field) || "–"}</span>
              </div>
            ))}
            {canEdit && (
              <button type="button" className="button button-secondary" onClick={() => setEditing(true)} disabled={!doc}>
                Edit
              </button>
            )}
          </div>
        ) : (
          <div className="form-stack">
            <label className="field">
              <span className="field-label">Document type</span>
              <select
                className="control"
                value={templateId ?? ""}
                onChange={(e) => setTemplateId(e.target.value ? Number(e.target.value) : null)}
              >
                <option value="">Not recognised</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>

            {template && (
              <button type="button" className="button button-secondary" onClick={reread} disabled={Boolean(busy)}>
                Read again as {template.name}
              </button>
            )}

            {rows.map((row) => {
              const result = fields[row.key];
              const bad = result && !result.ok;
              return (
                <label key={row.key} className="field">
                  <span className="field-label" style={bad ? { color: "#a51620" } : undefined}>
                    {row.label}
                    {row.field?.kind === "date" ? " (yyyy-mm-dd)" : ""}
                    {bad ? " – check" : ""}
                  </span>
                  <input
                    className="control"
                    value={result?.value ?? ""}
                    onChange={(e) => setValue(row.key, e.target.value)}
                    autoComplete="off"
                  />
                </label>
              );
            })}

            {busy && <p className="helper-text">{busy}</p>}

            <button type="button" className="button button-primary" onClick={() => save("indexed")} disabled={Boolean(busy) || !doc}>
              Save
            </button>
            {doc?.status === "indexed" && (
              <button type="button" className="button button-secondary" onClick={() => save("review")} disabled={Boolean(busy)}>
                Save and send to Review
              </button>
            )}
            {confirmDelete ? (
              <div className="ds-inline">
                <button type="button" className="button button-danger" onClick={remove} disabled={Boolean(busy)}>
                  Yes, delete it
                </button>
                <button type="button" className="button button-secondary" onClick={() => setConfirmDelete(false)}>
                  Keep it
                </button>
              </div>
            ) : (
              <button type="button" className="button button-danger" onClick={() => setConfirmDelete(true)} disabled={Boolean(busy)}>
                Delete document
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
