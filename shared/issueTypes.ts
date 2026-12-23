// Stable keys are stored with the issue. The label is shared by the form,
// project filters and the printed report.
export const ISSUE_TYPES = {
  general: 'General',
  delay: 'Delay',
  dispute: 'Dispute',
  maintenance: 'Maintenance',
  damage: 'Damage',
  access: 'Site access or obstruction',
  coordination: 'Trade coordination',
  design: 'Drawing or specification conflict',
  scope: 'Scope change or extra work',
  conditions: 'Unforeseen site conditions',
  weather: 'Weather',
  quality: 'Defect or workmanship',
  inspection: 'Inspection or permit',
  materials: 'Material shortage or delivery',
  equipment: 'Equipment failure',
  safety: 'Safety incident or near miss',
  environmental: 'Environmental incident',
  theft: 'Theft or vandalism',
  other: 'Other',
} as const;

export type IssueType = keyof typeof ISSUE_TYPES;
export const isIssueType = (v: unknown): v is IssueType =>
  typeof v === 'string' && Object.hasOwn(ISSUE_TYPES, v);
export const issueTypeName = (v: unknown) => isIssueType(v) ? ISSUE_TYPES[v] : ISSUE_TYPES.general;
