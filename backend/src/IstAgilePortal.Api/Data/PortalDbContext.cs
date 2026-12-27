using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.EntityFrameworkCore.Storage.ValueConversion;

namespace IstAgilePortal.Api.Data;

/// <summary>
/// The database. The schema itself is database/scripts/02-schema.sql: this only maps the classes
/// to it (no EF migrations), so keep the two in step.
/// </summary>
public sealed class PortalDbContext(DbContextOptions<PortalDbContext> options) : DbContext(options)
{
    public DbSet<Role> Roles => Set<Role>();
    public DbSet<ProjectLookup> ProjectLookups => Set<ProjectLookup>();
    public DbSet<ProjectPhaseLink> ProjectPhaseLinks => Set<ProjectPhaseLink>();
    public DbSet<ProjectProgramme> ProjectProgrammes => Set<ProjectProgramme>();
    public DbSet<ProjectLink> ProjectLinks => Set<ProjectLink>();
    public DbSet<User> Users => Set<User>();
    public DbSet<UserSession> UserSessions => Set<UserSession>();
    public DbSet<LoginAttempt> LoginAttempts => Set<LoginAttempt>();
    public DbSet<Permission> Permissions => Set<Permission>();
    public DbSet<RolePermission> RolePermissions => Set<RolePermission>();
    public DbSet<UserPermissionOverride> UserPermissionOverrides => Set<UserPermissionOverride>();
    public DbSet<PermissionAuditEntry> PermissionAuditLog => Set<PermissionAuditEntry>();
    public DbSet<Product> Products => Set<Product>();
    public DbSet<Client> Clients => Set<Client>();
    public DbSet<ProjectPhase> ProjectPhases => Set<ProjectPhase>();
    public DbSet<Project> Projects => Set<Project>();
    public DbSet<ProjectSystem> ProjectSystems => Set<ProjectSystem>();
    public DbSet<ProjectMember> ProjectMembers => Set<ProjectMember>();
    public DbSet<TaskType> TaskTypes => Set<TaskType>();
    public DbSet<Priority> Priorities => Set<Priority>();
    public DbSet<PortalSettings> PortalSettings => Set<PortalSettings>();
    public DbSet<WorkDay> WorkDays => Set<WorkDay>();
    public DbSet<Sprint> Sprints => Set<Sprint>();
    public DbSet<Requirement> Requirements => Set<Requirement>();
    public DbSet<TaskItem> Tasks => Set<TaskItem>();
    public DbSet<TaskWorkRequest> TaskWorkRequests => Set<TaskWorkRequest>();
    public DbSet<TaskTag> TaskTags => Set<TaskTag>();
    public DbSet<TaskChecklistItem> TaskChecklistItems => Set<TaskChecklistItem>();
    public DbSet<TaskLink> TaskLinks => Set<TaskLink>();
    public DbSet<TaskWatcher> TaskWatchers => Set<TaskWatcher>();
    public DbSet<TaskAttachment> TaskAttachments => Set<TaskAttachment>();
    public DbSet<TaskActivity> TaskActivities => Set<TaskActivity>();
    public DbSet<ActivityMention> ActivityMentions => Set<ActivityMention>();
    public DbSet<TaskAssignee> TaskAssignees => Set<TaskAssignee>();
    public DbSet<OutboxEmail> EmailOutbox => Set<OutboxEmail>();
    public DbSet<ActivityAssignee> ActivityAssignees => Set<ActivityAssignee>();
    public DbSet<Sop> Sops => Set<Sop>();
    public DbSet<SopStep> SopSteps => Set<SopStep>();
    public DbSet<SopRevision> SopRevisions => Set<SopRevision>();
    public DbSet<Meeting> Meetings => Set<Meeting>();
    public DbSet<MeetingAttendee> MeetingAttendees => Set<MeetingAttendee>();
    public DbSet<ProjectDelay> ProjectDelays => Set<ProjectDelay>();
    public DbSet<DailyUpdate> DailyUpdates => Set<DailyUpdate>();
    public DbSet<Notification> Notifications => Set<Notification>();

    /// <summary>The next task number (dbo.TaskNumbers): never given twice, even after a delete.</summary>
    public async Task<int> NextTaskNumberAsync(CancellationToken cancellationToken = default) =>
        (await Database
            .SqlQueryRaw<int>("SELECT NEXT VALUE FOR dbo.TaskNumbers AS [Value]")
            .ToListAsync(cancellationToken))[0];

