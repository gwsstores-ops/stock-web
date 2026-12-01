-- Doc Scanner: a scanner that saves one file per page has the pages joined
-- back into one document, matched by its document number. The joined files'
-- hashes are kept so uploading them again is spotted as a duplicate, and each
-- page's printed page number (0 when unknown) so pages go in order.
-- Rollback: 26_rollback_doc_scanner_joined_pages.sql

alter table document
  add column page_hashes text[] not null default '{}',
  add column page_labels int[] not null default '{}';

create index document_page_hashes_idx on document using gin (page_hashes);
