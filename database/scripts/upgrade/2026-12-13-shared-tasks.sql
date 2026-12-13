/*
  Upgrade: shared tasks (several people on one task). For databases created before 2026-12-13.
  Safe to run again: every step checks whether it's still needed.

    sqlcmd -S .\SQLEXPRESS -E -I -d ISTAgilePortal -i upgrade\2026-12-13-shared-tasks.sql

  (-I turns QUOTED_IDENTIFIER on, which the indexed view needs; deploy.ps1 uses SqlClient, where
  it's already on.)

  - Creates TaskAssignees (the people on a task, each with their confirmation) and copies every
    Tasks.AssigneeId into it: added when the latest 'approved'/'reassigned' entry gave it to
    them (else when the task was created), confirmed for tasks In Progress, On Hold or Done (at
    their latest 'confirmed' entry, else the task's last update).
  - Creates ActivityAssignees and copies TaskActivities.AssigneeId (Previous = 0) and
    PreviousAssigneeId (Previous = 1) into it.
  - Replaces UX_Tasks_OneInProgress with the indexed view PeopleInProgress (one task in progress
    per person, counting everyone on a shared task).
  - Drops Tasks.AssigneeId (with CK_Tasks_Assignee, IX_Tasks_AssigneeId and its foreign key) and
    TaskActivities.AssigneeId / PreviousAssigneeId (with their foreign keys).
  - Allows the new timeline entry 'assignees-changed' and notification 'task-removed'.

  New databases get all of this from 02-schema.sql; keep the two definitions the same.
  Stop the old backend first (it reads Tasks.AssigneeId) and start the new one afterwards.
*/
SET XACT_ABORT ON;
SET NOCOUNT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET ANSI_PADDING ON;
SET ANSI_WARNINGS ON;
SET ARITHABORT ON;
SET CONCAT_NULL_YIELDS_NULL ON;
SET NUMERIC_ROUNDABORT OFF;
GO

BEGIN TRANSACTION;

