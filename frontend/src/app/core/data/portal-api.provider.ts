import { Provider } from '@angular/core';
import { HttpPortalApi } from './http-portal-api';
import { PortalApi } from './portal-api';

/**
 * Where the data comes from: the backend. The `mock` configuration (`npm run start:mock`)
 * replaces this file with portal-api.provider.mock.ts, so the published bundle leaves the mock
 * API out.
 */
export const portalApiProvider: Provider = { provide: PortalApi, useClass: HttpPortalApi };
