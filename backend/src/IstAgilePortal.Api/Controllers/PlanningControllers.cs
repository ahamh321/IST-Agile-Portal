using IstAgilePortal.Api.Contracts;
using IstAgilePortal.Api.Data;
using IstAgilePortal.Api.Infrastructure;
using IstAgilePortal.Api.Security;
using IstAgilePortal.Api.Workflow;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using static IstAgilePortal.Api.Infrastructure.Validation;

namespace IstAgilePortal.Api.Controllers;

// Sprints, SOPs, meetings, requirements, project delays and daily updates: ports of the
// frontend's mock-sprints.ts, mock-sops.ts, mock-meetings.ts, mock-requirements.ts,
// mock-delays.ts and mock-daily-updates.ts, with the same rules and error codes.

public sealed record SprintRequest(string? Name, string? Goal, string? StartDate, string? EndDate, string? Status);

public sealed record SopStepRequest(string? Id, string? Title, string? Description, string? Note, bool Completed);
public sealed record SopRequest(string? Title, string? Description, string? ProjectId, List<SopStepRequest>? Steps, string? Status, string? RevisionSummary);

public sealed record MeetingRequest(
    string? Title, string? Description, string? Date, string? Time, string? ProjectId, List<string>? AssigneeIds,
    string? Location, string? Status);

public sealed record RequirementRequest(string? ProjectId, string? Code, string? Title, string? Description, string? Module, string? Priority, string? Status);
public sealed record RequirementImportItem(string? Code, string? Title, string? Description, string? Module, string? Priority, string? Status);
public sealed record RequirementImportRequest(string? ProjectId, List<RequirementImportItem>? Items);

public sealed record DelayRequest(
    string? ProjectId, string? Source, string? Reason, string? StartDate, string? ExpectedResolutionDate,
    string? ActualResolutionDate, string? Notes);

public sealed record DailyUpdateRequest(string? Date, string? UserId, string? ProjectId, string? Done, string? Next, string? Blockers);

[ApiController]
[Route("api/sprints")]
[Authorize]
public sealed class SprintsController(PortalDbContext db, CurrentUser current, PortalTime time) : ControllerBase
{
    private static readonly string[] SprintStatuses = ["planned", "active", "completed"];

    [HttpPost]
    public async Task<SprintDto> Create(SprintRequest input)
    {
        await current.RequireAsync("sprints.manage", "admin-only");
        var now = time.UtcNow;
        var sprint = new Sprint { Id = Ids.New("sp"), Name = "", Status = "planned", CreatedAt = now, UpdatedAt = now };
        await ApplyAsync(sprint, input, null);
        db.Sprints.Add(sprint);
        await db.SaveChangesAsync();
        return sprint.ToDto();
    }

    [HttpPut("{sprintId}")]
    public async Task<SprintDto> Update(string sprintId, SprintRequest input)
    {
        await current.RequireAsync("sprints.manage", "admin-only");
        var sprint = await db.Sprints.FirstOrDefaultAsync(s => s.Id == sprintId) ?? throw new ApiException("sprint-not-found");
        await ApplyAsync(sprint, input, sprint.Id);
        sprint.UpdatedAt = time.UtcNow;
        // A completed sprint sends its unfinished tasks back to the backlog.
        if (sprint.Status == "completed")
            await db.Tasks.Where(t => t.SprintId == sprint.Id && t.Status != Statuses.Done && t.Status != Statuses.Rejected)
                .ExecuteUpdateAsync(set => set.SetProperty(t => t.SprintId, (string?)null));
        await db.SaveChangesAsync();
        return sprint.ToDto();
    }

    [HttpDelete("{sprintId}")]
    public async Task<NoContentResult> Delete(string sprintId)
    {
        await current.RequireAsync("sprints.manage", "admin-only");
        var sprint = await db.Sprints.FirstOrDefaultAsync(s => s.Id == sprintId) ?? throw new ApiException("sprint-not-found");
        await using var transaction = await db.Database.BeginTransactionAsync();
        await db.Tasks.Where(t => t.SprintId == sprintId).ExecuteUpdateAsync(set => set.SetProperty(t => t.SprintId, (string?)null));
        db.Sprints.Remove(sprint);
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        return NoContent();
    }

