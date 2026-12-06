import type {
  CreateSavedObjectiveRequest,
  SavedObjectiveDto,
  SavedObjectivesListData,
  UpdateSavedObjectiveRequest,
} from "@intentflow/shared";
import type { PrismaClient, SavedObjective } from "../../generated/prisma/client.js";
import type { AuthenticatedUser } from "../../engines/permissions/permission.types.js";
import type { PermissionEngine } from "../../engines/permissions/permission.engine.js";
import { AppError } from "../../errors/app-error.js";
import { SavedObjectivesRepository } from "./saved-objectives.repository.js";

function toDto(row: SavedObjective): SavedObjectiveDto {
  return {
    id: row.id,
    ownerUserId: row.ownerUserId,
    name: row.name,
    description: row.description,
    objectiveText: row.objectiveText,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export class SavedObjectivesService {
  private readonly repository: SavedObjectivesRepository;

  constructor(
    prisma: PrismaClient,
    private readonly permissionEngine: PermissionEngine,
  ) {
    this.repository = new SavedObjectivesRepository(prisma);
  }

  private assertCanUseObjectives(actor: AuthenticatedUser) {
    const decision = this.permissionEngine.evaluatePermissions(actor, ["workflows:create"]);
    if (!decision.allowed) {
      throw new AppError(
        403,
        "PERMISSION_DENIED",
        "Saved objectives require workflows:create permission.",
      );
    }
  }

  async list(params: {
    actor: AuthenticatedUser;
    page: number;
    limit: number;
  }): Promise<SavedObjectivesListData> {
    this.assertCanUseObjectives(params.actor);
    const { items, total } = await this.repository.listByOwner({
      ownerUserId: params.actor.userId,
      page: params.page,
      limit: params.limit,
    });
    return {
      items: items.map(toDto),
      pagination: {
        page: params.page,
        limit: params.limit,
        totalItems: total,
        totalPages: Math.max(1, Math.ceil(total / params.limit)),
      },
    };
  }

  async create(params: {
    actor: AuthenticatedUser;
    input: CreateSavedObjectiveRequest;
  }): Promise<SavedObjectiveDto> {
    this.assertCanUseObjectives(params.actor);
    const created = await this.repository.create({
      ownerUserId: params.actor.userId,
      name: params.input.name,
      description: params.input.description ?? null,
      objectiveText: params.input.objectiveText,
    });
    return toDto(created);
  }

  async update(params: {
    actor: AuthenticatedUser;
    id: string;
    input: UpdateSavedObjectiveRequest;
  }): Promise<SavedObjectiveDto> {
    this.assertCanUseObjectives(params.actor);
    const updated = await this.repository.updateOwned({
      id: params.id,
      ownerUserId: params.actor.userId,
      name: params.input.name,
      description: params.input.description,
      objectiveText: params.input.objectiveText,
    });
    if (!updated) {
      throw new AppError(404, "NOT_FOUND", "Saved objective not found.");
    }
    return toDto(updated);
  }

  async remove(params: { actor: AuthenticatedUser; id: string }): Promise<{ deleted: true }> {
    this.assertCanUseObjectives(params.actor);
    const deleted = await this.repository.deleteOwned(params.id, params.actor.userId);
    if (!deleted) {
      throw new AppError(404, "NOT_FOUND", "Saved objective not found.");
    }
    return { deleted: true };
  }
}
