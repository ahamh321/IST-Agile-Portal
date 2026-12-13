import { effect, inject, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { map } from 'rxjs';

/**
 * `?edit=<id>` on a Master data tab opens that item's edit form: the Edit button on a person's,
 * main client's or product's page links here. The parameter is then dropped from the address, so
 * the same Edit button works again later. Call it from a section's field initializer.
 */
export function editFromLink<T>(
  rows: () => readonly T[],
  idOf: (row: T) => string,
  startEditing: (row: T) => void,
): void {
  const route = inject(ActivatedRoute);
  const router = inject(Router);
  const wanted = toSignal(route.queryParamMap.pipe(map((params) => params.get('edit'))), {
    initialValue: null,
  });
  effect(() => {
    const id = wanted();
    if (!id) return;
    const row = rows().find((item) => idOf(item) === id);
    if (!row) return;
    untracked(() => {
      startEditing(row);
      void router.navigate([], {
        relativeTo: route,
        queryParams: { edit: null },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    });
  });
}
