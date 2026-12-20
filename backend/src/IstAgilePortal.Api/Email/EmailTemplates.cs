using System.Globalization;
using System.Net;
using System.Text;

namespace IstAgilePortal.Api.Email;

/// <summary>An email's subject and its HTML and plain-text bodies.</summary>
public sealed record EmailContent(string Subject, string Html, string Text);

/// <summary>What the task emails say about a task.</summary>
public sealed record TaskFacts(string Id, string Title, string ProjectName, DateOnly? DueDate, string Url);

/// <summary>
/// The emails' text: English first, then Arabic (gender-neutral, like the site), because the site
/// doesn't keep each person's language. Everything people typed (names, titles) is HTML-escaped.
/// </summary>
public static class EmailTemplates
{
    private static readonly CultureInfo English = CultureInfo.GetCultureInfo("en-GB");
    private static readonly CultureInfo Arabic = CultureInfo.GetCultureInfo("ar-EG");

    private sealed record Part(string Title, IReadOnlyList<string> Before, IReadOnlyList<(string Label, string Value)> Details,
        IReadOnlyList<string> After, string Button);

    public static EmailContent Assigned(string name, TaskFacts task, string? assignedBy) => Build(
        $"New task {task.Id}: {task.Title}", "مهمة جديدة", task.Url,
        new Part("You have a new task",
            [assignedBy is null ? $"Hello {name}, a task has been assigned to you in IST-Projects." : $"Hello {name}, {assignedBy} assigned you a task in IST-Projects."],
            TaskDetails(task, English, "Task", "Project", "Due"),
            ["Please open it and confirm that you received it."], "Open the task"),
        new Part("مهمة جديدة",
            [assignedBy is null ? $"مرحبًا {name}، تم إسناد مهمة إليك في IST-Projects." : $"مرحبًا {name}، تم إسناد مهمة إليك في IST-Projects بواسطة {assignedBy}."],
            TaskDetails(task, Arabic, "المهمة", "المشروع", "تاريخ الاستحقاق"),
            ["يرجى فتحها وتأكيد استلامها."], "فتح المهمة"));

    public static EmailContent Reminder(string name, TaskFacts task, DateTime assignedAtLocal) => Build(
        $"Reminder: {task.Id} is waiting for you: {task.Title}", "تذكير بمهمة بانتظار التأكيد", task.Url,
        new Part("A task is waiting for you",
            [$"Hello {name}, the task below was assigned to you on {When(assignedAtLocal, English)} and is still waiting for you to confirm that you received it."],
            TaskDetails(task, English, "Task", "Project", "Due"),
            ["Please open it and confirm receipt."], "Open the task"),
        new Part("مهمة بانتظار التأكيد",
            [$"مرحبًا {name}، تم إسناد المهمة التالية إليك في {When(assignedAtLocal, Arabic)}، ولم يتم تأكيد استلامها بعد."],
            TaskDetails(task, Arabic, "المهمة", "المشروع", "تاريخ الاستحقاق"),
            ["يرجى فتحها وتأكيد الاستلام."], "فتح المهمة"));

    public static EmailContent ManagerAlert(string name, string person, TaskFacts task, DateTime assignedAtLocal) => Build(
        $"Not confirmed yet: {task.Id} ({person})", "مهمة لم يتم تأكيد استلامها", task.Url,
        new Part("A task hasn't been confirmed yet",
            [$"Hello {name}, {person} hasn't confirmed receiving the task below, assigned on {When(assignedAtLocal, English)}, even after a reminder."],
            [.. TaskDetails(task, English, "Task", "Project", "Due"), ("Assigned to", person)],
            ["You may want to follow up, or reassign it."], "Open the task"),
        new Part("مهمة لم يتم تأكيد استلامها",
            [$"مرحبًا {name}، لم يتم تأكيد استلام المهمة التالية من قِبل {person} حتى الآن رغم إرسال تذكير. تاريخ الإسناد: {When(assignedAtLocal, Arabic)}."],
            [.. TaskDetails(task, Arabic, "المهمة", "المشروع", "تاريخ الاستحقاق"), ("مُسندة إلى", person)],
            ["قد تلزم المتابعة أو إعادة إسنادها."], "فتح المهمة"));

    public static EmailContent TaskThanks(string name, TaskFacts task) => Build(
        $"Thank you! {task.Id} is done: {task.Title}", "شكرًا على إنجاز المهمة", task.Url,
        new Part("Thank you!",
            [$"Hello {name}, the task below is done. Thank you for your work on it."],
            TaskDetails(task with { DueDate = null }, English, "Task", "Project", "Due"),
            [], "Open the task"),
        new Part("شكرًا!",
            [$"مرحبًا {name}، تم إنجاز المهمة التالية. شكرًا على العمل عليها."],
            TaskDetails(task with { DueDate = null }, Arabic, "المهمة", "المشروع", "تاريخ الاستحقاق"),
            [], "فتح المهمة"));

