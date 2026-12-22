export type AssignmentScope = { companyId: string; side: 'employee' | 'zone'; id: string };
export type ZoneAssignment = {
  companyId: string; employeeUid: string; zoneId: string; assignedBy: string; version: string;
};
export type AssignmentChanges = AssignmentScope & {
  add: string[]; remove: { id: string; version: string }[];
};
