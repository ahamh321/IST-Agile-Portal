import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { I18n } from '../../core/i18n/i18n';
import { TaskStore } from '../../core/task-store';
import { LabelListSection } from './label-list-section';
import { LookupListsSection } from './lookup-lists-section';
import { NamedListSection } from './named-list-section';
import { PeopleSection } from './people-section';
import { ProjectsSection } from './projects-section';
import { RolesSection } from './roles-section';
import { SettingsSection } from './settings-section';

type Section =
  | 'people'
  | 'projects'
  | 'products'
  | 'clients'
  | 'project-lists'
  | 'types'
  | 'priorities'
  | 'roles'
  | 'settings';
const SECTIONS: readonly Section[] = [
  'people',
  'projects',
  'products',
  'clients',
  'project-lists',
  'types',
  'priorities',
  'roles',
  'settings',
];

/**
 * Managers and the Admin (`/master-data/:section`): the master data the whole portal works with,
 * one tab per list, the defaults for new tasks, and what each role may open and do (Roles &
 * permissions). Statuses and the four roles stay fixed: the workflow is built on them.
 */
@Component({
  selector: 'app-master-data-page',
  imports: [
    RouterLink,
    LabelListSection,
    LookupListsSection,
    NamedListSection,
    PeopleSection,
    ProjectsSection,
    RolesSection,
    SettingsSection,
  ],
  templateUrl: './master-data-page.html',
})
export class MasterDataPage {
  /** From the route; anything unknown shows the people. */
  readonly section = input<string>();
  /** `?client=` and `?product=`: open the projects tab filtered (from the other tabs). */
  readonly client = input<string>();
  readonly product = input<string>();

  private readonly store = inject(TaskStore);
  protected readonly t = inject(I18n).t;

  protected readonly current = computed<Section>(
    () => SECTIONS.find((section) => section === this.section()) ?? 'people',
  );

  protected readonly tabs = computed(() => {
    const counts: Record<Section, number | null> = {
      people: this.store.users().length,
      projects: this.store.projects().length,
      products: this.store.products().length,
      clients: this.store.clients().length,
      'project-lists': this.store.projectLookups().length,
      types: this.store.taskTypes().length,
      priorities: this.store.priorities().length,
      roles: null,
      settings: null,
    };
    return SECTIONS.map((id) => ({
      id,
      label: this.t(`masterData.tabs.${id === 'project-lists' ? 'projectLists' : id}`),
      count: counts[id],
    }));
  });
}
