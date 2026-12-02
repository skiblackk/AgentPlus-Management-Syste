/**
 * Who may change whom in the team.
 *
 * These rules are pure so the server boundary is regression-tested. Agents read them
 * alongside the procedures: an administrator is a peer of other administrators and may
 * never touch an owner's role or modules, and the workspace always keeps one owner.
 */
import type { RuleViolation } from "./financeRules";

/** Why a role change is refused, or null when it is allowed. */
export function roleChangeProblem(input: {
  actorRole: string;
  targetRole: string;
  nextRole?: string;
  ownerCount: number;
}): RuleViolation | null {
  const { actorRole, targetRole, nextRole, ownerCount } = input;

  if (nextRole === "owner" && actorRole !== "owner") {
    return { code: "FORBIDDEN", message: "Only an owner can grant owner access" };
  }

  if (targetRole === "owner" && nextRole && nextRole !== "owner") {
    if (actorRole !== "owner") {
      return { code: "FORBIDDEN", message: "Only an owner can change another owner's role" };
    }
    if (ownerCount <= 1) {
      return { code: "BAD_REQUEST", message: "The workspace needs at least one owner" };
    }
  }

  return null;
}

/** Why a module grant/revoke is refused, or null when it is allowed. */
export function accessChangeProblem(input: {
  actorRole: string;
  actorUserId: number;
  targetUserId: number;
  targetRole: string;
  module: string;
  allowed: boolean;
}): RuleViolation | null {
  const { actorRole, actorUserId, targetUserId, targetRole, module, allowed } = input;

  if (targetRole === "owner") {
    return { code: "BAD_REQUEST", message: "Owners always keep full access" };
  }

  // Administrators are peers: only an owner may narrow another administrator's modules.
  if (targetRole === "admin" && targetUserId !== actorUserId && actorRole !== "owner") {
    return { code: "FORBIDDEN", message: "Only an owner can change another administrator's access" };
  }

  if (targetUserId === actorUserId && module === "team" && !allowed) {
    return { code: "BAD_REQUEST", message: "You cannot remove your own access to team settings" };
  }

  return null;
}
