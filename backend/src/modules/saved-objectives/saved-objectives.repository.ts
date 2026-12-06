import type { PrismaClient, SavedObjective } from "../../generated/prisma/client.js";

export class SavedObjectivesRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async listByOwner(params: {
    ownerUserId: string;
    page: number;
    limit: number;
  }): Promise<{ items: SavedObjective[]; total: number }> {
    const skip = (params.page - 1) * params.limit;
    const [items, total] = await Promise.all([
      this.prisma.savedObjective.findMany({
        where: { ownerUserId: params.ownerUserId },
        orderBy: [{ createdAt: "desc" }],
        skip,
        take: params.limit,
      }),
      this.prisma.savedObjective.count({
        where: { ownerUserId: params.ownerUserId },
      }),
    ]);
    return { items, total };
  }

  async findOwned(id: string, ownerUserId: string): Promise<SavedObjective | null> {
    return this.prisma.savedObjective.findFirst({
      where: { id, ownerUserId },
    });
  }

  async create(params: {
    ownerUserId: string;
    name: string;
    description: string | null;
    objectiveText: string;
  }): Promise<SavedObjective> {
    return this.prisma.savedObjective.create({
      data: {
        ownerUserId: params.ownerUserId,
        name: params.name,
        description: params.description,
        objectiveText: params.objectiveText,
      },
    });
  }

  async updateOwned(params: {
    id: string;
    ownerUserId: string;
    name?: string;
    description?: string | null;
    objectiveText?: string;
  }): Promise<SavedObjective | null> {
    const existing = await this.findOwned(params.id, params.ownerUserId);
    if (!existing) return null;
    return this.prisma.savedObjective.update({
      where: { id: params.id },
      data: {
        ...(params.name !== undefined ? { name: params.name } : {}),
        ...(params.description !== undefined ? { description: params.description } : {}),
        ...(params.objectiveText !== undefined ? { objectiveText: params.objectiveText } : {}),
      },
    });
  }

  async deleteOwned(id: string, ownerUserId: string): Promise<boolean> {
    const res = await this.prisma.savedObjective.deleteMany({
      where: { id, ownerUserId },
    });
    return res.count > 0;
  }
}