    private async Task ApplyAsync(Sprint sprint, SprintRequest input, string? ownId)
    {
        var name = RequireText(input.Name, "name-required", Limits.SprintName);
        var others = await db.Sprints.AsNoTracking().Where(s => s.Id != ownId).ToListAsync();
        if (others.Any(s => string.Equals(s.Name, name, StringComparison.OrdinalIgnoreCase)))
            throw ApiException.With("sprint-exists", "name", name);
        var start = ValidDate(input.StartDate);
        var end = ValidDate(input.EndDate);
        if (start is null || end is null || end < start) throw new ApiException("sprint-dates");
        if (input.Status is null || !SprintStatuses.Contains(input.Status)) throw new ApiException("sprint-dates");
        if (input.Status == "active" && others.Any(s => s.Status == "active")) throw new ApiException("sprint-active");
        sprint.Name = name;
        sprint.Goal = OptionalText(input.Goal, Limits.SprintGoal) ?? "";
        sprint.StartDate = start.Value;
        sprint.EndDate = end.Value;
        sprint.Status = input.Status;
    }
}

[ApiController]
[Route("api/sops")]
[Authorize]
public sealed class SopsController(PortalDbContext db, CurrentUser current, TaskWorkspace work, DataScope scope) : ControllerBase
{
    private const int SummaryMax = 1000;

    private DateTime Now => work.Time.UtcNow;

    [HttpPost]
    public async Task<SopDto> Create(SopRequest input)
    {
        var actor = current.Actor;
        if (!await current.CanAsync("sops.write")) throw new ApiException("sop-not-allowed");
        var title = RequireText(input.Title, "title-required", Limits.Title);
        var projectId = string.IsNullOrEmpty(input.ProjectId) ? null : await scope.RequireProjectIdAsync(input.ProjectId);
        var requested = input.Status ?? "draft";
        var approver = await current.CanAsync("sops.approve");
        if (requested == "approved" && !approver) throw new ApiException("sop-not-allowed");
        var status = requested == "rejected" ? "draft" : requested;
        if (status is not ("draft" or "pending-approval" or "approved")) throw new ApiException("sop-not-allowed");
        var now = Now;
        var sop = new Sop
        {
            Id = Ids.New("sop"), Title = title, Description = LimitText((input.Description ?? "").Trim(), Limits.Description), ProjectId = projectId,
            Version = 1, Status = status, CreatedById = actor.Id, UpdatedById = actor.Id,
            ApprovedById = status == "approved" ? actor.Id : null, ApprovedAt = status == "approved" ? now : null,
            CreatedAt = now, UpdatedAt = now,
        };
        sop.Steps = ValidSteps(sop, input.Steps);
        sop.Revisions.Add(Revision(sop, actor, now, Summary(input.RevisionSummary, "Initial version"), status));
        db.Sops.Add(sop);
        if (status == "pending-approval") await TellAsync("submitted", sop, actor);
        await db.SaveChangesAsync();
        return sop.ToDto();
    }

    [HttpPut("{sopId}")]
    public async Task<SopDto> Update(string sopId, SopRequest input)
    {
        var actor = current.Actor;
        var sop = await RequireSopAsync(sopId);
        var previous = sop.Status;
        var approver = await current.CanAsync("sops.approve");
        var writer = await current.CanAsync("sops.write");
        if (!approver && !(writer && sop.CreatedById == actor.Id && sop.Status is "draft" or "rejected"))
            throw new ApiException("sop-not-allowed");
        var title = RequireText(input.Title, "title-required", Limits.Title);
        var projectId = string.IsNullOrEmpty(input.ProjectId) ? null : await scope.RequireProjectIdAsync(input.ProjectId);
        var next = input.Status ?? sop.Status;
        // Approving or rejecting is for approvers only; keeping the status it already has isn't.
        if (next is "approved" or "rejected" && next != previous && !approver) throw new ApiException("sop-not-allowed");
        if (next is not ("draft" or "pending-approval" or "approved" or "rejected")) throw new ApiException("sop-not-allowed");

        await using var transaction = await db.Database.BeginTransactionAsync();
        // Step numbers are unique per SOP: move the old ones out of the way before renumbering.
        foreach (var step in sop.Steps) step.StepOrder += 100_000;
        await db.SaveChangesAsync();
        var steps = ValidSteps(sop, input.Steps);
        sop.Steps.RemoveAll(step => steps.All(s => s.Id != step.Id));
        foreach (var step in steps.Where(s => sop.Steps.All(existing => existing.Id != s.Id))) sop.Steps.Add(step);

        sop.Title = title;
        sop.Description = LimitText((input.Description ?? "").Trim(), Limits.Description);
        sop.ProjectId = projectId;
        sop.Version += 1;
        sop.Status = next;
        var now = Now;
        if (next == "approved")
        {
            sop.ApprovedById = actor.Id;
            sop.ApprovedAt = now;
            sop.RejectionReason = null;
        }
        else if (next is "draft" or "pending-approval")
        {
            sop.RejectionReason = null;
            sop.ApprovedById = null;
            sop.ApprovedAt = null;
        }
        AddRevision(sop, actor, now, Summary(input.RevisionSummary, $"Updated to v{sop.Version}"), sop.Status);
        if (sop.Status != previous && sop.Status == "pending-approval") await TellAsync("submitted", sop, actor);
        else if (sop.Status != previous && sop.Status == "approved") await TellAsync("approved", sop, actor);
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        return sop.ToDto();
    }

