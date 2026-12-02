-- Doc Scanner: what was read off a document and what a person corrected it to
-- on the Review screen. AI reading is shown a template's recent corrections so
-- it doesn't make the same mistake again.
-- Rollback: 27_rollback_doc_scanner_corrections.sql

create table doc_correction (
  id               bigint generated always as identity primary key,
  template_id      bigint not null references doc_template (id) on delete cascade,
  document_id      bigint not null references document (id) on delete cascade,
  field_key        text not null,
  -- As first read; empty when nothing was read.
  read_value       text not null default '',
  corrected_value  text not null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (document_id, field_key)
);

create index doc_correction_template_idx on doc_correction (template_id, updated_at desc);

alter table doc_correction enable row level security;

-- No policies: only the API routes touch it, through the service-role key.
grant select, insert, update, delete on public.doc_correction to service_role;
