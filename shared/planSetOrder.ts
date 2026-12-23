// A missing issue date is not evidence that a newly uploaded sheet supersedes
// a dated revision. Use this same total order for estimates and edit locks.
type PlanSetOrder = { date?: string; createdAt: number };

export function comparePlanSets(a: PlanSetOrder, b: PlanSetOrder): number {
  const dateA = a.date || '';
  const dateB = b.date || '';
  if (dateA !== dateB) return dateA < dateB ? -1 : 1;
  return (a.createdAt || 0) - (b.createdAt || 0);
}
