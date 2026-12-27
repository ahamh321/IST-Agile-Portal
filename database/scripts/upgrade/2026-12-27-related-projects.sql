/*
  Upgrade: related projects. For databases created before 2026-12-27.
  Safe to run again: it checks whether it's already done.

    sqlcmd -S .\SQLEXPRESS -E -C -I -d ISTAgilePortal -i upgrade\2026-12-27-related-projects.sql

  - ProjectLinks: a two-way link between two projects, apart from subprojects, stored once in each
    direction (who linked them and when). Existing projects start with no links.
  - Projects.CreatedFromId: the project a new related project was created from (the Projects page
    shows it under that one). Empty (NULL) on every existing project.

  Nothing existing is changed or removed: it only adds a table and an empty column.

  New databases get this from 02-schema.sql; keep the two definitions the same.
*/
SET XACT_ABORT ON;
SET NOCOUNT ON;

IF OBJECT_ID(N'dbo.ProjectLinks', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.ProjectLinks (
    ProjectId         VARCHAR(64)  NOT NULL CONSTRAINT FK_ProjectLinks_Projects REFERENCES dbo.Projects (Id) ON DELETE CASCADE,
    RelatedProjectId  VARCHAR(64)  NOT NULL CONSTRAINT FK_ProjectLinks_Related REFERENCES dbo.Projects (Id),
    CreatedAt         DATETIME2(3) NOT NULL,
    CreatedById       VARCHAR(64)  NULL CONSTRAINT FK_ProjectLinks_CreatedBy REFERENCES dbo.Users (Id) ON DELETE SET NULL,
    CONSTRAINT PK_ProjectLinks PRIMARY KEY (ProjectId, RelatedProjectId),
    CONSTRAINT CK_ProjectLinks_NotSelf CHECK (ProjectId <> RelatedProjectId)
  );
  CREATE INDEX IX_ProjectLinks_RelatedProjectId ON dbo.ProjectLinks (RelatedProjectId);
  PRINT 'Added ProjectLinks.';
END
ELSE
  PRINT 'ProjectLinks is already there.';
GO

IF COL_LENGTH(N'dbo.Projects', N'CreatedFromId') IS NULL
BEGIN
  ALTER TABLE dbo.Projects ADD CreatedFromId VARCHAR(64) NULL
    CONSTRAINT FK_Projects_CreatedFrom REFERENCES dbo.Projects (Id);
  -- In their own statements: the column is new in this batch.
  EXEC (N'ALTER TABLE dbo.Projects ADD CONSTRAINT CK_Projects_NotOwnOrigin CHECK (CreatedFromId IS NULL OR CreatedFromId <> Id)');
  EXEC (N'CREATE INDEX IX_Projects_CreatedFromId ON dbo.Projects (CreatedFromId) WHERE CreatedFromId IS NOT NULL');
  PRINT 'Added Projects.CreatedFromId.';
END
ELSE
  PRINT 'Projects.CreatedFromId is already there.';
GO
