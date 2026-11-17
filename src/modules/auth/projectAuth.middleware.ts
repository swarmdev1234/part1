import { FastifyRequest, FastifyReply } from 'fastify';
import { getProjectsCollection } from '../../database/connection.js';
import { ProjectDoc } from '../../database/models/types.js';
import { AuthorizationError, NotFoundError } from '../../utils/errors.js';

declare module 'fastify' {
  interface FastifyRequest {
    project?: ProjectDoc;
  }
}

/**
 * Middleware ensuring current user owns or is a member of the requested project
 */
export async function requireProjectAccess(
  req: FastifyRequest<{ Params: { projectId: string } }>,
  _reply: FastifyReply
): Promise<void> {
  const user = req.user;
  if (!user) {
    throw new AuthorizationError('User context required for project access');
  }

  const { projectId } = req.params;
  if (!projectId) {
    throw new NotFoundError('Project ID is required');
  }

  const projectsCollection = getProjectsCollection();
  const project = await projectsCollection.findOne({ _id: projectId });

  if (!project) {
    throw new NotFoundError(`Project not found: ${projectId}`);
  }

  const isOwner = project.ownerUserId === user._id;
  const isMember = project.members.some((m) => m.userId === user._id);

  if (!isOwner && !isMember) {
    throw new AuthorizationError(`User ${user._id} does not have access to project ${projectId}`);
  }

  req.project = project;
}

/**
 * Middleware ensuring current user is the owner of the project (for updates/deletes)
 */
export async function requireProjectOwner(
  req: FastifyRequest<{ Params: { projectId: string } }>,
  _reply: FastifyReply
): Promise<void> {
  const user = req.user;
  if (!user) {
    throw new AuthorizationError('User context required for project access');
  }

  const { projectId } = req.params;
  const projectsCollection = getProjectsCollection();
  const project = await projectsCollection.findOne({ _id: projectId });

  if (!project) {
    throw new NotFoundError(`Project not found: ${projectId}`);
  }

  if (project.ownerUserId !== user._id) {
    throw new AuthorizationError(`Only the project owner can perform this operation`);
  }

  req.project = project;
}
