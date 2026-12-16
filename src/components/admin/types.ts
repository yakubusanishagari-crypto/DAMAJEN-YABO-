export type DashboardTab =
  | 'overview'
  | 'analytics'
  | 'projects'
  | 'news'
  | 'legislative'
  | 'empowerment'
  | 'applications'
  | 'petitions'
  | 'gallery'
  | 'enquiries'
  | 'election'
  | 'cybersecurity'
  | 'sms_ussd'
  | 'settings';

export interface LocalActivityLog {
  id: string;
  user: string;
  action: string;
  timestamp: string;
  role: string;
}
