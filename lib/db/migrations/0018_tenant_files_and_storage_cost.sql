-- Migration 0018: Per-tenant file registry (`tenants.files`), monthly storage/egress cost ledger
-- (`tenants.tenant_storage_usage`), and optional dedicated enterprise `storage_bucket` on `tenants.organizations`.

ALTER TABLE tenants.organizations
  ADD COLUMN IF NOT EXISTS storage_bucket text;

CREATE TABLE IF NOT EXISTS tenants.files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id integer NOT NULL REFERENCES tenants.organizations(id),
  storage_key text NOT NULL,
  storage_bucket text,
  original_name text,
  mime_type text,
  size_bytes bigint NOT NULL DEFAULT 0,
  checksum text,
  uploaded_by text,
  status text NOT NULL DEFAULT 'pending',
  google_drive_file_id text,
  google_drive_web_url text,
  google_drive_synced_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  deleted_at timestamp with time zone,
  CONSTRAINT tenant_files_status_chk CHECK (status IN ('pending', 'scanned', 'ready', 'deleted')),
  CONSTRAINT tenant_files_size_nonneg_chk CHECK (size_bytes >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS tenant_files_org_storage_key_uidx
  ON tenants.files (organization_id, storage_key);
CREATE INDEX IF NOT EXISTS tenant_files_org_status_created_idx
  ON tenants.files (organization_id, status, created_at);

CREATE TABLE IF NOT EXISTS tenants.tenant_storage_usage (
  id serial PRIMARY KEY,
  organization_id integer NOT NULL REFERENCES tenants.organizations(id),
  month text NOT NULL,
  storage_bytes bigint NOT NULL DEFAULT 0,
  egress_bytes bigint NOT NULL DEFAULT 0,
  requests integer NOT NULL DEFAULT 0,
  processing_units integer NOT NULL DEFAULT 0,
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT tenant_storage_usage_nonneg_chk CHECK (
    storage_bytes >= 0 AND egress_bytes >= 0 AND requests >= 0 AND processing_units >= 0
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS tenant_storage_usage_org_month_uidx
  ON tenants.tenant_storage_usage (organization_id, month);
