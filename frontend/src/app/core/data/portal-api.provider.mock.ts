import { Provider } from '@angular/core';
import { MockPortalApi } from './mock-portal-api';
import { PortalApi } from './portal-api';

/** `npm run start:mock`: no backend, everything kept in this browser. */
export const portalApiProvider: Provider = { provide: PortalApi, useClass: MockPortalApi };
