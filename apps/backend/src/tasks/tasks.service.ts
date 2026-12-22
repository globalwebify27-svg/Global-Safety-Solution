import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';

import { TemplateEngineService } from '../email-management/template-engine.service';
import { NotFoundException, BadRequestException } from '@nestjs/common';

@Injectable()
export class TasksService {
  constructor(
    private prisma: PrismaService,
    private notificationsService: NotificationsService,
    private templateEngine: TemplateEngineService,
  ) {}

  async findAll() {
    return this.prisma.task.findMany({
      include: {
        project: true,
        assignee: true,
      },
      orderBy: { created_at: 'desc' },
    });
  }

  async findByProject(projectId: string) {
    return this.prisma.task.findMany({
      where: { project_id: projectId },
      include: {
        assignee: true,
      },
    });
  }

  async findOne(id: string) {
    return this.prisma.task.findUnique({
      where: { id },
      include: {
        project: true,
        assignee: true,
      },
    });
  }

  async create(data: any) {
    const task = await this.prisma.task.create({
      data,
      include: { assignee: true, project: true },
    });

    const assignedUserId = task.assigned_to;
    if (assignedUserId && task.project_id) {
      try {
        const project = await this.prisma.project.findUnique({
          where: { id: task.project_id },
          include: { client: true },
        });

        if (project && project.stage === 'PROJECT_CREATED') {
          await this.prisma.project.update({
            where: { id: task.project_id },
            data: { stage: 'ENGINEER_ASSIGNED' },
          });
        }

        await this.prisma.projectActivity.create({
          data: {
            project_id: task.project_id,
            action: 'Field Engineer Assigned',
            performed_by: 'Operations Manager',
            remarks: `Task "${task.title}" assigned to engineer ${task.assignee?.name || 'Staff'}`,
          },
        });

        // Send In-App Notification to assigned staff/engineer
        const clientName = project?.client?.name || project?.name || 'Project';
        await this.notificationsService.create({
          user_id: assignedUserId,
          title: '📋 New Task Assigned',
          message: `You have been assigned a new operational task "${task.title}" for ${clientName}.`,
          type: 'INFO',
          link: '/dashboard/operations',
        });
      } catch (err) {
        console.warn('[TasksService] Failed to notify/update project on task create:', err?.message);
      }
    }

    return task;
  }

  async update(id: string, data: any, actorName?: string) {
    const existing = await this.prisma.task.findUnique({
      where: { id },
      include: { assignee: true, project: { include: { client: true } } },
    });

    if (!existing) {
      throw new NotFoundException('Task not found.');
    }

    const updateData: Record<string, any> = {};
    if (data.title !== undefined) {
      const cleanTitle = String(data.title || '').trim();
      if (!cleanTitle) {
        throw new BadRequestException('Task title cannot be empty.');
      }
      updateData.title = cleanTitle;
    }
    if (data.description !== undefined) {
      updateData.description = data.description === null ? null : String(data.description).trim() || null;
    }
    if (data.priority !== undefined) {
      updateData.priority = String(data.priority || 'MEDIUM').trim();
    }
    if (data.status !== undefined) {
      updateData.status = String(data.status || 'TODO').trim();
    }
    if (data.due_date !== undefined) {
      if (!data.due_date) {
        updateData.due_date = null;
      } else {
        const parsedDue = new Date(data.due_date);
        if (isNaN(parsedDue.getTime())) {
          throw new BadRequestException('Invalid due date.');
        }
        updateData.due_date = parsedDue;
      }
    }

    let nextAssignedTo = existing.assigned_to;
    if (data.assigned_to !== undefined) {
      const cleanAssignee = data.assigned_to ? String(data.assigned_to).trim() : null;
      if (cleanAssignee) {
        const targetUser = await this.prisma.user.findUnique({
          where: { id: cleanAssignee },
          select: { id: true, name: true, is_active: true },
        });
        if (!targetUser) {
          throw new NotFoundException('Selected assignee user not found.');
        }
        if (targetUser.is_active === false) {
          throw new BadRequestException('Cannot assign task to an inactive employee.');
        }
      }
      nextAssignedTo = cleanAssignee || null;
      updateData.assigned_to = nextAssignedTo;
    }

    const isReassigned =
      data.assigned_to !== undefined && nextAssignedTo !== existing.assigned_to;

    const task = await this.prisma.task.update({
      where: { id },
      data: updateData,
      include: { assignee: true, project: { include: { client: true } } },
    });

    const performedBy = actorName || 'Super Admin';

    if (task.project_id) {
      try {
        if (
          isReassigned &&
          task.assigned_to &&
          task.project?.stage === 'PROJECT_CREATED'
        ) {
          await this.prisma.project.update({
            where: { id: task.project_id },
            data: { stage: 'ENGINEER_ASSIGNED' },
          });
        }

        const oldAssigneeName = existing.assignee?.name || 'Unassigned';
        const newAssigneeName = task.assignee?.name || 'Unassigned';

        await this.prisma.projectActivity.create({
          data: {
            project_id: task.project_id,
            action: isReassigned ? 'Task Reassigned' : 'Task Updated',
            performed_by: performedBy,
            remarks: isReassigned
              ? `Task "${task.title}" reassigned from ${oldAssigneeName} to ${newAssigneeName}`
              : `Task "${task.title}" updated (${task.status}, Priority: ${task.priority})`,
          },
        });
      } catch (err: any) {
        console.warn('[TasksService] Failed to log activity on task update:', err?.message);
      }
    }

    const clientName = task.project?.client?.name || task.project?.name || 'Project';

    if (isReassigned) {
      if (existing.assigned_to && existing.assigned_to !== task.assigned_to) {
        try {
          await this.notificationsService.create({
            user_id: existing.assigned_to,
            title: '📋 Task Reassigned',
            message: `Task "${task.title}" for ${clientName} has been reassigned to ${task.assignee?.name || 'another team member'}.`,
            type: 'INFO',
            link: '/dashboard/operations',
          });
        } catch (err: any) {
          console.warn('[TasksService] Failed to notify previous assignee:', err?.message);
        }
      }

      if (task.assigned_to) {
        try {
          await this.notificationsService.create({
            user_id: task.assigned_to,
            title: '📋 Task Assigned to You',
            message: `You have been assigned task "${task.title}" for ${clientName}.`,
            type: 'INFO',
            link: '/dashboard/operations',
          });
        } catch (err: any) {
          console.warn('[TasksService] Failed to notify new assignee:', err?.message);
        }
      }
    } else if (task.assigned_to) {
      try {
        await this.notificationsService.create({
          user_id: task.assigned_to,
          title: '📋 Task Updated',
          message: `Task "${task.title}" assigned to you has been updated.`,
          type: 'INFO',
          link: '/dashboard/operations',
        });
      } catch (err: any) {
        console.warn('[TasksService] Failed to notify assignee on task update:', err?.message);
      }
    }

    return task;
  }

