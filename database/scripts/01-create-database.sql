/*
  IST Agile Portal: creates the empty database.
  Run first, as a login allowed to create databases:
    sqlcmd -S .\SQLEXPRESS -E -i 01-create-database.sql
  The data and log files go to the server's default folders.
*/
IF DB_ID(N'ISTAgilePortal') IS NULL
BEGIN
  CREATE DATABASE ISTAgilePortal COLLATE Arabic_100_CI_AS_SC_UTF8;
END
GO

ALTER DATABASE ISTAgilePortal SET READ_COMMITTED_SNAPSHOT ON WITH ROLLBACK IMMEDIATE;
ALTER DATABASE ISTAgilePortal SET RECOVERY SIMPLE;
ALTER DATABASE ISTAgilePortal SET AUTO_CLOSE OFF;
GO
