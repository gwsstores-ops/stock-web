"use client";

import { useEffect, useMemo, useState } from "react";
import { json } from "@/lib/docScanner/client";
import { CORRECTIONS_SHOWN, type CorrectionRow, type DocTemplate } from "@/lib/docScanner/types";

type CorrectionsTabProps = {
  templates: DocTemplate[];
  /** Bumped by the page to reload after a change. */
  refreshKey: number;
  canDelete: boolean;
  onOpen: (id: number) => void;
};

const formatWhen = (iso: string) =>
  new Date(iso).toLocaleString("en-IE", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

const sameText = (value: string) => value.trim().toUpperCase();

/**
 * Every correction made on the Review screen, by template: what was read, what
 * it was put right to, and whether AI reading is still shown it. The same
 * reading put right two different ways is flagged, since it leaves the AI
 * guessing.
 */
export default function CorrectionsTab({ templates, refreshKey, canDelete, onOpen }: CorrectionsTabProps) {
  const [corrections, setCorrections] = useState<CorrectionRow[]>([]);
  const [templateId, setTemplateId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState<number | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    fetch("/api/doc-scanner/corrections")
      .then((res) => json<{ corrections: CorrectionRow[] }>(res))
      .then((data) => active && setCorrections(data.corrections))
      .catch((err) => active && setError(err instanceof Error ? err.message : "Could not load corrections"))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [refreshKey]);

  const groups = useMemo(() => {
    const byTemplate = new Map<number, CorrectionRow[]>();
    for (const c of corrections) byTemplate.set(c.template_id, [...(byTemplate.get(c.template_id) ?? []), c]);

    return [...byTemplate.entries()]
      .map(([id, rows]) => {
        const template = templates.find((t) => t.id === id);
        // AI reading skips corrections to fields the template no longer has, before taking the latest.
        const fieldKeys = template ? new Set(template.fields.map((f) => f.key)) : null;
        const fieldGone = (key: string) => !!fieldKeys && !fieldKeys.has(key);
        // Rows come newest first, as the AI is given them.
        const shown = new Set(
          rows
            .filter((r) => !fieldGone(r.field_key))
            .slice(0, CORRECTIONS_SHOWN)
            .map((r) => r.id)
        );
        const answers = new Map<string, Set<string>>();
        for (const r of rows) {
          if (!r.read_value.trim()) continue;
          const key = `${r.field_key}\n${sameText(r.read_value)}`;
          answers.set(key, (answers.get(key) ?? new Set()).add(sameText(r.corrected_value)));
        }
        const clashes = (r: CorrectionRow) => {
          if ((answers.get(`${r.field_key}\n${sameText(r.read_value)}`)?.size ?? 0) > 1) return true;
          // Put right to what another one was put right from, and the other way round.
          // A change of case alone is only undone by the exact opposite change.
          const caseOnly = sameText(r.read_value) === sameText(r.corrected_value);
          const same = (a: string, b: string) => (caseOnly ? a.trim() === b.trim() : sameText(a) === sameText(b));
          return rows.some(
            (o) =>
              o.id !== r.id &&
              o.field_key === r.field_key &&
              same(o.read_value, r.corrected_value) &&
              same(o.corrected_value, r.read_value)
          );
        };
        return {
          id,
          name: template?.name ?? `Template ${id}`,
          reader: template?.reader,
          label: (key: string) => template?.fields.find((f) => f.key === key)?.label ?? key,
          rows,
          shown,
          fieldGone,
          clashes
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [corrections, templates]);

  const visible = templateId ? groups.filter((g) => String(g.id) === templateId) : groups;

  const remove = async (id: number) => {
    setDeleting(id);
    setError("");
    try {
      await json(await fetch(`/api/doc-scanner/corrections?id=${id}`, { method: "DELETE" }));
      setCorrections((current) => current.filter((c) => c.id !== id));
      setConfirming(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete the correction");
    } finally {
      setDeleting(null);
    }
  };

  return (
    <section className="panel">
      <div className="section-heading">
        <div>
          <p className="section-kicker">Corrections</p>
          <h2>What AI reading has been taught</h2>
          <p>
            Values put right on the Review screen. AI reading is shown each template&apos;s latest {CORRECTIONS_SHOWN}.
            Deleting one stops the AI learning from it; the document keeps its value.
          </p>
        </div>
      </div>

      <label className="field">
        <span className="field-label">Template</span>
        <select className="control" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
          <option value="">All templates</option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name} ({g.rows.length})
            </option>
          ))}
        </select>
      </label>

      {error && (
        <p className="helper-text" role="alert" style={{ color: "#a51620" }}>
          {error}
        </p>
      )}
      {loading && <p className="helper-text">Loading…</p>}
      {!loading && !error && corrections.length === 0 && <p className="helper-text">No corrections yet.</p>}

      {visible.map((g) => (
        <div key={g.id} style={{ marginTop: 18 }}>
          <h3 style={{ margin: "0 0 4px" }}>
            {g.name} <span className="ds-item-meta">({g.rows.length})</span>
          </h3>
          {g.reader !== "ai" && (
            <p className="helper-text">This template reads by boxes, so these aren&apos;t used until it&apos;s switched to AI reading.</p>
          )}
          <div className="ds-list">
            {g.rows.map((c) => (
              <div key={c.id} className="ds-item">
                <span className="ds-item-top">
                  <span>{g.label(c.field_key)}</span>
                  <span style={{ display: "flex", gap: 6 }}>
                    {g.clashes(c) && <span className="ds-chip ds-chip-error">Clashes</span>}
                    {g.shown.has(c.id) ? (
                      <span className="ds-chip ds-chip-ok">Used</span>
                    ) : g.fieldGone(c.field_key) ? (
                      <span className="ds-chip ds-chip-review">Field deleted</span>
                    ) : (
                      <span className="ds-chip ds-chip-review">Too old</span>
                    )}
                  </span>
                </span>
                <span style={{ overflowWrap: "anywhere" }}>
                  <s style={{ color: "var(--ink-500)" }}>{c.read_value || "(nothing read)"}</s> → <strong>{c.corrected_value}</strong>
                </span>
                <span className="ds-item-meta">
                  {c.file_name ?? `Document ${c.document_id}`} · {formatWhen(c.updated_at)}
                </span>
                <span style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 4 }}>
                  <button type="button" className="button button-secondary" onClick={() => onOpen(c.document_id)}>
                    Open document
                  </button>
                  {canDelete &&
                    (confirming === c.id ? (
                      <>
                        <button
                          type="button"
                          className="button button-danger"
                          onClick={() => remove(c.id)}
                          disabled={deleting === c.id}
                        >
                          {deleting === c.id ? "Deleting…" : "Yes, delete"}
                        </button>
                        <button type="button" className="button button-secondary" onClick={() => setConfirming(null)}>
                          Keep
                        </button>
                      </>
                    ) : (
                      <button type="button" className="button button-secondary" onClick={() => setConfirming(c.id)}>
                        Delete
                      </button>
                    ))}
                </span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}