    [HttpPost("{sopId}/submit")]
    public async Task<SopDto> Submit(string sopId)
    {
        var actor = current.Actor;
        var sop = await RequireSopAsync(sopId);
        var own = sop.CreatedById == actor.Id && await current.CanAsync("sops.write");
        if (!await current.CanAsync("sops.approve") && !own) throw new ApiException("sop-not-allowed");
        if (sop.Status is not ("draft" or "rejected")) throw new ApiException("sop-not-allowed");
        if (sop.Steps.Count == 0) throw new ApiException("sop-steps-required");
        sop.Status = "pending-approval";
        sop.RejectionReason = null;
        sop.ApprovedById = null;
        sop.ApprovedAt = null;
        AddRevision(sop, actor, Now, "Submitted for approval", "pending-approval");
        await TellAsync("submitted", sop, actor);
        await db.SaveChangesAsync();
        return sop.ToDto();
    }

    [HttpPost("{sopId}/approve")]
    public async Task<SopDto> Approve(string sopId)
    {
        var actor = await current.RequireAsync("sops.approve", "sop-not-allowed");
        var sop = await RequireSopAsync(sopId);
        if (sop.Status != "pending-approval") throw new ApiException("sop-not-allowed");
        var now = Now;
        sop.Status = "approved";
        sop.ApprovedById = actor.Id;
        sop.ApprovedAt = now;
        sop.RejectionReason = null;
        AddRevision(sop, actor, now, "Approved SOP", "approved");
        await TellAsync("approved", sop, actor);
        await db.SaveChangesAsync();
        return sop.ToDto();
    }

    [HttpPost("{sopId}/reject")]
    public async Task<SopDto> Reject(string sopId, ReasonRequest input)
    {
        var actor = await current.RequireAsync("sops.approve", "sop-not-allowed");
        var sop = await RequireSopAsync(sopId);
        if (sop.Status != "pending-approval") throw new ApiException("sop-not-allowed");
        var text = RequireText(input.Reason, "reason-required", Limits.Note);
        sop.Status = "rejected";
        sop.RejectionReason = text;
        sop.ApprovedById = null;
        sop.ApprovedAt = null;
        AddRevision(sop, actor, Now, Summary($"Rejected: {text}", ""), "rejected");
        await TellAsync("rejected", sop, actor);
        await db.SaveChangesAsync();
        return sop.ToDto();
    }

    [HttpDelete("{sopId}")]
    public async Task<NoContentResult> Delete(string sopId)
    {
        var actor = current.Actor;
        var sop = await RequireSopAsync(sopId);
        var allowed = await current.CanAsync("sops.approve") ||
                      (await current.CanAsync("sops.write") && sop.CreatedById == actor.Id && sop.Status == "draft");
        if (!allowed) throw new ApiException("sop-not-allowed");
        db.Sops.Remove(sop);
        await db.SaveChangesAsync();
        return NoContent();
    }

    private async Task<Sop> RequireSopAsync(string sopId)
    {
        await scope.RequireAsync(s => s.Sops, sopId, "sop-not-found");
        return await db.Sops.Include(s => s.Steps).Include(s => s.Revisions).AsSplitQuery().FirstOrDefaultAsync(s => s.Id == sopId)
               ?? throw new ApiException("sop-not-found");
    }

    private static string Summary(string? value, string fallback)
    {
        var text = value?.Trim() is { Length: > 0 } given ? given : fallback;
        return text.Length > SummaryMax ? text[..SummaryMax] : text;
    }

