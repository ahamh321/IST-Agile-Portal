/*
  IST Agile Portal: the starting roles (the Admin can rename, archive or delete all but 'admin'
  and add others), the permissions, the starting Roles & permissions matrix, project phases and
  working days.
  Run third:  sqlcmd -S .\SQLEXPRESS -E -d ISTAgilePortal -i 03-reference-data.sql
  Generated from the frontend's starting data (createStartingData() in seed-data.ts).
*/
SET XACT_ABORT ON;
SET NOCOUNT ON;
BEGIN TRANSACTION;

INSERT INTO dbo.Roles (Code, NameEn, NameAr) VALUES
  ('tech-support', N'Tech Support', N'الدعم الفني'),
  ('engineer', N'Software Engineer', N'مهندس برمجيات'),
  ('manager', N'Manager', N'مدير'),
  ('admin', N'Admin', N'مسؤول النظام');

INSERT INTO dbo.Permissions (Code, GroupKey, SortOrder) VALUES
  ('tasks.create', 'workflow', -4),
  ('tasks.manage', 'workflow', -3),
  ('tasks.work', 'workflow', -2),
  ('trips.work', 'workflow', -1),
  ('dashboard.view', 'pages', 1),
  ('projects.view', 'pages', 2),
  ('tracking.view', 'pages', 3),
  ('calendar.view', 'pages', 4),
  ('sprints.view', 'pages', 5),
  ('sops.view', 'pages', 6),
  ('requirements.view', 'pages', 7),
  ('sprints.manage', 'features', 8),
  ('sops.write', 'features', 9),
  ('sops.approve', 'features', 10),
  ('requirements.manage', 'features', 11),
  ('delays.manage', 'features', 12),
  ('meetings.schedule', 'features', 13),
  ('dailyUpdates.team', 'features', 14),
  ('tasks.bulkEdit', 'features', 15),
  ('data.export', 'features', 16),
  ('masterData.manage', 'administration', 17),
  ('people.resetPassword', 'administration', 18),
  ('rbac.manage', 'administration', 19);

INSERT INTO dbo.RolePermissions (RoleCode, PermissionCode) VALUES
  ('tech-support', 'tasks.create'),
  ('tech-support', 'trips.work'),
  ('engineer', 'tasks.work'),
  ('manager', 'tasks.manage'),
  ('admin', 'tasks.create'),
  ('admin', 'tasks.manage'),
  ('tech-support', 'calendar.view'),
  ('tech-support', 'sprints.view'),
  ('tech-support', 'sops.view'),
  ('tech-support', 'requirements.view'),
  ('tech-support', 'sops.write'),
  ('tech-support', 'requirements.manage'),
  ('tech-support', 'delays.manage'),
  ('tech-support', 'meetings.schedule'),
  ('engineer', 'calendar.view'),
  ('engineer', 'sprints.view'),
  ('engineer', 'sops.view'),
  ('engineer', 'requirements.view'),
  ('engineer', 'tracking.view'),
  ('engineer', 'meetings.schedule'),
  ('manager', 'dashboard.view'),
  ('manager', 'projects.view'),
  ('manager', 'tracking.view'),
  ('manager', 'calendar.view'),
  ('manager', 'sprints.view'),
  ('manager', 'sops.view'),
  ('manager', 'requirements.view'),
  ('manager', 'sprints.manage'),
  ('manager', 'sops.write'),
  ('manager', 'sops.approve'),
  ('manager', 'requirements.manage'),
  ('manager', 'delays.manage'),
  ('manager', 'meetings.schedule'),
  ('manager', 'dailyUpdates.team'),
  ('manager', 'tasks.bulkEdit'),
  ('manager', 'data.export'),
  ('manager', 'masterData.manage'),
  ('manager', 'people.resetPassword'),
  ('admin', 'dashboard.view'),
  ('admin', 'projects.view'),
  ('admin', 'tracking.view'),
  ('admin', 'calendar.view'),
  ('admin', 'sprints.view'),
  ('admin', 'sops.view'),
  ('admin', 'requirements.view'),
  ('admin', 'sprints.manage'),
  ('admin', 'sops.write'),
  ('admin', 'sops.approve'),
  ('admin', 'requirements.manage'),
  ('admin', 'delays.manage'),
  ('admin', 'meetings.schedule'),
  ('admin', 'dailyUpdates.team'),
  ('admin', 'tasks.bulkEdit'),
  ('admin', 'data.export'),
  ('admin', 'masterData.manage'),
  ('admin', 'people.resetPassword'),
  ('admin', 'rbac.manage');

INSERT INTO dbo.ProjectPhases (Name, SortOrder) VALUES
  (N'Discovery', 1),
  (N'Gap Analysis', 2),
  (N'Configuration', 3),
  (N'Integration & Testing', 4),
  (N'UAT', 5),
  (N'Go-Live Preparation', 6),
  (N'Live Support', 7);

INSERT INTO dbo.WorkDays (DayOfWeek) VALUES (0), (1), (2), (3), (4);

COMMIT TRANSACTION;
GO
