/*
  Synthetic data for performance and growth tests. ONLY for the disposable database
  ISTAgilePortal_Perf (created with: database\deploy.ps1 -Database ISTAgilePortal_Perf [-Recreate]).

  sqlcmd -S .\SQLEXPRESS -E -C -I -d ISTAgilePortal_Perf -i generate-synthetic-data.sql ^
         -v Users=200 Managers=10 Tech=30 Projects=300 Tasks=10000 NotesPerTask=2 NotificationsPerUser=50

  Everything it adds has an id starting with "perf-" (tasks: IST-<n>), emails end in @perf.test,
  and every synthetic account's password is the starting password (the hash of u-admin's, copied).
  Statuses avoid In Progress, so the one-task-in-progress index never blocks the data.
*/
SET NOCOUNT ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET XACT_ABORT ON;

IF DB_NAME() <> N'ISTAgilePortal_Perf'
BEGIN
  RAISERROR('Refusing to run outside ISTAgilePortal_Perf.', 16, 1);
  RETURN;
END;

DECLARE @Users INT = $(Users), @Managers INT = $(Managers), @Tech INT = $(Tech), @Projects INT = $(Projects),
        @Tasks INT = $(Tasks), @Notes INT = $(NotesPerTask), @PerUser INT = $(NotificationsPerUser);
DECLARE @Engineers INT = @Users - @Managers - @Tech;
DECLARE @Hash VARCHAR(200) = (SELECT PasswordHash FROM dbo.Users WHERE Id = 'u-admin');
DECLARE @Now DATETIME2(3) = SYSUTCDATETIME();
DECLARE @First INT = ISNULL((SELECT MAX(Number) FROM dbo.Tasks), 1000) + 1;

-- 0..N numbers.
IF OBJECT_ID('tempdb..#n') IS NOT NULL DROP TABLE #n;
SELECT TOP (1000000) ROW_NUMBER() OVER (ORDER BY (SELECT NULL)) - 1 AS n
INTO #n FROM sys.all_objects a CROSS JOIN sys.all_objects b CROSS JOIN sys.all_objects c;
CREATE UNIQUE CLUSTERED INDEX IX_n ON #n (n);

BEGIN TRANSACTION;

-- People: managers, then Tech Support, then engineers.
INSERT dbo.Users (Id, Name, Email, RoleCode, IsActive, MustChangePassword, PasswordHash, Phone, CreatedAt, UpdatedAt)
SELECT CONCAT('perf-u-', n + 1), CONCAT('Perf Person ', n + 1), CONCAT('perf.user', n + 1, '@perf.test'),
       CASE WHEN n < @Managers THEN 'manager' WHEN n < @Managers + @Tech THEN 'tech-support' ELSE 'engineer' END,
       1, 0, @Hash, '+20 100 000 0000', @Now, @Now
FROM #n WHERE n < @Users;

-- Projects, each with four engineers and one Tech Support member.
INSERT dbo.Projects (Id, Name, ProductId, IsActive, Description, StartDate)
SELECT CONCAT('perf-p-', n + 1), CONCAT('PerfProject', n + 1),
       CHOOSE(n % 4 + 1, 'pr-fleet', 'pr-forwarding', 'pr-shipping', 'pr-yard'), 1, N'Synthetic project.',
       DATEADD(DAY, -(n % 400), CAST(@Now AS DATE))
FROM #n WHERE n < @Projects;

INSERT dbo.ProjectMembers (ProjectId, UserId, JoinedOn)
SELECT DISTINCT CONCAT('perf-p-', p.n + 1), CONCAT('perf-u-', @Managers + @Tech + 1 + (p.n * 3 + k.n) % @Engineers), CAST(@Now AS DATE)
FROM #n p CROSS JOIN #n k WHERE p.n < @Projects AND k.n < 4;
INSERT dbo.ProjectMembers (ProjectId, UserId, JoinedOn)
SELECT CONCAT('perf-p-', n + 1), CONCAT('perf-u-', @Managers + 1 + n % @Tech), CAST(@Now AS DATE)
FROM #n WHERE n < @Projects;

