-- Removes the Doc Scanner tables. The documents bucket must be emptied
-- (Supabase dashboard -> Storage) before it can be deleted.

drop table if exists document;
drop table if exists doc_template;
delete from storage.buckets where id = 'documents';
