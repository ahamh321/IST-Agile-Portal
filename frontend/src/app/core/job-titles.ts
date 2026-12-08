/**
 * The job titles offered when editing a person or a profile (`jobTitles.<key>` in the translation
 * files), from the top of the company down. They are only suggestions: `User.jobTitle` is free
 * text, so any other title can be typed, and the one chosen is saved as shown, in the language of
 * the moment. A job title is a position at the company; it never changes what the person may do in
 * the portal, which is their `Role`.
 */
export const JOB_TITLES = [
  // Leadership
  'ceo',
  'coo',
  'cto',
  'cfo',
  'cio',
  'generalManager',
  'departmentHead',
  // Managing work and products
  'teamManager',
  'projectManager',
  'productManager',
  'productOwner',
  'scrumMaster',
  'teamLead',
  'technicalLead',
  // Software
  'softwareArchitect',
  'seniorSoftwareEngineer',
  'softwareEngineer',
  'juniorSoftwareEngineer',
  'frontendDeveloper',
  'backendDeveloper',
  'fullStackDeveloper',
  'mobileDeveloper',
  // AI and data
  'aiEngineer',
  'machineLearningEngineer',
  'dataScientist',
  'dataEngineer',
  'dataAnalyst',
  'databaseAdministrator',
  // Infrastructure and quality
  'devOpsEngineer',
  'cloudEngineer',
  'systemAdministrator',
  'networkEngineer',
  'securityEngineer',
  'qaEngineer',
  'uiUxDesigner',
  // Clients
  'businessAnalyst',
  'implementationConsultant',
  'technicalSupport',
  'trainer',
  'accountManager',
  'salesManager',
  'salesRepresentative',
  'marketingSpecialist',
  // Running the company
  'hrManager',
  'hrSpecialist',
  'financeManager',
  'accountant',
  'procurementSpecialist',
  'legalAdvisor',
  'officeManager',
  'administrativeAssistant',
  'receptionist',
  'intern',
] as const;

export type JobTitleKey = (typeof JOB_TITLES)[number];
