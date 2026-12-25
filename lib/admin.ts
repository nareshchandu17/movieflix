/**
 * Server-side admin email check.
 * Fails closed: if ADMIN_EMAIL is unset or empty, nobody is treated as admin.
 */
export function isAdminEmail(email?: string | null): boolean {
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const candidate = email?.trim().toLowerCase();

  if (!adminEmail || !candidate) {
    return false;
  }

  return candidate === adminEmail;
}