-- Tasks: 30% pending, 10% rejected, 30% assigned, 10% on hold, 20% done.
IF OBJECT_ID('tempdb..#t') IS NOT NULL DROP TABLE #t;
SELECT n,
       @First + n AS Number,
       n % @Projects AS p,
       CASE WHEN n % 10 < 3 THEN 'pending-approval' WHEN n % 10 = 3 THEN 'rejected'
            WHEN n % 10 < 7 THEN 'assigned' WHEN n % 10 = 7 THEN 'on-hold' ELSE 'done' END AS Status,
       DATEADD(MINUTE, -(n % 525600), @Now) AS CreatedAt
INTO #t FROM #n WHERE n < @Tasks;

INSERT dbo.Tasks (Id, Number, Title, Description, TypeId, PriorityId, ProjectId, DueDate, Status, CreatedById,
                  RejectionReason, EstimateMinutes, CreatedAt, UpdatedAt)
SELECT CONCAT('IST-', Number), Number, CONCAT(N'Synthetic task ', Number),
       N'Generated for the performance tests. The quick brown fox jumps over the lazy dog.',
       CHOOSE(n % 4 + 1, 'bug', 'feature', 'change-request', 'support'),
       CHOOSE(n % 4 + 1, 'low', 'medium', 'high', 'critical'),
       CONCAT('perf-p-', p + 1),
       CASE WHEN n % 3 = 0 THEN NULL ELSE DATEADD(DAY, n % 60 - 20, CAST(@Now AS DATE)) END,
       Status, CONCAT('perf-u-', @Managers + 1 + p % @Tech),
       CASE WHEN Status = 'rejected' THEN N'Out of scope.' END, 240, CreatedAt, CreatedAt
FROM #t;

INSERT dbo.TaskAssignees (TaskId, UserId, Seq, AddedAt, AddedById, ConfirmedAt)
SELECT CONCAT('IST-', Number), CONCAT('perf-u-', @Managers + @Tech + 1 + (p * 3 + n % 4) % @Engineers), 1,
       CreatedAt, 'perf-u-1', CASE WHEN Status IN ('on-hold', 'done') THEN CreatedAt END
FROM #t WHERE Status IN ('assigned', 'on-hold', 'done');

-- Timeline: "created", then comments.
INSERT dbo.TaskActivities (Id, TaskId, Type, ActorId, At)
SELECT CONCAT('perf-a-', Number, '-0'), CONCAT('IST-', Number), 'created', CONCAT('perf-u-', @Managers + 1 + p % @Tech), CreatedAt
FROM #t;
INSERT dbo.TaskActivities (Id, TaskId, Type, ActorId, At, Text)
SELECT CONCAT('perf-a-', t.Number, '-', k.n + 1), CONCAT('IST-', t.Number), 'comment',
       CONCAT('perf-u-', @Managers + @Tech + 1 + (t.p * 3 + k.n) % @Engineers), DATEADD(MINUTE, k.n + 1, t.CreatedAt),
       N'A synthetic comment with enough words to look like a real one.'
FROM #t t CROSS JOIN #n k WHERE k.n < @Notes;

-- Notifications: the newest tasks, for each person.
INSERT dbo.Notifications (Id, UserId, Type, Subject, SubjectId, SubjectTitle, ActorId, At, ReadAt)
SELECT CONCAT('perf-n-', u.n + 1, '-', k.n), CONCAT('perf-u-', u.n + 1), 'comment-added', 'task',
       CONCAT('IST-', @First + (u.n * 7 + k.n) % @Tasks), N'Synthetic task', 'u-admin',
       DATEADD(MINUTE, -k.n, @Now), CASE WHEN k.n > 5 THEN @Now END
FROM #n u CROSS JOIN #n k WHERE u.n < @Users AND k.n < @PerUser;

COMMIT;

-- New tasks continue after the synthetic ones.
DECLARE @Next INT = (SELECT MAX(Number) + 1 FROM dbo.Tasks);
DECLARE @Sql NVARCHAR(200) = CONCAT('ALTER SEQUENCE dbo.TaskNumbers RESTART WITH ', @Next);
EXEC (@Sql);

-- The starting accounts sign in without choosing a password first (this database only).
UPDATE dbo.Users SET MustChangePassword = 0;

SELECT (SELECT COUNT(*) FROM dbo.Users) AS Users, (SELECT COUNT(*) FROM dbo.Projects) AS Projects,
       (SELECT COUNT(*) FROM dbo.Tasks) AS Tasks, (SELECT COUNT(*) FROM dbo.TaskActivities) AS Activities,
       (SELECT COUNT(*) FROM dbo.Notifications) AS Notifications;