    private Dictionary<string, HashSet<string>>? matrix;

    /// <summary>
    /// The role matrix (RolePermissions), read once per request (a context lives for one) and
    /// again after <see cref="ForgetPermissions"/>.
    /// </summary>
    public IReadOnlyDictionary<string, HashSet<string>> Matrix
    {
        get
        {
            if (matrix is not null) return matrix;
            matrix = RolePermissions.AsNoTracking().AsEnumerable()
                .GroupBy(r => r.RoleCode)
                .ToDictionary(g => g.Key, g => g.Select(r => r.PermissionCode).ToHashSet());
            return matrix;
        }
    }

    /// <summary>
    /// Whether <paramref name="roleCode"/>'s column has <paramref name="permission"/>
    /// (the Admin's is fixed: everything but doing tasks and trips).
    /// </summary>
    public bool RoleHas(string roleCode, string permission) =>
        roleCode == Security.Roles.Admin
            ? Security.PermissionCodes.AdminHas(permission)
            : Matrix.TryGetValue(roleCode, out var granted) && granted.Contains(permission);

    private Dictionary<string, Dictionary<string, string>>? overrides;

    /// <summary>
    /// Everyone's individual permissions (UserPermissionOverrides): user id → permission → "allow"
    /// or "deny". Read once per request, like the matrix, so a change applies from the next request.
    /// </summary>
    public IReadOnlyDictionary<string, Dictionary<string, string>> Overrides
    {
        get
        {
            if (overrides is not null) return overrides;
            overrides = UserPermissionOverrides.AsNoTracking().AsEnumerable()
                .GroupBy(o => o.UserId)
                .ToDictionary(g => g.Key, g => g.ToDictionary(o => o.PermissionCode, o => o.Effect));
            return overrides;
        }
    }

    /// <summary>
    /// What a person may do: deny wins, then allow, then their role. Locked permissions (the
    /// Admin's column, rbac.manage) always go by the role, whatever a row says.
    /// </summary>
    public bool UserHas(string userId, string roleCode, string permission)
    {
        if (Security.PermissionCodes.IsLocked(roleCode, permission)) return RoleHas(roleCode, permission);
        if (Overrides.TryGetValue(userId, out var mine) && mine.TryGetValue(permission, out var effect))
            return effect == Security.PermissionCodes.Allow;
        return RoleHas(roleCode, permission);
    }

    /// <summary>Whether the person has any individual permission.</summary>
    public bool HasOverrides(string userId) => Overrides.TryGetValue(userId, out var mine) && mine.Count > 0;

    private List<string>? allPermissions;

    /// <summary>Every permission code, in the matrix's order.</summary>
    public IReadOnlyList<string> AllPermissions => allPermissions ??=
        Permissions.AsNoTracking().OrderBy(p => p.SortOrder).Select(p => p.Code).ToList();

    /// <summary>A role's permissions, in the matrix's order.</summary>
    public IReadOnlyList<string> PermissionsOf(string roleCode) =>
        AllPermissions.Where(p => RoleHas(roleCode, p)).ToList();

    /// <summary>A person's permissions (their role and individual settings), in the matrix's order.</summary>
    public IReadOnlyList<string> PermissionsOf(User user) => AllPermissions.Where(user.Has).ToList();

    /// <summary>
    /// The matrix or someone's individual permissions changed (or a role was deleted): read them
    /// again when next needed.
    /// </summary>
    public void ForgetPermissions()
    {
        matrix = null;
        overrides = null;
    }

    /// <summary>Lets users answer <see cref="User.Has"/> after they're added.</summary>
    public User Attach(User user)
    {
        user.Db = this;
        return user;
    }

    protected override void OnConfiguring(DbContextOptionsBuilder options) =>
        options.AddInterceptors(UserContextInterceptor.Instance);

    /// <summary>Gives every user EF reads its context, so <see cref="User.Has"/> can read the matrix.</summary>
    private sealed class UserContextInterceptor : IMaterializationInterceptor
    {
        public static readonly UserContextInterceptor Instance = new();

        public object InitializedInstance(MaterializationInterceptionData materializationData, object entity)
        {
            if (entity is User user) user.Db = (PortalDbContext)materializationData.Context;
            return entity;
        }
    }

