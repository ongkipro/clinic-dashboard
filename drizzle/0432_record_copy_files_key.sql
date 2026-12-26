-- 0432_record_copy_files_key: n-red-data
-- Every table of a clinic carries UNIQUE (tenant_id, id), so a later row can only point at it together with its clinic (05 §3.1). 0355 left it out.
-- Expand only: one key that every row already meets (id is the primary key). Rollback: nothing reads it.
ALTER TABLE "record_copy_files" ADD CONSTRAINT "record_copy_files_tenant_id_id_key" UNIQUE("tenant_id","id");