  async updateStatus(id: string, status: string, actorName?: string) {
    const existing = await this.prisma.task.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Task not found.');
    }
    const cleanStatus = String(status || '').trim();
    if (!cleanStatus) {
      throw new BadRequestException('Status is required.');
    }
    const task = await this.prisma.task.update({
      where: { id },
      data: { status: cleanStatus },
      include: { assignee: true, project: true },
    });

    if (task.project_id) {
      try {
        await this.prisma.projectActivity.create({
          data: {
            project_id: task.project_id,
            action: 'Task Status Updated',
            performed_by: actorName || 'Operations Team',
            remarks: `Task "${task.title}" marked as ${cleanStatus}`,
          },
        });
      } catch (err: any) {
        console.warn('[TasksService] Failed to log activity on status update:', err?.message);
      }
    }

    return task;
  }

  async remove(id: string, actorName?: string) {
    const existing = await this.prisma.task.findUnique({
      where: { id },
      select: { id: true, title: true, project_id: true, assigned_to: true },
    });
    if (!existing) {
      throw new NotFoundException('Task not found.');
    }

    // Only delete the Task row; Project and Inspection records remain untouched.
    const deleted = await this.prisma.task.delete({
      where: { id },
    });

    if (existing.project_id) {
      try {
        await this.prisma.projectActivity.create({
          data: {
            project_id: existing.project_id,
            action: 'Task Deleted',
            performed_by: actorName || 'Super Admin',
            remarks: `Operational task "${existing.title}" was deleted.`,
          },
        });
      } catch (err: any) {
        console.warn('[TasksService] Failed to log activity on task delete:', err?.message);
      }
    }

    return deleted;
  }

  async sendTaskAssignmentEmail(id: string, recipientEmail?: string) {
    const task = await this.prisma.task.findUnique({
      where: { id },
      include: { assignee: true, project: true },
    });

    if (!task) throw new NotFoundException('Task not found.');

    const targetEmail = recipientEmail || task.assignee?.email;
    if (!targetEmail) throw new BadRequestException('Assigned engineer email is missing.');

    const result = await this.templateEngine.sendTemplatedEmail({
      templateCode: 'ENGINEER_TASK_ASSIGNMENT',
      to: targetEmail,
      context: {
        engineer_name: task.assignee?.name || 'Assigned Technician',
        task_title: task.title,
        project_name: task.project?.name || 'Field Operations',
        due_date: task.due_date ? new Date(task.due_date).toLocaleDateString('en-IN') : 'Immediate',
        priority: task.priority || 'MEDIUM',
      },
      module: 'OPERATIONS',
    });

    return { success: true, message: `Task assignment email sent to ${targetEmail}`, result };
  }
}
