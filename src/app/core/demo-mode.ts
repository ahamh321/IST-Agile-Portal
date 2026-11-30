import { InjectionToken, inject } from '@angular/core';
import { environment } from '../../environments/environment';
import { PortalData } from './data/portal-api';

/**
 * The demo data a fresh browser starts with in the local copy (`ng serve`); null in the published
 * build, whose bundle leaves it out (see environment.ts). Specs set it themselves (see
 * testing/demo-data.ts).
 */
export const DEMO_DATA = new InjectionToken<(() => PortalData) | null>('DEMO_DATA', {
  factory: () => environment.demoData,
});

/**
 * True in the local copy: the demo tasks and trips, the demo accounts on the sign-in page,
 * "Switch user" and "Reset demo data". False in the published build, which starts with only the
 * people and the master data.
 */
export const DEMO_MODE = new InjectionToken<boolean>('DEMO_MODE', {
  factory: () => inject(DEMO_DATA) !== null,
});
