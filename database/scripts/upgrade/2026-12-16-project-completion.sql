/*
  Upgrade: projects can be marked complete. For databases created before 2026-12-16.
  Safe to run again: each step checks whether it's already done.

    sqlcmd -S .\SQLEXPRESS -E -C -I -d ISTAgilePortal -i upgrade\2026-12-16-project-completion.sql

  - Projects.CompletedAt (NULL while the project is open) and Projects.CompletedById (who marked it,
    cleared if that person is deleted), with CK_Projects_Completed.
  - Existing projects stay open (both NULL).

  New databases get this from 02-schema.sql; keep the two definitions the same.
*/
SET XACT_ABORT ON;
SET NOCOUNT ON;

IF COL_LENGTH(N'dbo.Projects', N'CompletedAt') IS NULL
BEGIN
  ALTER TABLE dbo.Projects ADD CompletedAt DATETIME2(3) NULL;
  PRINT 'Added Projects.CompletedAt.';
END
ELSE
  PRINT 'Projects.CompletedAt is already there.';
GO

IF COL_LENGTH(N'dbo.Projects', N'CompletedById') IS NULL
BEGIN
  ALTER TABLE dbo.Projects ADD CompletedById VARCHAR(64) NULL
    CONSTRAINT FK_Projects_CompletedBy REFERENCES dbo.Users (Id) ON DELETE SET NULL;
  PRINT 'Added Projects.CompletedById.';
END
ELSE
  PRINT 'Projects.CompletedById is already there.';
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_Projects_Completed')
BEGIN
  ALTER TABLE dbo.Projects ADD CONSTRAINT CK_Projects_Completed
    CHECK (CompletedById IS NULL OR CompletedAt IS NOT NULL);
  PRINT 'Added CK_Projects_Completed.';
END
ELSE
  PRINT 'CK_Projects_Completed is already there.';
GO