    private static SopRevision Revision(Sop sop, User actor, DateTime at, string summary, string status) => new()
    {
        SopId = sop.Id, Version = sop.Version, UpdatedAt = at, UpdatedById = actor.Id, Summary = summary, Status = status,
    };

    private static void AddRevision(Sop sop, User actor, DateTime at, string summary, string status)
    {
        sop.UpdatedById = actor.Id;
        sop.UpdatedAt = at;
        sop.Revisions.Add(Revision(sop, actor, at, summary, status));
    }

    /// <summary>The steps with a title, numbered from 1. A step keeps its id only if it is this SOP's.</summary>
    private static List<SopStep> ValidSteps(Sop sop, List<SopStepRequest>? input)
    {
        var steps = new List<SopStep>();
        foreach (var item in input ?? [])
        {
            var title = (item.Title ?? "").Trim();
            if (title.Length == 0) continue;
            var existing = sop.Steps.FirstOrDefault(s => s.Id == item.Id?.Trim() && steps.All(taken => taken.Id != s.Id));
            var step = existing ?? new SopStep { Id = Ids.New("step"), SopId = sop.Id, Title = title };
            step.StepOrder = steps.Count + 1;
            step.Title = LimitText(title, Limits.Title);
            step.Description = LimitText((item.Description ?? "").Trim(), Limits.Description);
            step.Note = LimitText((item.Note ?? "").Trim(), Limits.Note);
            step.IsCompleted = item.Completed;
            steps.Add(step);
        }
        if (steps.Count == 0) throw new ApiException("sop-steps-required");
        return steps;
    }

    private async Task TellAsync(string sopEvent, Sop sop, User actor) =>
        await work.NotifyAsync(NotificationRules.Sop(sopEvent, sop, await work.UsersAsync(), actor.Id), "sop", sop.Id, sop.Title, actor.Id);
}

[ApiController]
[Route("api/meetings")]
[Authorize]
public sealed class MeetingsController(PortalDbContext db, CurrentUser current, TaskWorkspace work, DataScope scope) : ControllerBase
{
    private static readonly string[] MeetingStatuses = ["scheduled", "in-progress", "completed", "cancelled"];

    [HttpPost]
    public async Task<MeetingDto> Create(MeetingRequest input)
    {
        var actor = await current.RequireAsync("meetings.schedule", "meeting-not-allowed");
        var now = work.Time.UtcNow;
        var meeting = new Meeting { Id = Ids.New("mtg"), Title = "", Status = "scheduled", CreatedById = actor.Id, CreatedAt = now, UpdatedAt = now };
        await ApplyAsync(meeting, input);
        meeting.Status = ValidStatus(input.Status) ?? "scheduled";
        db.Meetings.Add(meeting);
        await NotifyGuestsAsync(meeting, [], actor.Id);
        await db.SaveChangesAsync();
        return meeting.ToDto();
    }

    [HttpPut("{meetingId}")]
    public async Task<MeetingDto> Update(string meetingId, MeetingRequest input)
    {
        var actor = current.Actor;
        var meeting = await RequireMeetingAsync(meetingId);
        if (!current.IsManager && meeting.CreatedById != actor.Id && meeting.Attendees.All(a => a.UserId != actor.Id))
            throw new ApiException("meeting-not-allowed");
        var before = meeting.Attendees.Select(a => a.UserId).ToList();
        await ApplyAsync(meeting, input);
        meeting.Status = ValidStatus(input.Status) ?? meeting.Status;
        meeting.UpdatedAt = work.Time.UtcNow;
        await NotifyGuestsAsync(meeting, before, actor.Id);
        await db.SaveChangesAsync();
        return meeting.ToDto();
    }

    [HttpDelete("{meetingId}")]
    public async Task<NoContentResult> Delete(string meetingId)
    {
        var actor = current.Actor;
        var meeting = await RequireMeetingAsync(meetingId);
        if (!current.IsManager && meeting.CreatedById != actor.Id) throw new ApiException("meeting-not-allowed");
        var guests = meeting.Attendees.Select(a => a.UserId).ToList();
        db.Meetings.Remove(meeting);
        if (meeting.Status is not ("cancelled" or "completed"))
            await work.NotifyAsync(NotificationRules.Meeting(true, guests, guests, actor.Id), "meeting", meeting.Id, meeting.Title, actor.Id);
        await db.SaveChangesAsync();
        return NoContent();
    }

