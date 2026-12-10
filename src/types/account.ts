export type Profile = {
  uid: string;
  email: string;
  displayName: string;
  companyId: string;
  role: 'admin' | 'employee';
  active: boolean;
  phoneNumber?: string;
  employeeId?: string;
  department?: string;
  designation?: string;
};

export type NewEmployee = {
  displayName: string;
  email: string;
  phoneNumber: string;
  employeeId: string;
  department: string;
  designation: string;
  password: string;
};
export type EmployeeAction =
  | ({ action: 'create' } & NewEmployee)
  | { action: 'update'; uid: string; displayName: string; active: boolean };
