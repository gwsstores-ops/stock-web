-- Doc Scanner (Tools -> Doc Scanner): scanned delivery notes and other
-- paperwork, indexed by the fields read off them.
-- Adds two tables and a private storage bucket. Rollback: 23_rollback_doc_scanner.sql

create extension if not exists pg_trgm with schema extensions;

-- A kind of document and where its fields sit, drawn as boxes on a sample.
create table doc_template (
  id            bigint generated always as identity primary key,
  name          text not null,
  -- Printed phrases that identify this kind of document.
  keywords      text[] not null default '{}',
  -- [{ key, label, kind, prefix, required, box, anchor }], see src/lib/docScanner/types.ts
  fields        jsonb not null default '[]',
  -- Page 1 of the sample (an image in the documents bucket) and the words
  -- read from it, so the boxes can be edited later.
  sample_path   text,
  sample_words  jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table document (
  id            bigint generated always as identity primary key,
  template_id   bigint references doc_template (id) on delete set null,
  -- The PDF in the documents bucket.
  file_path     text not null,
  file_name     text not null,
  -- SHA-256 of the file, so the same scan can't be filed twice.
  file_hash     text not null unique,
  -- upload | phone (email and scanner later)
  source        text not null default 'upload',
  pages         int not null default 1,
  -- indexed, or review when a field couldn't be read
  status        text not null default 'review',
  -- { key: { value, box, ok } }
  fields        jsonb not null default '{}',
  -- The template's date field, for sorting and filtering.
  doc_date      date,
  ocr_text      text not null default '',
  -- Field values, file name and OCR text in lower case, for search.
  search_text   text not null default '',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index document_search_idx on document using gin (search_text extensions.gin_trgm_ops);
create index document_status_idx on document (status, created_at desc);
create index document_date_idx on document (doc_date desc nulls last, created_at desc);

alter table doc_template enable row level security;
alter table document enable row level security;

-- No policies: only the API routes touch these tables, through the
-- service-role key. New tables no longer get Data API grants automatically.
grant select, insert, update, delete on public.doc_template to service_role;
grant select, insert, update, delete on public.document to service_role;

-- Private: files are only reached through short-lived signed links from the API.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('documents', 'documents', false, 26214400, array['application/pdf', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;