    private static string? ValidStatus(string? status) =>
        status is null ? null : MeetingStatuses.Contains(status) ? status : throw new ApiException("meeting-not-allowed");

    private async Task<Meeting> RequireMeetingAsync(string meetingId)
    {
        await scope.RequireAsync(s => s.Meetings, meetingId, "meeting-not-found");
        return await db.Meetings.Include(m => m.Attendees).FirstOrDefaultAsync(m => m.Id == meetingId)
               ?? throw new ApiException("meeting-not-found");
    }

    private async Task ApplyAsync(Meeting meeting, MeetingRequest input)
    {
        meeting.Title = RequireText(input.Title, "title-required", Limits.Title);
        meeting.MeetingDate = ValidDate(input.Date) ?? throw new ApiException("date-required");
        meeting.MeetingTime = ValidTime(input.Time) ?? new TimeOnly(9, 0);
        meeting.ProjectId = string.IsNullOrEmpty(input.ProjectId) ? null : await scope.RequireProjectIdAsync(input.ProjectId);
        var ids = (input.AssigneeIds ?? []).Distinct().ToList();
        var users = await work.UsersAsync();
        foreach (var id in ids)
        {
            var user = users.FirstOrDefault(u => u.Id == id);
            var kept = meeting.Attendees.Any(a => a.UserId == id);
            if (user is null || (!user.IsActive && !kept)) throw new ApiException("user-not-found");
            if (!kept) await scope.RequireAsync(s => s.Users, id, "user-not-found");
        }
        meeting.Attendees.RemoveAll(a => !ids.Contains(a.UserId));
        foreach (var id in ids.Where(id => meeting.Attendees.All(a => a.UserId != id)))
            meeting.Attendees.Add(new MeetingAttendee { MeetingId = meeting.Id, UserId = id });
        meeting.Description = OptionalText(input.Description, Limits.Description) ?? "";
        meeting.Location = OptionalText(input.Location, Limits.Location);
    }

    private async Task NotifyGuestsAsync(Meeting meeting, IReadOnlyCollection<string> before, string actorId)
    {
        if (meeting.Status == "completed") return;
        var drafts = NotificationRules.Meeting(meeting.Status == "cancelled", meeting.Attendees.Select(a => a.UserId), before, actorId);
        await work.NotifyAsync(drafts, "meeting", meeting.Id, meeting.Title, actorId);
    }
}

[ApiController]
[Route("api/requirements")]
[Authorize]
public sealed class RequirementsController(PortalDbContext db, CurrentUser current, PortalTime time, DataScope scope) : ControllerBase
{
    private static readonly string[] RequirementStatuses = ["draft", "approved", "in-progress", "completed"];

    private static string Code(int sequence) => $"REQ-{sequence:000}";

    [HttpPost]
    public async Task<RequirementDto> Create(RequirementRequest input)
    {
        var actor = await current.RequireAsync("requirements.manage", "not-allowed");
        var projectId = await scope.RequireProjectIdAsync(input.ProjectId);
        var title = RequireText(input.Title, "title-required", Limits.Title);
        var inProject = await db.Requirements.AsNoTracking().Where(r => r.ProjectId == projectId).ToListAsync();
        var code = input.Code?.Trim() is { Length: > 0 } given ? LimitText(given, 40) : NextCode(inProject);
        AssertNoDuplicate(inProject, title, code, null);
        var now = time.UtcNow;
        var requirement = new Requirement
        {
            Id = Ids.New("req"), ProjectId = projectId, Code = code, Title = title,
            Description = LimitText((input.Description ?? "").Trim(), Limits.Description),
            Module = LimitText((input.Module ?? "").Trim(), Limits.Title), PriorityId = await PriorityIdAsync(input.Priority),
            Status = ValidStatus(input.Status), Source = "manual", CreatedById = actor.Id, CreatedAt = now, UpdatedAt = now,
        };
        db.Requirements.Add(requirement);
        await db.SaveChangesAsync();
        return requirement.ToDto();
    }

