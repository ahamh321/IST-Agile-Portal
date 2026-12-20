using IstAgilePortal.Api.Data;
using IstAgilePortal.Api.Security;
using IstAgilePortal.Api.Workflow;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace IstAgilePortal.Api.Email;

/// <summary>
/// What the background job does each run, kept light on the database:
/// - reminders: only the due ones, straight from IX_TaskAssignees_NextReminder. A person who still
///   hasn't confirmed one working day after being given a task is reminded once; one working day
///   later the Manager who gave it is told (everyone who manages tasks, if that person can't any
///   more). Confirming, or the task leaving them, ends it;
/// - sending: a small batch of the due emails, claimed first so two copies of the API never send
///   the same one; a failure waits longer each time, then is given up;
/// - cleanup: sent and given-up emails older than KeepDays are deleted.
/// </summary>
public sealed class EmailJobs(PortalDbContext db, EmailQueue queue, IEmailSender sender, IOptions<EmailOptions> options,
    PortalTime time, ILogger<EmailJobs> logger)
{
    /// <summary>The waits after the 1st, 2nd, 3rd and 4th failure; the 5th gives up.</summary>
    private static readonly TimeSpan[] Backoff =
        [TimeSpan.FromMinutes(5), TimeSpan.FromMinutes(30), TimeSpan.FromHours(2), TimeSpan.FromHours(6)];

    private const int RemindersPerRun = 100;

    public async Task RunOnceAsync(DateTime now, CancellationToken cancellationToken)
    {
        if (!options.Value.Enabled) return;
        await QueueRemindersAsync(now, cancellationToken);
        await SendDueAsync(now, cancellationToken);
        await PruneAsync(now, cancellationToken);
    }

    /// <summary>Queues the reminders and Manager alerts due by <paramref name="now"/>; returns how many emails.</summary>
    public async Task<int> QueueRemindersAsync(DateTime now, CancellationToken cancellationToken)
    {
        if (!options.Value.Enabled) return 0;
        var due = await db.TaskAssignees.AsNoTracking()
            .Where(a => a.NextReminderAt != null && a.NextReminderAt <= now)
            .OrderBy(a => a.NextReminderAt).Take(RemindersPerRun).ToListAsync(cancellationToken);
        if (due.Count == 0) return 0;

        var taskIds = due.Select(a => a.TaskId).Distinct().ToList();
        var tasks = await db.Tasks.AsNoTracking().Where(t => taskIds.Contains(t.Id)).ToDictionaryAsync(t => t.Id, cancellationToken);
        var users = await db.Users.AsNoTracking().ToListAsync(cancellationToken);
        var queued = 0;
        foreach (var row in due)
        {
            var task = tasks.GetValueOrDefault(row.TaskId);
            var person = users.FirstOrDefault(u => u.Id == row.UserId);
            var waiting = task is { DeletedAt: null } && TaskRules.IsActive(task) && row.ConfirmedAt is null &&
                          person is { IsActive: true } && row.ReminderStage < 2;
            if (!waiting)
            {
                // Confirmed, finished, deleted or no longer theirs: nothing more to send.
                await db.TaskAssignees.Where(a => a.TaskId == row.TaskId && a.UserId == row.UserId && a.NextReminderAt == row.NextReminderAt)
                    .ExecuteUpdateAsync(s => s.SetProperty(a => a.NextReminderAt, (DateTime?)null), cancellationToken);
                continue;
            }
            var stage = (byte)(row.ReminderStage + 1);
            DateTime? next = stage == 1 ? await queue.OneWorkingDayAfterAsync(now) : null;
            await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
            // Claimed first: another copy of the API that read the same row finds it moved on.
            var claimed = await db.TaskAssignees
                .Where(a => a.TaskId == row.TaskId && a.UserId == row.UserId && a.ReminderStage == row.ReminderStage &&
                            a.NextReminderAt == row.NextReminderAt)
                .ExecuteUpdateAsync(s => s.SetProperty(a => a.ReminderStage, stage).SetProperty(a => a.NextReminderAt, next), cancellationToken);
            if (claimed == 1)
            {
                var facts = await queue.FactsAsync(task!);
                var assignedAt = time.ToLocal(row.AddedAt);
                if (stage == 1)
                {
                    queue.Add(person!, "task-reminder", EmailTemplates.Reminder(person!.Name, facts, assignedAt), task!.Id, null);
                    queued++;
                }
                else
                {
                    foreach (var manager in ManagersFor(row, person!, users))
                    {
                        queue.Add(manager, "manager-alert", EmailTemplates.ManagerAlert(manager.Name, person!.Name, facts, assignedAt), task!.Id, null);
                        queued++;
                    }
                }
                await db.SaveChangesAsync(cancellationToken);
            }
            await transaction.CommitAsync(cancellationToken);
        }
        return queued;
    }

    /// <summary>Whoever gave them the task, if they still manage tasks; otherwise everyone who does.</summary>
    private static IEnumerable<User> ManagersFor(TaskAssignee row, User person, IReadOnlyList<User> users)
    {
        var giver = users.FirstOrDefault(u => u.Id == row.AddedById);
        if (giver is { IsActive: true } && giver.Id != person.Id && Roles.CanManage(giver)) return [giver];
        return users.Where(u => u.IsActive && u.Id != person.Id && Roles.CanManage(u));
    }

    /// <summary>Sends a batch of the due emails; returns how many were sent.</summary>
    public async Task<int> SendDueAsync(DateTime now, CancellationToken cancellationToken)
    {
        if (!options.Value.Enabled) return 0;
        var batch = Math.Clamp(options.Value.BatchSize, 1, 200);
        var until = now.AddMinutes(10);
        var ids = await db.Database.SqlQuery<long>($"""
            UPDATE TOP ({batch}) dbo.EmailOutbox SET ClaimedUntil = {until}
            OUTPUT inserted.Id AS [Value]
            WHERE SentAt IS NULL AND FailedAt IS NULL AND NextAttemptAt <= {now} AND (ClaimedUntil IS NULL OR ClaimedUntil < {now})
            """).ToListAsync(cancellationToken);
        if (ids.Count == 0) return 0;

        // The claim was written in SQL: rows this context already tracks would keep their old
        // values (and saving ClaimedUntil = null would then change nothing), so read them afresh.
        db.ChangeTracker.Clear();
        var sent = 0;
        foreach (var email in await db.EmailOutbox.Where(e => ids.Contains(e.Id)).OrderBy(e => e.Id).ToListAsync(cancellationToken))
        {
            try
            {
                await sender.SendAsync(email, cancellationToken);
                email.SentAt = time.UtcNow;
                email.LastError = null;
                sent++;
            }
            catch (Exception error) when (error is not OperationCanceledException || !cancellationToken.IsCancellationRequested)
            {
                email.Attempts++;
                email.LastError = error.Message.Length > 500 ? error.Message[..500] : error.Message;
                if (email.Attempts > Backoff.Length) email.FailedAt = now;
                else email.NextAttemptAt = now + Backoff[email.Attempts - 1];
                logger.LogWarning("Email {Id} ({Kind}) not sent, attempt {Attempts}: {Error}", email.Id, email.Kind, email.Attempts, email.LastError);
            }
            email.ClaimedUntil = null;
            // Saved one by one: a stop halfway never sends the earlier ones again.
            await db.SaveChangesAsync(cancellationToken);
        }
        return sent;
    }

    /// <summary>Deletes sent and given-up emails older than KeepDays (IX_EmailOutbox_CreatedAt).</summary>
    public Task<int> PruneAsync(DateTime now, CancellationToken cancellationToken)
    {
        var cutoff = now.AddDays(-Math.Max(1, options.Value.KeepDays));
        return db.EmailOutbox.Where(e => e.CreatedAt < cutoff && (e.SentAt != null || e.FailedAt != null))
            .ExecuteDeleteAsync(cancellationToken);
    }
}

/// <summary>Runs EmailJobs every Email:IntervalSeconds while email is on.</summary>
public sealed class EmailWorker(IServiceScopeFactory scopes, IOptions<EmailOptions> options, PortalTime time, ILogger<EmailWorker> logger)
    : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var settings = options.Value;
        if (!settings.Enabled || !settings.WorkerEnabled) return;
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(Math.Max(30, settings.IntervalSeconds)));
        try
        {
            while (await timer.WaitForNextTickAsync(stoppingToken))
            {
                try
                {
                    using var scope = scopes.CreateScope();
                    await scope.ServiceProvider.GetRequiredService<EmailJobs>().RunOnceAsync(time.UtcNow, stoppingToken);
                }
                catch (Exception error) when (!stoppingToken.IsCancellationRequested)
                {
                    // The next run tries again; one bad run never stops the job.
                    logger.LogError(error, "The email job failed.");
                }
            }
        }
        catch (OperationCanceledException)
        {
            // The API is stopping.
        }
    }
}
