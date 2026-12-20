/*
  Upgrade: emails (assigned, reminder, Manager alert, thank-yous). For databases created before
  2026-12-20. Safe to run again: each step checks whether it's already done.

    sqlcmd -S .\SQLEXPRESS -E -C -I -d ISTAgilePortal -i upgrade\2026-12-20-email.sql

  - TaskAssignees.NextReminderAt and ReminderStage, with IX_TaskAssignees_NextReminder: when a
    person's next reminder is due while they haven't confirmed. Existing rows get none.
  - EmailOutbox: the emails waiting to be sent, and those sent.

  New databases get this from 02-schema.sql; keep the two definitions the same.
*/
SET XACT_ABORT ON;
SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;

IF COL_LENGTH(N'dbo.TaskAssignees', N'NextReminderAt') IS NULL
BEGIN
  ALTER TABLE dbo.TaskAssignees ADD NextReminderAt DATETIME2(3) NULL;
  PRINT 'Added TaskAssignees.NextReminderAt.';
END
ELSE
  PRINT 'TaskAssignees.NextReminderAt is already there.';
GO

IF COL_LENGTH(N'dbo.TaskAssignees', N'ReminderStage') IS NULL
BEGIN
  ALTER TABLE dbo.TaskAssignees ADD ReminderStage TINYINT NOT NULL
    CONSTRAINT DF_TaskAssignees_ReminderStage DEFAULT 0
    CONSTRAINT CK_TaskAssignees_ReminderStage CHECK (ReminderStage BETWEEN 0 AND 2);
  PRINT 'Added TaskAssignees.ReminderStage.';
END
ELSE
  PRINT 'TaskAssignees.ReminderStage is already there.';
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_TaskAssignees_NextReminder' AND object_id = OBJECT_ID(N'dbo.TaskAssignees'))
BEGIN
  CREATE INDEX IX_TaskAssignees_NextReminder ON dbo.TaskAssignees (NextReminderAt) WHERE NextReminderAt IS NOT NULL;
  PRINT 'Added IX_TaskAssignees_NextReminder.';
END
ELSE
  PRINT 'IX_TaskAssignees_NextReminder is already there.';
GO

IF OBJECT_ID(N'dbo.EmailOutbox', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.EmailOutbox (
    Id             BIGINT IDENTITY(1, 1) NOT NULL CONSTRAINT PK_EmailOutbox PRIMARY KEY,
    Kind           VARCHAR(20)    NOT NULL CONSTRAINT CK_EmailOutbox_Kind CHECK (Kind IN (
      'task-assigned', 'task-reminder', 'manager-alert', 'task-thanks', 'project-thanks')),
    ToUserId       VARCHAR(64)    NOT NULL CONSTRAINT FK_EmailOutbox_Users REFERENCES dbo.Users (Id) ON DELETE CASCADE,
    ToEmail        NVARCHAR(254)  NOT NULL,
    Subject        NVARCHAR(300)  NOT NULL,
    BodyHtml       NVARCHAR(MAX)  NOT NULL,
    BodyText       NVARCHAR(MAX)  NOT NULL,
    TaskId         VARCHAR(20)    NULL,
    ProjectId      VARCHAR(64)    NULL,
    CreatedAt      DATETIME2(3)   NOT NULL,
    NextAttemptAt  DATETIME2(3)   NOT NULL,
    Attempts       INT            NOT NULL CONSTRAINT DF_EmailOutbox_Attempts DEFAULT 0,
    ClaimedUntil   DATETIME2(3)   NULL,
    SentAt         DATETIME2(3)   NULL,
    FailedAt       DATETIME2(3)   NULL,
    LastError      NVARCHAR(500)  NULL,
    CONSTRAINT CK_EmailOutbox_Outcome CHECK (SentAt IS NULL OR FailedAt IS NULL)
  );
  CREATE INDEX IX_EmailOutbox_Due ON dbo.EmailOutbox (NextAttemptAt) WHERE SentAt IS NULL AND FailedAt IS NULL;
  CREATE INDEX IX_EmailOutbox_CreatedAt ON dbo.EmailOutbox (CreatedAt);
  PRINT 'Added EmailOutbox.';
END
ELSE
  PRINT 'EmailOutbox is already there.';
GO