    [HttpPost("import")]
    public async Task<IReadOnlyList<RequirementDto>> Import(RequirementImportRequest input)
    {
        var actor = await current.RequireAsync("requirements.manage", "not-allowed");
        var projectId = await scope.RequireProjectIdAsync(input.ProjectId);
        var existing = await db.Requirements.AsNoTracking().Where(r => r.ProjectId == projectId).ToListAsync();
        var titles = existing.Select(r => r.Title.Trim().ToLowerInvariant()).ToHashSet();
        var codes = existing.Where(r => r.Code.Trim().Length > 0).Select(r => r.Code.Trim().ToLowerInvariant()).ToHashSet();
        var now = time.UtcNow;
        var created = new List<Requirement>();
        var sequence = existing.Count + 1;
        foreach (var item in input.Items ?? [])
        {
            var title = RequireText(item.Title, "title-required", Limits.Title);
            var code = (item.Code ?? "").Trim();
            if (code.Length == 0)
            {
                do code = Code(sequence++); while (codes.Contains(code.ToLowerInvariant()));
            }
            if (titles.Contains(title.ToLowerInvariant()) || codes.Contains(code.ToLowerInvariant()))
                throw new ApiException("requirement-duplicate");
            titles.Add(title.ToLowerInvariant());
            codes.Add(code.ToLowerInvariant());
            created.Add(new Requirement
            {
                Id = Ids.New("req"), ProjectId = projectId, Code = LimitText(code, 40), Title = title,
                Description = LimitText((item.Description ?? "").Trim(), Limits.Description),
                Module = LimitText((item.Module ?? "").Trim(), Limits.Title), PriorityId = await PriorityIdAsync(item.Priority),
                Status = ValidStatus(item.Status), Source = "excel", CreatedById = actor.Id, CreatedAt = now, UpdatedAt = now,
            });
        }
        db.Requirements.AddRange(created);
        await db.SaveChangesAsync();
        return created.Select(r => r.ToDto()).ToList();
    }

    [HttpPut("{requirementId}")]
    public async Task<RequirementDto> Update(string requirementId, RequirementRequest input)
    {
        await current.RequireAsync("requirements.manage", "not-allowed");
        await scope.RequireAsync(s => s.Requirements, requirementId, "requirement-not-found");
        var requirement = await db.Requirements.FirstOrDefaultAsync(r => r.Id == requirementId) ?? throw new ApiException("requirement-not-found");
        var projectId = await scope.RequireProjectIdAsync(input.ProjectId);
        var title = RequireText(input.Title, "title-required", Limits.Title);
        var code = input.Code?.Trim() is { Length: > 0 } given ? LimitText(given, 40) : requirement.Code;
        var inProject = await db.Requirements.AsNoTracking().Where(r => r.ProjectId == projectId).ToListAsync();
        AssertNoDuplicate(inProject, title, code, requirement.Id);
        requirement.ProjectId = projectId;
        requirement.Code = code;
        requirement.Title = title;
        requirement.Description = LimitText((input.Description ?? "").Trim(), Limits.Description);
        requirement.Module = LimitText((input.Module ?? "").Trim(), Limits.Title);
        requirement.PriorityId = await PriorityIdAsync(input.Priority);
        requirement.Status = ValidStatus(input.Status);
        requirement.UpdatedAt = time.UtcNow;
        await db.SaveChangesAsync();
        return requirement.ToDto();
    }

    /// <summary>Deletes it; the tasks that implemented it keep everything else.</summary>
    [HttpDelete("{requirementId}")]
    public async Task<NoContentResult> Delete(string requirementId)
    {
        await current.RequireAsync("requirements.manage", "not-allowed");
        await scope.RequireAsync(s => s.Requirements, requirementId, "requirement-not-found");
        var requirement = await db.Requirements.FirstOrDefaultAsync(r => r.Id == requirementId) ?? throw new ApiException("requirement-not-found");
        await using var transaction = await db.Database.BeginTransactionAsync();
        await db.Tasks.Where(t => t.RequirementId == requirementId)
            .ExecuteUpdateAsync(set => set.SetProperty(t => t.RequirementId, (string?)null));
        db.Requirements.Remove(requirement);
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        return NoContent();
    }

    private static string ValidStatus(string? status) =>
        status is not null && RequirementStatuses.Contains(status) ? status : "draft";

    /// <summary>A priority by id or by name (English or Arabic, as an Excel sheet writes it); the default otherwise.</summary>
    private async Task<string> PriorityIdAsync(string? value)
    {
        var wanted = (value ?? "").Trim();
        var priorities = await db.Priorities.AsNoTracking().ToListAsync();
        var match = priorities.FirstOrDefault(p =>
            p.Id == value ||
            string.Equals(p.Name, wanted, StringComparison.OrdinalIgnoreCase) ||
            (p.NameAr.Trim().Length > 0 && string.Equals(p.NameAr.Trim(), wanted, StringComparison.OrdinalIgnoreCase)));
        return match?.Id ?? (await db.PortalSettings.AsNoTracking().SingleAsync()).DefaultPriorityId;
    }

