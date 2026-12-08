import { PortalData } from '../app/core/data/portal-api';

/**
 * What differs between the builds. The configurations in angular.json swap environment.ts for
 * environment.development.ts or environment.mock.ts, so the type lives here.
 */
export interface Environment {
  /** The local copy's demo data and testing shortcuts; null in the published build. */
  demoData: (() => PortalData) | null;
  /** Where the backend is, without the trailing /api: '' when it's served from the same site. */
  apiUrl: string;
}
