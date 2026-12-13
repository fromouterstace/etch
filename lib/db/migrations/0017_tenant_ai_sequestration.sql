-- Migration 0017: Per-tenant AI provider sequestration (BYOK encrypted keys, rate limits, ZDR flag)
-- and metadata-only AI execution audit ledger (forced RLS, organization_id NOT NULL).

CREATE TABLE IF NOT EXISTS tenants.ai_provider_configs (
  id serial PRIMARY KEY,
  organization_id integer NOT NULL REFERENCES tenants.organizations(id),
  provider text NOT NULL DEFAULT 'anthropic',
  use_own_key boolean NOT NULL DEFAULT false,
  encrypted_credentials text,
  credential_hint text,
  custom_base_url text,
  zero_data_retention boolean NOT NULL DEFAULT false,
  max_concurrent_requests integer NOT NULL DEFAULT 3,
  max_requests_per_minute integer NOT NULL DEFAULT 20,
  updated_by text,
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT ai_provider_configs_limits_chk CHECK (max_concurrent_requests >= 1 AND max_requests_per_minute >= 1)
);
CREATE UNIQUE INDEX IF NOT EXISTS ai_provider_configs_org_id_uidx
  ON tenants.ai_provider_configs (organization_id);

CREATE TABLE IF NOT EXISTS tenants.ai_execution_logs (
  id serial PRIMARY KEY,
  organization_id integer NOT NULL REFERENCES tenants.organizations(id),
  actor_id text,
  purpose text NOT NULL,
  model text NOT NULL,
  used_tenant_key boolean NOT NULL DEFAULT false,
  input_tokens integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  latency_ms integer NOT NULL DEFAULT 0,
  request_sha256 text NOT NULL,
  status text NOT NULL DEFAULT 'ok',
  error_code text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT ai_execution_logs_status_chk CHECK (status IN ('ok', 'rate_limited', 'error'))
);
CREATE INDEX IF NOT EXISTS ai_execution_logs_org_created_idx
  ON tenants.ai_execution_logs (organization_id, created_at);
