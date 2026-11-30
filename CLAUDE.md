# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

IST Agile Portal is an internal task-approval app for IST. Phase 1 is a **frontend-only prototype on demo data** (Angular 22, Tailwind CSS 4, Vitest, TypeScript 6). The backend and database come after the design is approved. Until then, all data access goes through one swappable seam (see Architecture).

Two standing requirements apply to every screen:

- **Bilingual.** The UI is English and Arabic, with a live switch. Arabic is laid out right-to-left. See "Language and right-to-left".
- **Responsive.** It must work from phone to desktop widths.

The workflow rules live in `src/app/core/task-workflow.ts`:

- **Roles:** Tech Support, engineers, Managers and one Admin account.
  - Wherever these rules say "an Admin", they mean a Manager or the Admin: both run the workflow and the master data (`canManage()`, `MANAGING_ROLES`). Islam Tarek is a Manager.
  - The Admin account (`u-admin`, admin@ist.example) is the one to fall back on. Only the Admin adds or changes Managers (`assignableRoles()`), and only the Admin edits the Admin account, which can't be deactivated or deleted. Nobody can be made another Admin.
  - The UI says "a Manager" for whoever decides (Arabic «المدير»). The Admin role is «مسؤول النظام».
- **Project teams:** each project has a team (`Project.memberIds`), the Tech Support members and engineers responsible for it. Managers and the Admin aren't on teams.
  - A task can only be given to someone on its project's team: when approving, reassigning, creating as an Admin, or moving an active task to another project (`canAssign()`, error `assignee-not-on-team`). Tech Support can also always go on a trip they created.
  - The **Admin account** can bypass that and pick anyone active with the right role, "for when we need it". Managers can't. The selects show the team, and for the Admin a second "Not on the team (Admin only)" group (`store.assigneeChoices()`).
  - A team with a single person for the task has that person picked already. A follow-up suggests the original's engineer only if they're still allowed.
  - Deactivating someone, deleting them or changing their role takes them off every team (`leaveTeams()` in the mock API). Reactivating doesn't put them back.
- Tech Support creates a task, which starts as **Pending Approval**. They can create tasks for any project, their own or not.
- An Admin then does one of two things:
  - approves it and assigns an engineer in the same step, so it becomes **Assigned**;
  - rejects it with a reason, so it becomes **Rejected**. This is final; there is no resubmitting for now.
- The assigned engineer confirms they received it (**In Progress**), then marks it **Done**, which is also final.
- **On Hold:** In Progress ⇄ On Hold. Only an Admin puts a task on hold (with an optional note) or back in progress.
  - The engineer can't stop or restart work on their own. Instead they ask: "Ask to put on hold" (with a reason) or "Ask to resume". They can withdraw the request.
  - An Admin approves or declines the request (declining takes an optional reason). The request is stored on the task as `request`. The Admin tasks list has a "Hold & resume requests" tab.
  - An engineer has at most one task In Progress. When an Admin puts another of their tasks in progress, the current one goes on hold, and its timeline links to the task that replaced it.
  - If the engineer confirms a task while another one is in progress, the new task waits On Hold until an Admin starts it. The button then reads "Confirm receipt".
  - Only an In Progress task can be marked done.
- The engineer can't reject a task, but can ask questions. The task's creator or an Admin answers them. Open questions don't block the task.
- An Admin can reassign an active task; the new engineer then confirms again. An Admin can also create tasks that skip approval.
- **Trips are tasks:** Tech Support's visits to client companies, on a project like any other task. Each task type says who does its tasks (`TaskType.doneBy`): engineers, or Tech Support. Trip (`trip`) is the only type Tech Support do, for now.
  - The flow is the same, but whoever takes a trip is Tech Support on the project's team, not an engineer (`tech-support-required`). "The engineer" in these rules means whoever has the task (`isAssignee()`).
  - Approving a trip suggests its creator (`suggestedEngineer()` in `task-actions.ts`).
  - A trip needs a date (`date-required`), and can have a time (`dueTime`) and a place (`location`). Other types have neither a time nor a place. `I18n.when(date, time)` writes the date and time.
  - New types are always done by engineers. "Done by" can't be changed in Master data, and a type done by Tech Support can't be deleted (`type-tech-support`). An assigned task can only change to a type done by the same people (`type-assignee-mismatch`).
  - Tech Support's task lists have an "Assigned to me" tab (`'assigned-to-me'`) for the trips they go on.
