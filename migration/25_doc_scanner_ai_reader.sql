-- Doc Scanner: a template's fields can be read by AI (Claude Haiku) instead of
-- from the boxes drawn on its sample. Rollback: 25_rollback_doc_scanner_ai_reader.sql

alter table doc_template
  add column reader text not null default 'boxes' check (reader in ('boxes', 'ai'));