    private static string NextCode(List<Requirement> inProject)
    {
        var step = inProject.Count + 1;
        while (inProject.Any(r => string.Equals(r.Code, Code(step), StringComparison.OrdinalIgnoreCase))) step++;
        return Code(step);
    }

    private static void AssertNoDuplicate(List<Requirement> inProject, string title, string code, string? ownId)
    {
        var duplicate = inProject.Any(r => r.Id != ownId &&
            (string.Equals(r.Title.Trim(), title.Trim(), StringComparison.OrdinalIgnoreCase) ||
             (code.Trim().Length > 0 && string.Equals(r.Code.Trim(), code.Trim(), StringComparison.OrdinalIgnoreCase))));
        if (duplicate) throw new ApiException("requirement-duplicate");
    }
}

[ApiController]
[Route("api/delays")]
[Authorize]
public sealed class DelaysController(PortalDbContext db, CurrentUser current, TaskWorkspace work, DataScope scope) : ControllerBase
{
    [HttpPost]
    public async Task<ProjectDelayDto> Create(DelayRequest input)
    {
        var actor = await current.RequireAsync("delays.manage", "not-allowed");
        var now = work.Time.UtcNow;
        var delay = new ProjectDelay { Id = Ids.New("dly"), ProjectId = "", Source = "", Reason = "", CreatedById = actor.Id, CreatedAt = now, UpdatedAt = now };
        await ApplyAsync(delay, input);
        db.ProjectDelays.Add(delay);
        var project = await work.ProjectAsync(delay.ProjectId);
        if (project is not null)
        {
            var drafts = NotificationRules.Delay(project.Members.Select(m => m.UserId), delay.Reason, await work.UsersAsync(), actor.Id);
            await work.NotifyAsync(drafts, "project", project.Id, project.Name, actor.Id);
        }
        await db.SaveChangesAsync();
        return delay.ToDto();
    }

    [HttpPut("{delayId}")]
    public async Task<ProjectDelayDto> Update(string delayId, DelayRequest input)
    {
        await current.RequireAsync("delays.manage", "not-allowed");
        await scope.RequireAsync(s => s.Delays, delayId, "delay-not-found");
        var delay = await db.ProjectDelays.FirstOrDefaultAsync(d => d.Id == delayId) ?? throw new ApiException("delay-not-found");
        await ApplyAsync(delay, input);
        delay.UpdatedAt = work.Time.UtcNow;
        await db.SaveChangesAsync();
        return delay.ToDto();
    }

    [HttpDelete("{delayId}")]
    public async Task<NoContentResult> Delete(string delayId)
    {
        await current.RequireAsync("delays.manage", "not-allowed");
        await scope.RequireAsync(s => s.Delays, delayId, "delay-not-found");
        var delay = await db.ProjectDelays.FirstOrDefaultAsync(d => d.Id == delayId) ?? throw new ApiException("delay-not-found");
        db.ProjectDelays.Remove(delay);
        await db.SaveChangesAsync();
        return NoContent();
    }

    private async Task ApplyAsync(ProjectDelay delay, DelayRequest input)
    {
        delay.ProjectId = await scope.RequireProjectIdAsync(input.ProjectId);
        delay.Reason = RequireText(input.Reason, "delay-reason-required", Limits.Note);
        delay.StartDate = ValidDate(input.StartDate) ?? throw new ApiException("date-required");
        delay.ExpectedResolutionDate = ValidDate(input.ExpectedResolutionDate);
        delay.ActualResolutionDate = ValidDate(input.ActualResolutionDate);
        if (delay.ExpectedResolutionDate < delay.StartDate || delay.ActualResolutionDate < delay.StartDate)
            throw new ApiException("delay-dates-invalid");
        delay.Source = input.Source is "client" or "internal" ? input.Source : "internal";
        delay.Notes = LimitText((input.Notes ?? "").Trim(), Limits.Description);
    }
}

