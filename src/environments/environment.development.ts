import { PortalData } from '../app/core/data/portal-api';
import { createSeedData } from '../app/core/data/seed-data';

export const environment: { demoData: (() => PortalData) | null } = {
  demoData: createSeedData,
};
