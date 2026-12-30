-- EveryReply Postgres schema. The server applies this file at every start: each
-- statement creates only what is missing, so a database of any earlier version
-- opens in place. Table and column names are a migration contract.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  site_url text NOT NULL,
  site_index jsonb NOT NULL DEFAULT '[]'::jsonb,
  indexed_at timestamptz NOT NULL DEFAULT now(),
  retention_days integer DEFAULT 30,
  enabled boolean NOT NULL DEFAULT true,
  excludes jsonb NOT NULL DEFAULT '[]'::jsonb,
  dismissed jsonb NOT NULL DEFAULT '[]'::jsonb,
  greeting text,
  site_links jsonb NOT NULL DEFAULT '[]'::jsonb,
  hours jsonb,
  bot_title text,
  accent_color text,
  widget_position text,
  search_limit integer,
  bubble_icon text,
  bubble_image text,
  robots_mode text,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS site_index jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS indexed_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS retention_days integer DEFAULT 30;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS enabled boolean NOT NULL DEFAULT true;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS excludes jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS dismissed jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS greeting text;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS site_links jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS hours jsonb;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS bot_title text;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS accent_color text;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS widget_position text;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS search_limit integer;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS bubble_icon text;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS bubble_image text;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS robots_mode text;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS expires_at timestamptz;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS overrides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  question text NOT NULL,
  answer text NOT NULL,
  url text,
  origin text NOT NULL DEFAULT 'manual',
  in_menu boolean NOT NULL DEFAULT false,
  attachment jsonb,
  hits integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE overrides ADD COLUMN IF NOT EXISTS url text;
ALTER TABLE overrides ADD COLUMN IF NOT EXISTS origin text NOT NULL DEFAULT 'manual';
ALTER TABLE overrides ADD COLUMN IF NOT EXISTS in_menu boolean NOT NULL DEFAULT false;
ALTER TABLE overrides ADD COLUMN IF NOT EXISTS attachment jsonb;
ALTER TABLE overrides ADD COLUMN IF NOT EXISTS hits integer NOT NULL DEFAULT 0;
ALTER TABLE overrides ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX IF NOT EXISTS overrides_tenant_idx ON overrides (tenant_id);

CREATE TABLE IF NOT EXISTS documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,
  bytes integer NOT NULL DEFAULT 0,
  mimetype text,
  original bytea,
  chunks jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE documents ADD COLUMN IF NOT EXISTS bytes integer NOT NULL DEFAULT 0;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS mimetype text;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS original bytea;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS chunks jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX IF NOT EXISTS documents_tenant_idx ON documents (tenant_id);

CREATE TABLE IF NOT EXISTS conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  channel text NOT NULL DEFAULT 'widget',
  question text NOT NULL,
  answer text NOT NULL,
  sources jsonb NOT NULL DEFAULT '[]'::jsonb,
  trace jsonb NOT NULL DEFAULT '{}'::jsonb,
  override_hit boolean NOT NULL DEFAULT false,
  session_id text,
  attachment jsonb,
  closed boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS channel text NOT NULL DEFAULT 'widget';
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS sources jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS trace jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS override_hit boolean NOT NULL DEFAULT false;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS session_id text;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS attachment jsonb;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS closed boolean NOT NULL DEFAULT false;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX IF NOT EXISTS conversations_tenant_idx ON conversations (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS conversations_session_idx ON conversations (tenant_id, session_id);

CREATE TABLE IF NOT EXISTS admin_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  password_hash text,
  sso_provider text,
  sso_subject text,
  session_epoch integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz
);
ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS password_hash text;
ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS sso_provider text;
ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS sso_subject text;
ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS session_epoch integer NOT NULL DEFAULT 1;
ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS last_login_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS admin_users_sso_idx ON admin_users (sso_provider, sso_subject)
  WHERE sso_provider IS NOT NULL;

CREATE TABLE IF NOT EXISTS api_keys (
  prefix text PRIMARY KEY,
  name text NOT NULL,
  key_hash text NOT NULL,
  scope text NOT NULL DEFAULT 'full',
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS scope text NOT NULL DEFAULT 'full';
ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS last_used_at timestamptz;
ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS revoked_at timestamptz;

CREATE TABLE IF NOT EXISTS server_settings (
  name text PRIMARY KEY,
  value text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE server_settings ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS server_secrets (
  name text PRIMARY KEY,
  value text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE server_secrets ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS spend_quotas (
  key text PRIMARY KEY,
  amount numeric NOT NULL,
  window_kind text NOT NULL,
  currency text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE spend_quotas ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS spend_usage (
  key text NOT NULL,
  period text NOT NULL,
  cost numeric NOT NULL DEFAULT 0,
  tokens_in bigint NOT NULL DEFAULT 0,
  tokens_out bigint NOT NULL DEFAULT 0,
  calls integer NOT NULL DEFAULT 0,
  PRIMARY KEY (key, period)
);
ALTER TABLE spend_usage ADD COLUMN IF NOT EXISTS cost numeric NOT NULL DEFAULT 0;
ALTER TABLE spend_usage ADD COLUMN IF NOT EXISTS tokens_in bigint NOT NULL DEFAULT 0;
ALTER TABLE spend_usage ADD COLUMN IF NOT EXISTS tokens_out bigint NOT NULL DEFAULT 0;
ALTER TABLE spend_usage ADD COLUMN IF NOT EXISTS calls integer NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS blocked_domains (
  domain text PRIMARY KEY,
  reason text NOT NULL DEFAULT 'takedown',
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE blocked_domains ADD COLUMN IF NOT EXISTS reason text NOT NULL DEFAULT 'takedown';
ALTER TABLE blocked_domains ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS try_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL,
  tenant_id uuid,
  host text,
  question text,
  answer text,
  code text,
  cost double precision
);
ALTER TABLE try_log ADD COLUMN IF NOT EXISTS tenant_id uuid;
ALTER TABLE try_log ADD COLUMN IF NOT EXISTS host text;
ALTER TABLE try_log ADD COLUMN IF NOT EXISTS question text;
ALTER TABLE try_log ADD COLUMN IF NOT EXISTS answer text;
ALTER TABLE try_log ADD COLUMN IF NOT EXISTS code text;
ALTER TABLE try_log ADD COLUMN IF NOT EXISTS cost double precision;
ALTER TABLE try_log ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX IF NOT EXISTS try_log_created ON try_log (created_at);