PRINT 'Before:';
IF OBJECT_ID(N'dbo.TaskAssignees', N'U') IS NOT NULL
  EXEC (N'DECLARE @t INT = (SELECT COUNT(*) FROM dbo.TaskAssignees), @e INT = (SELECT COUNT(*) FROM dbo.ActivityAssignees);
          PRINT CONCAT(''  TaskAssignees: '', @t, '', ActivityAssignees: '', @e);');
IF COL_LENGTH('dbo.Tasks', 'AssigneeId') IS NOT NULL
  EXEC (N'DECLARE @n INT = (SELECT COUNT(*) FROM dbo.Tasks WHERE AssigneeId IS NOT NULL); PRINT CONCAT(''  Tasks.AssigneeId set: '', @n);');
IF COL_LENGTH('dbo.TaskActivities', 'AssigneeId') IS NOT NULL
  EXEC (N'DECLARE @a INT = (SELECT COUNT(*) FROM dbo.TaskActivities WHERE AssigneeId IS NOT NULL),
                  @p INT = (SELECT COUNT(*) FROM dbo.TaskActivities WHERE PreviousAssigneeId IS NOT NULL);
          PRINT CONCAT(''  TaskActivities.AssigneeId set: '', @a, '', PreviousAssigneeId set: '', @p);');

IF OBJECT_ID(N'dbo.TaskAssignees', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.TaskAssignees (
    TaskId       VARCHAR(20)  NOT NULL CONSTRAINT FK_TaskAssignees_Tasks REFERENCES dbo.Tasks (Id) ON DELETE CASCADE,
    UserId       VARCHAR(64)  NOT NULL CONSTRAINT FK_TaskAssignees_Users REFERENCES dbo.Users (Id),
    Seq          INT          NOT NULL,
    AddedAt      DATETIME2(3) NOT NULL,
    AddedById    VARCHAR(64)  NOT NULL CONSTRAINT FK_TaskAssignees_AddedBy REFERENCES dbo.Users (Id),
    ConfirmedAt  DATETIME2(3) NULL,
    CONSTRAINT PK_TaskAssignees PRIMARY KEY (TaskId, UserId)
  );
END;

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_TaskAssignees_UserId' AND object_id = OBJECT_ID(N'dbo.TaskAssignees'))
  CREATE INDEX IX_TaskAssignees_UserId ON dbo.TaskAssignees (UserId) INCLUDE (ConfirmedAt);

IF OBJECT_ID(N'dbo.ActivityAssignees', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.ActivityAssignees (
    ActivityId  VARCHAR(64) NOT NULL CONSTRAINT FK_ActivityAssignees_Activities REFERENCES dbo.TaskActivities (Id) ON DELETE CASCADE,
    UserId      VARCHAR(64) NOT NULL CONSTRAINT FK_ActivityAssignees_Users REFERENCES dbo.Users (Id),
    Previous    BIT         NOT NULL,
    Seq         INT         NOT NULL,
    CONSTRAINT PK_ActivityAssignees PRIMARY KEY (ActivityId, Previous, UserId)
  );
END;

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_ActivityAssignees_UserId' AND object_id = OBJECT_ID(N'dbo.ActivityAssignees'))
  CREATE INDEX IX_ActivityAssignees_UserId ON dbo.ActivityAssignees (UserId);

/* Copy the single assignees (only while the old columns exist; rows already copied are skipped). */
IF COL_LENGTH('dbo.Tasks', 'AssigneeId') IS NOT NULL
  EXEC (N'
    INSERT INTO dbo.TaskAssignees (TaskId, UserId, Seq, AddedAt, AddedById, ConfirmedAt)
    SELECT t.Id, t.AssigneeId, 1,
           COALESCE(given.At, t.CreatedAt),
           COALESCE(given.ActorId, t.CreatedById),
           CASE WHEN t.Status IN (''in-progress'', ''on-hold'', ''done'')
                THEN COALESCE(confirmed.At, t.UpdatedAt) END
    FROM dbo.Tasks AS t
    OUTER APPLY (SELECT TOP (1) a.At, a.ActorId FROM dbo.TaskActivities AS a
                 WHERE a.TaskId = t.Id AND a.Type IN (''approved'', ''reassigned'') AND a.AssigneeId = t.AssigneeId
                 ORDER BY a.At DESC) AS given
    OUTER APPLY (SELECT TOP (1) a.At FROM dbo.TaskActivities AS a
                 WHERE a.TaskId = t.Id AND a.Type = ''confirmed''
                 ORDER BY CASE WHEN a.ActorId = t.AssigneeId THEN 0 ELSE 1 END, a.At DESC) AS confirmed
    WHERE t.AssigneeId IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM dbo.TaskAssignees AS x WHERE x.TaskId = t.Id AND x.UserId = t.AssigneeId);');

IF COL_LENGTH('dbo.TaskActivities', 'AssigneeId') IS NOT NULL
  EXEC (N'
    INSERT INTO dbo.ActivityAssignees (ActivityId, UserId, Previous, Seq)
    SELECT a.Id, a.AssigneeId, 0, 1 FROM dbo.TaskActivities AS a
    WHERE a.AssigneeId IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM dbo.ActivityAssignees AS x WHERE x.ActivityId = a.Id AND x.Previous = 0 AND x.UserId = a.AssigneeId);
    INSERT INTO dbo.ActivityAssignees (ActivityId, UserId, Previous, Seq)
    SELECT a.Id, a.PreviousAssigneeId, 1, 1 FROM dbo.TaskActivities AS a
    WHERE a.PreviousAssigneeId IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM dbo.ActivityAssignees AS x WHERE x.ActivityId = a.Id AND x.Previous = 1 AND x.UserId = a.PreviousAssigneeId);');

/* The old single-assignee index, check, foreign keys and columns. */
IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_Tasks_OneInProgress' AND object_id = OBJECT_ID(N'dbo.Tasks'))
  DROP INDEX UX_Tasks_OneInProgress ON dbo.Tasks;
IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Tasks_AssigneeId' AND object_id = OBJECT_ID(N'dbo.Tasks'))
  DROP INDEX IX_Tasks_AssigneeId ON dbo.Tasks;
IF OBJECT_ID(N'dbo.CK_Tasks_Assignee', N'C') IS NOT NULL
  ALTER TABLE dbo.Tasks DROP CONSTRAINT CK_Tasks_Assignee;
IF OBJECT_ID(N'dbo.FK_Tasks_Assignee', N'F') IS NOT NULL
  ALTER TABLE dbo.Tasks DROP CONSTRAINT FK_Tasks_Assignee;
IF COL_LENGTH('dbo.Tasks', 'AssigneeId') IS NOT NULL
  ALTER TABLE dbo.Tasks DROP COLUMN AssigneeId;
IF OBJECT_ID(N'dbo.FK_TaskActivities_Assignee', N'F') IS NOT NULL
  ALTER TABLE dbo.TaskActivities DROP CONSTRAINT FK_TaskActivities_Assignee;
IF OBJECT_ID(N'dbo.FK_TaskActivities_PreviousAssignee', N'F') IS NOT NULL
  ALTER TABLE dbo.TaskActivities DROP CONSTRAINT FK_TaskActivities_PreviousAssignee;
IF COL_LENGTH('dbo.TaskActivities', 'AssigneeId') IS NOT NULL
  ALTER TABLE dbo.TaskActivities DROP COLUMN AssigneeId;
IF COL_LENGTH('dbo.TaskActivities', 'PreviousAssigneeId') IS NOT NULL
  ALTER TABLE dbo.TaskActivities DROP COLUMN PreviousAssigneeId;

/* The new timeline entry and notification. */
IF OBJECT_ID(N'dbo.CK_TaskActivities_Type', N'C') IS NOT NULL
   AND CHARINDEX('assignees-changed', OBJECT_DEFINITION(OBJECT_ID(N'dbo.CK_TaskActivities_Type'))) = 0
BEGIN
  ALTER TABLE dbo.TaskActivities DROP CONSTRAINT CK_TaskActivities_Type;
  ALTER TABLE dbo.TaskActivities ADD CONSTRAINT CK_TaskActivities_Type CHECK (Type IN (
    'created', 'updated', 'approved', 'rejected', 'reassigned', 'confirmed', 'completed', 'comment',
    'question', 'answer', 'follow-up', 'paused', 'resumed', 'hold-requested', 'resume-requested',
    'hold-approved', 'resume-approved', 'request-declined', 'request-cancelled', 'time-logged',
    'attachment-added', 'attachment-removed', 'link-added', 'link-removed', 'recurred',
    'subtask-added', 'subtask-completed', 'restored', 'assignees-changed'));
END;

IF OBJECT_ID(N'dbo.CK_Notifications_Type', N'C') IS NOT NULL
   AND CHARINDEX('task-removed', OBJECT_DEFINITION(OBJECT_ID(N'dbo.CK_Notifications_Type'))) = 0
BEGIN
  ALTER TABLE dbo.Notifications DROP CONSTRAINT CK_Notifications_Type;
  ALTER TABLE dbo.Notifications ADD CONSTRAINT CK_Notifications_Type CHECK (Type IN (
    'task-submitted', 'task-approved', 'task-assigned', 'task-rejected', 'task-unassigned',
    'task-confirmed', 'question-asked', 'question-answered', 'your-task-completed', 'task-completed',
    'comment-added', 'task-updated', 'task-deleted', 'hold-requested', 'resume-requested',
    'request-declined', 'task-on-hold', 'task-resumed', 'mentioned', 'task-due-soon', 'task-overdue',
    'meeting-invited', 'meeting-updated', 'meeting-cancelled', 'sop-submitted', 'sop-approved',
    'sop-rejected', 'delay-recorded', 'subtask-added', 'subtask-completed', 'daily-update-for-you',
    'team-daily-update', 'task-removed'));
END;

COMMIT TRANSACTION;
GO

/* One task in progress per person (a view must be created in a batch of its own). */
IF OBJECT_ID(N'dbo.PeopleInProgress', N'V') IS NULL
  EXEC (N'CREATE VIEW dbo.PeopleInProgress WITH SCHEMABINDING AS
    SELECT a.UserId, a.TaskId
    FROM dbo.TaskAssignees AS a
    JOIN dbo.Tasks AS t ON t.Id = a.TaskId
    WHERE t.Status = ''in-progress'' AND t.DeletedAt IS NULL;');
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_PeopleInProgress' AND object_id = OBJECT_ID(N'dbo.PeopleInProgress'))
  CREATE UNIQUE CLUSTERED INDEX UX_PeopleInProgress ON dbo.PeopleInProgress (UserId);
GO

DECLARE @tasks INT = (SELECT COUNT(*) FROM dbo.TaskAssignees),
        @confirmed INT = (SELECT COUNT(*) FROM dbo.TaskAssignees WHERE ConfirmedAt IS NOT NULL),
        @entries INT = (SELECT COUNT(*) FROM dbo.ActivityAssignees),
        @busy INT = (SELECT COUNT(*) FROM dbo.PeopleInProgress WITH (NOEXPAND));
PRINT CONCAT('After: TaskAssignees ', @tasks, ' (confirmed ', @confirmed, '), ActivityAssignees ', @entries,
             ', people with a task in progress ', @busy);
GO
