import { createSeedData } from '../app/core/data/seed-data';
import { Environment } from './environment-type';

/**
 * `npm start`: the backend at http://localhost:5205 (proxy.conf.json sends /api there), with the
 * testing shortcuts. "Reset demo data" fills the database with the demo data.
 */
export const environment: Environment = {
  demoData: createSeedData,
  apiUrl: '',
};
