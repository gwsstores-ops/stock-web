-- Doc Scanner: each document's file size, for the "X MB of 1 GB used" line.
-- Rollback: 24_rollback_doc_scanner_file_size.sql

alter table document add column file_size bigint not null default 0;

-- Documents filed before this column existed.
update document d
set file_size = (o.metadata->>'size')::bigint
from storage.objects o
where o.bucket_id = 'documents' and o.name = d.file_path;
