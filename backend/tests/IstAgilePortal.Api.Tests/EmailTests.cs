using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using IstAgilePortal.Api.Data;
using IstAgilePortal.Api.Email;
using IstAgilePortal.Api.Workflow;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;

namespace IstAgilePortal.Api.Tests;

/// <summary>
/// The emails: someone given a task is emailed and reminded once a working day later if they
/// haven't confirmed, then the Manager who gave it is told; a task done and a project completed
/// send thank-yous; the outbox sends, retries and gives up. The job runs by hand here
/// (Email:WorkerEnabled is off in the tests).
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class EmailTests(PortalApiFactory api)
{
    private const string Admin = "admin@ist.example";
    private const string Phone = "+20 100 000 0000";

    private static async Task<JsonElement> Ok(Task<HttpResponseMessage> request)
    {
        var response = await request;
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, $"{(int)response.StatusCode}: {body}");
        return body.Length == 0 ? default : JsonDocument.Parse(body).RootElement.Clone();
    }

    private static Task<object?> Sql(string sql) => PortalApiFactory.ScalarAsync(sql);

    private static async Task<int> Count(string where) =>
        Convert.ToInt32(await Sql($"SELECT COUNT(*) FROM dbo.EmailOutbox WHERE {where}"));

    private async Task<(string Id, HttpClient Browser)> NewPersonAsync(HttpClient admin, string email, string role)
    {
        var person = await Ok(admin.PostAsJsonAsync("/api/users", new { name = "Mail " + email.Split('@')[0], email, role, phone = Phone }));
        var id = person.GetProperty("id").GetString()!;
        await Sql($"UPDATE dbo.Users SET MustChangePassword = 0 WHERE Id = '{id}'; SELECT 1");
        return (id, await api.SignedInAs(email));
    }

    private static async Task<string> NewProjectAsync(HttpClient admin, string name, params string[] memberIds) =>
        (await Ok(admin.PostAsJsonAsync("/api/projects", new { name, description = "Email test.", startDate = DateTime.UtcNow.ToString("yyyy-MM-dd"), memberIds })))
        .GetProperty("id").GetString()!;

    /// <summary>A task the Admin creates already given to <paramref name="assigneeId"/>.</summary>
    private static async Task<string> NewAssignedTaskAsync(HttpClient admin, string projectId, string assigneeId, string title = "Export the monthly report") =>
        (await Ok(admin.PostAsJsonAsync("/api/tasks", new
        {
            title, description = "For the finance team.", type = "feature", priority = "medium", projectId,
            dueDate = (string?)null, dueTime = (string?)null, location = (string?)null,
            assigneeIds = new[] { assigneeId }, estimateMinutes = 60, followUpOf = (string?)null,
        }))).GetProperty("task").GetProperty("id").GetString()!;

    private T Service<T>(IServiceScope scope) where T : notnull => scope.ServiceProvider.GetRequiredService<T>();

    /// <summary>Makes this person's reminder on the task due now, as if a working day had passed.</summary>
    private static Task MakeReminderDue(string taskId, string userId) =>
        Sql($"UPDATE dbo.TaskAssignees SET NextReminderAt = DATEADD(MINUTE, -1, SYSUTCDATETIME()) WHERE TaskId = '{taskId}' AND UserId = '{userId}'; SELECT 1");

    [Fact]
    public async Task Being_given_a_task_emails_the_person_and_reminds_once_then_tells_the_Manager()
    {
        var admin = await api.SignedInAs(Admin);
        var (engineer, _) = await NewPersonAsync(admin, "mail.remind@ist.example", "engineer");
        var project = await NewProjectAsync(admin, "MailRemindWharf", engineer);
        var taskId = await NewAssignedTaskAsync(admin, project, engineer);

        // The assignment email, with a link to the task, and a reminder due a working day later.
        Assert.Equal(1, await Count($"Kind = 'task-assigned' AND ToUserId = '{engineer}' AND TaskId = '{taskId}'"));
        var subject = (string)(await Sql($"SELECT Subject FROM dbo.EmailOutbox WHERE Kind = 'task-assigned' AND TaskId = '{taskId}'"))!;
        Assert.Contains(taskId, subject);
        var body = (string)(await Sql($"SELECT BodyHtml FROM dbo.EmailOutbox WHERE Kind = 'task-assigned' AND TaskId = '{taskId}'"))!;
        Assert.Contains($"http://localhost/tasks/{taskId}", body);
        Assert.Contains("dir=\"rtl\"", body);
        var remindAt = (DateTime)(await Sql($"SELECT NextReminderAt FROM dbo.TaskAssignees WHERE TaskId = '{taskId}'"))!;
        Assert.True(remindAt > DateTime.UtcNow.AddHours(1), $"Reminder due at {remindAt:o}");

        using var scope = api.Services.CreateScope();
        var jobs = Service<EmailJobs>(scope);

        // A working day later, still not confirmed: one reminder, and the Manager's alert is next.
        await MakeReminderDue(taskId, engineer);
        await jobs.QueueRemindersAsync(DateTime.UtcNow, CancellationToken.None);
        Assert.Equal(1, await Count($"Kind = 'task-reminder' AND ToUserId = '{engineer}' AND TaskId = '{taskId}'"));
        Assert.Equal(1, Convert.ToInt32(await Sql($"SELECT ReminderStage FROM dbo.TaskAssignees WHERE TaskId = '{taskId}'")));
        Assert.NotNull(await Sql($"SELECT NextReminderAt FROM dbo.TaskAssignees WHERE TaskId = '{taskId}' AND NextReminderAt > SYSUTCDATETIME()"));

        // Another working day: the Admin who gave it is told, once, and that's the end of it.
        await MakeReminderDue(taskId, engineer);
        await jobs.QueueRemindersAsync(DateTime.UtcNow, CancellationToken.None);
        Assert.Equal(1, await Count($"Kind = 'manager-alert' AND ToUserId = 'u-admin' AND TaskId = '{taskId}'"));
        Assert.Equal(DBNull.Value, await Sql($"SELECT NextReminderAt FROM dbo.TaskAssignees WHERE TaskId = '{taskId}'"));
        await jobs.QueueRemindersAsync(DateTime.UtcNow, CancellationToken.None);
        Assert.Equal(1, await Count($"Kind = 'task-reminder' AND TaskId = '{taskId}'"));
        Assert.Equal(1, await Count($"Kind = 'manager-alert' AND TaskId = '{taskId}'"));
    }

    [Fact]
    public async Task Confirming_or_a_deleted_task_ends_the_reminders()
    {
        var admin = await api.SignedInAs(Admin);
        var (engineer, browser) = await NewPersonAsync(admin, "mail.confirm@ist.example", "engineer");
        var project = await NewProjectAsync(admin, "MailConfirmWharf", engineer);
        var confirmed = await NewAssignedTaskAsync(admin, project, engineer, "Tidy the yard map");
        var deleted = await NewAssignedTaskAsync(admin, project, engineer, "Rename the depots");

        await Ok(browser.PostAsync($"/api/tasks/{confirmed}/confirm", null));
        Assert.Equal(DBNull.Value, await Sql($"SELECT NextReminderAt FROM dbo.TaskAssignees WHERE TaskId = '{confirmed}'"));

        Assert.Equal(HttpStatusCode.NoContent, (await admin.DeleteAsync($"/api/tasks/{deleted}")).StatusCode);
        await MakeReminderDue(deleted, engineer);
        using var scope = api.Services.CreateScope();
        await Service<EmailJobs>(scope).QueueRemindersAsync(DateTime.UtcNow, CancellationToken.None);
        Assert.Equal(0, await Count($"Kind = 'task-reminder' AND TaskId IN ('{confirmed}', '{deleted}')"));
        Assert.Equal(DBNull.Value, await Sql($"SELECT NextReminderAt FROM dbo.TaskAssignees WHERE TaskId = '{deleted}'"));
    }

    [Fact]
    public async Task A_task_done_and_a_completed_project_say_thank_you()
    {
        var admin = await api.SignedInAs(Admin);
        var (engineer, browser) = await NewPersonAsync(admin, "mail.thanks@ist.example", "engineer");
        var (support, _) = await NewPersonAsync(admin, "mail.thanks.support@ist.example", "tech-support");
        var project = await NewProjectAsync(admin, "MailThanksWharf", engineer, support);
        var taskId = await NewAssignedTaskAsync(admin, project, engineer, "Print the berth plan");

        await Ok(browser.PostAsync($"/api/tasks/{taskId}/confirm", null));
        await Ok(browser.PostAsJsonAsync($"/api/tasks/{taskId}/complete", new { note = (string?)null }));
        Assert.Equal(1, await Count($"Kind = 'task-thanks' AND ToUserId = '{engineer}' AND TaskId = '{taskId}'"));

        // Everyone related: its team (Tech Support included) and whoever had a task, not the Admin who marked it.
        await Ok(admin.PostAsync($"/api/projects/{project}/complete", null));
        Assert.Equal(1, await Count($"Kind = 'project-thanks' AND ToUserId = '{engineer}' AND ProjectId = '{project}'"));
        Assert.Equal(1, await Count($"Kind = 'project-thanks' AND ToUserId = '{support}' AND ProjectId = '{project}'"));
        Assert.Equal(0, await Count($"Kind = 'project-thanks' AND ToUserId = 'u-admin' AND ProjectId = '{project}'"));
    }

    [Fact]
    public async Task The_outbox_sends_and_a_failure_waits_then_gives_up()
    {
        var admin = await api.SignedInAs(Admin);
        var (engineer, _) = await NewPersonAsync(admin, "mail.send@ist.example", "engineer");
        var project = await NewProjectAsync(admin, "MailSendWharf", engineer);
        var taskId = await NewAssignedTaskAsync(admin, project, engineer, "Send the welcome pack");
        var emailId = Convert.ToInt64(await Sql($"SELECT Id FROM dbo.EmailOutbox WHERE Kind = 'task-assigned' AND TaskId = '{taskId}'"));

        // Folder mode: sent means written as an .eml file. The test database starts its numbering
        // again each run, so files left by an earlier run go first.
        if (Directory.Exists(PortalApiFactory.EmailFolder)) Directory.Delete(PortalApiFactory.EmailFolder, recursive: true);
        await Sql($"UPDATE dbo.EmailOutbox SET NextAttemptAt = DATEADD(MINUTE, -1, SYSUTCDATETIME()) WHERE Id = {emailId}; SELECT 1");
        using (var scope = api.Services.CreateScope())
        {
            var jobs = Service<EmailJobs>(scope);
            for (var i = 0; i < 50 && await Sql($"SELECT SentAt FROM dbo.EmailOutbox WHERE Id = {emailId}") is DBNull; i++)
                await jobs.SendDueAsync(DateTime.UtcNow, CancellationToken.None);
        }
        Assert.IsType<DateTime>(await Sql($"SELECT SentAt FROM dbo.EmailOutbox WHERE Id = {emailId}"));
        var file = Assert.Single(Directory.GetFiles(PortalApiFactory.EmailFolder, $"*-{emailId}-task-assigned.eml"));
        Assert.Contains("Content-Type: text/html; charset=utf-8", await File.ReadAllTextAsync(file));

        // A sender that fails: the email waits 5 minutes, then longer, and is given up after 5 tries.
        var failing = api.WithWebHostBuilder(builder =>
            builder.ConfigureServices(services => services.AddSingleton<IEmailSender, FailingSender>()));
        await Sql($"UPDATE dbo.EmailOutbox SET SentAt = NULL, Attempts = 0, NextAttemptAt = DATEADD(MINUTE, -1, SYSUTCDATETIME()) WHERE Id = {emailId}; SELECT 1");
        using (var scope = failing.Services.CreateScope())
        {
            var jobs = Service<EmailJobs>(scope);
            for (var i = 0; i < 50 && Convert.ToInt32(await Sql($"SELECT Attempts FROM dbo.EmailOutbox WHERE Id = {emailId}")) == 0; i++)
                await jobs.SendDueAsync(DateTime.UtcNow, CancellationToken.None);
            Assert.Equal("Outlook is unreachable", await Sql($"SELECT LastError FROM dbo.EmailOutbox WHERE Id = {emailId}"));
            Assert.NotNull(await Sql($"SELECT 1 FROM dbo.EmailOutbox WHERE Id = {emailId} AND NextAttemptAt > DATEADD(MINUTE, 4, SYSUTCDATETIME()) AND SentAt IS NULL"));
            // Four more failures: given up, never tried again.
            for (var attempt = 2; attempt <= 5; attempt++)
            {
                await Sql($"UPDATE dbo.EmailOutbox SET NextAttemptAt = DATEADD(MINUTE, -1, SYSUTCDATETIME()) WHERE Id = {emailId}; SELECT 1");
                for (var i = 0; i < 50 && Convert.ToInt32(await Sql($"SELECT Attempts FROM dbo.EmailOutbox WHERE Id = {emailId}")) < attempt; i++)
                    await jobs.SendDueAsync(DateTime.UtcNow, CancellationToken.None);
            }
        }
        Assert.IsType<DateTime>(await Sql($"SELECT FailedAt FROM dbo.EmailOutbox WHERE Id = {emailId}"));
        // Let the other tests' emails be sent normally again.
        await Sql("UPDATE dbo.EmailOutbox SET Attempts = 0, FailedAt = NULL, NextAttemptAt = SYSUTCDATETIME() WHERE SentAt IS NULL; SELECT 1");
    }

    [Fact]
    public void One_working_day_skips_the_weekend_and_the_evening()
    {
        var time = new PortalTime(TimeProvider.System, Options.Create(new PortalOptions()));
        int[] days = [0, 1, 2, 3, 4];
        var start = new TimeOnly(9, 0);
        var end = new TimeOnly(17, 0);
        // Thursday 17 Dec 2026 16:00 in Cairo (14:00 UTC) + 8 working hours: 1 on Thursday, 7 on
        // Sunday, so Sunday 16:00 (14:00 UTC).
        Assert.Equal(new DateTime(2026, 12, 20, 14, 0, 0, DateTimeKind.Utc),
            time.AddWorkingMinutes(new DateTime(2026, 12, 17, 14, 0, 0, DateTimeKind.Utc), 480, days, start, end));
        // Friday 10:00 (off) + 8 working hours = Sunday 17:00 (15:00 UTC).
        Assert.Equal(new DateTime(2026, 12, 20, 15, 0, 0, DateTimeKind.Utc),
            time.AddWorkingMinutes(new DateTime(2026, 12, 18, 8, 0, 0, DateTimeKind.Utc), 480, days, start, end));
    }

    private sealed class FailingSender : IEmailSender
    {
        public Task SendAsync(OutboxEmail email, CancellationToken cancellationToken) =>
            throw new InvalidOperationException("Outlook is unreachable");
    }
}
