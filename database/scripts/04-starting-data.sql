/*
  IST Agile Portal: the starting data of the published site: the people, products, main clients,
  projects (with empty teams), task types, priorities and settings. No tasks.
  Everyone starts with the password 123456 and must choose their own at the first sign-in.
  Run fourth: sqlcmd -S .\SQLEXPRESS -E -d ISTAgilePortal -i 04-starting-data.sql
  Generated from the frontend's starting data (createStartingData() in seed-data.ts).
*/
SET XACT_ABORT ON;
SET NOCOUNT ON;
BEGIN TRANSACTION;

INSERT INTO dbo.Users (Id, Name, Email, RoleCode, IsActive, MustChangePassword, PasswordHash, Phone, JobTitle, Bio) VALUES
  ('u-blal', N'Blal Eid', N'blal.eid@ist.example', 'tech-support', 1, 1, 'pbkdf2-sha256$600000$EL8Y2e82wpa2OtvAvunxqQ==$W4pHXnIwBjnh8jB7bWsmla+Jzmk2g4wUtsE53AA+Atc=', NULL, NULL, NULL),
  ('u-nasser', N'Ahmed Nasser', N'ahmed.nasser@ist.example', 'tech-support', 1, 1, 'pbkdf2-sha256$600000$lfXQP/jnIIz7pUjqKN7BfA==$ImFtdrEGFqTUiJE9VSuytu+2ahDPsrcSx3gr60rGPSY=', NULL, NULL, NULL),
  ('u-islam', N'Islam Tarek', N'islam.tarek@ist.example', 'manager', 1, 1, 'pbkdf2-sha256$600000$XTa7f1ADI0s5WLy9NbnBLQ==$EX9C5hU/JTjPOGjYxAMtKsb0Ulwx9Dm8DqVRNJO7NSo=', NULL, NULL, NULL),
  ('u-marawan', N'Marawan Ali', N'marawan.ali@ist.example', 'engineer', 1, 1, 'pbkdf2-sha256$600000$MBjeEhkI/Cyqfp1CHB0zgw==$cA2JOQbjSrqnzHiMOIfQxRnJZtNRnKOCHfTc/GT3z9s=', NULL, NULL, NULL),
  ('u-karim', N'Karim Ehab', N'karim.ehab@ist.example', 'engineer', 1, 1, 'pbkdf2-sha256$600000$WtajHFSVrmK5aILufUfRtw==$sNlkyLYboeiybGudxocNvafjVAZ0gLXKBuvnxUfje4w=', NULL, NULL, NULL),
  ('u-elgabry', N'Ahmed El-Gabry', N'ahmed.elgabry@ist.example', 'engineer', 1, 1, 'pbkdf2-sha256$600000$8WNyjB+hB4uRfpT1p7tG6A==$5EwyoRTPRsVTj+YjSW2Eo2oc2WwG42QOZik0tOGziJY=', NULL, NULL, NULL),
  ('u-adham', N'Adham Hegazy', N'adham.hegazy@ist.example', 'engineer', 1, 1, 'pbkdf2-sha256$600000$RaL3VEgwS+DbWcCubAFtSg==$xzZZIibgy7YCIvIrEkmkt5x3LFVVoJnfvWOM3CIq18M=', NULL, NULL, NULL),
  ('u-admin', N'Admin', N'admin@ist.example', 'admin', 1, 1, 'pbkdf2-sha256$600000$PDkFtg7Rrp8U2CfZ9IiFuA==$Y5c68w75OAE5GwfmOg3p21Bfh7VpCXduBrjHbeU+Lj4=', NULL, NULL, NULL);

INSERT INTO dbo.Products (Id, Name, IsActive) VALUES
  ('pr-forwarding', N'Forwarding', 1),
  ('pr-shipping', N'Shipping', 1),
  ('pr-fleet', N'Fleet', 1),
  ('pr-yard', N'Yard', 1);

INSERT INTO dbo.Clients (Id, Name, IsActive) VALUES
  ('c-eagle-trans', N'Eagle Trans', 1),
  ('c-egyco', N'Egyco', 1);

