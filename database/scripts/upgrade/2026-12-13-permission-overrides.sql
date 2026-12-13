/*
  Upgrade: individual permissions (UserPermissionOverrides) and their audit log (PermissionAuditLog).
  For databases created before 2026-12-13. Additive and safe to run again: it only creates what's
  missing, and changes no existing row.

    sqlcmd -S .\SQLEXPRESS -E -d ISTAgilePortal -i upgrade\2026-12-13-permission-overrides.sql

  New databases get both tables from 02-schema.sql; keep the two definitions the same.
  Restart the backend afterwards.
*/
SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.UserPermissionOverrides', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.UserPermissionOverrides (
    UserId          VARCHAR(64)   NOT NULL CONSTRAINT FK_UserPermissionOverrides_Users REFERENCES dbo.Users (Id) ON DELETE CASCADE,
    PermissionCode  VARCHAR(40)   NOT NULL CONSTRAINT FK_UserPermissionOverrides_Permissions REFERENCES dbo.Permissions (Code),
    Effect          VARCHAR(5)    NOT NULL CONSTRAINT CK_UserPermissionOverrides_Effect CHECK (Effect IN ('allow', 'deny')),
    GrantedById     VARCHAR(64)   NOT NULL CONSTRAINT FK_UserPermissionOverrides_GrantedBy REFERENCES dbo.Users (Id),
    Reason          NVARCHAR(300) NULL,
    CreatedAt       DATETIME2(3)  NOT NULL,
    UpdatedAt       DATETIME2(3)  NOT NULL,
    CONSTRAINT PK_UserPermissionOverrides PRIMARY KEY (UserId, PermissionCode)
  );
END;

IF OBJECT_ID(N'dbo.PermissionAuditLog', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.PermissionAuditLog (
    Id              INT IDENTITY(1, 1) NOT NULL CONSTRAINT PK_PermissionAuditLog PRIMARY KEY,
    TargetUserId    VARCHAR(64)   NOT NULL CONSTRAINT FK_PermissionAuditLog_Target REFERENCES dbo.Users (Id),
    PermissionCode  VARCHAR(40)   NOT NULL CONSTRAINT FK_PermissionAuditLog_Permissions REFERENCES dbo.Permissions (Code),
    PreviousState   VARCHAR(7)    NOT NULL CONSTRAINT CK_PermissionAuditLog_Previous CHECK (PreviousState IN ('inherit', 'allow', 'deny')),
    NewState        VARCHAR(7)    NOT NULL CONSTRAINT CK_PermissionAuditLog_New CHECK (NewState IN ('inherit', 'allow', 'deny')),
    ChangedById     VARCHAR(64)   NOT NULL CONSTRAINT FK_PermissionAuditLog_ChangedBy REFERENCES dbo.Users (Id),
    Reason          NVARCHAR(300) NULL,
    ChangedAt       DATETIME2(3)  NOT NULL,
    CONSTRAINT CK_PermissionAuditLog_Changed CHECK (PreviousState <> NewState)
  );
END;

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_PermissionAuditLog_Target' AND object_id = OBJECT_ID(N'dbo.PermissionAuditLog'))
  CREATE INDEX IX_PermissionAuditLog_Target ON dbo.PermissionAuditLog (TargetUserId, ChangedAt DESC);

COMMIT TRANSACTION;
GO
