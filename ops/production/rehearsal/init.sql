-- Fresh disposable cluster ONLY; psql receives passwords from private env.
\set ON_ERROR_STOP on
\getenv migrator_password MIGRATOR_PASSWORD
\getenv runtime_password RUNTIME_PASSWORD
\getenv backup_password BACKUP_PASSWORD

CREATE ROLE authenticated NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE assetx_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'migrator_password';
CREATE ROLE assetx_app LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'runtime_password';
CREATE ROLE assetx_backup LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS PASSWORD :'backup_password';
GRANT authenticated TO assetx_app;

ALTER DATABASE assetx_fixture OWNER TO assetx_migrator;
REVOKE ALL ON DATABASE assetx_fixture FROM PUBLIC;
GRANT CONNECT ON DATABASE assetx_fixture TO assetx_app, assetx_backup;
ALTER SCHEMA public OWNER TO assetx_migrator;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE assetx_migrator IN SCHEMA public GRANT SELECT ON TABLES TO assetx_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE assetx_migrator IN SCHEMA public GRANT SELECT ON SEQUENCES TO assetx_backup;

CREATE DATABASE assetx_restore_smoke_ci OWNER postgres;
REVOKE ALL ON DATABASE assetx_restore_smoke_ci FROM PUBLIC, assetx_app;
