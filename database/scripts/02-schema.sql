/*
  IST Agile Portal: tables, keys and relations.
  Run second:  sqlcmd -S .\SQLEXPRESS -E -d ISTAgilePortal -i 02-schema.sql

  Conventions
  - Ids are short strings (u-islam, p-fleet-egyco, IST-1004), the same ids the frontend uses.
    The backend makes new ones. Task ids come from the TaskNumbers sequence, so a number is
    never given twice.
  - "...At" columns are UTC, DATETIME2(3). Days are DATE, times of day TIME(0).
  - Fixed lists the workflow is built on (statuses, roles) are CHECK constraints or the Roles
    table. Everything people manage (products, types, priorities...) is a table of its own.
  - Nothing with history is ever deleted: people are deactivated, master data archived
    (IsActive = 0), and a deleted task is only marked deleted (DeletedAt). That keeps every
    foreign key valid, and lets a task be restored within 10 minutes of being deleted.
  - Foreign keys don't cascade, except from a row to the small rows that only exist inside it
    (a task's tags, checklist, watchers...). SQL Server refuses cascades that could reach a
    table by two paths, and the backend decides what deleting means anyway.
*/
SET XACT_ABORT ON;
BEGIN TRANSACTION;

/* ---------------------------------------------------------------- People and access */

CREATE TABLE dbo.Roles (
  Code        VARCHAR(20)   NOT NULL CONSTRAINT PK_Roles PRIMARY KEY,
  NameEn      NVARCHAR(40)  NOT NULL,
  NameAr      NVARCHAR(40)  NOT NULL,
  /* Managers and the Admin run the workflow and the master data. */
  CanManage   BIT           NOT NULL,
  /* Tech Support and engineers can be on project teams and be given tasks. */
  CanBeAssigned BIT         NOT NULL
);

