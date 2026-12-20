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
  | 'storage'
  | 'enquiries'
  | 'townhall'
  | 'election'
  | 'cybersecurity'
  | 'settings';

export interface LocalActivityLog {
  id: string;
  user: string;
  action: string;
  timestamp: string;
  role: string;
}