    protected override void ConfigureConventions(ModelConfigurationBuilder builder)
    {
        // Every time is stored in UTC; read back, it's marked as UTC so JSON ends it with "Z".
        builder.Properties<DateTime>().HaveConversion<UtcConverter>().HaveColumnType("datetime2(3)");
        builder.Properties<DateTime?>().HaveConversion<UtcConverter>().HaveColumnType("datetime2(3)");
        builder.Properties<string>().AreUnicode(true);
    }

    protected override void OnModelCreating(ModelBuilder model)
    {
        model.HasSequence<int>("TaskNumbers").StartsAt(1001);

        model.Entity<Role>(e =>
        {
            e.HasKey(x => x.Code);
            e.Property(x => x.Code).IsUnicode(false);
        });
        model.Entity<ProjectLookup>(e => e.Property(x => x.Kind).IsUnicode(false));

        model.Entity<User>(e =>
        {
            e.HasIndex(x => x.Email).IsUnique();
            e.HasOne<Role>().WithMany().HasForeignKey(x => x.RoleCode).OnDelete(DeleteBehavior.NoAction);
            e.Property(x => x.Id).IsUnicode(false);
            e.Property(x => x.RoleCode).IsUnicode(false);
            e.Property(x => x.PasswordHash).IsUnicode(false);
            e.Property(x => x.AvatarContentType).IsUnicode(false);
        });

        model.Entity<UserSession>(e =>
        {
            e.HasKey(x => x.TokenHash);
            e.HasOne(x => x.User).WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        model.Entity<LoginAttempt>(e => e.HasKey(x => x.Email));
        model.Entity<Permission>(e => e.HasKey(x => x.Code));
        model.Entity<RolePermission>(e =>
        {
            e.HasKey(x => new { x.RoleCode, x.PermissionCode });
            e.HasOne<Role>().WithMany().HasForeignKey(x => x.RoleCode).OnDelete(DeleteBehavior.Cascade);
            e.HasOne<Permission>().WithMany().HasForeignKey(x => x.PermissionCode).OnDelete(DeleteBehavior.NoAction);
        });
        model.Entity<UserPermissionOverride>(e =>
        {
            e.HasKey(x => new { x.UserId, x.PermissionCode });
            e.Property(x => x.UserId).IsUnicode(false);
            e.Property(x => x.PermissionCode).IsUnicode(false);
            e.Property(x => x.Effect).IsUnicode(false);
            e.Property(x => x.GrantedById).IsUnicode(false);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.GrantedById).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<Permission>().WithMany().HasForeignKey(x => x.PermissionCode).OnDelete(DeleteBehavior.NoAction);
        });
        model.Entity<PermissionAuditEntry>(e =>
        {
            e.ToTable("PermissionAuditLog");
            e.HasKey(x => x.Id);
            e.Property(x => x.TargetUserId).IsUnicode(false);
            e.Property(x => x.PermissionCode).IsUnicode(false);
            e.Property(x => x.PreviousState).IsUnicode(false);
            e.Property(x => x.NewState).IsUnicode(false);
            e.Property(x => x.ChangedById).IsUnicode(false);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.TargetUserId).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.ChangedById).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<Permission>().WithMany().HasForeignKey(x => x.PermissionCode).OnDelete(DeleteBehavior.NoAction);
        });