[ApiController]
[Route("api/daily-updates")]
[Authorize]
public sealed class DailyUpdatesController(PortalDbContext db, CurrentUser current, TaskWorkspace work, DataScope scope) : ControllerBase
{
    [HttpPost]
    public async Task<DailyUpdateDto> Create(DailyUpdateRequest input)
    {
        var actor = current.Actor;
        var now = work.Time.UtcNow;
        var update = new DailyUpdate { Id = Ids.New("du"), AuthorId = actor.Id, Done = "", CreatedAt = now, UpdatedAt = now };
        await ApplyAsync(update, input, actor, null);
        db.DailyUpdates.Add(update);
        var project = await work.ProjectAsync(update.ProjectId);
        var title = project?.Name ?? (await work.UserAsync(update.UserId))?.Name ?? "";
        await work.NotifyAsync(NotificationRules.DailyUpdate(update, project?.Members.Select(m => m.UserId), actor.Id),
            "daily-update", update.Id, title, actor.Id);
        await db.SaveChangesAsync();
        return update.ToDto();
    }

    [HttpPut("{updateId}")]
    public async Task<DailyUpdateDto> Update(string updateId, DailyUpdateRequest input)
    {
        var actor = current.Actor;
        var update = await RequireEditableAsync(updateId, actor);
        await ApplyAsync(update, input, actor, update);
        update.UpdatedAt = work.Time.UtcNow;
        await db.SaveChangesAsync();
        return update.ToDto();
    }

    [HttpDelete("{updateId}")]
    public async Task<NoContentResult> Delete(string updateId)
    {
        var actor = current.Actor;
        db.DailyUpdates.Remove(await RequireEditableAsync(updateId, actor));
        await db.SaveChangesAsync();
        return NoContent();
    }

    private async Task<DailyUpdate> RequireEditableAsync(string updateId, User actor)
    {
        var update = await db.DailyUpdates.FirstOrDefaultAsync(u => u.Id == updateId);
        var manager = await current.CanAsync(PermissionCodes.DailyUpdatesTeam);
        // One outside their data scope (DataScope) is "not found", as for tasks.
        var visible = update is not null && actor.IsActive && await scope.SeesAsync(s => s.DailyUpdates, update.Id);
        if (!visible) throw new ApiException("daily-update-not-found");
        if (!(actor.IsActive && (update!.AuthorId == actor.Id || manager))) throw new ApiException("daily-update-not-allowed");
        return update!;
    }

    private async Task ApplyAsync(DailyUpdate update, DailyUpdateRequest input, User actor, DailyUpdate? current0)
    {
        var manager = await current.CanAsync(PermissionCodes.DailyUpdatesTeam);
        var unchanged = current0 is not null && current0.UserId == input.UserId && current0.ProjectId == input.ProjectId;
        string? userId = null, projectId = null;
        if (!string.IsNullOrEmpty(input.UserId) && !string.IsNullOrEmpty(input.ProjectId))
            throw new ApiException("daily-update-person-invalid");
        if (!string.IsNullOrEmpty(input.ProjectId))
        {
            if (!manager) throw new ApiException("daily-update-not-allowed");
            projectId = await scope.RequireProjectIdAsync(input.ProjectId);
            if (!unchanged && !((await work.ProjectAsync(projectId))?.IsActive ?? false)) throw new ApiException("project-archived");
        }
        else
        {
            userId = string.IsNullOrEmpty(input.UserId) ? actor.Id : input.UserId;
            if (userId != actor.Id && !unchanged)
            {
                if (!manager) throw new ApiException("daily-update-not-allowed");
                var person = await work.UserAsync(userId);
                if (person is null || !person.IsActive || !Roles.DoesWork(person) || !await scope.SeesAsync(s => s.Users, person.Id))
                    throw new ApiException("daily-update-person-invalid");
            }
        }
        var date = ValidDate(input.Date) ?? throw new ApiException("date-required");
        if (date > work.Time.Today) throw new ApiException("daily-update-future");
        var done = RequireText(input.Done, "daily-update-done-required", Limits.Note);
        var next = LimitText((input.Next ?? "").Trim(), Limits.Note);
        var blockers = LimitText((input.Blockers ?? "").Trim(), Limits.Note);
        var taken = await db.DailyUpdates.AnyAsync(u => u.Id != update.Id && u.UpdateDate == date && u.UserId == userId && u.ProjectId == projectId);
        if (taken) throw new ApiException("daily-update-exists");
        update.UserId = userId;
        update.ProjectId = projectId;
        update.UpdateDate = date;
        update.Done = done;
        update.Next = next;
        update.Blockers = blockers;
    }
}
