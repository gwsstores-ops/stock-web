drop index if exists document_page_hashes_idx;
alter table document drop column if exists page_hashes, drop column if exists page_labels;