        model.Entity<Project>(e =>
        {
            e.HasOne<Product>().WithMany().HasForeignKey(x => x.ProductId).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<Client>().WithMany().HasForeignKey(x => x.ClientId).OnDelete(DeleteBehavior.NoAction);
            e.HasOne(x => x.Phase).WithMany().HasForeignKey(x => x.PhaseId).OnDelete(DeleteBehavior.NoAction);
            e.HasMany(x => x.Systems).WithOne().HasForeignKey(x => x.ProjectId).OnDelete(DeleteBehavior.Cascade);
            e.HasMany(x => x.Members).WithOne().HasForeignKey(x => x.ProjectId).OnDelete(DeleteBehavior.Cascade);
            e.HasMany(x => x.PhaseLinks).WithOne().HasForeignKey(x => x.ProjectId).OnDelete(DeleteBehavior.Cascade);
            e.HasMany(x => x.Programmes).WithOne().HasForeignKey(x => x.ProjectId).OnDelete(DeleteBehavior.Cascade);
            e.HasMany(x => x.Related).WithOne().HasForeignKey(x => x.ProjectId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne<ProjectLookup>().WithMany().HasForeignKey(x => x.ManagementLevelId).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<ProjectLookup>().WithMany().HasForeignKey(x => x.SupportLevelId).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<Project>().WithMany().HasForeignKey(x => x.ParentId).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<Project>().WithMany().HasForeignKey(x => x.CreatedFromId).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.CompletedById).OnDelete(DeleteBehavior.SetNull);
        });
        model.Entity<ProjectPhaseLink>(e =>
        {
            e.HasKey(x => new { x.ProjectId, x.PhaseId });
            e.HasOne(x => x.Phase).WithMany().HasForeignKey(x => x.PhaseId).OnDelete(DeleteBehavior.NoAction);
        });
        model.Entity<ProjectProgramme>(e =>
        {
            e.HasKey(x => new { x.ProjectId, x.LookupId });
            e.HasOne<ProjectLookup>().WithMany().HasForeignKey(x => x.LookupId).OnDelete(DeleteBehavior.NoAction);
        });
        model.Entity<ProjectLink>(e =>
        {
            e.HasKey(x => new { x.ProjectId, x.RelatedProjectId });
            e.Property(x => x.ProjectId).IsUnicode(false);
            e.Property(x => x.RelatedProjectId).IsUnicode(false);
            e.Property(x => x.CreatedById).IsUnicode(false);
            // The other side's row: SQL Server allows one cascade path, so the backend deletes it.
            e.HasOne<Project>().WithMany().HasForeignKey(x => x.RelatedProjectId).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.CreatedById).OnDelete(DeleteBehavior.SetNull);
        });
        model.Entity<ProjectSystem>(e =>
        {
            e.HasKey(x => new { x.ProjectId, x.ProductId });
            e.HasOne<Product>().WithMany().HasForeignKey(x => x.ProductId).OnDelete(DeleteBehavior.NoAction);
        });
        model.Entity<ProjectMember>(e =>
        {
            e.HasKey(x => new { x.ProjectId, x.UserId });
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        model.Entity<PortalSettings>(e =>
        {
            e.Property(x => x.Id).ValueGeneratedNever();
            e.HasOne<Priority>().WithMany().HasForeignKey(x => x.DefaultPriorityId).OnDelete(DeleteBehavior.NoAction);
        });
        model.Entity<WorkDay>(e =>
        {
            e.HasKey(x => x.DayOfWeek);
            e.Property(x => x.DayOfWeek).ValueGeneratedNever();
        });

        model.Entity<Requirement>(e =>
        {
            e.HasOne<Project>().WithMany().HasForeignKey(x => x.ProjectId).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<Priority>().WithMany().HasForeignKey(x => x.PriorityId).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.CreatedById).OnDelete(DeleteBehavior.NoAction);
        });

        model.Entity<TaskItem>(e =>
        {
            e.ToTable("Tasks");
            e.Property(x => x.RowVersion).IsRowVersion();
            e.HasIndex(x => x.Number).IsUnique();
            e.HasOne<TaskType>().WithMany().HasForeignKey(x => x.TypeId).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<Priority>().WithMany().HasForeignKey(x => x.PriorityId).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<Project>().WithMany().HasForeignKey(x => x.ProjectId).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.CreatedById).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.DeletedById).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<TaskItem>().WithMany().HasForeignKey(x => x.FollowUpOfId).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<TaskItem>().WithMany().HasForeignKey(x => x.ParentId).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<Requirement>().WithMany().HasForeignKey(x => x.RequirementId).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<Sprint>().WithMany().HasForeignKey(x => x.SprintId).OnDelete(DeleteBehavior.NoAction);
            e.HasOne(x => x.Request).WithOne().HasForeignKey<TaskWorkRequest>(x => x.TaskId).OnDelete(DeleteBehavior.Cascade);
            e.HasMany(x => x.Assignees).WithOne().HasForeignKey(x => x.TaskId).OnDelete(DeleteBehavior.Cascade);
            e.HasMany(x => x.Tags).WithOne().HasForeignKey(x => x.TaskId).OnDelete(DeleteBehavior.Cascade);
            e.HasMany(x => x.Checklist).WithOne().HasForeignKey(x => x.TaskId).OnDelete(DeleteBehavior.Cascade);
            e.HasMany(x => x.Links).WithOne().HasForeignKey(x => x.TaskId).OnDelete(DeleteBehavior.Cascade);
            e.HasMany(x => x.Watchers).WithOne().HasForeignKey(x => x.TaskId).OnDelete(DeleteBehavior.Cascade);
            e.HasMany(x => x.Attachments).WithOne().HasForeignKey(x => x.TaskId).OnDelete(DeleteBehavior.Cascade);
        });
        model.Entity<TaskAssignee>(e =>
        {
            e.HasKey(x => new { x.TaskId, x.UserId });
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.AddedById).OnDelete(DeleteBehavior.NoAction);
        });
        model.Entity<OutboxEmail>(e =>
        {
            e.ToTable("EmailOutbox");
            e.HasOne<User>().WithMany().HasForeignKey(x => x.ToUserId).OnDelete(DeleteBehavior.Cascade);
        });
        model.Entity<TaskWorkRequest>(e =>
        {
            e.HasKey(x => x.TaskId);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.RequestedById).OnDelete(DeleteBehavior.NoAction);
        });
        model.Entity<TaskTag>(e => e.HasKey(x => new { x.TaskId, x.Tag }));
        model.Entity<TaskLink>(e =>
        {
            e.HasKey(x => new { x.TaskId, x.LinkType, x.OtherTaskId });
            e.HasOne<TaskItem>().WithMany().HasForeignKey(x => x.OtherTaskId).OnDelete(DeleteBehavior.NoAction);
        });
        model.Entity<TaskWatcher>(e =>
        {
            e.HasKey(x => new { x.TaskId, x.UserId });
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
        });
        model.Entity<TaskAttachment>(e =>
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UploadedById).OnDelete(DeleteBehavior.NoAction));

        model.Entity<TaskActivity>(e =>
        {
            e.HasOne<TaskItem>().WithMany().HasForeignKey(x => x.TaskId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.ActorId).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<TaskActivity>().WithMany().HasForeignKey(x => x.QuestionId).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<TaskItem>().WithMany().HasForeignKey(x => x.RelatedTaskId).OnDelete(DeleteBehavior.NoAction);
            e.HasMany(x => x.Mentions).WithOne().HasForeignKey(x => x.ActivityId).OnDelete(DeleteBehavior.Cascade);
            e.HasMany(x => x.Assignees).WithOne().HasForeignKey(x => x.ActivityId).OnDelete(DeleteBehavior.Cascade);
        });
        model.Entity<ActivityAssignee>(e =>
        {
            e.HasKey(x => new { x.ActivityId, x.Previous, x.UserId });
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.NoAction);
        });
        model.Entity<ActivityMention>(e =>
        {
            e.HasKey(x => new { x.ActivityId, x.UserId });
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.NoAction);
        });

        model.Entity<Sop>(e =>
        {
            e.HasOne<Project>().WithMany().HasForeignKey(x => x.ProjectId).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.CreatedById).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UpdatedById).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.ApprovedById).OnDelete(DeleteBehavior.NoAction);
            e.HasMany(x => x.Steps).WithOne().HasForeignKey(x => x.SopId).OnDelete(DeleteBehavior.Cascade);
            e.HasMany(x => x.Revisions).WithOne().HasForeignKey(x => x.SopId).OnDelete(DeleteBehavior.Cascade);
        });
        model.Entity<SopRevision>(e =>
        {
            e.HasKey(x => x.Id);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UpdatedById).OnDelete(DeleteBehavior.NoAction);
        });

        model.Entity<Meeting>(e =>
        {
            e.HasOne<Project>().WithMany().HasForeignKey(x => x.ProjectId).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.CreatedById).OnDelete(DeleteBehavior.NoAction);
            e.HasMany(x => x.Attendees).WithOne().HasForeignKey(x => x.MeetingId).OnDelete(DeleteBehavior.Cascade);
        });
        model.Entity<MeetingAttendee>(e =>
        {
            e.HasKey(x => new { x.MeetingId, x.UserId });
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.NoAction);
        });

        model.Entity<ProjectDelay>(e =>
        {
            e.HasOne<Project>().WithMany().HasForeignKey(x => x.ProjectId).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.CreatedById).OnDelete(DeleteBehavior.NoAction);
        });

        model.Entity<DailyUpdate>(e =>
        {
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<Project>().WithMany().HasForeignKey(x => x.ProjectId).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.AuthorId).OnDelete(DeleteBehavior.NoAction);
        });

        model.Entity<Notification>(e =>
        {
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.ActorId).OnDelete(DeleteBehavior.NoAction);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.AssigneeId).OnDelete(DeleteBehavior.NoAction);
        });
    }

    public sealed class UtcConverter() : ValueConverter<DateTime, DateTime>(
        value => value.Kind == DateTimeKind.Utc ? value : value.ToUniversalTime(),
        value => DateTime.SpecifyKind(value, DateTimeKind.Utc));
}
