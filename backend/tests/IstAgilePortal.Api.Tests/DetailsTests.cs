using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace IstAgilePortal.Api.Tests;

/// <summary>
/// Client contact details, project details (dates, phases, lookups, subprojects, joining days),
/// a task's start date and phase, and people's phone and joining day.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class DetailsTests(PortalApiFactory api)
{
    private const string Admin = "admin@ist.example";
    private const string Manager = "islam.tarek@ist.example";
    private const string Engineer = "karim.ehab@ist.example";
    private const string Phone = "+20 100 000 0000";

    private static async Task<JsonElement> Ok(Task<HttpResponseMessage> request)
    {
        var response = await request;
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, $"{(int)response.StatusCode}: {body}");
        return body.Length == 0 ? default : JsonDocument.Parse(body).RootElement.Clone();
    }

    private static async Task<string> Refused(Task<HttpResponseMessage> request, HttpStatusCode status = HttpStatusCode.BadRequest) =>
        await (await request).ErrorCode(status);

    /// <summary>The office's today (Egypt Standard Time).</summary>
    private static DateOnly Today =>
        DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, TimeZoneInfo.FindSystemTimeZoneById("Egypt Standard Time")));

    private static string Day(DateOnly day) => day.ToString("yyyy-MM-dd");

    private static object Client(string name, string? joinedOn = null, string contactPhone = Phone) => new
    {
        name, email = "office@client.example", phone = Phone, address = "12 Nile St, Cairo", contactName = "Mona Said",
        contactPhone, contactEmail = "mona@client.example", joinedOn, active = true,
    };

    private async Task<string[]> PhasesAsync(HttpClient browser) =>
        (await browser.GetFromJsonAsync<JsonElement>("/api/data")).GetProperty("phases").EnumerateArray()
        .Select(p => p.GetString()!).ToArray();

    /// <summary>A new person who has already chosen their password.</summary>
    private async Task<(string Id, HttpClient Browser)> NewPersonAsync(HttpClient admin, string email, string role)
    {
        var person = await Ok(admin.PostAsJsonAsync("/api/users", new { name = "Person " + email.Split('@')[0], email, role, phone = Phone }));
        var id = person.GetProperty("id").GetString()!;
        await PortalApiFactory.ScalarAsync($"UPDATE dbo.Users SET MustChangePassword = 0 WHERE Id = '{id}'");
        return (id, await api.SignedInAs(email));
    }

    [Fact]
    public async Task A_main_client_needs_its_contact_details()
    {
        var manager = await api.SignedInAs(Manager);

        Assert.Equal("client-email-invalid", await Refused(manager.PostAsJsonAsync("/api/clients", new { name = "Bare Client" })));
        Assert.Equal("contact-phone-invalid", await Refused(manager.PostAsJsonAsync("/api/clients", Client("Phoneless", contactPhone: "call me"))));
        Assert.Equal("joined-on-invalid", await Refused(manager.PostAsJsonAsync("/api/clients", Client("Future Co", Day(Today.AddDays(1))))));

        var client = await Ok(manager.PostAsJsonAsync("/api/clients", Client("Delta Lines", Day(Today))));
        Assert.Equal("Mona Said", client.GetProperty("contactName").GetString());
        Assert.Equal(Day(Today), client.GetProperty("joinedOn").GetString());
        var id = client.GetProperty("id").GetString();

        // Editing needs them all too.
        Assert.Equal("client-address-required", await Refused(manager.PutAsJsonAsync($"/api/clients/{id}", new
        {
            name = "Delta Lines", email = "office@client.example", phone = Phone, address = "", contactName = "Mona Said",
            contactPhone = Phone, contactEmail = "mona@client.example", joinedOn = (string?)null, active = true,
        })));
    }

    [Fact]
    public async Task Project_lookups_are_unique_per_kind_and_kept_while_used()
    {
        var manager = await api.SignedInAs(Manager);
        var gold = await Ok(manager.PostAsJsonAsync("/api/project-lookups", new { kind = "support-level", name = "Gold" }));
        var goldId = gold.GetProperty("id").GetString();
        Assert.Equal("support-level", gold.GetProperty("kind").GetString());
        Assert.Equal("lookup-exists", await Refused(manager.PostAsJsonAsync("/api/project-lookups", new { kind = "support-level", name = "gold" })));
        // The same name in another list is fine.
        await Ok(manager.PostAsJsonAsync("/api/project-lookups", new { kind = "management-level", name = "Gold" }));

        // A support level isn't a management level.
        Assert.Equal("lookup-invalid", await Refused(manager.PutAsJsonAsync("/api/projects/p-tokyo-marine",
            new { name = "TokyoMarine", managementLevelId = goldId, active = true })));
        var project = await Ok(manager.PutAsJsonAsync("/api/projects/p-tokyo-marine", new { name = "TokyoMarine", supportLevelId = goldId, active = true }));
        Assert.Equal(goldId, project.GetProperty("supportLevelId").GetString());

        Assert.Equal("lookup-in-use", await Refused(manager.DeleteAsync($"/api/project-lookups/{goldId}")));
        var archived = await Ok(manager.PutAsJsonAsync($"/api/project-lookups/{goldId}", new { name = "Gold", active = false }));
        Assert.False(archived.GetProperty("active").GetBoolean());
        // Kept where it's used, but not chosen anew.
        await Ok(manager.PutAsJsonAsync("/api/projects/p-tokyo-marine", new { name = "TokyoMarine", supportLevelId = goldId, active = true }));
        Assert.Equal("lookup-invalid", await Refused(manager.PutAsJsonAsync("/api/projects/p-forwarding-nautic",
            new { name = "ForwardingNautic", supportLevelId = goldId, active = true })));

        var data = await manager.GetFromJsonAsync<JsonElement>("/api/data");
        Assert.Contains(data.GetProperty("projectLookups").EnumerateArray(), l => l.GetProperty("id").GetString() == goldId);
    }

    [Fact]
    public async Task A_project_needs_a_description_and_dates_in_order_and_one_level_of_subprojects()
    {
        var manager = await api.SignedInAs(Manager);
        var start = Day(Today);
        Assert.Equal("description-required", await Refused(manager.PostAsJsonAsync("/api/projects", new { name = "No Words", startDate = start })));
        Assert.Equal("start-date-required", await Refused(manager.PostAsJsonAsync("/api/projects", new { name = "No Start", description = "x" })));
        Assert.Equal("project-dates-invalid", await Refused(manager.PostAsJsonAsync("/api/projects",
            new { name = "Backwards", description = "x", startDate = start, endDate = Day(Today.AddDays(-1)) })));
        Assert.Equal("joined-on-invalid", await Refused(manager.PostAsJsonAsync("/api/projects",
            new { name = "Time Travel", description = "x", startDate = start, memberIds = new[] { "u-karim" },
                memberJoinedOn = new Dictionary<string, string> { ["u-karim"] = "2999-01-01" } })));

        var phases = await PhasesAsync(manager);
        Assert.Equal("phase-invalid", await Refused(manager.PostAsJsonAsync("/api/projects",
            new { name = "Odd Phase", description = "x", startDate = start, phases = new[] { "Not a phase" } })));

        var parent = await Ok(manager.PostAsJsonAsync("/api/projects", new
        {
            name = "ParentProgramme", description = "The whole rollout.", startDate = start, endDate = Day(Today.AddDays(90)),
            phases = new[] { phases[0], phases[1] }, phase = phases[1], memberIds = new[] { "u-karim" },
        }));
        var parentId = parent.GetProperty("id").GetString();
        Assert.Equal([phases[0], phases[1]], parent.GetProperty("phases").EnumerateArray().Select(p => p.GetString()));
        // Someone added without a date joined today.
        Assert.Equal(Day(Today), parent.GetProperty("memberJoinedOn").GetProperty("u-karim").GetString());
        // The current phase has to be one of the project's phases.
        Assert.Equal("phase-invalid", await Refused(manager.PutAsJsonAsync($"/api/projects/{parentId}",
            new { name = "ParentProgramme", phases = new[] { phases[0] }, active = true })));

        var child = await Ok(manager.PostAsJsonAsync("/api/projects",
            new { name = "ChildWave1", description = "First wave.", startDate = start, parentId }));
        var childId = child.GetProperty("id").GetString();
        Assert.Equal(parentId, child.GetProperty("parentId").GetString());

        // One level only, never its own parent, and a parent can't become a subproject.
        Assert.Equal("parent-invalid", await Refused(manager.PostAsJsonAsync("/api/projects",
            new { name = "GrandChild", description = "x", startDate = start, parentId = childId })));
        Assert.Equal("parent-invalid", await Refused(manager.PutAsJsonAsync($"/api/projects/{childId}",
            new { name = "ChildWave1", parentId = childId, active = true })));
        Assert.Equal("parent-invalid", await Refused(manager.PutAsJsonAsync($"/api/projects/{parentId}",
            new { name = "ParentProgramme", parentId = "p-tokyo-marine", active = true })));
        Assert.Equal("project-has-subprojects", await Refused(manager.DeleteAsync($"/api/projects/{parentId}")));

        // The joining day can be set for members only.
        var dated = await Ok(manager.PutAsJsonAsync($"/api/projects/{parentId}", new
        {
            name = "ParentProgramme", active = true,
            memberJoinedOn = new Dictionary<string, string> { ["u-karim"] = Day(Today.AddDays(-30)), ["u-marawan"] = Day(Today) },
        }));
        var joined = dated.GetProperty("memberJoinedOn");
        Assert.Equal(Day(Today.AddDays(-30)), joined.GetProperty("u-karim").GetString());
        Assert.False(joined.TryGetProperty("u-marawan", out _));
    }

    [Fact]
    public async Task A_tasks_start_date_is_not_after_its_due_date_and_its_phase_is_the_projects()
    {
        var manager = await api.SignedInAs(Manager);
        var phases = await PhasesAsync(manager);
        var project = await Ok(manager.PostAsJsonAsync("/api/projects", new
        {
            name = "PhasedProject", description = "With phases.", startDate = Day(Today), phases = new[] { phases[0] },
            memberIds = new[] { "u-karim" },
        }));
        var projectId = project.GetProperty("id").GetString();
        object Task(string? startDate, string? phase) => new
        {
            title = "Dated work", description = "Has a start.", type = "feature", priority = "low", projectId,
            dueDate = Day(Today.AddDays(10)), dueTime = (string?)null, location = (string?)null, assigneeIds = new[] { "u-karim" },
            estimateMinutes = 60, followUpOf = (string?)null, startDate, phase,
        };

        Assert.Equal("task-dates-invalid", await Refused(manager.PostAsJsonAsync("/api/tasks", Task(Day(Today.AddDays(20)), null))));
        Assert.Equal("phase-invalid", await Refused(manager.PostAsJsonAsync("/api/tasks", Task(null, "Not a phase"))));

        var created = await Ok(manager.PostAsJsonAsync("/api/tasks", Task(Day(Today.AddDays(-2)), phases[0])));
        var task = created.GetProperty("task");
        Assert.Equal(Day(Today.AddDays(-2)), task.GetProperty("startDate").GetString());
        Assert.Equal(phases[0], task.GetProperty("phase").GetString());

        // Left out on an edit, both are kept; moving to a project without the phase clears it.
        var id = task.GetProperty("id").GetString();
        var other = await Ok(manager.PostAsJsonAsync("/api/projects", new
        {
            name = "UnphasedProject", description = "No phases.", startDate = Day(Today), memberIds = new[] { "u-karim" },
        }));
        var moved = await Ok(manager.PutAsJsonAsync($"/api/tasks/{id}", new
        {
            title = "Dated work", description = "Has a start.", type = "feature", priority = "low",
            projectId = other.GetProperty("id").GetString(),
            dueDate = Day(Today.AddDays(10)), dueTime = (string?)null, location = (string?)null,
        }));
        Assert.Equal(Day(Today.AddDays(-2)), moved.GetProperty("task").GetProperty("startDate").GetString());
        Assert.Equal(JsonValueKind.Null, moved.GetProperty("task").GetProperty("phase").ValueKind);
    }

    [Fact]
    public async Task People_need_a_phone_and_an_existing_role()
    {
        var admin = await api.SignedInAs(Admin);
        Assert.Equal("phone-required", await Refused(admin.PostAsJsonAsync("/api/users",
            new { name = "No Phone", email = "no.phone@ist.example", role = "engineer" })));
        Assert.Equal("phone-invalid", await Refused(admin.PostAsJsonAsync("/api/users",
            new { name = "Bad Phone", email = "bad.phone@ist.example", role = "engineer", phone = "call me" })));
        Assert.Equal("joined-on-invalid", await Refused(admin.PostAsJsonAsync("/api/users",
            new { name = "Future Hire", email = "future.hire@ist.example", role = "engineer", phone = Phone, joinedOn = "2999-01-01" })));
        Assert.Equal("role-invalid", await Refused(admin.PostAsJsonAsync("/api/users",
            new { name = "No Role", email = "no.role@ist.example", role = "astronaut", phone = Phone })));
        var manager = await api.SignedInAs(Manager);
        Assert.Equal("role-not-allowed", await Refused(manager.PostAsJsonAsync("/api/users",
            new { name = "Second Admin", email = "second.admin@ist.example", role = "admin", phone = Phone })));

        var person = await Ok(admin.PostAsJsonAsync("/api/users", new
        {
            name = "Quality Person", email = "quality.person@ist.example", role = "engineer", phone = Phone,
            joinedOn = Day(Today.AddYears(-1)),
        }));
        Assert.Equal(Day(Today.AddYears(-1)), person.GetProperty("joinedOn").GetString());
        // Their permissions come with them (an engineer does tasks).
        Assert.Contains("tasks.work", person.GetProperty("permissions").EnumerateArray().Select(p => p.GetString()));

        // Left out, the phone stays; sent empty, it's refused.
        var id = person.GetProperty("id").GetString();
        var kept = await Ok(admin.PutAsJsonAsync($"/api/users/{id}", new { name = "Quality Person", email = "quality.person@ist.example", role = "engineer", active = true }));
        Assert.Equal(Phone, kept.GetProperty("phone").GetString());
        Assert.Equal("phone-required", await Refused(admin.PutAsJsonAsync($"/api/users/{id}",
            new { name = "Quality Person", email = "quality.person@ist.example", role = "engineer", active = true, phone = "" })));
    }

    [Fact]
    public async Task A_second_email_is_a_valid_email_other_than_the_sign_in_one()
    {
        var admin = await api.SignedInAs(Admin);
        var (_, person) = await NewPersonAsync(admin, "second.mail@ist.example", "engineer");
        object Profile(string? secondaryEmail) => new { name = "Second Mail", phone = "", jobTitle = "", bio = "", secondaryEmail };

        Assert.Equal("secondary-email-invalid", await Refused(person.PutAsJsonAsync("/api/account/profile", Profile("nope"))));
        Assert.Equal("secondary-email-invalid", await Refused(person.PutAsJsonAsync("/api/account/profile", Profile("Second.Mail@ist.example"))));
        var saved = await Ok(person.PutAsJsonAsync("/api/account/profile", Profile("me@home.example")));
        Assert.Equal("me@home.example", saved.GetProperty("secondaryEmail").GetString());
        // Left out, it stays.
        var kept = await Ok(person.PutAsJsonAsync("/api/account/profile", new { name = "Second Mail", phone = "", jobTitle = "", bio = "" }));
        Assert.Equal("me@home.example", kept.GetProperty("secondaryEmail").GetString());
    }
}
