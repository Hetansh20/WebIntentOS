import { isKnownPermissionCode, type PermissionCode } from "@intentflow/shared";
import type {
  AuthenticatedUser,
  PermissionDecision,
  ResourceAccessInput,
} from "./permission.types.js";

export class PermissionEngine {
  evaluatePermissions(
    actor: AuthenticatedUser | undefined,
    requiredPermissions: readonly string[],
  ): PermissionDecision {
    if (!actor) {
      return {
        allowed: false,
        requiredPermissions,
        missingPermissions: requiredPermissions,
        reasonCode: "UNAUTHENTICATED",
      };
    }

    if (requiredPermissions.length === 0) {
      return {
        allowed: false,
        requiredPermissions,
        missingPermissions: [],
        reasonCode: "EMPTY_PERMISSION_POLICY",
      };
    }

    // Fail closed if any unknown permission string is requested
    const unknownPermissions = requiredPermissions.filter((p) => !isKnownPermissionCode(p));
    if (unknownPermissions.length > 0) {
      return {
        allowed: false,
        requiredPermissions,
        missingPermissions: unknownPermissions,
        reasonCode: "UNKNOWN_PERMISSION",
      };
    }

    const granted = new Set<string>(actor.permissions);
    const missingPermissions = requiredPermissions.filter((p) => !granted.has(p));

    if (missingPermissions.length > 0) {
      return {
        allowed: false,
        requiredPermissions,
        missingPermissions,
        reasonCode: "PERMISSION_DENIED",
      };
    }

    return {
      allowed: true,
      requiredPermissions,
      missingPermissions: [],
    };
  }

  evaluateAnyPermission(
    actor: AuthenticatedUser | undefined,
    candidatePermissions: readonly string[],
  ): PermissionDecision {
    if (!actor) {
      return {
        allowed: false,
        requiredPermissions: candidatePermissions,
        missingPermissions: candidatePermissions,
        reasonCode: "UNAUTHENTICATED",
      };
    }

    if (candidatePermissions.length === 0) {
      return {
        allowed: false,
        requiredPermissions: candidatePermissions,
        missingPermissions: [],
        reasonCode: "EMPTY_PERMISSION_POLICY",
      };
    }

    const unknownPermissions = candidatePermissions.filter((p) => !isKnownPermissionCode(p));
    if (unknownPermissions.length > 0) {
      return {
        allowed: false,
        requiredPermissions: candidatePermissions,
        missingPermissions: unknownPermissions,
        reasonCode: "UNKNOWN_PERMISSION",
      };
    }

    const granted = new Set<string>(actor.permissions);
    const hasAtLeastOne = candidatePermissions.some((p) => granted.has(p));

    if (!hasAtLeastOne) {
      return {
        allowed: false,
        requiredPermissions: candidatePermissions,
        missingPermissions: candidatePermissions,
        reasonCode: "PERMISSION_DENIED",
      };
    }

    return {
      allowed: true,
      requiredPermissions: candidatePermissions,
      missingPermissions: [],
    };
  }

  evaluateResourceAccess(input: ResourceAccessInput): PermissionDecision {
    const { actor, requiredOwnPermission, requiredAllPermission, resourceOwnerId } = input;
    const granted = new Set<PermissionCode>(actor.permissions);

    if (requiredAllPermission) {
      if (!isKnownPermissionCode(requiredAllPermission)) {
        return {
          allowed: false,
          requiredPermissions: [requiredAllPermission],
          missingPermissions: [requiredAllPermission],
          reasonCode: "UNKNOWN_PERMISSION",
        };
      }
      if (granted.has(requiredAllPermission)) {
        return {
          allowed: true,
          requiredPermissions: [requiredAllPermission],
          missingPermissions: [],
        };
      }
    }

    if (requiredOwnPermission) {
      if (!isKnownPermissionCode(requiredOwnPermission)) {
        return {
          allowed: false,
          requiredPermissions: [requiredOwnPermission],
          missingPermissions: [requiredOwnPermission],
          reasonCode: "UNKNOWN_PERMISSION",
        };
      }

      const isOwner = Boolean(resourceOwnerId) && resourceOwnerId === actor.userId;
      if (isOwner && granted.has(requiredOwnPermission)) {
        return {
          allowed: true,
          requiredPermissions: [requiredOwnPermission],
          missingPermissions: [],
        };
      }

      return {
        allowed: false,
        requiredPermissions: requiredAllPermission
          ? [requiredOwnPermission, requiredAllPermission]
          : [requiredOwnPermission],
        missingPermissions: granted.has(requiredOwnPermission)
          ? requiredAllPermission
            ? [requiredAllPermission]
            : ["RESOURCE_OWNERSHIP"]
          : [requiredOwnPermission],
        reasonCode: "RESOURCE_ACCESS_DENIED",
      };
    }

    return {
      allowed: false,
      requiredPermissions: requiredAllPermission ? [requiredAllPermission] : [],
      missingPermissions: requiredAllPermission ? [requiredAllPermission] : [],
      reasonCode: "PERMISSION_DENIED",
    };
  }
}