- **New task form:** the main client and project come first, then the type and priority (and a trip's date, time and place), and the title and description last. The creation date is saved automatically (`createdAt`), and shows on the task page and in the list.
- **Visibility:**
  - Tech Support sees the tasks they created or go on, and an engineer the tasks assigned to them. Both also see every task of the projects whose team they're on, in any status. An Admin sees everything.
  - `canSee(task, user, project)` and `availableActions(task, user, activity, project)` take the task's project for this. Seeing a task only through the team adds just commenting (and, for Tech Support, a follow-up of a Done task). Confirming, answering, editing and the rest stay with the engineer, the creator and the Managers.
  - Their task lists get a "My projects" tab (`'my-projects'` in `ROLE_QUEUES`, using `QueueContext.myProjectIds`). The engineer and "Created by" filters show for every role.
  - The API layer enforces this: `loadAll()` returns only visible tasks, and any other task is "not found".
- **Deleting:** an Admin can delete any task. Tech Support can delete only their own tasks, while they're still Pending Approval.
- **Done tasks** are hidden from the lists, unless "Show done tasks" or the Done status filter is on.
- **Follow-ups:** when a client asks for a change to a Done task, Tech Support (or an Admin) creates a follow-up task.
  - It's made in the New task form: tick "This is a follow-up" and choose the Done task. The "Create follow-up task" button on a Done task opens the same form with that task already chosen.
  - It then follows the normal flow. Tech Support's follow-ups need approval. An Admin's skip approval, and the Admin assigns an engineer.
  - The engineer who did the original is suggested, both when approving and on the Admin's form.
  - The two tasks link to each other: the original's timeline records the follow-up, and `followUpOf` keeps the original's ID and title, even after the original is deleted.
- **Time tracking** (`src/app/core/time-tracking.ts`):
  - The Admin sets an estimate when approving, or on the form when creating a task. The default comes from Settings (4 hours in the demo).
  - The countdown runs exactly while the task is In Progress (`workStartedAt` is set only then). It stops when the task goes on hold or is done.
  - Time belongs to the task, so after a reassignment the countdown continues from the time already worked.
- **Notifications:** the rules are the table in `src/app/core/notifications.ts`.
  - The person who acted is never notified, and each person gets at most one notification per event.
  - Deleting a task notifies its creator and its engineer.
  - The header bell shows the unread count. Opening a notification marks it read and opens its task.
  - Which other events should notify people is still to be decided.
- **Tracking** (`/tracking`, Admin and engineers):
  - The Admin sees, for each engineer, the task in progress with its live countdown, the tasks on hold, and the tasks waiting for them to confirm. From there the Admin puts tasks on hold, resumes them, and decides on requests.
  - The page also lists each Tech Support member's open requests, the questions waiting for their answer, and the trips assigned to them.
  - An engineer sees only their own card, with the confirm and request buttons.
- **Projects** (`/projects`, Managers and the Admin): one card per project, with its team, what is being worked on right now (with live countdowns), and up to five of its other open tasks.
  - Projects being worked on come first. Archived projects show only while they have open tasks.
  - It filters by name, product, main client and team member, and can show only projects with open tasks.
  - The links open the task list on the project's tasks (`TaskListState.show('all', { projectId })`). The dashboard's "Open tasks per project" rows do the same.
- **Sign-in:** email and password.
  - Every account, and anyone an Admin adds, uses the password `123456` (`DEMO_PASSWORD` in `seed-data.ts`). Passwords live only inside `MockPortalApi`.
  - The testing shortcuts exist only in the local copy, not on the published site (see "Local copy and published build"). These are the demo accounts listed on the sign-in page (a click fills in the email), the header's "Switch user" menu (no password), and "Reset demo data". The user keeps them for their own testing.
- **Local copy and published build:** `npm start` (the development configuration) runs on the demo data, with the testing shortcuts. `npm run build` (production, what gets published) has neither.
  - The published build starts with only the people and the master data, with empty project teams: no tasks or notifications. Everyone signs in with their email and password.
  - The switch is the environment file. `src/environments/environment.ts` (production) has `demoData: null`. angular.json's `development` configuration replaces it with `environment.development.ts`, whose `demoData` is `createSeedData`.
  - The `DEMO_DATA` token (`core/demo-mode.ts`) carries that, and `DEMO_MODE` (true when there is demo data) shows or hides the shortcuts. Only the development environment imports `createSeedData`, so the published bundle leaves the demo tasks out.
  - `createStartingData()` (`seed-data.ts`) is the published start.
  - The published build keeps its data under its own key, `PUBLISHED_DATA_STORAGE_KEY` (`ist-agile-portal.published.v2`). So bumping the demo's key doesn't wipe what people entered on the published site. Bump the published key only when the data's shape or the starting master data changes.
- **Managers and the Admin** sign in to the dashboard at `/admin`. It shows:
  - task counts, each opening the matching filtered list;
  - everyone's workload: the engineers, then Tech Support with their trips;
  - open tasks per project;
  - the people who can sign in, with a link to Master data;
  - an "Export to Excel" button (see "Excel export").
- **Excel export:** the dashboard's button downloads all the data as one `.xlsx` file, for the Managers to analyze later: `IST-Agile-Portal-<yyyy-mm-dd>-<HHmm>.xlsx`.
  - Sheets: Tasks, Activity, People, Projects (with their teams), Products, Main clients, Task types and Priorities.
  - Tasks has one row per task, with the names written out. That includes the project, product and main client, and who created it and has it.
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
  - The project form also sets the team, with a checkbox list each for Tech Support and engineers. Rows show the team, and warn "No engineers yet". The People tab shows each Tech Support member's and engineer's projects, read-only.
- **Master data** (`/master-data/<tab>`, Managers and the Admin). The tabs are people, projects, products, main clients, task types, priorities and settings. Put as much reference data here as possible, rather than in code.
  - People, projects, products, main clients, task types and priorities can each be added, edited and deleted.
  - Anything with history can't be deleted, because that would break the history. Instead, a person is **deactivated**, and anything else is **archived** (`active: false`).
    - A person: any tasks.
    - A project: tasks.
    - A product: projects.
    - A main client: projects.
  - Deactivated people can't sign in or be given tasks. Archived entries stay where they're used, but new tasks and projects can't use them. Their names still show on old tasks, and the filters still list them.
  - A person stays active until their active tasks (an engineer's tasks, Tech Support's trips) are reassigned. A person's role can change only while they have no history. Nobody can deactivate, delete, or change the role of their own account.
  - Task types and priorities are `Label`s: a name in English and in Arabic (`nameAr`, which falls back to English when empty) and a color from `LABEL_COLORS`. Task types also have `doneBy` (see "Trips are tasks").
  - Priorities also have a `level`. Lists show them most urgent first, sort by level, and the Admin reorders them with ↑/↓. A new priority starts at the top.
  - Settings (`PortalSettings`) hold the default estimate and the default priority. The default priority can't be archived or deleted.
  - Names are unique within each list (ignoring case), and so are emails.
  - Statuses and roles stay fixed in code, because the workflow and the permissions are built on them.
- **Task list:** a row opens on double-click or Enter, and a single click only selects it. Phone cards open with one tap.
  - **Sorting:** the filter bar's "Sort by" select and order button stay visible on every width, so the phone cards can be sorted too. Every table column header sorts as well, and both stay in step through `TaskListState.sort`.
  - The choices (`SORT_COLUMNS`): date created (the default, newest first), last activity, due date, priority, status, project, assigned to, created by, type, title and ID. A chosen column starts in its usual direction (`FIRST_SORT_DIRECTION`). The order button says it in words ("Newest first", "Most urgent first", "A to Z").
  - Names sort as the list shows them, in the current language. Priority sorts by `level`. Tasks with no due date, or nobody assigned, go last in both directions, and ties put the newest first.
  - "Last activity" is the task's latest timeline entry, comments and questions included (`store.lastActivityAt()`).

## Commands

npm is the package manager.

```bash
npm start                    # ng serve → http://localhost:4200 with live reload: the local copy, on demo data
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
- **Not configured:** linting (no `lint` target, ESLint not installed) and e2e tests (no `e2e` target).
- **Prettier:** `.prettierrc` sets single quotes, print width 100 and the `angular` parser for HTML. `ng generate` output already uses this style. Files not touched since the scaffold (e.g. `src/main.ts` and the root JSON configs) fail `npx prettier --check`: they're unformatted and use CRLF line endings, while Prettier expects LF. Format only the files you change.
- **Deploying to IIS:** the build output is static files, and each browser keeps its own data until the backend exists, so users don't share data. The app is published at https://istproject.istegy.com/ (IIS 10), without the demo data (see "Local copy and published build").
  - Publishing means uploading the contents of `dist/IST-Agile-Portal/browser/`. The zip in `dist/IST-Agile-Portal/` has them in a `browser/` folder.
  - `public/web.config` is copied into the build. It makes `index.html` the 404 page (`httpErrors` with `responseMode="ExecuteURL"`), so refreshes and deep links work, with status 200. A standard IIS install has everything it needs.
  - Don't switch to a URL Rewrite `<rewrite>` rule. The first deploy used one, and every request to istproject.istegy.com failed with 500. That's what IIS does when the module isn't installed (500.19, 0x8007000d).
  - For a sub-path, build with `--base-href /path/` and change the error page's `path` to match.
  - XML comments can't contain `--`: a double hyphen there breaks IIS with a 500.19 error.
  - A build first empties `dist/IST-Agile-Portal/`, so it deletes any zip saved there. To build without touching it, pass `--output-path` with another folder.
  - To test a build locally, run it in IIS Express, which comes with Visual Studio: `"C:\Program Files\IIS Express\iisexpress.exe" /config:<file> /site:<name>`. Its template config (`config\templates\PersonalWebServer\applicationhost.config`) includes URL Rewrite. To behave like a server without it, remove the `rewrite` section group and the `RewriteModule` entries.
- **Version control:** deliberately none for now. The project will be added to TFS once the backend exists. Don't run `git init` or add remotes. `.gitignore` is kept for later.

## Architecture

- `src/app/core/models.ts`: the data contract. The screens, the demo data and the future backend all share it.
  - Master data: users, products, projects, main clients (`Client`), task types, priorities, settings.
  - Work: tasks (with their timer fields, the engineer's `request`, and a trip's `dueTime` and `location`) and their activity, notifications.
  - A notification's `subject` is `'task'` (the only kind for now), and `subjectId` is the task's id. The bell opens `/tasks/:id`.
  - `Task.type` and `Task.priority` hold master data ids. `Task.assigneeId` is whoever has the task: an engineer, or Tech Support for a trip.
- `src/app/core/data/portal-api.ts`: the abstract `PortalApi`, the only boundary between the screens and the data source.
  - `MockPortalApi` implements it on localStorage with ~150 ms simulated latency (`MOCK_LATENCY_MS`). In the local copy, the storage key is `DEMO_DATA_STORAGE_KEY`, currently `ist-agile-portal.data.v11`. Bump its version whenever the seed data changes, or browsers keep the old data. The published build uses `PUBLISHED_DATA_STORAGE_KEY` (see "Local copy and published build"). Passwords are stored beside the data (`StoredData.passwords`) and are never returned by any method.
  - It enforces the workflow rules. It takes the acting user from `Session`, the way a server reads a login token.
  - Its private `commit()` saves the new activity entries and creates their notifications in the same save, the way the backend will. Everyone's notifications are stored, but `loadAll()` returns only the signed-in user's, newest first.
  - Every command returns a `TaskChange`: the task, the activity it added, and `others`, any further tasks it changed (such as the task that went on hold when another one started).
  - Refusals are `PortalApiError`s that carry a **code** (`ErrorCode`), never English text. The UI turns a code into a message with `I18n.error()`. The real backend should return the same codes.
  - `app.config.ts` binds it with `{ provide: PortalApi, useClass: MockPortalApi }`. The backend phase replaces that line with an HTTP implementation.
- `src/app/core/data/seed-data.ts`: the demo data.
  - Users: the IST team (Manager Islam Tarek; engineers Marawan Ali, Karim Ehab, Ahmed El-Gabry; Tech Support Blal Eid, Ahmed Nasser), plus the one `Admin` account.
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
    - `projectTeam(projectId)` gives the team split into Tech Support and engineers, by name;
    - `projectsOf(userId)` gives a person's projects;
    - `myProjectIds()` gives the signed-in user's projects;
    - `assigneeChoices(task)` gives who the signed-in user may give the task to: its `doneBy`, the `team` (a trip's creator counts as team), plus `others` for the Admin only. `doneBy(typeId)` says who does a type.
  - `priorities()` come most urgent first.
  - The store is the `SortContext` that `sortTasks()` takes: the names, `priorityLevels()` and `lastActivityAt()`.
  - `settings()` holds the defaults for new tasks.
  - After loading, and after `updateUser()`, the store passes the signed-in user's fresh details to `Session.refresh()`, so the header shows edits to the Admin's own name. `TaskListState` resets only when the user's id or role changes.
- `src/app/core/task-workflow.ts`: pure rules. `availableActions(task, user, activity, project)` decides both which buttons the UI shows and what the mock API accepts. Pass `store.project(task.projectId)` as `project`. `canAssign()` holds the team rule for assigning. Change the workflow here and in its spec, nowhere else.
- `src/app/core/task-filters.ts`: pure filtering, sorting, and the queue tabs for each role (`ROLE_QUEUES`).
- `src/app/core/session.ts` and `auth-guards.ts`: the signed-in user, remembered in localStorage.
  - `TaskStore.signIn(email, password)` checks the password through `PortalApi.signIn`.
  - The guards are `authGuard`, `roleGuard(...roles)` and `canEditTaskGuard`. `homeUrl(role)` is each role's start page: `/admin` for Managers and the Admin, `/tasks` for everyone else. Routes for the managing roles use `roleGuard(...MANAGING_ROLES)`.
- `src/app/features/login/`: the email and password form. The local copy also lists the demo accounts beside it (`DEMO_MODE`).
- `src/app/features/admin/`: the dashboard of the Managers and the Admin. `TaskListState.show()` lets a number open the matching filtered list. Its header has the "Export to Excel" button (`DataExport`).
- `src/app/features/tracking/`: the tracking page. Each row uses `<app-task-actions [compact]="true">` with only the `WORK_ACTIONS`, so its buttons and dialogs are the task page's.
- `src/app/features/projects/`: the Managers' Projects page (see "Projects" above).
- `src/app/features/master-data/`: the Master data page.
  - `people-section` handles people. A Manager sees the Admin account and the other Managers locked, with the reason.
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
- `src/app/layout/shell.ts`: the signed-in layout (header, "New task", language switch, notification bell, user switcher, reset demo data).
  - The page links depend on the role (`navLinks`).
  - On phones the links move into the user menu. Managers have five links, which fit the header only from `lg` up. With more than three links (`manyLinks`), the links show from `lg` instead of `sm`, and the app name from `xl`.
  - `notification-bell.ts` is the bell and its panel.
- `src/app/shared/`: badges, avatar, the `<dialog>`-based `Modal`, `LanguageSwitch`, `TaskTimer`, and the `localDate` and `timeAgo` pipes.
- `src/app/core/task-meta.ts`: colors for statuses and roles (their labels are translations), and `LABEL_COLORS`, the palette task types and priorities pick from (type badges use `outline`, priority badges `soft`).

## Language and right-to-left (English / Arabic)

- **Text:** never hard-code UI text.
  - Components expose `protected readonly t = inject(I18n).t` and call `t('group.key', { param })`.
  - Text with a count uses `i18n.plural(key, count)`. Arabic has six plural forms (zero, one, two, few, many, other).
  - Status and role labels use `i18n.status()`/`role()`.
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
- `src/styles.css` also holds:
  - the brand colors, as `--color-brand-*` tokens in `@theme`. These are placeholders: swap in the IST colors there.
  - the shared classes `.card`, `.btn-primary`/`-secondary`/`-danger`/`-ghost`, `.field-label`/`-input`/`-error` and `.sort-button`.
- Tailwind only generates classes it finds written out in full in the source. Keep class strings complete, as `task-meta.ts` and `avatar.ts` do. Never build them like `bg-${color}-100`.
- `src/styles.css` also has an unlayered `:lang(ar) { letter-spacing: normal }` rule. Arabic letters join up, and the `tracking-*` utilities would pull them apart.
- **Responsive:** design for phones first.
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