    public static EmailContent ProjectThanks(string name, string project, string url) => Build(
        $"Project complete: {project}", "اكتمل المشروع", url,
        new Part("The project is complete",
            [$"Hello {name}, {project} has been marked complete. Thank you for your part in it."], [], [], "Open the project"),
        new Part("اكتمل المشروع",
            [$"مرحبًا {name}، تم إكمال المشروع {project}. شكرًا على المساهمة فيه."], [], [], "فتح المشروع"));

    private static List<(string Label, string Value)> TaskDetails(TaskFacts task, CultureInfo culture, string taskLabel, string projectLabel, string dueLabel)
    {
        var rows = new List<(string, string)> { (taskLabel, $"{task.Id} · {task.Title}"), (projectLabel, task.ProjectName) };
        if (task.DueDate is { } due) rows.Add((dueLabel, due.ToString("d MMMM yyyy", culture)));
        return rows;
    }

    private static string When(DateTime local, CultureInfo culture) => local.ToString("d MMMM yyyy, HH:mm", culture);

    private static EmailContent Build(string subjectEn, string subjectAr, string url, Part en, Part ar)
    {
        var subject = $"{subjectEn} | {subjectAr}";
        if (subject.Length > 300) subject = subject[..297] + "...";
        return new EmailContent(subject, Html(url, en, ar), Text(url, en, ar));
    }

    private static string E(string text) => WebUtility.HtmlEncode(text);

    private static string Html(string url, Part en, Part ar)
    {
        var html = new StringBuilder();
        html.Append("""
            <!DOCTYPE html>
            <html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
            <body style="margin:0;padding:0;background:#f1f5f9;font-family:'Segoe UI',Tahoma,Arial,sans-serif;color:#0f172a">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9"><tr><td align="center" style="padding:24px 12px">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px">
            <tr><td style="padding:18px 24px;border-bottom:1px solid #e2e8f0;font-size:18px;font-weight:700" dir="ltr">IST-Projects</td></tr>
            """);
        Section(html, en, url, "ltr", "en", "left", border: false);
        Section(html, ar, url, "rtl", "ar", "right", border: true);
        html.Append("""
            <tr><td style="padding:14px 24px;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b">
            <div dir="ltr">This is an automatic message from IST-Projects.</div>
            <div dir="rtl" lang="ar" style="text-align:right">هذه رسالة تلقائية من IST-Projects.</div>
            </td></tr></table></td></tr></table></body></html>
            """);
        return html.ToString();
    }

    private static void Section(StringBuilder html, Part part, string url, string dir, string lang, string align, bool border)
    {
        html.Append($"""<tr><td dir="{dir}" lang="{lang}" style="padding:20px 24px;text-align:{align}{(border ? ";border-top:1px solid #e2e8f0" : "")}">""");
        html.Append($"""<p style="margin:0 0 12px;font-size:18px;font-weight:700">{E(part.Title)}</p>""");
        foreach (var text in part.Before) html.Append($"""<p style="margin:0 0 12px;font-size:15px;line-height:1.5">{E(text)}</p>""");
        if (part.Details.Count > 0)
        {
            html.Append("""<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 12px;font-size:14px">""");
            foreach (var (label, value) in part.Details)
                html.Append($"""<tr><td style="padding:3px 0;color:#64748b;white-space:nowrap;vertical-align:top">{E(label)}</td><td style="padding:3px 12px;font-weight:600"><span dir="auto">{E(value)}</span></td></tr>""");
            html.Append("</table>");
        }
        foreach (var text in part.After) html.Append($"""<p style="margin:0 0 12px;font-size:15px;line-height:1.5">{E(text)}</p>""");
        html.Append($"""<p style="margin:16px 0 0"><a href="{E(url)}" style="display:inline-block;background:#2563eb;color:#ffffff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600;font-size:15px">{E(part.Button)}</a></p>""");
        html.Append("</td></tr>");
    }

    private static string Text(string url, Part en, Part ar)
    {
        var text = new StringBuilder();
        foreach (var part in new[] { en, ar })
        {
            text.AppendLine(part.Title).AppendLine();
            foreach (var line in part.Before) text.AppendLine(line);
            foreach (var (label, value) in part.Details) text.AppendLine($"{label}: {value}");
            foreach (var line in part.After) text.AppendLine(line);
            text.AppendLine().AppendLine($"{part.Button}: {url}").AppendLine().AppendLine("—").AppendLine();
        }
        text.AppendLine("This is an automatic message from IST-Projects. | هذه رسالة تلقائية من IST-Projects.");
        return text.ToString();
    }
}
