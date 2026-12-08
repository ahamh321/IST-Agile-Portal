import { createSeedData } from '../app/core/data/seed-data';
import { Environment } from './environment-type';

/** `npm run start:mock`: no backend, the demo data kept in this browser (MockPortalApi). */
export const environment: Environment = {
  demoData: createSeedData,
  apiUrl: '',
};
