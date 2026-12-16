/*
  Upgrade: several Admins. For databases created before 2026-12-15.
  Safe to run again: it only drops the index if it's still there.

    sqlcmd -S .\SQLEXPRESS -E -I -d ISTAgilePortal -i upgrade\2026-12-15-several-admins.sql

  - Drops UX_Users_OneAdmin (only one user with the Admin role), so any Admin can make others.
    The API keeps the original Admin account (u-admin) an active Admin ("original-admin-fixed"),
    so there is always at least one.

  New databases get this from 02-schema.sql; keep the two definitions the same.
*/
SET XACT_ABORT ON;
SET NOCOUNT ON;

IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_Users_OneAdmin' AND object_id = OBJECT_ID(N'dbo.Users'))
BEGIN
  DROP INDEX UX_Users_OneAdmin ON dbo.Users;
  PRINT 'Dropped UX_Users_OneAdmin: several people may now be Admins.';
END
ELSE
  PRINT 'UX_Users_OneAdmin is already gone: nothing to do.';
GO
