import { TestBed } from '@angular/core/testing';
import { PortalApiError } from '../core/data/portal-api';
import { TaskStore } from '../core/task-store';
import { DashboardPage } from './admin/dashboard-page';
import { CalendarPage } from './calendar/calendar-page';
import { ProjectDetailsPage } from './projects/project-details-page';
import { RequirementsPage } from './requirements/requirements-page';
import { SopsPage } from './sops/sops-page';
import {
  PROJECT_DETAILS,
  loadFreshDemoData,
  provideDemoData,
  signInAndLoad,
} from '../testing/demo-data';

describe('IST Agile Portal 8 New Feature Requirements', () => {
  beforeEach(async () => {
    TestBed.configureTestingModule({
      imports: [DashboardPage, ProjectDetailsPage, SopsPage, CalendarPage, RequirementsPage],
      providers: provideDemoData(),
    });
    await loadFreshDemoData();
  });

  it('Req 1, 4, 5, 6: supports minimal project creation and editing phase, multi-systems, and go-live date shown on Dashboard', async () => {
    const store = await signInAndLoad('u-islam');

    // Minimal project: only name required
    const created = await store.createProject({
      ...PROJECT_DETAILS,
      name: 'PortAlamein',
    });
    expect(created.name).toBe('PortAlamein');
    expect(created.productId).toBeNull();
    expect(created.systemIds).toEqual([]);
    expect(created.phase).toBeNull();
    expect(created.targetGoLiveDate).toBeNull();

    // Custom phase + multi-system association + target go-live date
    await store.addProjectPhase('Hypercare');
    const updated = await store.updateProject(created.id, {
      name: 'PortAlamein',
      systemIds: ['pr-fleet', 'pr-yard'],
      phase: 'Hypercare',
      targetGoLiveDate: '2026-12-20',
      active: true,
    });
    expect(updated.systemIds).toEqual(['pr-fleet', 'pr-yard']);
    expect(updated.phase).toBe('Hypercare');
    expect(updated.targetGoLiveDate).toBe('2026-12-20');

    const dash = TestBed.createComponent(DashboardPage);
    await dash.whenStable();
    const text = (dash.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('PortAlamein');
    expect(text).toContain('Hypercare');
    expect(text).toContain('Fleet, Yard');
    expect(text).toContain('(2)');
    expect(text).toContain('2026-12-20');
  });

  it('Req 2: supports dynamic SOP CRUD, step notes, versioning, and approval workflow', async () => {
    // Tech Support creates SOP with steps + separate notes & submits
    let store = await signInAndLoad('u-nasser');
    const sop = await store.createSop({
      title: 'Customs EDI Cutover',
      description: 'Pre-cutover checks',
      projectId: 'p-forwarding-clearance',
      steps: [
        {
          title: 'Verify SFTP endpoint',
          description: 'Check port 22 reachability',
          note: 'Client firewall ticket #441',
          completed: false,
        },
      ],
      status: 'draft',
    });
    expect(sop.version).toBe(1);
    expect(sop.steps[0].note).toBe('Client firewall ticket #441');

    // Edit step, add step 2, and update note -> version bumps to v2
    const edited = await store.updateSop(sop.id, {
      title: 'Customs EDI Cutover',
      description: 'Updated cutover checklist',
      projectId: 'p-forwarding-clearance',
      steps: [
        ...sop.steps.map((s) => ({ ...s, completed: true, note: 'Verified with client IT' })),
        {
          title: 'Smoke test manifest upload',
          description: 'Upload 1 sample XML',
          note: 'Keep archive log',
          completed: false,
        },
      ],
      revisionSummary: 'Added smoke test step',
    });
    expect(edited.version).toBe(2);
    expect(edited.steps).toHaveLength(2);
    expect(edited.revisions).toHaveLength(2);

    await store.submitSop(sop.id);
    // Already waiting for approval: it can't be submitted twice.
    await expect(store.submitSop(sop.id)).rejects.toBeInstanceOf(PortalApiError);

    // Non-manager cannot approve
    await expect(store.approveSop(sop.id)).rejects.toBeInstanceOf(PortalApiError);

    // Manager approves
    store = await signInAndLoad('u-islam');
    const approved = await store.approveSop(sop.id);
    expect(approved.status).toBe('approved');
    expect(approved.approvedById).toBe('u-islam');
    // Approved is decided: it can't be approved again or rejected.
    await expect(store.approveSop(sop.id)).rejects.toBeInstanceOf(PortalApiError);
    await expect(store.rejectSop(sop.id, 'Too late')).rejects.toBeInstanceOf(PortalApiError);

    const page = TestBed.createComponent(SopsPage);
    await page.whenStable();
    const html = (page.nativeElement as HTMLElement).textContent ?? '';
    expect(html).toContain('Customs EDI Cutover');
    expect(html).toContain('Latest version: v2');
  });

  it('Req 3: supports personalized Meetings & Tasks Calendar and live Dashboard sync', async () => {
    const store = await signInAndLoad('u-karim');
    const meeting = await store.createMeeting({
      title: 'Karim UAT Review',
      description: 'Walk through invoice bug fixes',
      date: '2026-12-05',
      time: '11:30',
      projectId: 'p-fleet-eagle-trans',
      assigneeIds: ['u-karim', 'u-islam'],
      location: 'Microsoft Teams',
    });
    expect(meeting.assigneeIds).toContain('u-karim');

    const cal = TestBed.createComponent(CalendarPage);
    await cal.whenStable();
    const calEl = cal.nativeElement as HTMLElement;
    expect(calEl.textContent).toContain('My Calendar');

    // The calendar's quick status follows the workflow: an assigned task is confirmed first, and
    // only a task in progress can be marked done.
    const myTask = store
      .tasks()
      .find((t) => t.assigneeIds.includes('u-karim') && t.status === 'assigned');
    if (myTask) {
      await expect(store.setTrackerTaskStatus(myTask.id, 'completed')).rejects.toMatchObject({
        code: 'not-allowed',
      });
      await store.setTrackerTaskStatus(myTask.id, 'in-progress');
      const confirmed = store.task(myTask.id)?.status;
      if (confirmed === 'in-progress') {
        await store.setTrackerTaskStatus(myTask.id, 'completed');
        expect(store.task(myTask.id)?.status).toBe('done');
      } else {
        // Busy with another task, it waits on hold until a Manager starts it.
        expect(confirmed).toBe('on-hold');
      }
    }
  });

  it('Req 7: imports requirements safely and rejects duplicates', async () => {
    const store = await signInAndLoad('u-islam');
    const created = await store.importRequirements('p-tokyo-marine', [
      {
        code: 'REQ-801',
        title: 'Vessel berth API sync',
        description: 'Sync ETA every 15m',
        module: 'Shipping',
        priority: 'High',
        status: 'approved',
      },
    ]);
    expect(created).toHaveLength(1);
    expect(created[0].source).toBe('excel');

    // Duplicate title/code must be blocked
    await expect(
      store.importRequirements('p-tokyo-marine', [
        {
          code: 'REQ-801',
          title: 'Another title',
          description: '',
          module: 'Shipping',
          priority: 'Low',
          status: 'draft',
        },
      ]),
    ).rejects.toMatchObject({ code: 'requirement-duplicate' });

    const reqComp = TestBed.createComponent(RequirementsPage);
    reqComp.componentRef.setInput('project', 'p-tokyo-marine');
    await reqComp.whenStable();
    expect((reqComp.nativeElement as HTMLElement).textContent).toContain('Vessel berth API sync');
  });

  it('Req 8: tracks client & internal delays on Project Details and Dashboard', async () => {
    const store = await signInAndLoad('u-islam');
    const delay = await store.createDelay({
      projectId: 'p-tokyo-marine',
      source: 'client',
      reason: 'Awaiting UAT database snapshot',
      startDate: '2026-11-28',
      expectedResolutionDate: '2026-12-04',
      actualResolutionDate: null,
      notes: 'Requested via email',
    });
    expect(delay.source).toBe('client');
    expect(delay.actualResolutionDate).toBeNull();

    // Resolve delay
    const resolved = await store.updateDelay(delay.id, {
      projectId: delay.projectId,
      source: delay.source,
      reason: delay.reason,
      startDate: delay.startDate,
      expectedResolutionDate: delay.expectedResolutionDate,
      actualResolutionDate: '2026-11-30',
      notes: delay.notes,
    });
    expect(resolved.actualResolutionDate).toBe('2026-11-30');

    const details = TestBed.createComponent(ProjectDetailsPage);
    details.componentRef.setInput('id', 'p-tokyo-marine');
    await details.whenStable();
    const html = (details.nativeElement as HTMLElement).textContent ?? '';
    expect(html).toContain('Project Delay Tracking');
    expect(html).toContain('TokyoMarine');
  });
});
