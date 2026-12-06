/**
 * Strict server-side owner authorization for Scrollbound.
 *
 * Only the explicitly configured application owner (via SCROLLBOUND_OWNER_USER_ID
 * or SCROLLBOUND_OWNER_EMAIL) may trigger operations that consume Sarvam AI credits.
 * Admin status does NOT automatically grant owner privileges.
 */

export interface OwnerCheckUser {
  id?: string | null;
  email?: string | null;
}

export function isOwnerConfigured(): boolean {
  const ownerId = process.env.SCROLLBOUND_OWNER_USER_ID?.trim();
  const ownerEmail = process.env.SCROLLBOUND_OWNER_EMAIL?.trim();
  return Boolean(ownerId || ownerEmail);
}

/**
 * Checks whether the authenticated user matches the server-configured owner.
 * Fail-closed: returns false if no owner is configured or if user is missing.
 */
export function isOwner(user?: OwnerCheckUser | null): boolean {
  if (!user) return false;

  const configuredUserId = process.env.SCROLLBOUND_OWNER_USER_ID?.trim();
  const configuredEmail = process.env.SCROLLBOUND_OWNER_EMAIL?.trim().toLowerCase();

  if (!configuredUserId && !configuredEmail) {
    return false;
  }

  if (configuredUserId && user.id && user.id === configuredUserId) {
    return true;
  }

  if (configuredEmail && user.email) {
    return user.email.trim().toLowerCase() === configuredEmail;
  }

  return false;
}
