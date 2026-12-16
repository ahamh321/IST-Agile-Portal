import { isFinal } from './task-workflow';
import type { Project, Task } from './models';

/** Marked complete (Project.completedAt). */
export function isCompleted(project: Pick<Project, 'completedAt'>): boolean {
  return project.completedAt !== null;
}

/** Takes new tasks: neither archived nor completed. */
export function takesNewWork(project: Pick<Project, 'active' | 'completedAt'>): boolean {
  return project.active && !isCompleted(project);
}

/** Its tasks that aren't Done or Rejected yet: completing it needs none. */
export function openTasksOf(projectId: string, tasks: readonly Task[]): Task[] {
  return tasks.filter((task) => task.projectId === projectId && !isFinal(task));
}

/** Its subprojects that are still open (active and not completed): completing a parent needs none. */
export function openSubprojectsOf(projectId: string, projects: readonly Project[]): Project[] {
  return projects.filter(
    (project) => project.parentId === projectId && project.active && !isCompleted(project),
  );
}