CREATE TABLE dbo.Users (
  Id                 VARCHAR(64)    NOT NULL CONSTRAINT PK_Users PRIMARY KEY,
  Name               NVARCHAR(80)   NOT NULL,
  Email              NVARCHAR(254)  NOT NULL,
  RoleCode           VARCHAR(20)    NOT NULL CONSTRAINT FK_Users_Roles REFERENCES dbo.Roles (Code),
  IsActive           BIT            NOT NULL CONSTRAINT DF_Users_IsActive DEFAULT (1),
  MustChangePassword BIT            NOT NULL CONSTRAINT DF_Users_MustChange DEFAULT (1),
  /* pbkdf2-sha256$<iterations>$<salt>$<hash>: never the password itself. */
  PasswordHash       VARCHAR(200)   NULL,
  PasswordChangedAt  DATETIME2(3)   NULL,
  Phone              NVARCHAR(120)  NULL,
  JobTitle           NVARCHAR(80)   NULL,
  Bio                NVARCHAR(500)  NULL,
  /* A small PNG, JPEG, WebP or GIF (at most 150 KB) and its type. */
  Avatar             VARBINARY(MAX) NULL,
  AvatarContentType  VARCHAR(20)    NULL,
  CreatedAt          DATETIME2(3)   NOT NULL CONSTRAINT DF_Users_CreatedAt DEFAULT (SYSUTCDATETIME()),
  UpdatedAt          DATETIME2(3)   NOT NULL CONSTRAINT DF_Users_UpdatedAt DEFAULT (SYSUTCDATETIME()),
  CONSTRAINT UQ_Users_Email UNIQUE (Email),
  CONSTRAINT CK_Users_Avatar CHECK ((Avatar IS NULL AND AvatarContentType IS NULL)
    OR (Avatar IS NOT NULL AND AvatarContentType IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif')))
);
/* Only one Admin account. */
CREATE UNIQUE INDEX UX_Users_OneAdmin ON dbo.Users (RoleCode) WHERE RoleCode = 'admin';

/* A signed-in browser. The cookie holds the token; only its SHA-256 is stored. */
CREATE TABLE dbo.UserSessions (
  TokenHash   BINARY(32)    NOT NULL CONSTRAINT PK_UserSessions PRIMARY KEY,
  UserId      VARCHAR(64)   NOT NULL CONSTRAINT FK_UserSessions_Users REFERENCES dbo.Users (Id) ON DELETE CASCADE,
  CreatedAt   DATETIME2(3)  NOT NULL,
  LastSeenAt  DATETIME2(3)  NOT NULL,
  ExpiresAt   DATETIME2(3)  NOT NULL,
  UserAgent   NVARCHAR(300) NULL
);
CREATE INDEX IX_UserSessions_UserId ON dbo.UserSessions (UserId);

/* Wrong passwords per email (typed, so not a foreign key): five lock it for 5 minutes. */
CREATE TABLE dbo.LoginAttempts (
  Email        NVARCHAR(254) NOT NULL CONSTRAINT PK_LoginAttempts PRIMARY KEY,
  Failures     INT           NOT NULL,
  LockedUntil  DATETIME2(3)  NULL,
  UpdatedAt    DATETIME2(3)  NOT NULL
);

CREATE TABLE dbo.Permissions (
  Code       VARCHAR(40)  NOT NULL CONSTRAINT PK_Permissions PRIMARY KEY,
  GroupKey   VARCHAR(20)  NOT NULL CONSTRAINT CK_Permissions_Group CHECK (GroupKey IN ('pages', 'features', 'administration')),
  SortOrder  INT          NOT NULL
);

/* The Roles & permissions matrix the Admin edits. */
CREATE TABLE dbo.RolePermissions (
  RoleCode        VARCHAR(20) NOT NULL CONSTRAINT FK_RolePermissions_Roles REFERENCES dbo.Roles (Code),
  PermissionCode  VARCHAR(40) NOT NULL CONSTRAINT FK_RolePermissions_Permissions REFERENCES dbo.Permissions (Code),
  CONSTRAINT PK_RolePermissions PRIMARY KEY (RoleCode, PermissionCode)
);

/* ---------------------------------------------------------------- Master data */

CREATE TABLE dbo.Products (
  Id        VARCHAR(64)   NOT NULL CONSTRAINT PK_Products PRIMARY KEY,
  Name      NVARCHAR(120) NOT NULL CONSTRAINT UQ_Products_Name UNIQUE,
  IsActive  BIT           NOT NULL CONSTRAINT DF_Products_IsActive DEFAULT (1)
);

/* A main client: a company with several projects. */
CREATE TABLE dbo.Clients (
  Id        VARCHAR(64)   NOT NULL CONSTRAINT PK_Clients PRIMARY KEY,
  Name      NVARCHAR(120) NOT NULL CONSTRAINT UQ_Clients_Name UNIQUE,
  IsActive  BIT           NOT NULL CONSTRAINT DF_Clients_IsActive DEFAULT (1)
);

CREATE TABLE dbo.ProjectPhases (
  Id         INT IDENTITY(1, 1) NOT NULL CONSTRAINT PK_ProjectPhases PRIMARY KEY,
  Name       NVARCHAR(120)      NOT NULL CONSTRAINT UQ_ProjectPhases_Name UNIQUE,
  SortOrder  INT                NOT NULL
);

/* One product for one company, e.g. FleetEagleTrans. */
CREATE TABLE dbo.Projects (
  Id                VARCHAR(64)   NOT NULL CONSTRAINT PK_Projects PRIMARY KEY,
  Name              NVARCHAR(120) NOT NULL CONSTRAINT UQ_Projects_Name UNIQUE,
  /* The main product; the project's other systems are in ProjectSystems. */
  ProductId         VARCHAR(64)   NULL CONSTRAINT FK_Projects_Products REFERENCES dbo.Products (Id),
  ClientId          VARCHAR(64)   NULL CONSTRAINT FK_Projects_Clients REFERENCES dbo.Clients (Id),
  PhaseId           INT           NULL CONSTRAINT FK_Projects_ProjectPhases REFERENCES dbo.ProjectPhases (Id),
  TargetGoLiveDate  DATE          NULL,
  IsActive          BIT           NOT NULL CONSTRAINT DF_Projects_IsActive DEFAULT (1)
);
CREATE INDEX IX_Projects_ProductId ON dbo.Projects (ProductId);
CREATE INDEX IX_Projects_ClientId ON dbo.Projects (ClientId);

/* The IST systems (products) a project uses, in order. */
CREATE TABLE dbo.ProjectSystems (
  ProjectId  VARCHAR(64) NOT NULL CONSTRAINT FK_ProjectSystems_Projects REFERENCES dbo.Projects (Id) ON DELETE CASCADE,
  ProductId  VARCHAR(64) NOT NULL CONSTRAINT FK_ProjectSystems_Products REFERENCES dbo.Products (Id),
  SortOrder  INT         NOT NULL,
  CONSTRAINT PK_ProjectSystems PRIMARY KEY (ProjectId, ProductId)
);
CREATE INDEX IX_ProjectSystems_ProductId ON dbo.ProjectSystems (ProductId);

/* The project's team: Tech Support members and engineers (the backend checks the roles). */
CREATE TABLE dbo.ProjectMembers (
  ProjectId  VARCHAR(64) NOT NULL CONSTRAINT FK_ProjectMembers_Projects REFERENCES dbo.Projects (Id) ON DELETE CASCADE,
  UserId     VARCHAR(64) NOT NULL CONSTRAINT FK_ProjectMembers_Users REFERENCES dbo.Users (Id) ON DELETE CASCADE,
  CONSTRAINT PK_ProjectMembers PRIMARY KEY (ProjectId, UserId)
);
CREATE INDEX IX_ProjectMembers_UserId ON dbo.ProjectMembers (UserId);

CREATE TABLE dbo.TaskTypes (
  Id        VARCHAR(64)   NOT NULL CONSTRAINT PK_TaskTypes PRIMARY KEY,
  Name      NVARCHAR(120) NOT NULL CONSTRAINT UQ_TaskTypes_Name UNIQUE,
  NameAr    NVARCHAR(120) NOT NULL CONSTRAINT DF_TaskTypes_NameAr DEFAULT (N''),
  Color     VARCHAR(10)   NOT NULL,
  /* Who does its tasks: engineers, or Tech Support (trips). */
  DoneBy    VARCHAR(20)   NOT NULL CONSTRAINT FK_TaskTypes_Roles REFERENCES dbo.Roles (Code),
  IsActive  BIT           NOT NULL CONSTRAINT DF_TaskTypes_IsActive DEFAULT (1),
  CONSTRAINT CK_TaskTypes_DoneBy CHECK (DoneBy IN ('engineer', 'tech-support')),
  CONSTRAINT CK_TaskTypes_Color CHECK (Color IN ('red', 'orange', 'amber', 'emerald', 'teal', 'sky', 'blue', 'violet', 'pink', 'slate'))
);

CREATE TABLE dbo.Priorities (
  Id        VARCHAR(64)   NOT NULL CONSTRAINT PK_Priorities PRIMARY KEY,
  Name      NVARCHAR(120) NOT NULL CONSTRAINT UQ_Priorities_Name UNIQUE,
  NameAr    NVARCHAR(120) NOT NULL CONSTRAINT DF_Priorities_NameAr DEFAULT (N''),
  Color     VARCHAR(10)   NOT NULL,
  /* 1 is the least urgent. */
  Level     INT           NOT NULL CONSTRAINT UQ_Priorities_Level UNIQUE,
  IsActive  BIT           NOT NULL CONSTRAINT DF_Priorities_IsActive DEFAULT (1),
  CONSTRAINT CK_Priorities_Color CHECK (Color IN ('red', 'orange', 'amber', 'emerald', 'teal', 'sky', 'blue', 'violet', 'pink', 'slate')),
  CONSTRAINT CK_Priorities_Level CHECK (Level >= 1)
);

/* The defaults (one row). */
CREATE TABLE dbo.PortalSettings (
  Id                      TINYINT     NOT NULL CONSTRAINT PK_PortalSettings PRIMARY KEY CONSTRAINT CK_PortalSettings_OneRow CHECK (Id = 1),
  DefaultEstimateMinutes  INT         NOT NULL CONSTRAINT CK_PortalSettings_Estimate CHECK (DefaultEstimateMinutes > 0),
  DefaultPriorityId       VARCHAR(64) NOT NULL CONSTRAINT FK_PortalSettings_Priorities REFERENCES dbo.Priorities (Id),
  WorkStart               TIME(0)     NOT NULL,
  WorkEnd                 TIME(0)     NOT NULL,
  CONSTRAINT CK_PortalSettings_Hours CHECK (WorkEnd > WorkStart)
);

/* The working days: 0 is Sunday, 6 Saturday. */
CREATE TABLE dbo.WorkDays (
  DayOfWeek  TINYINT NOT NULL CONSTRAINT PK_WorkDays PRIMARY KEY CONSTRAINT CK_WorkDays_Day CHECK (DayOfWeek BETWEEN 0 AND 6)
);

/* ---------------------------------------------------------------- Planning */

CREATE TABLE dbo.Sprints (
  Id         VARCHAR(64)   NOT NULL CONSTRAINT PK_Sprints PRIMARY KEY,
  Name       NVARCHAR(60)  NOT NULL,
  Goal       NVARCHAR(300) NOT NULL CONSTRAINT DF_Sprints_Goal DEFAULT (N''),
  StartDate  DATE          NOT NULL,
  EndDate    DATE          NOT NULL,
  Status     VARCHAR(20)   NOT NULL CONSTRAINT CK_Sprints_Status CHECK (Status IN ('planned', 'active', 'completed')),
  CreatedAt  DATETIME2(3)  NOT NULL,
  UpdatedAt  DATETIME2(3)  NOT NULL,
  CONSTRAINT CK_Sprints_Dates CHECK (EndDate >= StartDate)
);
/* One active sprint at a time. */
CREATE UNIQUE INDEX UX_Sprints_OneActive ON dbo.Sprints (Status) WHERE Status = 'active';

CREATE TABLE dbo.Requirements (
  Id           VARCHAR(64)    NOT NULL CONSTRAINT PK_Requirements PRIMARY KEY,
  ProjectId    VARCHAR(64)    NOT NULL CONSTRAINT FK_Requirements_Projects REFERENCES dbo.Projects (Id),
  Code         NVARCHAR(40)   NOT NULL,
  Title        NVARCHAR(120)  NOT NULL,
  Description  NVARCHAR(4000) NOT NULL CONSTRAINT DF_Requirements_Description DEFAULT (N''),
  Module       NVARCHAR(120)  NOT NULL CONSTRAINT DF_Requirements_Module DEFAULT (N''),
  PriorityId   VARCHAR(64)    NOT NULL CONSTRAINT FK_Requirements_Priorities REFERENCES dbo.Priorities (Id),
  Status       VARCHAR(20)    NOT NULL CONSTRAINT CK_Requirements_Status CHECK (Status IN ('draft', 'approved', 'in-progress', 'completed')),
  Source       VARCHAR(10)    NOT NULL CONSTRAINT CK_Requirements_Source CHECK (Source IN ('manual', 'excel')),
  CreatedById  VARCHAR(64)    NOT NULL CONSTRAINT FK_Requirements_CreatedBy REFERENCES dbo.Users (Id),
  CreatedAt    DATETIME2(3)   NOT NULL,
  UpdatedAt    DATETIME2(3)   NOT NULL
);
CREATE INDEX IX_Requirements_ProjectId ON dbo.Requirements (ProjectId);

/* ---------------------------------------------------------------- Tasks */

CREATE SEQUENCE dbo.TaskNumbers AS INT START WITH 1001 INCREMENT BY 1 NO CYCLE;

CREATE TABLE dbo.Tasks (
  Id                VARCHAR(20)    NOT NULL CONSTRAINT PK_Tasks PRIMARY KEY,
  Number            INT            NOT NULL CONSTRAINT UQ_Tasks_Number UNIQUE,
  Title             NVARCHAR(120)  NOT NULL,
  Description       NVARCHAR(4000) NOT NULL CONSTRAINT DF_Tasks_Description DEFAULT (N''),
  TypeId            VARCHAR(64)    NOT NULL CONSTRAINT FK_Tasks_TaskTypes REFERENCES dbo.TaskTypes (Id),
  PriorityId        VARCHAR(64)    NOT NULL CONSTRAINT FK_Tasks_Priorities REFERENCES dbo.Priorities (Id),
  ProjectId         VARCHAR(64)    NOT NULL CONSTRAINT FK_Tasks_Projects REFERENCES dbo.Projects (Id),
  DueDate           DATE           NULL,
  /* Trips only: when they start and where. */
  DueTime           TIME(0)        NULL,
  Location          NVARCHAR(120)  NULL,
  Status            VARCHAR(20)    NOT NULL,
  CreatedById       VARCHAR(64)    NOT NULL CONSTRAINT FK_Tasks_CreatedBy REFERENCES dbo.Users (Id),
  AssigneeId        VARCHAR(64)    NULL CONSTRAINT FK_Tasks_Assignee REFERENCES dbo.Users (Id),
  RejectionReason   NVARCHAR(1000) NULL,
  /* The Done task this follow-up continues; its title as it was then. */
  FollowUpOfId      VARCHAR(20)    NULL CONSTRAINT FK_Tasks_FollowUpOf REFERENCES dbo.Tasks (Id),
  FollowUpOfTitle   NVARCHAR(120)  NULL,
  /* The task this is a subtask of (one level only). */
  ParentId          VARCHAR(20)    NULL CONSTRAINT FK_Tasks_Parent REFERENCES dbo.Tasks (Id),
  RequirementId     VARCHAR(64)    NULL CONSTRAINT FK_Tasks_Requirements REFERENCES dbo.Requirements (Id),
  SprintId          VARCHAR(64)    NULL CONSTRAINT FK_Tasks_Sprints REFERENCES dbo.Sprints (Id),
  StoryPoints       INT            NULL CONSTRAINT CK_Tasks_StoryPoints CHECK (StoryPoints BETWEEN 0 AND 100),
  /* Time tracking: the estimate, minutes worked in earlier runs, and the current run's start. */
  EstimateMinutes   INT            NULL CONSTRAINT CK_Tasks_Estimate CHECK (EstimateMinutes > 0),
  WorkedMinutes     INT            NOT NULL CONSTRAINT DF_Tasks_Worked DEFAULT (0) CONSTRAINT CK_Tasks_Worked CHECK (WorkedMinutes >= 0),
  WorkStartedAt     DATETIME2(3)   NULL,
  Recurrence        VARCHAR(10)    NOT NULL CONSTRAINT DF_Tasks_Recurrence DEFAULT ('none'),
  CreatedAt         DATETIME2(3)   NOT NULL,
  UpdatedAt         DATETIME2(3)   NOT NULL,
  /* Deleted tasks stay (restorable for 10 minutes, and history keeps pointing at them). */
  DeletedAt         DATETIME2(3)   NULL,
  DeletedById       VARCHAR(64)    NULL CONSTRAINT FK_Tasks_DeletedBy REFERENCES dbo.Users (Id),
  RowVersion        ROWVERSION     NOT NULL,
  CONSTRAINT CK_Tasks_Id CHECK (Id = CONCAT('IST-', Number)),
  CONSTRAINT CK_Tasks_Status CHECK (Status IN ('pending-approval', 'rejected', 'assigned', 'in-progress', 'on-hold', 'done')),
  CONSTRAINT CK_Tasks_Recurrence CHECK (Recurrence IN ('none', 'weekly', 'monthly')),
  /* The countdown runs only while In Progress. */
  CONSTRAINT CK_Tasks_WorkStarted CHECK (WorkStartedAt IS NULL OR Status = 'in-progress'),
  /* Approved tasks have someone; a task waiting for approval or rejected has nobody. */
  CONSTRAINT CK_Tasks_Assignee CHECK (
    (Status IN ('pending-approval', 'rejected') AND AssigneeId IS NULL)
    OR (Status NOT IN ('pending-approval', 'rejected') AND AssigneeId IS NOT NULL)),
  CONSTRAINT CK_Tasks_Rejection CHECK (Status = 'rejected' OR RejectionReason IS NULL),
  CONSTRAINT CK_Tasks_NotOwnParent CHECK (ParentId IS NULL OR ParentId <> Id),
  CONSTRAINT CK_Tasks_DueTime CHECK (DueTime IS NULL OR DueDate IS NOT NULL),
  CONSTRAINT CK_Tasks_Deleted CHECK ((DeletedAt IS NULL AND DeletedById IS NULL) OR (DeletedAt IS NOT NULL AND DeletedById IS NOT NULL))
);
CREATE INDEX IX_Tasks_ProjectId ON dbo.Tasks (ProjectId) WHERE DeletedAt IS NULL;
CREATE INDEX IX_Tasks_AssigneeId ON dbo.Tasks (AssigneeId, Status) WHERE DeletedAt IS NULL;
CREATE INDEX IX_Tasks_CreatedById ON dbo.Tasks (CreatedById) WHERE DeletedAt IS NULL;
CREATE INDEX IX_Tasks_ParentId ON dbo.Tasks (ParentId) WHERE ParentId IS NOT NULL;
CREATE INDEX IX_Tasks_SprintId ON dbo.Tasks (SprintId) WHERE SprintId IS NOT NULL;
CREATE INDEX IX_Tasks_FollowUpOfId ON dbo.Tasks (FollowUpOfId) WHERE FollowUpOfId IS NOT NULL;
CREATE INDEX IX_Tasks_RequirementId ON dbo.Tasks (RequirementId) WHERE RequirementId IS NOT NULL;
/* At most one task in progress per person. */
CREATE UNIQUE INDEX UX_Tasks_OneInProgress ON dbo.Tasks (AssigneeId) WHERE Status = 'in-progress' AND DeletedAt IS NULL;

/* The assignee's open request to put the task on hold or resume it (at most one). */
CREATE TABLE dbo.TaskWorkRequests (
  TaskId       VARCHAR(20)    NOT NULL CONSTRAINT PK_TaskWorkRequests PRIMARY KEY
                              CONSTRAINT FK_TaskWorkRequests_Tasks REFERENCES dbo.Tasks (Id) ON DELETE CASCADE,
  Type         VARCHAR(10)    NOT NULL CONSTRAINT CK_TaskWorkRequests_Type CHECK (Type IN ('hold', 'resume')),
  RequestedById VARCHAR(64)   NOT NULL CONSTRAINT FK_TaskWorkRequests_Users REFERENCES dbo.Users (Id),
  RequestedAt  DATETIME2(3)   NOT NULL,
  Reason       NVARCHAR(1000) NULL,
  CONSTRAINT CK_TaskWorkRequests_Reason CHECK (Type = 'resume' OR Reason IS NOT NULL)
);

CREATE TABLE dbo.TaskTags (
  TaskId  VARCHAR(20)  NOT NULL CONSTRAINT FK_TaskTags_Tasks REFERENCES dbo.Tasks (Id) ON DELETE CASCADE,
  Tag     NVARCHAR(24) NOT NULL,
  SortOrder INT        NOT NULL,
  CONSTRAINT PK_TaskTags PRIMARY KEY (TaskId, Tag)
);
CREATE INDEX IX_TaskTags_Tag ON dbo.TaskTags (Tag);

CREATE TABLE dbo.TaskChecklistItems (
  Id         VARCHAR(64)   NOT NULL CONSTRAINT PK_TaskChecklistItems PRIMARY KEY,
  TaskId     VARCHAR(20)   NOT NULL CONSTRAINT FK_TaskChecklistItems_Tasks REFERENCES dbo.Tasks (Id) ON DELETE CASCADE,
  Text       NVARCHAR(200) NOT NULL,
  IsDone     BIT           NOT NULL CONSTRAINT DF_TaskChecklistItems_IsDone DEFAULT (0),
  SortOrder  INT           NOT NULL
);
CREATE INDEX IX_TaskChecklistItems_TaskId ON dbo.TaskChecklistItems (TaskId, SortOrder);

/* "This task blocks / relates to / duplicates that one"; the other task shows the inverse. */
CREATE TABLE dbo.TaskLinks (
  TaskId       VARCHAR(20) NOT NULL CONSTRAINT FK_TaskLinks_Task REFERENCES dbo.Tasks (Id) ON DELETE CASCADE,
  LinkType     VARCHAR(12) NOT NULL CONSTRAINT CK_TaskLinks_Type CHECK (LinkType IN ('blocks', 'relates', 'duplicates')),
  OtherTaskId  VARCHAR(20) NOT NULL CONSTRAINT FK_TaskLinks_OtherTask REFERENCES dbo.Tasks (Id),
  CONSTRAINT PK_TaskLinks PRIMARY KEY (TaskId, LinkType, OtherTaskId),
  CONSTRAINT CK_TaskLinks_NotSelf CHECK (TaskId <> OtherTaskId)
);
CREATE INDEX IX_TaskLinks_OtherTaskId ON dbo.TaskLinks (OtherTaskId);

CREATE TABLE dbo.TaskWatchers (
  TaskId  VARCHAR(20) NOT NULL CONSTRAINT FK_TaskWatchers_Tasks REFERENCES dbo.Tasks (Id) ON DELETE CASCADE,
  UserId  VARCHAR(64) NOT NULL CONSTRAINT FK_TaskWatchers_Users REFERENCES dbo.Users (Id) ON DELETE CASCADE,
  CONSTRAINT PK_TaskWatchers PRIMARY KEY (TaskId, UserId)
);
CREATE INDEX IX_TaskWatchers_UserId ON dbo.TaskWatchers (UserId);

/* Files on a task: safe types only, at most 1 MB each and 5 per task (checked by the backend). */
CREATE TABLE dbo.TaskAttachments (
  Id            VARCHAR(64)    NOT NULL CONSTRAINT PK_TaskAttachments PRIMARY KEY,
  TaskId        VARCHAR(20)    NOT NULL CONSTRAINT FK_TaskAttachments_Tasks REFERENCES dbo.Tasks (Id) ON DELETE CASCADE,
  FileName      NVARCHAR(120)  NOT NULL,
  ContentType   VARCHAR(100)   NOT NULL,
  SizeBytes     INT            NOT NULL CONSTRAINT CK_TaskAttachments_Size CHECK (SizeBytes BETWEEN 1 AND 1048576),
  Content       VARBINARY(MAX) NOT NULL,
  UploadedById  VARCHAR(64)    NOT NULL CONSTRAINT FK_TaskAttachments_Users REFERENCES dbo.Users (Id),
  UploadedAt    DATETIME2(3)   NOT NULL
);
CREATE INDEX IX_TaskAttachments_TaskId ON dbo.TaskAttachments (TaskId);

/* The task's timeline: every change, comment, question and answer, oldest first. */
CREATE TABLE dbo.TaskActivities (
  Id                  VARCHAR(64)    NOT NULL CONSTRAINT PK_TaskActivities PRIMARY KEY,
  TaskId              VARCHAR(20)    NOT NULL CONSTRAINT FK_TaskActivities_Tasks REFERENCES dbo.Tasks (Id) ON DELETE CASCADE,
  Type                VARCHAR(30)    NOT NULL,
  ActorId             VARCHAR(64)    NOT NULL CONSTRAINT FK_TaskActivities_Actor REFERENCES dbo.Users (Id),
  At                  DATETIME2(3)   NOT NULL,
  Text                NVARCHAR(4000) NULL,
  /* 'approved' and 'reassigned': who has it now, and before. */
  AssigneeId          VARCHAR(64)    NULL CONSTRAINT FK_TaskActivities_Assignee REFERENCES dbo.Users (Id),
  PreviousAssigneeId  VARCHAR(64)    NULL CONSTRAINT FK_TaskActivities_PreviousAssignee REFERENCES dbo.Users (Id),
  /* 'answer': the question it answers. */
  QuestionId          VARCHAR(64)    NULL CONSTRAINT FK_TaskActivities_Question REFERENCES dbo.TaskActivities (Id),
  /* Follow-ups, subtasks, links, repeats and holds: the other task. */
  RelatedTaskId       VARCHAR(20)    NULL CONSTRAINT FK_TaskActivities_RelatedTask REFERENCES dbo.Tasks (Id),
  /* 'updated': the names of the fields that changed, as a JSON array. */
  ChangedFields       VARCHAR(1000)  NULL CONSTRAINT CK_TaskActivities_ChangedFields CHECK (ChangedFields IS NULL OR ISJSON(ChangedFields) = 1),
  /* 'time-logged': how long. */
  Minutes             INT            NULL CONSTRAINT CK_TaskActivities_Minutes CHECK (Minutes > 0),
  EditedAt            DATETIME2(3)   NULL,
  DeletedAt           DATETIME2(3)   NULL,
  CONSTRAINT CK_TaskActivities_Type CHECK (Type IN (
    'created', 'updated', 'approved', 'rejected', 'reassigned', 'confirmed', 'completed', 'comment',
    'question', 'answer', 'follow-up', 'paused', 'resumed', 'hold-requested', 'resume-requested',
    'hold-approved', 'resume-approved', 'request-declined', 'request-cancelled', 'time-logged',
    'attachment-added', 'attachment-removed', 'link-added', 'link-removed', 'recurred',
    'subtask-added', 'subtask-completed', 'restored'))
);
CREATE INDEX IX_TaskActivities_TaskId ON dbo.TaskActivities (TaskId, At);
CREATE INDEX IX_TaskActivities_QuestionId ON dbo.TaskActivities (QuestionId) WHERE QuestionId IS NOT NULL;

/* The people a comment @mentions. */
CREATE TABLE dbo.ActivityMentions (
  ActivityId  VARCHAR(64) NOT NULL CONSTRAINT FK_ActivityMentions_Activities REFERENCES dbo.TaskActivities (Id) ON DELETE CASCADE,
  UserId      VARCHAR(64) NOT NULL CONSTRAINT FK_ActivityMentions_Users REFERENCES dbo.Users (Id),
  CONSTRAINT PK_ActivityMentions PRIMARY KEY (ActivityId, UserId)
);

/* ---------------------------------------------------------------- SOPs, meetings, delays, daily updates */

CREATE TABLE dbo.Sops (
  Id               VARCHAR(64)    NOT NULL CONSTRAINT PK_Sops PRIMARY KEY,
  Title            NVARCHAR(120)  NOT NULL,
  Description      NVARCHAR(4000) NOT NULL CONSTRAINT DF_Sops_Description DEFAULT (N''),
  ProjectId        VARCHAR(64)    NULL CONSTRAINT FK_Sops_Projects REFERENCES dbo.Projects (Id),
  Version          INT            NOT NULL CONSTRAINT CK_Sops_Version CHECK (Version >= 1),
  Status           VARCHAR(20)    NOT NULL CONSTRAINT CK_Sops_Status CHECK (Status IN ('draft', 'pending-approval', 'approved', 'rejected')),
  CreatedById      VARCHAR(64)    NOT NULL CONSTRAINT FK_Sops_CreatedBy REFERENCES dbo.Users (Id),
  UpdatedById      VARCHAR(64)    NOT NULL CONSTRAINT FK_Sops_UpdatedBy REFERENCES dbo.Users (Id),
  ApprovedById     VARCHAR(64)    NULL CONSTRAINT FK_Sops_ApprovedBy REFERENCES dbo.Users (Id),
  ApprovedAt       DATETIME2(3)   NULL,
  RejectionReason  NVARCHAR(1000) NULL,
  CreatedAt        DATETIME2(3)   NOT NULL,
  UpdatedAt        DATETIME2(3)   NOT NULL,
  CONSTRAINT CK_Sops_Approval CHECK ((ApprovedById IS NULL AND ApprovedAt IS NULL) OR (ApprovedById IS NOT NULL AND ApprovedAt IS NOT NULL))
);
CREATE INDEX IX_Sops_ProjectId ON dbo.Sops (ProjectId);

CREATE TABLE dbo.SopSteps (
  Id           VARCHAR(64)    NOT NULL CONSTRAINT PK_SopSteps PRIMARY KEY,
  SopId        VARCHAR(64)    NOT NULL CONSTRAINT FK_SopSteps_Sops REFERENCES dbo.Sops (Id) ON DELETE CASCADE,
  StepOrder    INT            NOT NULL,
  Title        NVARCHAR(120)  NOT NULL,
  Description  NVARCHAR(4000) NOT NULL CONSTRAINT DF_SopSteps_Description DEFAULT (N''),
  Note         NVARCHAR(1000) NOT NULL CONSTRAINT DF_SopSteps_Note DEFAULT (N''),
  IsCompleted  BIT            NOT NULL CONSTRAINT DF_SopSteps_IsCompleted DEFAULT (0),
  CONSTRAINT UQ_SopSteps_Order UNIQUE (SopId, StepOrder)
);

/* One row per save, submission or decision. Submitting adds a row without a new version, so
   the version doesn't identify a row. */
CREATE TABLE dbo.SopRevisions (
  Id           BIGINT         IDENTITY(1, 1) NOT NULL CONSTRAINT PK_SopRevisions PRIMARY KEY,
  SopId        VARCHAR(64)    NOT NULL CONSTRAINT FK_SopRevisions_Sops REFERENCES dbo.Sops (Id) ON DELETE CASCADE,
  Version      INT            NOT NULL,
  UpdatedAt    DATETIME2(3)   NOT NULL,
  UpdatedById  VARCHAR(64)    NOT NULL CONSTRAINT FK_SopRevisions_Users REFERENCES dbo.Users (Id),
  Summary      NVARCHAR(1000) NOT NULL,
  Status       VARCHAR(20)    NOT NULL CONSTRAINT CK_SopRevisions_Status CHECK (Status IN ('draft', 'pending-approval', 'approved', 'rejected'))
);
CREATE INDEX IX_SopRevisions_Sop ON dbo.SopRevisions (SopId, Version);

CREATE TABLE dbo.Meetings (
  Id           VARCHAR(64)    NOT NULL CONSTRAINT PK_Meetings PRIMARY KEY,
  Title        NVARCHAR(120)  NOT NULL,
  Description  NVARCHAR(4000) NOT NULL CONSTRAINT DF_Meetings_Description DEFAULT (N''),
  MeetingDate  DATE           NOT NULL,
  MeetingTime  TIME(0)        NOT NULL,
  ProjectId    VARCHAR(64)    NULL CONSTRAINT FK_Meetings_Projects REFERENCES dbo.Projects (Id),
  Location     NVARCHAR(120)  NULL,
  Status       VARCHAR(20)    NOT NULL CONSTRAINT CK_Meetings_Status CHECK (Status IN ('scheduled', 'in-progress', 'completed', 'cancelled')),
  CreatedById  VARCHAR(64)    NOT NULL CONSTRAINT FK_Meetings_CreatedBy REFERENCES dbo.Users (Id),
  CreatedAt    DATETIME2(3)   NOT NULL,
  UpdatedAt    DATETIME2(3)   NOT NULL
);
CREATE INDEX IX_Meetings_Date ON dbo.Meetings (MeetingDate, MeetingTime);

CREATE TABLE dbo.MeetingAttendees (
  MeetingId  VARCHAR(64) NOT NULL CONSTRAINT FK_MeetingAttendees_Meetings REFERENCES dbo.Meetings (Id) ON DELETE CASCADE,
  UserId     VARCHAR(64) NOT NULL CONSTRAINT FK_MeetingAttendees_Users REFERENCES dbo.Users (Id),
  CONSTRAINT PK_MeetingAttendees PRIMARY KEY (MeetingId, UserId)
);
CREATE INDEX IX_MeetingAttendees_UserId ON dbo.MeetingAttendees (UserId);

CREATE TABLE dbo.ProjectDelays (
  Id                      VARCHAR(64)    NOT NULL CONSTRAINT PK_ProjectDelays PRIMARY KEY,
  ProjectId               VARCHAR(64)    NOT NULL CONSTRAINT FK_ProjectDelays_Projects REFERENCES dbo.Projects (Id),
  Source                  VARCHAR(10)    NOT NULL CONSTRAINT CK_ProjectDelays_Source CHECK (Source IN ('client', 'internal')),
  Reason                  NVARCHAR(1000) NOT NULL,
  StartDate               DATE           NOT NULL,
  ExpectedResolutionDate  DATE           NULL,
  /* Null while the delay lasts. */
  ActualResolutionDate    DATE           NULL,
  Notes                   NVARCHAR(4000) NOT NULL CONSTRAINT DF_ProjectDelays_Notes DEFAULT (N''),
  CreatedById             VARCHAR(64)    NOT NULL CONSTRAINT FK_ProjectDelays_CreatedBy REFERENCES dbo.Users (Id),
  CreatedAt               DATETIME2(3)   NOT NULL,
  UpdatedAt               DATETIME2(3)   NOT NULL,
  CONSTRAINT CK_ProjectDelays_Expected CHECK (ExpectedResolutionDate IS NULL OR ExpectedResolutionDate >= StartDate),
  CONSTRAINT CK_ProjectDelays_Actual CHECK (ActualResolutionDate IS NULL OR ActualResolutionDate >= StartDate)
);
CREATE INDEX IX_ProjectDelays_ProjectId ON dbo.ProjectDelays (ProjectId);

/* A standup update about one person or one project's team (exactly one of the two). */
CREATE TABLE dbo.DailyUpdates (
  Id          VARCHAR(64)    NOT NULL CONSTRAINT PK_DailyUpdates PRIMARY KEY,
  UpdateDate  DATE           NOT NULL,
  UserId      VARCHAR(64)    NULL CONSTRAINT FK_DailyUpdates_Users REFERENCES dbo.Users (Id),
  ProjectId   VARCHAR(64)    NULL CONSTRAINT FK_DailyUpdates_Projects REFERENCES dbo.Projects (Id),
  AuthorId    VARCHAR(64)    NOT NULL CONSTRAINT FK_DailyUpdates_Author REFERENCES dbo.Users (Id),
  Done        NVARCHAR(1000) NOT NULL,
  Next        NVARCHAR(1000) NOT NULL CONSTRAINT DF_DailyUpdates_Next DEFAULT (N''),
  Blockers    NVARCHAR(1000) NOT NULL CONSTRAINT DF_DailyUpdates_Blockers DEFAULT (N''),
  CreatedAt   DATETIME2(3)   NOT NULL,
  UpdatedAt   DATETIME2(3)   NOT NULL,
  CONSTRAINT CK_DailyUpdates_Subject CHECK ((UserId IS NULL AND ProjectId IS NOT NULL) OR (UserId IS NOT NULL AND ProjectId IS NULL))
);
/* At most one per person, or team, and day. */
CREATE UNIQUE INDEX UX_DailyUpdates_UserDay ON dbo.DailyUpdates (UserId, UpdateDate) WHERE UserId IS NOT NULL;
CREATE UNIQUE INDEX UX_DailyUpdates_ProjectDay ON dbo.DailyUpdates (ProjectId, UpdateDate) WHERE ProjectId IS NOT NULL;
CREATE INDEX IX_DailyUpdates_Date ON dbo.DailyUpdates (UpdateDate);

/* ---------------------------------------------------------------- Notifications */

CREATE TABLE dbo.Notifications (
  Id            VARCHAR(64)    NOT NULL CONSTRAINT PK_Notifications PRIMARY KEY,
  /* Who it's for. */
  UserId        VARCHAR(64)    NOT NULL CONSTRAINT FK_Notifications_Users REFERENCES dbo.Users (Id) ON DELETE CASCADE,
  Type          VARCHAR(30)    NOT NULL,
  /* What it's about. SubjectId points into the table that Subject names (a task, meeting, SOP,
     project or daily update), so it can't be one foreign key. SubjectTitle keeps the
     notification readable after the subject is deleted. */
  Subject       VARCHAR(20)    NOT NULL CONSTRAINT CK_Notifications_Subject CHECK (Subject IN ('task', 'meeting', 'sop', 'project', 'daily-update')),
  SubjectId     VARCHAR(64)    NOT NULL,
  SubjectTitle  NVARCHAR(200)  NOT NULL,
  /* Who did it; null for reminders the system sends. */
  ActorId       VARCHAR(64)    NULL CONSTRAINT FK_Notifications_Actor REFERENCES dbo.Users (Id),
  AssigneeId    VARCHAR(64)    NULL CONSTRAINT FK_Notifications_Assignee REFERENCES dbo.Users (Id),
  Text          NVARCHAR(4000) NULL,
  At            DATETIME2(3)   NOT NULL,
  ReadAt        DATETIME2(3)   NULL,
  CONSTRAINT CK_Notifications_NotSelf CHECK (ActorId IS NULL OR ActorId <> UserId),
  CONSTRAINT CK_Notifications_Type CHECK (Type IN (
    'task-submitted', 'task-approved', 'task-assigned', 'task-rejected', 'task-unassigned',
    'task-confirmed', 'question-asked', 'question-answered', 'your-task-completed', 'task-completed',
    'comment-added', 'task-updated', 'task-deleted', 'hold-requested', 'resume-requested',
    'request-declined', 'task-on-hold', 'task-resumed', 'mentioned', 'task-due-soon', 'task-overdue',
    'meeting-invited', 'meeting-updated', 'meeting-cancelled', 'sop-submitted', 'sop-approved',
    'sop-rejected', 'delay-recorded', 'subtask-added', 'subtask-completed', 'daily-update-for-you',
    'team-daily-update'))
);
CREATE INDEX IX_Notifications_User ON dbo.Notifications (UserId, At DESC) INCLUDE (ReadAt);

COMMIT TRANSACTION;
GO
