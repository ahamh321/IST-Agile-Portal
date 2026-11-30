import { PortalData } from '../app/core/data/portal-api';

export const environment: { demoData: (() => PortalData) | null } = {
  demoData: null,
};
