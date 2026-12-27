export function getRequiredDashboardOrganizationId(
  env: Record<string, string | undefined> = process.env,
): number {
  const raw = env.DASHBOARD_ORGANIZATION_ID?.trim();
  if (!raw || !/^\d+$/.test(raw)) {
    throw new Error("DASHBOARD_ORGANIZATION_ID must be configured as a positive integer.");
  }
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error("DASHBOARD_ORGANIZATION_ID must be configured as a positive integer.");
  }
  return id;
}
