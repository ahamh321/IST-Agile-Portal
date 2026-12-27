# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

IST Agile Portal is an internal task-approval app for IST, shown to users as **IST-Projects** (`app.name` in both translation files, the wordmark in `shared/brand-mark.ts`, `index.html`'s title). The repository has three folders:

- `frontend/`: the Angular 22 app (Tailwind CSS 4, Vitest, TypeScript 6). It still runs on its mock API with demo data; all data access goes through one swappable seam (see Architecture). **Every frontend path in this file (`src/...`, `public/...`, `angular.json`) is relative to `frontend/`, and npm commands run there.**
- `database/`: the SQL Server database (see "Database").
- `backend/`: the ASP.NET Core API on that database (see "Backend"), being ported from the mock API.

Two standing requirements apply to every screen:

- **Bilingual.** The UI is English and Arabic, with a live switch. Arabic is laid out right-to-left. See "Language and right-to-left".
- **Responsive.** It must work from phone to desktop widths.

The workflow rules live in `src/app/core/task-workflow.ts`:

- **Roles** are master data the Admin defines (`Role`, `PortalData.roles`, `User.role` is a role id; see "Role-based access control"). The portal starts with Tech Support (`tech-support`), Software Engineer (`engineer`), Manager (`manager`) and the Admin (`admin`, `ADMIN_ROLE`).
  - The workflow goes by four permissions, not by the role: `tasks.create` (create tasks that wait for approval), `tasks.manage` (approve, reject, assign, holds, requests, delete any task, create tasks that skip approval, see every task), `tasks.work` (be given tasks) and `trips.work` (be given trips). Helpers in `permissions.ts`: `managesTasks`, `createsTasks`, `doesTasksFor(user, doneBy)`, `doesWork` (tasks or trips), `workSide`. In these rules "Tech Support", "engineer" and "a Manager" mean people with those powers.
  - Wherever these rules say "an Admin", they mean anyone with `tasks.manage` (`canManage()`): Managers and Admins by default. Islam Tarek is a Manager.
  - **Several Admins:** "an Admin" in the RBAC sense is anyone whose role is the Admin role (`ADMIN_ROLE`). The Admin role is fixed (`role-fixed`): every permission except `tasks.work` and `trips.work`. Any Admin can make another active person an Admin (Master data → People; like any role change, only while they have no history); others can't (`role-not-allowed`). Only Admins edit, deactivate, delete (without history), reset the password of or change the role of Admin accounts (`admin-account`), and nobody changes their own role or deactivates themselves (`own-account`), so there's always an Admin.
  - The original Admin account (`ORIGINAL_ADMIN_ID` = `u-admin`, admin@ist.example; `Roles.OriginalAdminId` in the backend) is the one to fall back on: it always stays an active Admin, even for other Admins (no deactivating, deleting or new role: `original-admin-fixed`, 403). Its name, email and password can change like any Admin's.
  - A "privileged" role has `tasks.manage`, `masterData.manage` or `rbac.manage` (`isPowerful()`). Only Admins give one (the Admin role included), or edit, delete or reset the password of someone who has one (`managers-admin-only`). The roles a person may give are `store.assignableRoles()` (`assignableRoles()` in `permissions.ts`).
  - The UI says "a Manager" for whoever decides (Arabic «المدير»). Show a role's name with `store.roleName(user or roleId)` or `<app-role-badge [role]>`: its `nameAr` in Arabic, falling back to `name`. Colors: `roleColors()` in `task-meta.ts` (the built-in ids keep theirs, others get one from a fixed palette).
- **Project teams:** each project has a team (`Project.memberIds`), the people responsible for it. **Anyone active, of any role, can be on a team** (Managers, the Admin, a role without work permissions); only unknown or deactivated people are refused (`member-invalid`; members deactivated since stay listed). Being on a team gives its visibility (see "Visibility") and the "My projects" tab, not tasks.
  - The team pickers (Master data → Projects, the project page's edit form) list every active person grouped under their role (`store.groupByRole()`: the built-in roles first in their usual order, Tech Support, Software Engineer, Manager, Admin, then the others A to Z in the current language), each group with its Select all, plus one for the whole team. Rows, project pages and project cards show the team the same way (`store.projectTeam(id).byRole`), and warn "No engineers yet" when nobody on it does tasks.
  - Who can be **given** a task is unchanged: someone on its project's team whose role does its type (`doesTasksFor()`, else `engineer-required`/`tech-support-required`): when approving, reassigning, creating as an Admin, or moving an active task to another project (`canAssign()`, error `assignee-not-on-team`). Tech Support can also always go on a trip they created.
  - **Admins** (by role, any of them) can bypass that and pick anyone active with the right role, "for when we need it". Managers can't. The selects show the team, and for Admins a second "Not on the team (Admins only)" group (`store.assigneeChoices()`).
  - A team with a single person for the task has that person picked already. A follow-up suggests the original's engineer only if they're still allowed.
  - Deactivating someone, deleting them or changing their role takes them off every team (`leaveTeams()` in the mock API). Reactivating doesn't put them back. Permission changes (the matrix, individual permissions) never take anyone off a team.
- **Shared tasks:** a task can have several people, all equal (`Task.assigneeIds`, in the order they were given, at most 10, `MAX_ASSIGNEES`, `too-many-assignees`; `Task.confirmedIds` are the ones who confirmed). It has at least one person once Assigned, In Progress, On Hold or Done, and none while Pending Approval or Rejected. Each person is checked like a single assignee (team, `doneBy`, the Admin's bypass). There is no single `assigneeId` any more.
  - Approving, creating as a Manager and reassigning take one or more people (`<app-assignee-picker>` in `features/tasks/assignee-picker.ts`: checkboxes grouped team / "Not on the team (Admins only)", with Select all). Reassigning replaces the whole set; everyone new confirms again.
  - The **People** action (`'assignees'`, `setAssignees()`, `POST /api/tasks/{id}/assignees`): the creator, anyone on the task and Managers add or remove people on an active task. Removing the last one is refused (`assignee-required`). It writes an `assignees-changed` entry: the added get `task-assigned`, the removed `task-removed`. Adding someone already working on another task to a task that stays In Progress is refused (`assignee-busy`); if no confirmed person is left, the task goes back to Assigned.
  - Each person confirms on their own. The first confirmation starts the task (or puts it On Hold when that person is busy); later ones are only recorded ("confirmed receiving it"). Any person on it marks it done, asks for a hold or resume (one open request per task, withdrawn only by whoever asked), asks questions and logs time.
  - Lists show the people as avatars with "+n" (`<app-assignee-list>` in `shared/assignee-list.ts`). The task page shows a tile per person, with Confirmed or Waiting while the task is active.
- Tech Support creates a task, which starts as **Pending Approval**. They can create tasks for any project, their own or not.
- An Admin then does one of two things:
  - approves it and assigns an engineer in the same step, so it becomes **Assigned**;
  - rejects it with a reason, so it becomes **Rejected**. This is final; there is no resubmitting for now.
- The assigned engineer confirms they received it (**In Progress**), then marks it **Done**, which is also final.
- **On Hold:** In Progress ⇄ On Hold. Only an Admin puts a task on hold (with an optional note) or back in progress.
  - The engineer can't stop or restart work on their own. Instead they ask: "Ask to put on hold" (with a reason) or "Ask to resume". They can withdraw the request.
  - An Admin approves or declines the request (declining takes an optional reason). The request is stored on the task as `request`. The Admin tasks list has a "Hold & resume requests" tab.
  - An engineer has at most one task In Progress, counting every task they're on. When an Admin puts a task in progress, each of its people's other task in progress goes on hold (`others` in the `TaskChange`), and its timeline links to the task that replaced it.
  - If the engineer confirms a task while another one is in progress, the new task waits On Hold until an Admin starts it. The button then reads "Confirm receipt".
  - Only an In Progress task can be marked done.
- The engineer can't reject a task, but can ask questions. The task's creator or an Admin answers them. Open questions don't block the task.
- An Admin can reassign an active task (to one or more people); the new people then confirm again. An Admin can also create tasks that skip approval.
- **Trips are tasks:** Tech Support's visits to client companies, on a project like any other task. Each task type says who does its tasks (`TaskType.doneBy`): engineers, or Tech Support. Trip (`trip`) is the only type Tech Support do, for now.
  - The flow is the same, but whoever takes a trip is Tech Support on the project's team, not an engineer (`tech-support-required`). "The engineer" in these rules means whoever has the task: anyone in `assigneeIds` (`isAssignee()`).
  - Approving a trip suggests its creator (`suggestedEngineer()` in `task-actions.ts`).
  - A trip needs a date (`date-required`), and can have a time (`dueTime`) and a place (`location`). Other types have neither a time nor a place. `I18n.when(date, time)` writes the date and time.
  - New types are always done by engineers. "Done by" can't be changed in Master data, and a type done by Tech Support can't be deleted (`type-tech-support`). An assigned task can only change to a type done by the same people (`type-assignee-mismatch`).
  - Tech Support's task lists have an "Assigned to me" tab (`'assigned-to-me'`) for the trips they go on.
- **New task form:** the main client and project come first, then the type and priority (and a trip's date, time and place), and the title and description last. The creation date is saved automatically (`createdAt`), and shows on the task page and in the list.
- **Visibility:**
  - Tech Support sees the tasks they created or go on, and an engineer the tasks assigned to them. Anyone on a project's team (of any role) also sees every task of that project, in any status. An Admin sees everything.
  - `canSee(task, user, project)` and `availableActions(task, user, activity, project)` take the task's project for this. Seeing a task only through the team adds just commenting (and, for Tech Support, a follow-up of a Done task). Confirming, answering, editing and the rest stay with the engineer, the creator and the Managers.
  - Their task lists get a "My projects" tab (`'my-projects'` from `queuesFor()`, using `QueueContext.myProjectIds`): every role but those with `tasks.manage` (who have "All"); a role with none of the workflow permissions gets only that tab. The engineer and "Created by" filters show for every role.
  - The API layer enforces this: `loadAll()` returns only visible tasks, and any other task is "not found".
- **Data scope** (`core/data-scope.ts`, `dataScope()`; backend `Security/DataScope.cs`, change them together): people with `tasks.manage` (Managers and Admins, `seesAllData()`) see all the company's data. Everyone else, whatever pages they're allowed, sees only what's related to them:
  - their visible tasks; the projects whose team they're on, the visible tasks' projects and their parents, and those projects' main clients and products;
  - the people on those teams, plus everyone named on what they see;
  - their meetings and their projects' meetings; the SOPs, requirements and delays of their projects, plus those they wrote;
  - their daily updates. With `dailyUpdates.team`, also the updates about the people and teams they see.
  - Holders of `masterData.manage` also see what isn't linked to anyone yet: projects without a team, main clients and products without a project, people on no team.
  - People who create tasks also get every other active project to file tasks on (`pickProjectIds`/`PickProjects`), sent without its team.
  - Task types, priorities, settings, roles and sprints go to everyone.
  - `loadAll()`/`GET /api/data` filter by the scope. Single-item lookups (people, projects, main clients, products, meetings, SOPs, requirements, delays, daily updates, a task's project) answer "not found" outside it: `MockDatabase.sees()`/`requireProjectId()`, `DataScope.RequireAsync()`/`RequireProjectIdAsync()`.
  - The local copy's "Switch user" lists every account through `demoAccounts()` (`GET /api/demo/accounts`, signed in, DemoMode only), since the loaded data holds only the user's.
  - The overview pages (dashboard, Projects, the Team calendar's project filter, the Excel export) use `store.ownProjects()` and `store.ownPeople()`. For people who see all the data, those are every project and everyone active. For everyone else, they're only their own projects (team, visible tasks, parents) and their teammates, so the projects offered for filing tasks and the people merely named on a task stay off.
  - Tests: `mock-portal-api.scope.spec.ts`, `DataScopeTests.cs`.
- **Deleting:** an Admin can delete any task. Tech Support can delete only their own tasks, while they're still Pending Approval.
  - The API keeps a deleted task (with its timeline and files) in a trash for 10 minutes (`RESTORE_WINDOW_MS`), so whoever deleted it (or a Manager) can undo it (`restoreTask`). The toast after deleting offers Undo (`TaskDeletion`).
  - Task numbers are never given twice (`StoredData.lastTaskNumber`), so old links and notifications never open a different task.
- **Done tasks** are hidden from the lists, unless "Show done tasks" or the Done status filter is on.
- **Follow-ups:** when a client asks for a change to a Done task, Tech Support (or an Admin) creates a follow-up task.
  - It's made in the New task form: tick "This is a follow-up" and choose the Done task. The "Create follow-up task" button on a Done task opens the same form with that task already chosen.
  - It then follows the normal flow. Tech Support's follow-ups need approval. An Admin's skip approval, and the Admin assigns an engineer.
  - The engineer who did the original is suggested, both when approving and on the Admin's form.
  - The two tasks link to each other: the original's timeline records the follow-up, and `followUpOf` keeps the original's ID and title, even after the original is deleted.
- **Time tracking** (`src/app/core/time-tracking.ts`):
  - The Admin sets an estimate when approving, or on the form when creating a task. The default comes from Settings (4 hours in the demo).
  - The countdown runs while the task is In Progress (`workStartedAt` is set only then), and only during working days and hours (`Settings.workSchedule`, Sunday to Thursday 09:00–17:00 by default). Pass the schedule to `workedMinutes()`/`remainingMinutes()`. It stops when the task goes on hold or is done.
  - The assignee or a Manager can also log time by hand on a started task (`logTime`, a `time-logged` entry).
  - Time belongs to the task, so after a reassignment the countdown continues from the time already worked.
- **Notifications:** the rules are the table in `src/app/core/notifications.ts`.
  - The person who acted is never notified, and each person gets at most one notification per event.
  - Deleting a task notifies its creator and everyone on it. Every rule that notifies "the assignee" notifies each person on the task, and reminders go to each of them.
  - The header bell shows the unread count. Opening a notification marks it read and opens its task.
  - Also: @mentions in comments (`mentioned`), watchers (`Task.watcherIds`: comments, changes, holds, resumes and completion), due-soon and overdue reminders for the assignee (once per task and due date, sent when they load the data), meetings (invited, changed, cancelled), SOPs (submitted, approved, rejected), project delays, and daily updates a Manager writes for someone (`daily-update-for-you`) or for a project's team (`team-daily-update`).
  - A notification's `subject` is `'task'`, `'meeting'`, `'sop'`, `'project'` or `'daily-update'`, and the bell opens the matching page. Reminders have no actor (`SYSTEM_ACTOR`, an empty id).
- **Tracking** (`/tracking`, Admin and engineers):
  - The Admin sees, for each engineer, the task in progress (a shared task shows on the card of each person who confirmed it, and as waiting on the cards of those who haven't) with its live countdown, the tasks on hold, and the tasks waiting for them to confirm. From there the Admin puts tasks on hold, resumes them, and decides on requests.
  - The page also lists each Tech Support member's open requests, the questions waiting for their answer, and the trips assigned to them.
  - An engineer sees only their own card, with the confirm and request buttons.
- **Projects** (`/projects`, Managers and the Admin): one card per project, with its team, what is being worked on right now (with live countdowns), and up to five of its other open tasks.
  - Projects being worked on come first. Archived projects show only while they have open tasks.
  - Subprojects, and related projects created from a project ("Create a new related project", `Project.createdFromId`, while still linked), have no card of their own: they go under that project's card, which says "2 subprojects · 1 related project" (`shownUnder()` in `projects-page.ts`). The search and team filters also match them. When that project's card isn't shown (not in the viewer's scope, or closed without open tasks), they get their own card. Other pages and lists still list them.
  - It filters by name, product, main client and team member, and can show only projects with open tasks.
  - The links open the task list on the project's tasks (`TaskListState.show('all', { projectId })`). The dashboard's "Open tasks per project" rows do the same.
- **Sign-in:** email and password.
  - Every demo account starts with the password `123456` (`DEMO_PASSWORD` in `seed-data.ts`). Passwords live only inside `MockPortalApi`, as salted PBKDF2 hashes (`passwords.ts`); older data holding a plain password is hashed at the next sign-in.
  - New people, everyone still on the published site's starting password, and anyone whose password an Admin resets have `User.mustChangePassword`: `passwordChosenGuard` sends them to `/account/password` first. Chosen passwords need 8 characters with a letter and a digit (`passwordProblem()`).
  - Five wrong passwords lock an email for 5 minutes (`too-many-attempts`). The same error is given whether or not the email exists.
  - A Manager resets someone's password from Master data → People; the temporary password is shown once, in its own popup with a Copy button (`people-section`).
  - The session ends after 8 hours idle (`IDLE_TIMEOUT_MS`), and signing in or out in one tab does the same in the others. Signing in opens a session on the API side (`openSession()` in `mock-database.ts`: a random token, kept at most 7 days, `SESSION_MAX_MS`), and the browser keeps only `{ user, token }` (`Session`, key `ist-agile-portal.session.v2`). The API finds the acting user from the token and the stored account, so editing the stored user gives no extra rights, and a made-up token signs nobody in. Signing out, deactivating, deleting, resetting a password or changing one's own password ends that person's other sessions. "Switch user" (`switchUser`) is refused by the API outside the local copy (`MockDatabase.demoMode`).
  - The testing shortcuts exist only in the local copy, not on the published site (see "Local copy and published build"). These are the header's "Switch user" menu (no password) and "Reset demo data". The user keeps them for their own testing.
  - The sign-in page never lists the accounts, not even in the local copy: the user asked for that. They're in `D:\ISAP\IST-Agile-Portal-Accounts.docx`, outside the project. Don't add a list back, and there's no API route that lists accounts without signing in.
- **Local copy and published build:** both talk to the backend (`HttpPortalApi`, see Architecture), which keeps the data in SQL Server.
  - `npm start` (the development configuration) has the testing shortcuts, and proxies `/api` to the backend on http://localhost:5205 (`proxy.conf.json`), which must be running with `Portal:DemoMode` on (`appsettings.Development.json`). "Reset demo data" sends the frontend's `createSeedData()` to `POST /api/demo/reset`, which replaces everything in the database.
  - `npm run start:mock` (the `mock` configuration) runs without any backend, on `MockPortalApi` and localStorage, as the prototype did.
  - `npm run build` (production, what gets published) has no shortcuts and expects the backend at `/api` on the same site.
  - The published data starts as `database/scripts/04-starting-data.sql`: only the people and the master data, with empty project teams, no tasks or notifications. Everyone signs in with their email and password.
  - The switch is the environment file (`Environment` in `environment-type.ts`). `src/environments/environment.ts` (production) has `demoData: null`. angular.json's `development` configuration replaces it with `environment.development.ts`, and `mock` with `environment.mock.ts`, whose `demoData` is `createSeedData`.
  - The `DEMO_DATA` token (`core/demo-mode.ts`) carries that, and `DEMO_MODE` (true when there is demo data) shows or hides the shortcuts. Only the development and mock environments import `createSeedData`, so the published bundle leaves the demo tasks out. The backend refuses the demo calls (`not-allowed`) unless `Portal:DemoMode` is on, and refuses to start with it on outside Development.
  - `createStartingData()` (`seed-data.ts`) is the mock's published start, and the source of `04-starting-data.sql`. In the mock, the published data has its own key, `PUBLISHED_DATA_STORAGE_KEY` (`ist-agile-portal.published.v2`).
- **Managers and the Admin** sign in to the dashboard at `/admin`. It shows:
  - task counts, each opening the matching filtered list;
  - everyone's workload: the engineers, then Tech Support with their trips;
  - open tasks per project;
  - the people who can sign in, with a link to Master data;
  - an "Export to Excel" button (see "Excel export").
- **Excel export:** the dashboard's button downloads all the data as one `.xlsx` file, for the Managers to analyze later: `IST-Projects-<yyyy-mm-dd>-<HHmm>.xlsx`.
  - Sheets: Tasks, Activity, People, Projects (with their teams: Tech Support, Engineers, and "Other team members" with their role), Products, Main clients, Task types, Priorities, Sprints and Daily updates.
  - Tasks has one row per task, with the names written out. That includes the project, product and main client, and who created it and has it (every person on it, joined with `dataExport.separator`).
  - Tasks also has when the task was created, approved, confirmed and done (from the activity), and the due date and time. Then the place, "Overdue", the estimate and hours worked, any open request, the open questions, the follow-up's original, the rejection reason, the last activity and the description.
  - Activity has every entry, oldest first: comments, questions and answers included, with a short event name (`dataExport.events.<type>`).
  - It's in the current language, and Arabic sheets run right to left. Dates and hours are real Excel dates and numbers. Each sheet has a bold, frozen header row and a filter on every column.
  - A new task field or master data list belongs in the export too: add a column in `data-export.ts`, with its header under `dataExport.columns` in both translation files.
- **Products, projects and main clients:**
  - IST's **products** are Forwarding, Shipping, Fleet, Yard and so on (`Product`).
  - A **project** is one product for one company, named like the project folders in TFS: FleetEagleTrans is Fleet for Eagle Trans (`Project.productId`).
  - A company that uses several products has a **main client** (`Client`, "Main client" in the UI), and its projects link to it (`Project.clientId`). A company with a single project needs none, so the link is optional.
  - A task stores only its project. Its product and main client come through the project: `store.productName()`, `store.projectClient()`.
  - The task form's "Main client" select only narrows the project list. The task filters have product and main client filters, which go through the project.
  - The projects tab filters by main client and product (`?client=` and `?product=` open it filtered). Its form suggests the name from the product and the client ("Shipping" + "Egyco" → ShippingEgyco) until it's typed by hand.
  - The project form also sets the team, grouped by role (see "Project teams"). Rows show the team by role, and warn "No engineers yet". The People tab shows each person's projects ("Not on any project's team yet" only for people who do tasks or trips); editing anyone has a "Projects" tick-list (active projects, plus archived ones they're on) that saves the person first, then updates each changed project's `memberIds` through `store.updateProject()` (a newly added member joins today). It shows only while the form keeps their saved role and keeps them active, since a role change or deactivation takes them off every team.
- **Master data** (`/master-data/<tab>`, Managers and the Admin). The tabs are people, projects, products, main clients, task types, priorities and settings. Put as much reference data here as possible, rather than in code.
  - People, projects, products, main clients, task types and priorities can each be added, edited and deleted.
  - Anything with history can't be deleted, because that would break the history. Instead, a person is **deactivated**, and anything else is **archived** (`active: false`).
    - A person: any tasks.
    - A project: tasks.
    - A product: projects.
    - A main client: projects.
  - Deactivated people can't sign in or be given tasks. Archived entries stay where they're used, but new tasks and projects can't use them. Their names still show on old tasks, and the filters still list them.
  - **Completing a project** (`Project.completedAt`/`completedById`, `core/project-status.ts`): holders of `masterData.manage` mark a project complete, or reopen it, from its page or popup (`completeProject`/`reopenProject`, `POST /api/projects/{id}/complete` and `/reopen`). It's refused while it has open tasks (`project-has-open-tasks`, with `count`) or open subprojects (`project-has-open-subprojects`). A completed project takes no new work, like an archived one (`takesNewWork()`; `project-completed`, and `restore-project-completed` for an open deleted task), leaves the pickers and the Projects page, and keeps its tasks, history and filters. The same page has Delete project: allowed only without history, otherwise the dialog says why and offers Mark as complete. Tests: `ProjectCompletionTests.cs`, `mock-portal-api.master-details.spec.ts`.
  - A person also has a **job title** (`User.jobTitle`: CTO, Software Engineer, Finance Manager…), set in the People form and on their profile. It's free text with suggestions from `core/job-titles.ts` (`JOB_TITLES`, names under `jobTitles.<key>` in both translation files, shown by `JobTitleOptions` as a `<datalist>`), saved as shown. If given, it must be 2–80 characters with at least one letter (`validJobTitle()` in `core/profile.ts`; the API's `job-title-invalid`, in the mock `optionalJobTitle()` and in the backend `Validation.OptionalJobTitle`). It's only their position at the company: what they may do stays with their role. Left out of `NewUserInput`/`UserInput`, it's kept; null clears it.
  - A person stays active until their active tasks (an engineer's tasks, Tech Support's trips) are reassigned. A person's role can change only while they have no history. Nobody can deactivate, delete, or change the role of their own account.
  - Task types and priorities are `Label`s: a name in English and in Arabic (`nameAr`, which falls back to English when empty) and a color from `LABEL_COLORS`. Task types also have `doneBy` (see "Trips are tasks").
  - Priorities also have a `level`. Lists show them most urgent first, sort by level, and the Admin reorders them with ↑/↓. A new priority starts at the top.
  - Settings (`PortalSettings`) hold the default estimate and the default priority. The default priority can't be archived or deleted.
  - Names are unique within each list (ignoring case), and so are emails.
  - Statuses stay fixed in code, because the workflow is built on them. Roles, and what each one may open and do, are the Roles & permissions tab (see "Role-based access control").
- **Opening a task:** a click opens it in a popup over the current page (`TaskPeekDialog`, placed in the shell, driven by `TaskPeek`), showing the whole task page (`TaskDetailsPage` with `embedded`). This applies everywhere a task is linked: the list (a click or Enter on a row, a tap on a phone card), the board, the calendars, tracking, projects, sprints, notifications, and links between tasks inside the popup (with Back). Use `<a [appTaskLink]="id">` for links to tasks: it keeps a real `/tasks/:id` link, so Ctrl/⌘-click opens the full page in a new tab. Going to another page (Edit, for example) closes the popup; the full page stays for shared links and reloads.
- **People, projects, main clients and products open the same way, from their cards.** A card or row that represents a person, project, main client or product is clickable as a whole: `<li appPeekCard="person" [peekId]="user.id">` (kinds `person`, `project`, `client`, `product`; `PeekCard` in `task-peek.ts`). A click shows it in the popup (`TaskPeek.show(kind, id)`, on the same stack as tasks, with Back); Ctrl/⌘/Shift-click or a middle click opens its full page in a new tab (`PEEK_ROUTES`); Enter or Space opens it; it's `tabindex="0"` with `role="link"` (a table row keeps its row role). Clicks on the card's own buttons, links, fields and dialogs, and text selection, are left alone. It adds `.peek-card` (styles.css: `cursor-pointer` and a light hover highlight).
  - Where it applies: the Projects page cards, the dashboard's workload rows and people list, the tracking cards, the rows of Master data's people, projects, main clients and products, project rows on the person, client, product and profile pages (`ProjectList`, `features/products/project-list.ts`), and the project page's team members, parent, subprojects, products and main client. On the task page, Project, Main client, Assigned to and Created by are small tiles (`.peek-tile` with `appPeekCard`).
  - Names inside cards are plain text: the card is the target. Cards and rows that represent a task keep opening the task, with the project and people on them as plain text. Timeline, comments, attachments, meetings, daily updates, SOPs, sprints and notifications show names as plain text too (a notification about a project opens it in the popup).
  - The pages: `/people/:id` (`features/people/person-page`: details, projects with the day they joined each team, work by status with the countdown, trips, tasks created, recent daily updates), `/clients/:id` (`features/clients/client-page`: contact details, person in charge, projects), `/products/:id` (`features/products/product-page`: the projects using it, through `productId` or `systemIds`), and `/projects/:id` (`ProjectDetailsPage`, `embedded` in the popup). Anyone signed in may open them; the tasks they show come from `store.tasks()`, so nothing new is revealed. Unknown ids say "not found"; deactivated and archived entries still open, with a badge. Managers get an Edit link to Master data.
- **Task list:**
  - **Sorting:** the filter bar's "Sort by" select and order button stay visible on every width, so the phone cards can be sorted too. Every table column header sorts as well, and both stay in step through `TaskListState.sort`.
  - The choices (`SORT_COLUMNS`): date created (the default, newest first), last activity, due date, priority, status, project, assigned to, created by, type, title and ID. A chosen column starts in its usual direction (`FIRST_SORT_DIRECTION`). The order button says it in words ("Newest first", "Most urgent first", "A to Z").
  - Names sort as the list shows them, in the current language. Priority sorts by `level`. "Assigned to" sorts by the first person, and the filter matches a task when any of its people match. Tasks with no due date, or nobody assigned, go last in both directions, and ties put the newest first.
  - "Last activity" is the task's latest timeline entry, comments and questions included (`store.lastActivityAt()`).

## Details of clients, projects, tasks and people

- **Main clients** need an email, phone, address and a person in charge (name, phone, email); "Client since" (`Client.joinedOn`) is optional and not in the future. Older clients may hold '' until edited.
- **Projects** need a description and a start date (older ones may lack them until edited); the end date is optional and not before the start. They also have `phases` (names from `PortalData.phases`, in order; the current `phase` is one of them), a management level, a support level and programmes.
- **Project lists** (Master data → Project lists, `ProjectLookup`, kinds `management-level`, `support-level`, `programme`): names unique per kind; archived like other master data, deleted only while unused (`lookup-in-use`).
- **Subprojects** (`Project.parentId`): one level only; a subproject has its own team, tasks and details. A parent with subprojects can't become a subproject or be deleted (`project-has-subprojects`).
- **Related projects** (`Project.relatedIds`, table `ProjectLinks` stored once in each direction): two-way links apart from subprojects, no hierarchy. Set in the project page's Edit form (`project-details-page`: a searchable tick-list with Select all, and "Create a new related project", an inline panel asking only the required fields, which creates and links it at once), shown in its "Related projects" section and the Excel export's Projects sheet. Holders of `masterData.manage` change them; `relatedIds` left out of a project input keeps them. A new link goes to an active, open project that isn't itself, its parent or its subproject (`related-invalid`), at most 20 (`MAX_RELATED_PROJECTS`, `too-many-related`). Becoming a subproject of a related project drops that link. Links to projects outside the editor's scope stay; lists show only the related projects the viewer sees. Deleting a project removes its links (not history). A project made with "Create a new related project" keeps the one it was created from (`Project.createdFromId`, column `Projects.CreatedFromId`; set only on create, with that project in `relatedIds`, else `related-invalid`), cleared when their link is removed or that project is deleted, and sent as null when that project is outside the viewer's scope. The store mirrors the other side after a save (`withRelatedSides()` in `task-store.ts`). Tests: `RelatedProjectsTests.cs`, `mock-portal-api.master-details.spec.ts`, `project-details-page.spec.ts`.
- **Team joining dates** (`Project.memberJoinedOn`, by user id; `ProjectMembers.JoinedOn`): a member added without a date gets today; shown on the project's page.
- **Tasks** have an optional `startDate` (not after the due date, `task-dates-invalid`; never for trips) and an optional `phase` from their project's phases (`phase-invalid`).
- **People** need a phone in the People form (`phone-required`); "Joined the company" (`User.joinedOn`) is optional. On their profile they set an additional email (`secondaryEmail`, not their sign-in email) and their phone and picture.
- The full rules and error codes are the same in the mock and the backend (`DetailsTests.cs`, `mock-portal-api.master-details.spec.ts`).

## Collaboration and planning features

- **On a task's page:** a checklist (`Task.checklist`), files (`Task.attachments`, see `attachments.ts`: safe types only, whose first bytes must match the type (`contentMatchesType()`), with a name cleaned of control and direction marks and given the type's extension (`attachmentName()`), up to 1 MB and 5 per task; contents are fetched with `downloadAttachment`), links to other tasks (`Task.links`: blocks, relates, duplicates; the other task shows the inverse, and an open blocker shows "Blocked"), the requirement it implements (`Task.requirementId`), tags, a weekly or monthly repeat (`Task.recurrence`: marking it done creates the next one), Watch, Log time and sprint planning. Each is its own component in `features/tasks/details/`.
- **Subtasks:** a Manager splits an open task (the `split` action) into up to 10 subtasks at a time (`addSubtasks`, `MockSubtasks`). Each is a real task (`Task.parentId`) of the same project and type, assigned straight away to someone the parent could go to, with its own estimate, countdown and timeline. Only an active task (Assigned, In Progress, On Hold) is split, and only one level: a subtask isn't split again, and doesn't repeat (`recurrence-invalid`). The parent can't be marked done while a subtask is open (`openSubtasks()`, `subtasks-open`), or deleted while it has subtasks (`task-has-subtasks`). Each finished subtask adds a `subtask-completed` entry to the parent, which notifies the parent's assignee and creator.
- **Who may do what:** `availableActions()` also gives `duplicate` (anyone who creates tasks), `checklist`, `link` and `attach` (its creator, assignee or a Manager, while it's open), `log-time` (the assignee or a Manager, once started) and `plan` (Managers, while it's open). Seeing a task only through its team still allows comments only, and final tasks stay read-only.
- **Comments** use safe formatting (`renderMarkdown()` in `shared/markdown.ts`: it escapes everything typed, then adds bold, italic, code, lists and http(s) links) and @mentions (`CommentComposer`; only people who can see the task). Their author edits or deletes them (a Manager can delete too); an unanswered question can be edited by whoever asked. The store replaces edited entries in place.
- **Calendar** (`/calendar`): "My Calendar" has my meetings, the tasks I have (`isAssignee()`) or created, the tasks of my projects (`myProjectIds()`), and my active projects' key dates (start, target go-live, end); the Managers' "Team Calendar" has every visible task and every active project. A task shows on every day from its `startDate` to its `dueDate`, on its one date when it has only one (a trip's day), and on its creation day when it has none (`taskDaySpan()` in `features/calendar/calendar-items.ts`, with `projectMilestones()`). A month cell lists 3 items, then "+n more". Project dates open the project in the popup (`TaskPeek.show('project', id)`).
- **Calendar quick status** goes through the workflow (`TRACKER_ACTIONS`, `trackerAction()`): it offers only the moves allowed right now. Meetings warn when someone invited is already in another meeting at that time.
- **Task list:** a tag filter and bulk changes on the table for Managers (`TaskBulkBar`: priority, sprint, add a tag, delete), each task through the normal rules. Every search box waits 300 ms after typing (`debounced()` in `shared/debounce.ts`); Enter searches at once.
- **Duplicate:** `/tasks/new?copy=IST-1004` starts the form from that task. The task form asks before leaving with unsaved changes (`unsavedChangesGuard`).
- **Sprints** (`/sprints`; everyone sees them, Managers plan): `Sprint` with a status (planned, active, completed; one active at a time), `Task.sprintId` and `storyPoints`, a backlog, and a burndown (`burndown()` + `BurndownChart`). Completing or deleting a sprint sends its unfinished tasks to the backlog.
- **Daily updates** (`/daily-updates`, everyone; rules in `core/daily-updates.ts`, API `MockDailyUpdates`): a standup update with what was done (required), what's next and blockers (`DailyUpdate`).
  - It's about one person (`userId`) or one project's team (`projectId`), never both. At most one per person, or team, and day (`daily-update-exists`), for today or earlier (`daily-update-future`).
  - Everyone writes their own. Holders of `dailyUpdates.team` (Managers and the Admin by default) also write them for an active engineer or Tech Support member, or for a project's team, and see everyone's. The person, or the team, is notified.
  - Others see the updates they wrote, the ones about them and their projects' team updates (`canSeeDailyUpdate`); `loadAll()` leaves out the rest, and the API calls those "not found". Only the author or a Manager changes or deletes one (`canEditDailyUpdate`).
  - The page groups them by day, filters by day and by whose, and reminds people who haven't posted today. A person or project with daily updates counts as history, so it can't be deleted.
- **Requirements** keep a Priority id from master data, and show how many tasks implement them. The Excel import (`core/export/excel-reader.ts`) refuses oversized files, zip bombs and huge sheets (`IMPORT_LIMITS`: 10 MB file, 50 MB unzipped, 5000 rows, 100 columns).
- **Business rules fixed after review** (both in the mock and the backend, with tests):
  - Rejecting a task takes it out of its sprint.
  - Watchers are notified only of tasks they can still see (`canSee`; `notificationsFor()` and `NotificationRules.For()` take the project's team).
  - Restoring a deleted task is refused when it's a subtask whose parent is gone or final (`restore-parent-closed`), or an active task with a person who was deactivated (`restore-assignee-inactive`). A restored task whose people have another task in progress comes back On Hold.
  - A repeating task's next one is due on the first step (7 days, or a month, after the due date) that isn't in the past.
  - SOPs: only a draft or rejected SOP is submitted, and only a pending one approved or rejected (`sop-not-allowed`). Only approvers set approved or rejected through an edit; going back to draft or pending clears the approval.
  - A person's history (so they can't be deleted) also counts SOP revisions and hold/resume requests they made.
  - Tags ignore case, so a change of case alone isn't recorded as a change.
  - "Done recently" on the dashboard counts from the task's `completed` entry, not its last update.
  - The backend refuses every change but signing in or out and changing the password from someone with `mustChangePassword` (`RequirePasswordChosenMiddleware`, `password-change-required`, 403). The backend tests clear the flag on the starting accounts.
- **Decided, not changed:** Rejected and Done stay final (no reopening or resubmitting).

## Forms

- Every field says whether it's needed: a required one has `class="field-label required"` (a red star, from `styles.css`) and `aria-required="true"` on the field; an optional one has `<span class="field-optional">{{ t('common.optional') }}</span>` after its label. Checkboxes, toggles and filters have neither.
- Checks show in red under the field: `FormCheck` and `Checks` in `shared/form-check.ts` (required, length, email, job title, number range, dates). A field's message shows once it's left (`(blur)="check.touch('x')"`) or after a save is tried (`check.submit()`), with `[attr.aria-invalid]="check.invalid('x')"` and `@if (check.message('x'); as problem) { <p class="field-error" role="alert">…</p> }`. Forms have `novalidate`, and save buttons stay enabled (disabled only while saving) so a click shows what's missing.
- An API refusal about one field goes under it (`check.refuseFrom(error, { 'email-taken': 'email' }, message)`) until that field is edited (`check.edited('x')`); other refusals show above the buttons. Messages are under `validation.*` in both translation files.
- **Adding asks only for the required fields** (the user's request): optional fields are hidden in add forms and show only when editing the saved item (`@if (editing())`, the task form's `adding()`). While adding they're neither checked nor sent, and a new item starts with none of them (no pre-fill from filters, no copying in Duplicate). This covers master data (people, projects, main clients, task types, priorities, roles), tasks, meetings, requirements, SOPs, sprints and daily updates. Not covered: the calendar's quick task keeps its due date (it's the day clicked), and the split dialog keeps each subtask's hours and due date (an estimate can't be set later).
- Tick-lists of several items (people, projects, products, phases, programmes, a role's permissions) get a **Select all** box: `<app-select-all>` with `withAll()` from `shared/select-all.ts` (checked, half-checked or empty; it shows from two options). Pass only the boxes it may change: never locked or disabled ones, nor inactive people or archived entries, which stay as they are. It changes the form like ticking each box, keeping the list's own rules (a project's `productId`, the current phase), and the permissions matrix still saves once with Save.
- Adding forms have **Save & add another** (`common.saveAndAddAnother`): it saves, keeps the choices that usually repeat, empties the rest, shows `validation.addedNext` and puts the cursor in the first field. `people-section` is the reference.

## Role-based access control

- `core/permissions.ts` lists every permission (`PERMISSIONS`): the task workflow (`tasks.create`, `tasks.manage`, `tasks.work`, `trips.work`; group `workflow`, shown first), the pages (dashboard, projects, tracking, calendar, sprints, SOPs, requirements), the features (planning sprints, writing and approving SOPs, managing requirements, recording delays, scheduling meetings, bulk changes, the Excel export) and administration (master data, resetting passwords, `rbac.manage`).
- **Roles** (`Role { id, name, nameAr, active }`, Master data → Roles & permissions): Admins add, rename, archives and deletes them (`createRole`/`updateRole`/`deleteRole`, `POST/PUT/DELETE /api/roles`, else `admin-only`); others see the tab read-only.
  - Adding asks only for the name and the Arabic name, with Save & add another. Names are 2–40 characters with a letter (`validRoleName()`, `role-name-invalid`), unique ignoring case across every role's `name` and `nameAr` (`role-exists`). The id comes from the name (`roleIdFor()`: "QA Engineer" → `qa-engineer`, `-2`… when taken, `role-<n>` for an Arabic-only name).
  - A new role starts with no permissions. A role people have (active or not) can't be deleted (`role-in-use`): give them another role first, or archive it. An archived role stays with its people but can't be given anew (`role-invalid`). Deleting removes its matrix entry. The Admin role can't be changed or deleted (`role-fixed`).
  - The demo has a fifth role nobody has yet, QA Engineer (`qa-engineer`, `tasks.work` and a few pages).
- Which role has which permission is stored with the data (`PortalData.rolePermissions`, by role id), starting from `defaultRolePermissions()` (what the portal did before). The matrix shows the active roles, plus archived roles people still have.
  - Locked so nobody is locked out (`isLocked()`): the Admin column is fixed, and `rbac.manage` is the Admin role's alone. `cleanRolePermissions()` applies the locks on every save, and gives the built-in roles their workflow permissions in data saved before those existed. A save leaves out-of-list roles alone: a role left out keeps its permissions.
  - Each `User` carries `permissions`, their **effective** permissions, derived by the API from their role, the matrix and their individual settings (`effectivePermissions()`, `refreshPermissions()` in the mock; `User.Has()`/`PortalDbContext.UserHas()` in the backend), never stored by the frontend. `hasPermission(user, p)` reads it. The store reloads after a role, matrix or individual change.
  - Teams: any role change takes the person off every team. A matrix save or an individual change doesn't: teams take any role, and only who can be given a task depends on `tasks.work`/`trips.work`.
- **Individual permissions** (overrides): Admins' exceptions to one person's role, per permission: `allow`, `deny` or `inherit` (no setting). Precedence: deny > allow > the role > nothing (`permissionSource()`). Changing a role's permissions never touches them; they apply from the person's next request (the backend reads them once per request, no cache, no sign-in needed).
  - Only `rbac.manage` (any Admin) reads or changes them (`admin-only`): `userAccess`, `setPermissionOverride` (one change, optional reason, `TEXT_LIMITS.accessReason` = 300) and `resetPermissionOverrides`; routes `GET/PUT /api/users/{id}/access`, `POST /api/users/{id}/access/reset`. They return `UserAccess` (`user` with effective permissions, `roleDefaults`, `overrides`, `audit` newest first).
  - Refused: one's own account (`own-account`), any Admin and locked permissions (`canOverride()`/`isLocked()`, e.g. `rbac.manage`: `override-not-allowed`, 403), unknown permissions (`permission-invalid`), unknown states (`bad-request`). Locked permissions, and every row stored for someone who is now an Admin, are ignored (permissions go by the Admin role; role changes need no history, so such rows only come from direct database edits). Deactivated people may be changed (it applies if they're reactivated).
  - `User.hasOverrides` says who has any; only people with `masterData.manage` or `rbac.manage` get it (others get false). The People list shows "Custom access"; a person with individual permissions counts as privileged (`isPowerfulPerson()`) when they have `tasks.manage`, `masterData.manage` or `rbac.manage` that way.
  - Every change is logged (`PermissionAuditLog`: previous and new state, who, why, when). Log entries count as history, so such a person can't be deleted (`user-in-use`).
  - UI: the person page's Access section (`features/people/person-access.*`, Admins only, not on an Admin): every permission grouped like the matrix, the role default, an Inherit / Allow / Deny switch saved per click with the optional reason above the list, the effective access and its source, search (`debounced()`), "Only individual settings", a source filter, "Reset all to role defaults" (a `Modal` with an optional reason) and the change history. The Excel export's People sheet has their permissions and "Individual permissions".
- One check everywhere: `TaskStore.can(permission)` in the screens (menus via `navLinksFor()`, routes via `permissionGuard()`, buttons), and `MockDatabase.requirePermission(permission, code)` in the API, which keeps each handler's existing error code. A new page or feature gets a permission here, a default in `defaultRolePermissions()`, and `permissions.names`/`hints` in both translation files.
- Translation keys can't contain dots inside a segment (`t()` splits on dots), so `permissions.names` is nested: `names.sprints.manage`.
- The task workflow reads the four workflow permissions (`canManage()`, `canCreateTasks()` in task-workflow.ts, through the helpers in `permissions.ts`). `TaskType.doneBy` keeps its stored values: `'tech-support'` types need `trips.work` ("People who go on trips"), any other `tasks.work` ("People who do tasks"); the codes stay `tech-support-required` and `engineer-required`. The queue tabs (`queuesFor(user)`), home page (`homeUrl(user)`: `/admin` with `dashboard.view`), dashboard workload, tracking and notifications go by the permissions too.

## Profile page

- `/account` (the user menu's "My profile"): people change their own name, picture, phone, job title and bio (`updateProfile`, `setProfilePicture`). Email and role stay with the Managers and the Admin. It also shows their projects, their work and what their role allows, and links to changing the password.
- Pictures (`User.avatar`) are PNG, JPEG, WebP or GIF data URLs of at most 150 KB (`profile.ts`). The page crops and shrinks them to 256 px first (`squarePicture()` in `shared/image.ts`). `Avatar` shows the picture wherever a person appears: by `userId` when given, otherwise by name if only one person has it.

## Security (frontend)

- No HTML from data: Angular escapes bindings, and the one `[innerHTML]` use goes through `renderMarkdown()`. Files never open inside the page: images preview through a data URL, everything else downloads.
- The production build writes a hash-based Content-Security-Policy into `index.html` (`security.autoCsp` in angular.json). `public/web.config` adds `frame-ancestors 'none'`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy`, HSTS and a second Content-Security-Policy header for everything a meta tag can't or doesn't cover (pictures, fonts, styles, requests, frames). Both policies apply. When the backend runs on another address, add it to `connect-src` there.
- Hardened against hostile input, with tests in `core/data/security.spec.ts` and `shared/markdown.spec.ts`: sign-in takes the same time whether or not the email exists (a decoy hash), PBKDF2 uses 600,000 iterations and old hashes are upgraded at sign-in (`needsRehash()`), the lockout map can't be polluted with `__proto__`, and profile pictures must really be pictures.
- With the backend, the checks that matter are the server's (see "Backend"): passwords and sessions live in SQL Server, the session is an HttpOnly cookie, and the browser keeps only `{ user, token: 'cookie' }`. The frontend's own checks are for the UI, and for the mock (`start:mock`), where the data, the password hashes and the session token still sit in localStorage.

## Commands

npm is the package manager. Run these in `frontend/`.

```bash
npm start                    # ng serve → http://localhost:3000 with live reload: the local copy, on the backend (start it first)
npm run start:mock           # the same on port 3000, without the backend: MockPortalApi on localStorage and demo data
npm run build                # production build (the default) → dist/IST-Agile-Portal/browser/: what gets published, without demo data
npm run watch                # development build in watch mode
npm test                     # Vitest: watch mode in a TTY, single run otherwise
npx ng test --watch=false                                # whole suite, once
npx ng test --watch=false --include src/app/app.spec.ts  # one spec; a directory, or a source file such as src/app/app.ts, also works
npx ng test --watch=false --filter "render title"        # only tests whose suite/test name matches the regex
npx prettier --write <files>                             # format (there is no npm script)
```

- **Type checking:** `ng build` is the type-check gate. It checks every non-spec `.ts` under `src/` (including files nothing imports) and all templates. Spec files are excluded from `tsconfig.app.json`, so only `ng test` compiles them (through `tsconfig.spec.json`).
- **Production budgets:** initial bundle 500 kB warning / 1 MB error; each component stylesheet 4 kB warning / 8 kB error.
- **Not configured:** linting (no `lint` target, ESLint not installed) and e2e tests (no `e2e` target in angular.json).
- **Audit tooling** lives in `quality-assurance/` (see its README): browser journeys and Lighthouse (`e2e/`, Playwright on the installed Chrome, with its own `package.json`; install with `npm_config_cache=D:\ISAP\npm-cache`), the API probe (`security/dast/`), load, spike, soak and concurrency scripts (`performance/load/`), and the synthetic-data generator, which only runs on the disposable `ISTAgilePortal_Perf` database. The reports of the 2026-12-15 audit are there too.
- **Prettier:** `.prettierrc` sets single quotes, print width 100 and the `angular` parser for HTML. `ng generate` output already uses this style. Files not touched since the scaffold (e.g. `src/main.ts` and the root JSON configs) fail `npx prettier --check`: they're unformatted and use CRLF line endings, while Prettier expects LF. Format only the files you change.
- **Deploying to IIS:** the build output is static files, and it calls the backend at `/api` on the same site (the cookie is SameSite=Strict, and `connect-src` allows only the site itself). So the API must be published under the same address, for example as an IIS application at `/api` with the ASP.NET Core Hosting Bundle, with `ConnectionStrings:Portal` pointing at the server's database. The app is published at https://istproject.istegy.com/ (IIS 10), without the demo data (see "Local copy and published build").
  - **The published site is one IIS site** (the user's request): `dotnet publish src/IstAgilePortal.Api -c Release -r win-x64 --self-contained false -o <folder>` gives all of it. The `PublishFrontend` target in `IstAgilePortal.Api.csproj` (after Publish; `-p:SkipFrontend=true` skips it) runs `npm ci` if `node_modules` is missing and `npm run build` into `obj/frontend-build`, then copies the build into the publish's `wwwroot` (without the frontend's `web.config`) and writes `wwwroot/version.txt` (the publish time, for checking which copy a server serves). `appsettings.Development.json` is never published (`CopyToPublishDirectory="Never"`). The backend serves it (`Infrastructure/SiteFiles.cs`, `app.UseSite()` in `Program.cs`, only when `wwwroot/index.html` exists): every path outside `/api` is a file of the build or else `index.html` (GET/HEAD without an extension, status 200), with the frontend's security headers (the same CSP as `public/web.config`; change both together), `no-cache` on `index.html` and a year's cache on hashed names. `/api` keeps its own headers and JSON answers. Tests: `SiteHostingTests`. The package has two folders, `site/` and `database/` (the SQL Server 2022 backup `backup/ISTAgilePortal.bak`, the scripts, `deploy.ps1`, `docs/`), plus `DEPLOYMENT.md`, the guide for the company's IT.
  - `DEPLOYMENT.md` (repository root) is the guide for the company's IT: IIS, the Hosting Bundle, the database, the settings, checks and troubleshooting. The package for them is the frontend build, the backend published with `dotnet publish -c Release -r win-x64 --self-contained false` (without `appsettings.Development.json`), `database/` and the guide.
  - Behind IIS the API is the application at `/api`, which IIS hands over as `PathBase`: `Program.cs` puts it back in front of the path before routing, since the routes say `api/` themselves (`IisHostingTests`). The backend's own `web.config` stops the site's 404 page (`existingResponse="PassThrough"`) and custom headers from applying to the API.
  - Publishing means uploading the contents of `dist/IST-Agile-Portal/browser/`. The zip in `dist/IST-Agile-Portal/` has them in a `browser/` folder.
  - `public/web.config` is copied into the build. It makes `index.html` the 404 page (`httpErrors` with `responseMode="ExecuteURL"`), so refreshes and deep links work, with status 200. A standard IIS install has everything it needs.
  - Don't switch to a URL Rewrite `<rewrite>` rule. The first deploy used one, and every request to istproject.istegy.com failed with 500. That's what IIS does when the module isn't installed (500.19, 0x8007000d).
  - For a sub-path, build with `--base-href /path/` and change the error page's `path` to match.
  - XML comments can't contain `--`: a double hyphen there breaks IIS with a 500.19 error.
  - A build first empties `dist/IST-Agile-Portal/`, so it deletes any zip saved there. To build without touching it, pass `--output-path` with another folder.
  - To test a build locally, run it in IIS Express, which comes with Visual Studio: `"C:\Program Files\IIS Express\iisexpress.exe" /config:<file> /site:<name>`. Its template config (`config\templates\PersonalWebServer\applicationhost.config`) includes URL Rewrite. To behave like a server without it, remove the `rewrite` section group and the `RewriteModule` entries.
- **Version control:** deliberately none for now. The project will be added to TFS once the backend exists. Don't run `git init` or add remotes. `.gitignore` is kept for later.

## Database

- SQL Server 2025 Express runs on the development PC as `.\SQLEXPRESS` (installed on D:, Windows authentication). The database is `ISTAgilePortal`.
- `database/scripts/` is the source of truth: `01-create-database.sql`, `02-schema.sql` (41 tables, keys, relations, checks, indexes), `03-reference-data.sql` (roles, permissions, the starting matrix, phases, working days), `04-starting-data.sql` (the published site's starting data: people with the password `123456` hashed, master data, empty teams). `database/deploy.ps1` runs them (`-Server`, `-Recreate`); on a database that already has its tables it runs only `scripts/upgrade/*.sql` in name order. `-TestData` (new databases only) runs `scripts/test-data/05-test-data.sql` in place of `04-starting-data.sql`: a copy of the dev database's data for the company's IT to test with (the user asked for it to go in the deployment package), written by `database/tools/export-test-data.ps1` (every table but sessions, failed sign-ins and emails; everyone gets the starting password and `MustChangePassword`; `-Anchor` moves the dates instead of keeping them). It holds real names, so `scripts/test-data/` is git-ignored: regenerate it before building a package.
- `database/scripts/upgrade/` holds additive, re-runnable scripts (`IF OBJECT_ID(...) IS NULL` guards) for databases created before a schema change; `02-schema.sql` has the same tables for new ones, so keep both in step. `2026-12-13-permission-overrides.sql` adds `UserPermissionOverrides` (one row per person and permission: `Effect` 'allow'/'deny', `GrantedById`, `Reason` up to 300, `CreatedAt`/`UpdatedAt`; cascades with the person) and `PermissionAuditLog` (identity `Id`, `TargetUserId`, `PermissionCode`, `PreviousState`/`NewState` 'inherit'/'allow'/'deny', `ChangedById`, `Reason`, `ChangedAt`). `2026-12-15-several-admins.sql` drops `UX_Users_OneAdmin`. `2026-12-16-project-completion.sql` adds `Projects.CompletedAt`/`CompletedById` (FK to `Users`, `ON DELETE SET NULL`) and `CK_Projects_Completed`. `2026-12-20-email.sql` adds `TaskAssignees.NextReminderAt`/`ReminderStage` (with the filtered index `IX_TaskAssignees_NextReminder`) and the `EmailOutbox` table. `2026-12-23-auto-close-off.sql` turns AUTO_CLOSE off. `2026-12-27-related-projects.sql` adds `ProjectLinks` (`ProjectId`, `RelatedProjectId`, `CreatedAt`, `CreatedById`; cascades from the first project only, since SQL Server allows one cascade path, so the backend deletes the other side's row) and the empty column `Projects.CreatedFromId` (self FK without cascade, `CK_Projects_NotOwnOrigin`, filtered index). The test factory runs only the four numbered scripts.
- `04-starting-data.sql` was generated from the frontend's `createStartingData()`. If that changes, regenerate it (export the data with a temporary spec, as `xlsx` files are checked) rather than editing by hand.
- Conventions: string ids as in the frontend (task ids `IST-<n>` from the `TaskNumbers` sequence, never reused); UTC `datetime2(3)`; `date` and `time(0)` for days and times of day; nothing with history is deleted (people deactivated, master data archived, tasks marked `DeletedAt`); cascades only to rows owned by their parent. The collation is case-insensitive, so unique names ignore case.
- `SopRevisions` has its own identity `Id`, because submitting, approving or rejecting an SOP adds a revision without a new version.
- A task's people are `TaskAssignees` (`TaskId`, `UserId`, `Seq`, `AddedAt`, `AddedById`, `ConfirmedAt`), and a timeline entry's people are `ActivityAssignees` (`Previous` 0 for the new set, 1 for the old one). `Tasks.AssigneeId` and `TaskActivities.AssigneeId`/`PreviousAssigneeId` are gone.
- `database/scripts/upgrade/` holds re-runnable scripts for databases created before a schema change, run with `sqlcmd -S .\SQLEXPRESS -E -C -I -d ISTAgilePortal -i <file>` (`-I` for the indexed view). `2026-12-13-shared-tasks.sql` adds the shared tasks and moves the old assignees over. Stop the old backend first. Every new schema change gets one, kept the same as `02-schema.sql`.
- Rules the database enforces itself: one task in progress per person (the indexed view `PeopleInProgress` with `UX_PeopleInProgress`, over `TaskAssignees` where the person confirmed and the task is In Progress), one active sprint, one daily update per person or team and day, the assignee matching the status, and the frontend's exact values for every fixed list (CHECK constraints).
- `database/docs/IST-Agile-Portal-Database-Design.docx` has the diagrams (overview ERD, one per area, task statuses, sign-in), every relationship and the data dictionary. It's generated from the installed database by `database/docs/generator/` (see its README): rebuild it after a schema change.

## Backend

- `backend/IstAgilePortal.slnx`: `src/IstAgilePortal.Api` (ASP.NET Core, .NET 10, controllers, EF Core 10 on SQL Server) and `tests/IstAgilePortal.Api.Tests` (xUnit integration tests through `WebApplicationFactory`).
- The .NET 10 SDK is installed in `D:\ISAP\dotnet` (not on PATH; C: is nearly full). Run it as `D:/ISAP/dotnet/dotnet.exe` with `NUGET_PACKAGES=D:\ISAP
uget-packages` and `DOTNET_CLI_HOME=D:\ISAP\dotnet-home`, so nothing lands on C:.
- `dotnet build`, `dotnet test` (rebuilds the `ISTAgilePortal_Tests` database from `database/scripts` each run; tests share it and run in one collection, so use separate people or data per test), `dotnet run --project src/IstAgilePortal.Api` (http://localhost:5205).
- `Data/Entities.cs` and `Data/PortalDbContext.cs` map to `02-schema.sql` without migrations: change the script, the entity and the mapping together. `Task` is `TaskItem` in C#.
- `Contracts/Models.cs`: the JSON is field for field `models.ts`. Times are written like `toISOString()` (`Map.Iso`, always milliseconds and `Z`, since the frontend compares ISO strings), days `yyyy-mm-dd`, times `HH:mm`.
- Errors are `ApiException(code)` → `{ code, params }` with the frontend's `ErrorCode`s; the status comes from the code (`ApiException.Status`). Never send English text or exception details.
- Security: sign-in sessions are an HttpOnly, SameSite=Strict `ist_session` cookie holding a random 256-bit token; `UserSessions` stores only its SHA-256 (8 h idle, 7 days at most). Every POST/PUT/DELETE must carry the `X-IST-Client` header (`RequireClientHeaderMiddleware`, against cross-site requests). Passwords use the same PBKDF2 format as `passwords.ts`. The acting user is `CurrentUser.Actor`; permissions go through `CurrentUser.RequireAsync(permission, code)`.
  - Hardening (`Program.cs`): sign-in and password changes are rate limited per IP (`SessionController.SignInPolicy`, `Security:SignInPermitPerMinute`, 20 by default, 429 `too-many-attempts`; the test factory raises it), on top of the per-email lockout. Request bodies are capped at 2 MB, Kestrel sends no `Server` header, the security headers are added in `Response.OnStarting` (so error answers keep them), and `/api/demo/*` is refused before its body is read when `Portal:DemoMode` is off.
  - Performance: a non-manager's visible tasks are `DataScope.RelatedTaskIds()` (a UNION of their assignments, tasks they created and their projects' tasks), used by `GET /api/data` and the scope. Don't turn it back into an `OR` with `Assignees.Any(...)`: SQL Server then checks `TaskAssignees` once per task in the database. Lists of tasks' children (activity, attachments) filter by a subquery of the visible ids, never by a list of ids sent as parameters.
- The whole `PortalApi` is ported; `HttpPortalApi` in the frontend lists every route.
  - `SessionController` (sign-in, sign-out, password, profile), `DataController` (`GET /api/data` with the visibility rules, due-soon and overdue reminders, marking notifications read), `MasterDataController` (master data, permissions, password resets).
  - `TasksController` (create, edit, delete and restore within 10 minutes, the workflow actions, comments, questions and answers) and `TaskDetailsController` (`api/tasks/{id}/…`: entries, checklist, links, watching, time, plan, attachments, subtasks).
  - `PlanningControllers.cs`: sprints, SOPs, meetings, requirements (with the import), delays, daily updates.
  - `DemoController` (`api/demo`: switch user, reset), only with `Portal:DemoMode`.
- `Workflow/`: the ports of the frontend's pure rules. `TaskRules.cs` is `task-workflow.ts`, `NotificationRules.cs` is `notifications.ts`; change them together with the TypeScript. `TaskWorkspace` (scoped) holds the shared lookups, the assignment checks, the timer and `CommitAsync()` (the timeline entries and their notifications in one save). `PortalTime` gives the office's "now", "today" and working minutes in `Portal:TimeZone` (`Egypt Standard Time` by default: a Windows id, since an IANA id such as Africa/Cairo needs ICU, which Windows Server 2016/2019 lack, and the site then fails to start with 500.30).
- Putting a task in progress runs in a transaction and saves the holds of the other tasks of its people first, because of `UX_PeopleInProgress`. A row changed by someone else meanwhile gives `stale-data` (409); a missing or expired session gives `sign-in-required` (401), which signs the frontend out.
- **Emails** (`Email/`, settings `Email:` in appsettings; DEPLOYMENT.md section 5 for IT). Everything goes through the `EmailOutbox` table, written in the same save as the change, and the background `EmailWorker` (every `IntervalSeconds`, 300) queues reminders and sends a batch (`BatchSize`, 20).
  - The emails (`EmailTemplates`, English then Arabic, every value HTML-encoded): `task-assigned` to each person newly given a task (`EmailQueue.TaskEventAsync` reads the `task-assigned` notification drafts in `TaskWorkspace.CommitAsync`); `task-reminder` once, one working day (480 working minutes, `PortalTime.AddWorkingMinutes`) later if they haven't confirmed; `manager-alert` one more working day later, to whoever assigned them if they still have `tasks.manage`, else every active manager; `task-thanks` to everyone on a task marked Done (entry `completed`); `project-thanks` when a project is completed (`ProjectCompletedAsync`: team plus everyone with a task on it, not the actor). The frontend has no part in it.
  - Reminders: the assignment row stores when the next one is due (`NextReminderAt`, `ReminderStage` 0/1/2), so the job only seeks the filtered index. Confirming clears it; a row that's no longer waiting (confirmed, removed, task done or deleted, person deactivated) is cleared when found. Each step is claimed with a conditional update, so two copies of the API never send it twice.
  - Sending (`EmailJobs.SendDueAsync`): rows are claimed (`ClaimedUntil`, 10 minutes) with `UPDATE TOP(n) … OUTPUT`, then read afresh (`ChangeTracker.Clear()`); a failure waits 5 min, 30 min, 2 h, 6 h, then `FailedAt`. Rows older than `KeepDays` (90) are pruned.
  - Modes (`EmailSenders`): `Off` (the default: nothing is queued), `Folder` (`.eml` files; the local copy, `appsettings.Development.json`, folder `emails/`, git-ignored: never real email from the dev PC), `Graph` (Microsoft 365, client credentials, token cached) and `Smtp` (on-site Exchange). A mode with a missing setting leaves email off and logs why (`EmailOptions.Problem()`). Secrets only in the server's settings.
  - Measured on `ISTAgilePortal_Perf` (100k tasks, 30k waiting reminders): the reminder lookup ~4 ms, the claim and the prune under 1 ms of CPU.
- Tests: `SessionTests`, `SecurityTests` (every route needs a session, every change the client header, the rate limit, the headers on errors), `DataScopeTests`, `MasterDataTests`, `RolesTests`, `PermissionOverrideTests`, `DetailsTests`, `ProjectCompletionTests`, `RelatedProjectsTests`, `WorkflowTests`, `SharedTaskTests`, `PlanningTests`, `EmailTests` (the factory uses Folder mode with the worker off and runs `EmailJobs` by hand), `IisHostingTests`, and `DemoTests` (its own `DemoApiFactory` and database `ISTAgilePortal_DemoTests`, resetting with `demo-data.json`, the exported `createSeedData()`; regenerate it when the seed data changes).

## Architecture

- `src/app/core/models.ts`: the data contract. The screens, the demo data and the future backend all share it.
  - Master data: users, products, projects, main clients (`Client`), task types, priorities, settings.
  - Work: tasks (with their timer fields, the engineer's `request`, and a trip's `dueTime` and `location`) and their activity, notifications.
  - A notification's `subject` says what `subjectId` is: a task, a meeting, an SOP or a project.
  - `Task.type` and `Task.priority` hold master data ids. `Task.assigneeIds` are whoever has the task (engineers, or Tech Support for a trip), and `Task.confirmedIds` those of them who confirmed. Activity entries carry `assigneeIds` and `previousAssigneeIds`. `Notification.assigneeId` stays single (the first person).
- `src/app/core/data/portal-api.ts`: the abstract `PortalApi`, the only boundary between the screens and the data source.
  - It's split by domain (interface segregation): `SessionApi`, `MasterDataApi`, `TaskApi`, `NotificationApi`, `SopApi`, `MeetingApi`, `RequirementApi` and `DelayApi`. `PortalApi` extends them all; the abstract class of the same name is the DI token (declaration merging). Add a new method to its domain's interface, or a new interface for a new domain.
  - `MockPortalApi` implements it on localStorage with ~150 ms simulated latency (`MOCK_LATENCY_MS`). It's only a facade: each call goes to its domain's handler in `core/data/mock/` (`mock-session`, `mock-master-data`, `mock-tasks`, `mock-sops`, `mock-meetings`, `mock-requirements`, `mock-delays`).
    - The handlers share one `MockDatabase` (`mock-database.ts`): the stored data, saving, ids, the latency and the acting user (`actor()`, `requireAdmin()`). Always read `db.data` afresh, since a reset replaces it.
    - `task-journal.ts` writes the timeline entries and their notifications (`commit()`). `validation.ts` holds the pure input checks (`requireText`, `validDueDate`, `uniqueName`…).
  - In the local copy, the storage key is `DEMO_DATA_STORAGE_KEY`, currently `ist-agile-portal.data.v18`. Bump its version whenever the seed data changes, or browsers keep the old data. The published build uses `PUBLISHED_DATA_STORAGE_KEY` (see "Local copy and published build"). Password hashes are stored beside the data (`StoredData.passwords`) and are never returned by any method.
  - Data saved by an older version is filled in when it's read (`defaults.ts`, `normalize()` in `mock-database.ts`), so new fields don't need a new storage key. Add a default there for every new field.
  - A save that doesn't fit in the browser's storage is undone and refused with `storage-full`. Another tab's save reloads this tab (`onExternalChange`).
  - Text people type has limits (`TEXT_LIMITS` in `limits.ts`), checked by the API (`text-too-long`) and set as `maxlength` in the forms. New or changed due dates can't be in the past (`due-date-past`).
  - It enforces the workflow rules. It takes the acting user from `Session`, the way a server reads a login token.
  - Its private `commit()` saves the new activity entries and creates their notifications in the same save, the way the backend will. Everyone's notifications are stored, but `loadAll()` returns only the signed-in user's, newest first.
  - Every command returns a `TaskChange`: the task, the activity it added, and `others`, any further tasks it changed (such as the task that went on hold when another one started).
  - Refusals are `PortalApiError`s that carry a **code** (`ErrorCode`), never English text. The UI turns a code into a message with `I18n.error()`. The real backend should return the same codes.
  - `app.config.ts` binds `portalApiProvider` from `portal-api.provider.ts`, which is `HttpPortalApi`. The `mock` configuration replaces that file with `portal-api.provider.mock.ts` (`MockPortalApi`), so the mock stays out of the published bundle.
  - `HttpPortalApi` (`http-portal-api.ts`) calls the backend with `fetch` (same-origin cookie, the `X-IST-Client` header on every change) and turns `{ code, params }` back into `PortalApiError`s: unknown codes become `unknown`, a network failure `offline`, a 401 signs out. Its `onExternalChange` checks again every 60 s and when the tab becomes visible. A new `PortalApi` method needs a route in the backend, a call here and a handler in the mock.
- `src/app/core/data/seed-data.ts`: the demo data.
  - Users: the IST team (Manager Islam Tarek; engineers Marawan Ali, Karim Ehab, Ahmed El-Gabry, and Adham Hegazy (new: on no team and with no demo tasks yet); Tech Support Blal Eid, Ahmed Nasser), plus the one `Admin` account.
  - Products: Forwarding, Shipping, Fleet and Yard (`DEMO_PRODUCTS`, ids such as `pr-fleet`).
  - Projects (`DEMO_PROJECTS`): named after the project folders in `C:\IST\TFS`, with ids such as `p-fleet-eagle-trans`.
    - Eagle Trans's projects: ForwardingEagleTrans, FleetEagleTrans, ShippingEagleTrans.
    - Egyco's: FleetEgyco, YardEgyco.
    - The rest have no main client, e.g. TokyoMarine or ForwardingNautic.
    - Each has a team that includes whoever has a task on it, engineers and Tech Support (`seed-data.spec.ts` checks this). FleetEagleTrans has everyone; the others have one or two engineers. For example, TokyoMarine has Karim and Ahmed El-Gabry but not Marawan, and ForwardingUniFreight only Marawan.
    - The person-id constants (`BLAL`, `MARAWAN`…) are declared above `DEMO_PROJECTS`, which uses them. Module-level `const`s can't be read before their declaration.
  - Main clients (`DEMO_CLIENTS`): Eagle Trans (`c-eagle-trans`) and Egyco (`c-egyco`).
  - 37 tasks, with dates relative to the day they're seeded. About a third are written in Arabic.
    - 29 for engineers, one of them a follow-up.
    - 8 trips for Tech Support, in several states, each on a day and at a time, some with a place.
  - Master data: `DEMO_TASK_TYPES` (Trip is the one done by Tech Support), `DEMO_PRIORITIES` (with fixed ids such as `bug` and `medium`) and `DEMO_SETTINGS`.
  - Timers, from the `TIMERS` table: estimates and time worked. Each engineer has one task in progress, and their other confirmed tasks are on hold (`HOLDS`).
  - Two open requests for the Admin to decide (`OPEN_REQUESTS`).
  - Three shared tasks (`with:` on an `approve` step, `by:` on a `confirm` step): IST-1022 (Karim and Ahmed El-Gabry, Assigned, nobody confirmed), IST-1007 (Marawan and Ahmed El-Gabry, On Hold, only Marawan confirmed) and the trip IST-1011 (Ahmed Nasser and Blal, both confirmed, In Progress). Statuses: 9 Pending, 9 Assigned, 4 In Progress, 4 On Hold, 7 Done, 4 Rejected.
  - Notifications, built by the same rules as the API. Anything older than two days starts read, except each person's two newest, so every account has something on the bell.
  - Keep the three words apart:
    - "product" is Forwarding, Fleet and so on (`Product`);
    - "project" is a product for one company (`Project`, `projectId`);
    - "main client" is the company behind several projects (`Client`, `clientId`).
- `src/app/core/notifications.ts`: pure rules, saying who is notified of each activity entry (the table at the top of the file). A new `NotificationType` needs a `notifications.types.<type>` sentence in both translation files; the build fails without it.
- `src/app/core/export/`: the Excel export.
  - `data-export.ts`: `DataExport` builds the sheets from the store, in the current language (`sheets(now)`), and saves the file (`download()`).
  - `xlsx.ts`: `buildXlsx(sheets, options)` writes the `.xlsx` without a library. The file is a zip, stored without compression, of the Office Open XML parts, with the cells written inline.
  - Excel is strict about these parts: the elements must be in schema order, and sheet names have rules (`sheetNames()`). After changing the writer, open a real file in Excel.
    - To get one, write it to disk from a temporary spec, with `process.getBuiltinModule('node:fs')`.
    - Then open it through COM (`New-Object -ComObject Excel.Application`, hidden, read-only), and check that no repair log (`%TEMP%\error*.xml`) appears.
- `src/app/core/time-tracking.ts`: pure helpers (time worked, time left, percent used).
  - `Clock` (`clock.ts`) is a signal that ticks every 30 seconds, so countdowns update on their own.
  - `shared/task-timer.ts` draws a task's countdown.
- `src/app/core/i18n/`: everything to do with language.
  - `translations-en.ts` holds the English text and the derived key types. `translations-ar.ts` must have exactly the same keys.
  - `i18n.ts`: the `I18n` service. Besides `t()`, it formats dates (`date()`), 'HH:mm' times (`time()`), and a day with its optional time (`when()`).
  - `translated-title-strategy.ts`: browser tab titles. Routes name their title with `data.titleKey`.
- `src/app/core/task-store.ts`: `TaskStore` holds all data in signals.
  - Every change goes through `PortalApi`, and the store applies the `TaskChange` it returns.
  - `provideAppInitializer` loads the store before the first screen, so guards and pages can read it synchronously.
  - Each user sees different tasks, so call `load()` again whenever the signed-in user changes: sign-in, switch user, and sign-out all do. `deleteTask()` also reloads, because deleting marks follow-ups too.
  - The full master data lists (`users()`, `products()`, `projects()`, `clients()`, `taskTypes()`, `priorities()`) include the deactivated and archived entries: use them for names and filters.
  - For choices on new tasks, use `engineers()` (active engineers only), `activeProducts()`, `activeProjects()`, `activeClients()`, `activeTaskTypes()` and `activePriorities()`. A form editing a task also offers the archived entry the task already has.
  - `projectsById()` is what `applyFilters()` needs for the product and main client filters. It's a required argument, so a caller can't forget it.
  - `activeUsers()` feeds the sign-in and "Switch user" lists.
  - Teams:
    - `projectTeam(projectId)` gives the team: `members`, `byRole` (`groupByRole()`), and who of them can take its trips (`techSupport`) and tasks (`engineers`), by name;
    - `projectsOf(userId)` gives a person's projects;
    - `myProjectIds()` gives the signed-in user's projects;
    - `assigneeChoices(task)` gives who the signed-in user may give the task to: its `doneBy`, the `team` (a trip's creator counts as team), plus `others` for Admins only. `doneBy(typeId)` says who does a type.
  - `priorities()` come most urgent first.
  - The store is the `SortContext` that `sortTasks()` takes: the names, `priorityLevels()` and `lastActivityAt()`.
  - `settings()` holds the defaults for new tasks.
  - After loading, and after `updateUser()`, the store passes the signed-in user's fresh details to `Session.refresh()`, so the header shows edits to the Admin's own name. `TaskListState` resets only when the user's id or role changes.
- `src/app/core/task-workflow.ts`: pure rules. `availableActions(task, user, activity, project)` decides both which buttons the UI shows and what the mock API accepts. Pass `store.project(task.projectId)` as `project`. `canAssign()` holds the team rule for assigning. Change the workflow here and in its spec, nowhere else.
- `src/app/core/task-filters.ts`: pure filtering, sorting, and the queue tabs (`queuesFor(user)`, built from the workflow permissions).
- `src/app/core/session.ts` and `auth-guards.ts`: the signed-in user, remembered in localStorage.
  - `TaskStore.signIn(email, password)` checks the password through `PortalApi.signIn`.
  - The guards are `authGuard`, `permissionGuard(permission)`, `taskCreatorGuard` (creating tasks), `canEditTaskGuard` and `passwordChosenGuard`. `homeUrl(user)` is the start page: `/admin` for people with `dashboard.view`, `/tasks` for everyone else. Pages use `permissionGuard`.
- `src/app/features/login/`: the email and password form, and nothing else.
- `src/app/features/admin/`: the dashboard of the Managers and the Admin. `TaskListState.show()` lets a number open the matching filtered list. Its header has the "Export to Excel" button (`DataExport`).
- `src/app/features/tracking/`: the tracking page. Each row uses `<app-task-actions [compact]="true">` with only the `WORK_ACTIONS`, so its buttons and dialogs are the task page's.
- `src/app/features/projects/`: the Managers' Projects page (see "Projects" above).
- `src/app/features/master-data/`: the Master data page.
  - `people-section` handles people. A Manager sees Admin accounts and the other Managers locked, with the reason. Admins get the Admin role in the role select; the original Admin account shows its role as text, can't be deactivated or deleted, and says why.
  - `projects-section` handles projects: the main client and product filters, and the form with the product, the optional main client, the suggested name and the team.
  - `named-list-section` (`kind="product"` or `"client"`) handles products and main clients. Each row lists its projects and links to the projects tab, filtered.
  - `label-list-section` (`kind="type"` or `"priority"`) handles task types and priorities.
  - `settings-section` handles the defaults.
  - The sections disable what isn't allowed and say why. The rules themselves are enforced in `MockPortalApi`.
- `src/app/features/tasks/`:
  - the list page, with queue tabs, a filter bar (search, sorting, filters) and a table;
  - the details page, with the `task-actions` dialogs and the `activity-feed`;
  - the create/edit form.

  `TaskListState` keeps the list's tab, filters and sort across navigation, and resets them when the user changes. `sortBy()` serves "Sort by", `reverseSort()` the order button and `toggleSort()` the column headers. Pages are lazy-loaded. Route params arrive as signal inputs (`withComponentInputBinding()`).

- `src/app/layout/`: the frame around every signed-in page, one folder per piece, each with one job.
  - `shell/`: `Shell` only arranges the pieces (sidebar, top bar, the page's `<router-outlet>`) and holds whether the sidebar is open on small screens.
  - `sidebar/`: the navigation rail (`aside[app-sidebar]`), always shown from `lg` up and slid in by the ☰ button below that.
    - `nav-links.ts` holds which pages each role gets (`navLinksFor()`, the pure rule; add pages there) and the brand mark's target (`homeFor()`).
    - `nav-icon.ts` holds the link icons. `sidebar-footer.ts` holds the theme and language switches and the prototype note.
  - `top-bar/`: the header (`header[app-top-bar]`): ☰ button, search (`global-search.ts`), theme switch, bell, "New task" and the user menu.
  - `user-menu/`: the user's button and menu: sign out, plus the local copy's "Switch user" and "Reset demo data" (`reset-demo-dialog.ts`).
  - `notification-bell/`: the bell and its panel.
  - The sidebar and top bar use attribute selectors, so they _are_ the `<aside>` and `<header>`. A wrapper element would break `lg:sticky` and the flex layout. Their layout classes live in the component's `host`.
  - Components close their own popups on Esc and outside clicks.
- `src/app/shared/`: badges, avatar, the `<dialog>`-based `Modal` (every popup has a ✕ button; Esc closes it, a click outside never does, and the task popup works the same way), `LanguageSwitch`, `TaskTimer`, and the `localDate` and `timeAgo` pipes.
- `src/app/core/collections.ts` (`byName()`), `dates.ts` and `go-live.ts` (`classifyGoLive()`): small shared helpers. Import them rather than copying a helper into a component.
- `src/app/core/task-meta.ts`: colors for statuses and roles (their labels are translations), and `LABEL_COLORS`, the palette task types and priorities pick from (type badges use `outline`, priority badges `soft`).

## Language and right-to-left (English / Arabic)

- **Text:** never hard-code UI text.
  - Components expose `protected readonly t = inject(I18n).t` and call `t('group.key', { param })`.
  - Text with a count uses `i18n.plural(key, count)`. Arabic has six plural forms (zero, one, two, few, many, other).
  - Status labels use `i18n.status()`; role names are data (`store.roleName()`).
  - Task types and priorities are master data, not translations. Show them with `store.labelName(item)`, `typeName(id)` or `priorityName(id)`; these pick `nameAr` in Arabic, falling back to the English name. The badges do this already.
- **Keys are type-checked:** a mistyped key, or a key missing from `translations-ar.ts`, fails `ng build`.
  - Add every new entry to both files.
  - Never name a group key `other`: an object with an `other` key is treated as a plural entry.
- **Switching:** `t()` reads a signal, so templates and `computed()`s re-render when the language changes.
  - Pipes that output language-dependent text must be `pure: false`, like `localDate` and `timeAgo`.
  - Don't use Angular's `DatePipe`: it's English-only here. Use `localDate`, which formats with `Intl` (Gregorian calendar, Western digits, local-day parsing of 'yyyy-mm-dd').
- **Direction:** `I18n` sets `<html lang dir>`.
  - Use only start/end layout classes: `ms-`/`me-`, `ps-`/`pe-`, `start-`/`end-`, `text-start`/`text-end`.
  - Never use `ml-`/`mr-`/`pl-`/`pr-`/`left-`/`right-`/`text-left`/`text-right`.
  - Arrows that point a direction get `inline-block rtl:rotate-180`.
- **Text people type** (titles, descriptions, comments, questions, answers, reasons, notes) gets `dir="auto"`. Short text such as titles goes on an inline `<span>`, so it doesn't change the alignment. Text inputs get `dir="auto"` too.
- **Arabic copy is gender-neutral**, because users' gender isn't stored. Use passive forms («تم … بواسطة»), verbal nouns, and «يرجى …» instead of commands. That's why timeline sentences put the name in a `{actor}` placeholder, and the name can come last.

## Angular 22 conventions (these differ from older Angular)

- **Standalone only, no NgModules.** A component's `imports` lists what its template uses. The selector prefix is `app-`.
- **Zoneless, and OnPush by default.** `zone.js` isn't installed, and Angular 22 makes `ChangeDetectionStrategy.OnPush` the default (the old `Default` strategy is now named `Eager`). Views re-render after:
  - a signal change
  - a template event handler
  - a new input value
  - an `AsyncPipe` emission
  - a `markForCheck()` call

  Keep template state in `signal()`/`computed()`, using `toSignal()` for observables. Assigning a plain field in a subscription, timer or promise callback won't update the view.

- **No type suffixes.** `npx ng generate component features/foo` creates `foo.ts`/`foo.html`/`foo.css`/`foo.spec.ts` with `class Foo`, and `ng generate service data/foo` creates `data/foo.ts` with `class Foo`. Pipes are the exception: `time-ago-pipe.ts` holds `TimeAgoPipe`.
- **Services use `@Service()`** from `@angular/core`. This is what `ng generate service` emits, instead of `@Injectable({ providedIn: 'root' })`.
  - A `@Service` is provided app-wide automatically.
  - Use `@Service({ autoProvided: false })` to list it in a `providers` array yourself (as `MockPortalApi` does). A `factory` option also exists.
  - Constructor injection is a compile error in a `@Service` class (NG2028), so use `inject()`.
- **Strict typing is on, though `tsconfig.json` doesn't declare it.**
  - TypeScript 6 and Angular 22 default to `strict` and to strict template checking, which covers input binding types and the type of `$event`. Fix the types instead of reaching for `any` or `$any()`, or loosening the config.
  - `noPropertyAccessFromIndexSignature` is on, so index-signature reads need brackets: `params['id']`, not `params.id`.
  - The target is ES2022, so ES2023 APIs such as `findLast` fail the build.
- **Native `<select>` with `@for` options:** set `[selected]` on each `<option>`, as `task-filter-bar.html` does. A `[value]` binding on the `<select>` is applied before the options exist, so the value is lost. Reactive-forms selects (`formControlName`) don't have this problem.

## Styling (Tailwind CSS v4)

- Tailwind runs through PostCSS (`.postcssrc.json` → `@tailwindcss/postcss`) and is imported exactly once, in `src/styles.css`. There is no `tailwind.config.js`.
- `src/styles.css` is the design system. It holds:
  - the brand colors, as `--color-brand-*` tokens in `@theme`. These are placeholders: swap in the IST colors there.
  - the dark-mode surfaces, as `--color-night-*` tokens (`canvas`, `inset`, `surface`, `elevated`, `raised`, `hover`, darkest first). Write `dark:bg-night-elevated`, never `dark:bg-[#161d2b]`: no hex values in class strings. The `.dark` theme variables (`--bg-surface`…) point at the same tokens.
  - the shared classes: `.card`/`.card-elevated`, `.btn-primary`/`-secondary`/`-danger`/`-ghost`, `.field-label`/`-input`/`-hint`/`-error`, `.form-actions` (a form's button row), `.error-text` (a form's `role="alert"` message), `.notice-success` (a `role="status"` message; add its margin as a utility), `.page-title` (a page's `<h1>`), `.section-label` (small uppercase headings) and `.sort-button`.
- Use the shared class whenever an element matches one, instead of writing its utilities out again. When the same class string shows up in several templates, give it a name here.
- Tailwind only generates classes it finds written out in full in the source. Keep class strings complete, as `task-meta.ts` and `avatar.ts` do. Never build them like `bg-${color}-100`.
- `src/styles.css` also has an unlayered `:lang(ar) { letter-spacing: normal }` rule. Arabic letters join up, and the `tracking-*` utilities would pull them apart.
- **Responsive:** design for phones first, from 320px wide.
  - `styles.css` gives every grid item `min-width: 0` (base layer), so long text can't stretch a column past the screen. A flex item holding long text still needs `min-w-0` (or `max-w-full` on a `shrink-0` row of buttons).
  - On touch screens (`pointer: coarse`), the `.btn-*` classes are at least 44px high (icon buttons as wide), `.sort-button` too, and `.field-input` uses 16px text, so phones don't zoom in when it's focused. Other small buttons (tabs, segmented switches, text-link buttons) get Tailwind's `pointer-coarse:min-h-11` (or `min-h-10` inside a padded group). Mouse layouts stay as they were.
  - Wide content (tables, the task calendar) scrolls sideways inside its own `overflow-x-auto` box, never the page. Dialogs are capped at the viewport height and scroll.
  - Below `sm`, the header shows the logo without the name and the user menu without its arrow.
  - The task list is a table only from `md` up; below that it's a list of cards.
  - Below `lg`, the filter bar folds everything except search behind a "Filters (n)" button.
- Never `@import 'tailwindcss'` in a component stylesheet. It copies Tailwind's base styles and utilities into that component: 5.4 kB on the bare scaffold, already over the 4 kB component-style budget.
- To use `@apply` in a component stylesheet, start the file with `@reference "tailwindcss";`. To use the custom `@theme` tokens, reference `src/styles.css` by relative path instead; from `src/app/` that's `@reference '../styles.css';`.

## Testing

- Tests use Vitest, not Jasmine/Karma. The `@angular/build:unit-test` builder runs them in jsdom. `tsconfig.spec.json` types the Vitest globals `describe`, `it`, `expect` and `vi`. Use `vi.fn()`/`vi.spyOn()`; `jasmine.*` and a bare `spyOn` don't exist.
- Without zone.js, `fakeAsync`/`tick` throw ("zone-testing.js is needed…"). Use `await fixture.whenStable()`, or `vi.useFakeTimers()` with `vi.advanceTimersByTime()`.
- To test timers, fake only the clock: `vi.useFakeTimers({ toFake: ['Date'] })`, then `vi.setSystemTime(...)`, with `vi.useRealTimers()` in a `finally`. `mock-portal-api.spec.ts` does this.
- The test builder doesn't print a spec's `console.log` output. To see a value, put it in an `expect` that fails.
- The spec helpers live in `src/app/testing/demo-data.ts`:
  - `provideDemoData()`: the mock API on the demo data (`DEMO_DATA` set to `createSeedData`) with no latency, plus a router that accepts any URL.
  - `providePublishedBuild()`: the same, the way the published build runs (`DEMO_DATA` null): no demo data, no testing shortcuts.
  - `loadFreshDemoData()`: clears localStorage, seeds the data and loads the store. It runs signed out, so the store holds no tasks yet.
  - `signInAs(userId)`: sets the session only, enough for API-level specs.
  - `signInAndLoad(userId)`: signs in and reloads the store with that user's tasks. Use it for component specs.
  - `findButton(root, label)`
- `src/app/testing/xlsx-files.ts` reads an exported file back: `readXlsx(bytes)` unzips it and checks each checksum, and `xmlPart(files, path)` parses a part, failing on malformed XML.
  - jsdom has no `URL.createObjectURL`/`revokeObjectURL`. `data-export.spec.ts` stubs them and the link's `click()` to catch the saved file.
- After a UI action that calls the API, wait with `vi.waitFor(...)` before `fixture.whenStable()`, because `whenStable()` doesn't wait for the API's promises.
- Specs run in English. `loadFreshDemoData()` clears the saved language, and jsdom reports `en-US`.
  - For Arabic, call `TestBed.inject(I18n).setLang('ar')` before rendering, as `tasks-page.spec.ts` does.
  - If a spec fakes `navigator.language`, restore it with `vi.restoreAllMocks()` in `afterEach`.
- jsdom doesn't apply CSS, so both the phone cards and the table are in the DOM. Count rows with `tbody tr`.
- jsdom has no `<dialog>.showModal()`. `Modal` falls back to toggling the `open` attribute, so dialog content can still be queried in specs.