INSERT INTO dbo.Projects (Id, Name, ProductId, ClientId, PhaseId, TargetGoLiveDate, IsActive)
SELECT v.Id, v.Name, v.ProductId, v.ClientId, ph.Id, v.TargetGoLiveDate, v.IsActive
FROM (VALUES
  ('p-forwarding-eagle-trans', N'ForwardingEagleTrans', 'pr-forwarding', 'c-eagle-trans', N'UAT', '2026-12-20', 1),
  ('p-fleet-eagle-trans', N'FleetEagleTrans', 'pr-fleet', 'c-eagle-trans', N'Go-Live Preparation', '2026-12-14', 1),
  ('p-shipping-eagle-trans', N'ShippingEagleTrans', 'pr-shipping', 'c-eagle-trans', N'Live Support', '2026-11-20', 1),
  ('p-fleet-egyco', N'FleetEgyco', 'pr-fleet', 'c-egyco', N'Integration & Testing', '2027-01-01', 1),
  ('p-yard-egyco', N'YardEgyco', 'pr-yard', 'c-egyco', N'Gap Analysis', '2027-01-19', 1),
  ('p-elmisrea-fleet', N'ElmisreaFleet', 'pr-fleet', NULL, N'UAT', '2026-12-04', 1),
  ('p-forwarding-nautic', N'ForwardingNautic', 'pr-forwarding', NULL, N'Live Support', '2026-11-08', 1),
  ('p-forwarding-new-trans', N'ForwardingNewTrans', 'pr-forwarding', NULL, N'Configuration', '2026-12-27', 1),
  ('p-forwarding-unifreight', N'ForwardingUniFreight', 'pr-forwarding', NULL, N'UAT', '2026-12-17', 1),
  ('p-forwarding-logistic-web', N'ForwardingLogisticWeb', 'pr-forwarding', NULL, N'Gap Analysis', '2027-01-15', 1),
  ('p-forwarding-clearance', N'ForwardingClearance', 'pr-forwarding', NULL, N'Discovery', '2027-02-01', 1),
  ('p-tokyo-marine', N'TokyoMarine', 'pr-shipping', NULL, N'Go-Live Preparation', '2026-12-23', 1)
) AS v (Id, Name, ProductId, ClientId, Phase, TargetGoLiveDate, IsActive)
LEFT JOIN dbo.ProjectPhases AS ph ON ph.Name = v.Phase;

INSERT INTO dbo.ProjectSystems (ProjectId, ProductId, SortOrder) VALUES
  ('p-forwarding-eagle-trans', 'pr-forwarding', 1),
  ('p-forwarding-eagle-trans', 'pr-shipping', 2),
  ('p-fleet-eagle-trans', 'pr-fleet', 1),
  ('p-fleet-eagle-trans', 'pr-forwarding', 2),
  ('p-fleet-eagle-trans', 'pr-yard', 3),
  ('p-shipping-eagle-trans', 'pr-shipping', 1),
  ('p-fleet-egyco', 'pr-fleet', 1),
  ('p-yard-egyco', 'pr-yard', 1),
  ('p-elmisrea-fleet', 'pr-fleet', 1),
  ('p-forwarding-nautic', 'pr-forwarding', 1),
  ('p-forwarding-new-trans', 'pr-forwarding', 1),
  ('p-forwarding-unifreight', 'pr-forwarding', 1),
  ('p-forwarding-logistic-web', 'pr-forwarding', 1),
  ('p-forwarding-clearance', 'pr-forwarding', 1),
  ('p-tokyo-marine', 'pr-shipping', 1),
  ('p-tokyo-marine', 'pr-forwarding', 2);

INSERT INTO dbo.TaskTypes (Id, Name, NameAr, Color, DoneBy, IsActive) VALUES
  ('bug', N'Bug', N'خلل', 'red', 'engineer', 1),
  ('feature', N'Feature', N'ميزة', 'violet', 'engineer', 1),
  ('change-request', N'Change Request', N'طلب تغيير', 'teal', 'engineer', 1),
  ('support', N'Support', N'دعم فني', 'slate', 'engineer', 1),
  ('trip', N'Trip', N'زيارة', 'sky', 'tech-support', 1);

INSERT INTO dbo.Priorities (Id, Name, NameAr, Color, Level, IsActive) VALUES
  ('low', N'Low', N'منخفضة', 'slate', 1, 1),
  ('medium', N'Medium', N'متوسطة', 'blue', 2, 1),
  ('high', N'High', N'عالية', 'orange', 3, 1),
  ('critical', N'Critical', N'حرجة', 'red', 4, 1);

INSERT INTO dbo.PortalSettings (Id, DefaultEstimateMinutes, DefaultPriorityId, WorkStart, WorkEnd) VALUES
  (1, 240, 'medium', '09:00', '17:00');

COMMIT TRANSACTION;
GO
