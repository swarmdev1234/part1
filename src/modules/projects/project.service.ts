import {
  getProjectsCollection,
  getProjectRepositoriesCollection,
} from '../../database/connection.js';
import { ProjectDoc } from '../../database/models/types.js';
import { generateId } from '../../utils/id.js';
import { NotFoundError } from '../../utils/errors.js';
import { CreateProjectInput, UpdateProjectInput } from './project.schemas.js';
import { createAuditLog } from '../audit/audit.service.js';

export class ProjectService {
  async createProject(userId: string, input: CreateProjectInput): Promise<ProjectDoc> {
    const projectsCollection = getProjectsCollection();
    const now = new Date().toISOString();

    const newProject: ProjectDoc = {
      _id: generateId('proj'),
      name: input.name,
      description: input.description || '',
      ownerUserId: userId,
      members: [
        {
          userId,
          role: 'owner',
          addedAt: now,
        },
      ],
      createdAt: now,
      updatedAt: now,
    };

    await projectsCollection.insertOne(newProject);

    await createAuditLog({
      userId,
      serviceId: 'swarmdev-core',
      action: 'PROJECT_CREATED',
      resourceType: 'project',
      resourceId: newProject._id,
      metadata: { name: newProject.name },
    });

    return newProject;
  }

  async listUserProjects(userId: string): Promise<ProjectDoc[]> {
    const projectsCollection = getProjectsCollection();
    return projectsCollection
      .find({
        $or: [{ ownerUserId: userId }, { 'members.userId': userId }],
      })
      .toArray();
  }

  async getProjectById(projectId: string): Promise<ProjectDoc | null> {
    return getProjectsCollection().findOne({ _id: projectId });
  }

  async updateProject(
    projectId: string,
    userId: string,
    input: UpdateProjectInput
  ): Promise<ProjectDoc> {
    const projectsCollection = getProjectsCollection();
    const now = new Date().toISOString();

    const updateFields: Partial<ProjectDoc> = { updatedAt: now };
    if (input.name !== undefined) updateFields.name = input.name;
    if (input.description !== undefined) updateFields.description = input.description;

    const result = await projectsCollection.findOneAndUpdate(
      { _id: projectId },
      { $set: updateFields },
      { returnDocument: 'after' }
    );

    if (!result) {
      throw new NotFoundError(`Project not found: ${projectId}`);
    }

    await createAuditLog({
      userId,
      serviceId: 'swarmdev-core',
      action: 'PROJECT_UPDATED',
      resourceType: 'project',
      resourceId: projectId,
      metadata: input as Record<string, unknown>,
    });

    return result;
  }

  async deleteProject(projectId: string, userId: string): Promise<void> {
    const projectsCollection = getProjectsCollection();
    const project = await projectsCollection.findOne({ _id: projectId });

    if (!project) {
      throw new NotFoundError(`Project not found: ${projectId}`);
    }

    await projectsCollection.deleteOne({ _id: projectId });
    await getProjectRepositoriesCollection().deleteMany({ projectId });

    await createAuditLog({
      userId,
      serviceId: 'swarmdev-core',
      action: 'PROJECT_DELETED',
      resourceType: 'project',
      resourceId: projectId,
      metadata: { name: project.name },
    });
  }
}

export const projectService = new ProjectService();
