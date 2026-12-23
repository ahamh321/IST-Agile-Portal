/*
  Upgrade: AUTO_CLOSE off. For databases created before 2026-12-23 (new databases get it from
  01-create-database.sql). Safe to run again: it only acts while AUTO_CLOSE is still on.

    sqlcmd -S .\SQLEXPRESS -E -C -I -d ISTAgilePortal -i upgrade\2026-12-23-auto-close-off.sql

  With AUTO_CLOSE on (SQL Server Express's default), SQL Server shuts the database down whenever
  nobody is connected and starts it again on the next request: the site's first request after a
  quiet spell waits for it, and the email job reopens it every few minutes.
*/
IF DATABASEPROPERTYEX(DB_NAME(), 'IsAutoClose') = 1
  ALTER DATABASE CURRENT SET AUTO_CLOSE OFF;
GO
