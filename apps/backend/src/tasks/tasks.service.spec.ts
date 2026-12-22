import { ExecutionContext, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { TasksController } from './tasks.controller';
import { TasksService } from './tasks.service';
import { DashboardService } from '../dashboard/dashboard.service';
import { RolesGuard } from '../auth/guards/roles.guard';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';

describe('Phase 2: Operations Task Management, RBAC & Dashboard Reflection', () => {
  let taskStore: Map<string, any>;
  let projectStore: Map<string, any>;
  let inspectionStore: Map<string, any>;
  let userStore: Map<string, any>;
  let activityStore: any[];
  let notificationStore: any[];
  let mockPrisma: any;
  let mockNotifications: any;
  let tasksService: TasksService;
  let dashboardService: DashboardService;
  let rolesGuard: RolesGuard;

  beforeEach(() => {
    userStore = new Map([
      [
        'super-admin-1',
        {
          id: 'super-admin-1',
          name: 'Super Admin',
          email: 'super@test.local',
          is_active: true,
          designation: 'Director',
          roles: [{ role: { name: 'SUPER_ADMIN' } }],
        },
      ],
      [
        'emp-1',
        {
          id: 'emp-1',
          name: 'Engineer One',
          email: 'emp1@test.local',
          is_active: true,
          designation: 'Field Engineer',
          roles: [{ role: { name: 'FIELD_ENGINEER' } }],
        },
      ],
      [
        'emp-2',
        {
          id: 'emp-2',
          name: 'Engineer Two',
          email: 'emp2@test.local',
          is_active: true,
          designation: 'Field Engineer',
          roles: [{ role: { name: 'FIELD_ENGINEER' } }],
        },
      ],
      [
        'mgr-1',
        {
          id: 'mgr-1',
          name: 'Operations Manager',
          email: 'mgr@test.local',
          is_active: true,
          designation: 'Manager',
          roles: [{ role: { name: 'ADMIN' } }],
        },
      ],
    ]);

    projectStore = new Map([
      [
        'proj-1',
        {
          id: 'proj-1',
          name: 'WO/MUZ-26/2',
          stage: 'ENGINEER_ASSIGNED',
          client: { id: 'cli-1', name: 'Shalimar Feeds' },
        },
      ],
    ]);

    inspectionStore = new Map([
      [
        'insp-1',
        {
          id: 'insp-1',
          project_id: 'proj-1',
          status: 'SCHEDULED',
          engineer_id: 'emp-1',
          scheduled_date: new Date('2026-12-25T00:00:00Z'),
          updated_at: new Date(),
          client: { id: 'cli-1', name: 'Shalimar Feeds' },
        },
      ],
    ]);

    taskStore = new Map([
      [
        'task-1',
        {
          id: 'task-1',
          project_id: 'proj-1',
          title: 'Electrical Hoist',
          description: 'Site inspection task',
          assigned_to: 'emp-1',
          priority: 'HIGH',
          status: 'TODO',
          due_date: new Date('2026-12-28T00:00:00Z'),
          created_at: new Date('2026-12-20T00:00:00Z'),
          updated_at: new Date('2026-12-20T00:00:00Z'),
        },
      ],
    ]);

    activityStore = [];
    notificationStore = [];

    mockPrisma = {
      task: {
        findUnique: jest.fn(async ({ where }: any) => {
          const t = taskStore.get(where.id);
          if (!t) return null;
          return {
            ...t,
            assignee: t.assigned_to ? userStore.get(t.assigned_to) || null : null,
            project: t.project_id ? projectStore.get(t.project_id) || null : null,
          };
        }),
        findMany: jest.fn(async ({ where }: any = {}) => {
          return Array.from(taskStore.values())
            .filter((t) => {
              if (where?.assigned_to && t.assigned_to !== where.assigned_to) return false;
              if (where?.project_id && t.project_id !== where.project_id) return false;
              return true;
            })
            .map((t) => ({
              ...t,
              assignee: t.assigned_to ? userStore.get(t.assigned_to) || null : null,
              project: t.project_id ? projectStore.get(t.project_id) || null : null,
            }));
        }),
        count: jest.fn(async ({ where }: any = {}) => {
          return Array.from(taskStore.values()).filter((t) => {
            if (where?.assigned_to && t.assigned_to !== where.assigned_to) return false;
            if (where?.status?.notIn && where.status.notIn.includes(t.status)) return false;
            return true;
          }).length;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const existing = taskStore.get(where.id);
          if (!existing) throw new Error('Not found');
          const updated = { ...existing, ...data, updated_at: new Date() };
          taskStore.set(where.id, updated);
          return {
            ...updated,
            assignee: updated.assigned_to ? userStore.get(updated.assigned_to) || null : null,
            project: updated.project_id ? projectStore.get(updated.project_id) || null : null,
          };
        }),
        delete: jest.fn(async ({ where }: any) => {
          const existing = taskStore.get(where.id);
          taskStore.delete(where.id);
          return existing;
        }),
      },
      user: {
        findUnique: jest.fn(async ({ where }: any) => {
          if (where.id) return userStore.get(where.id) || null;
          if (where.email) {
            return Array.from(userStore.values()).find((u) => u.email === where.email) || null;
          }
          return null;
        }),
      },
      project: {
        update: jest.fn(async ({ where, data }: any) => {
          const existing = projectStore.get(where.id);
          const updated = { ...existing, ...data };
          projectStore.set(where.id, updated);
          return updated;
        }),
      },
      projectActivity: {
        create: jest.fn(async ({ data }: any) => {
          activityStore.push(data);
          return data;
        }),
      },
      inspection: {
        count: jest.fn(async () => inspectionStore.size),
        findMany: jest.fn(async () => Array.from(inspectionStore.values())),
      },
      attendance: {
        count: jest.fn(async () => 15),
      },
    };

    mockNotifications = {
      create: jest.fn(async (payload: any) => {
        notificationStore.push(payload);
        return payload;
      }),
    };

    tasksService = new TasksService(mockPrisma, mockNotifications, {} as any);
    dashboardService = new DashboardService(mockPrisma);

    const mockUsersService = {
      findByEmail: jest.fn(async (email: string) =>
        Array.from(userStore.values()).find((u) => u.email === email) || null,
      ),
    };
    rolesGuard = new RolesGuard(new Reflector(), mockUsersService as any);
  });

  function createExecContext(handler: any, user: { email: string }): ExecutionContext {
    return {
      getHandler: () => handler,
      getClass: () => TasksController,
      switchToHttp: () => ({
        getRequest: () => ({ user }),
      }),
    } as any;
  }

  it('restricts task edit (PATCH /tasks/:id) and delete (DELETE /tasks/:id) strictly to SUPER_ADMIN', async () => {
    const reflector = new Reflector();
    const patchRoles = reflector.get<string[]>(ROLES_KEY, TasksController.prototype.update);
    const deleteRoles = reflector.get<string[]>(ROLES_KEY, TasksController.prototype.remove);
    expect(patchRoles).toEqual(['SUPER_ADMIN']);
    expect(deleteRoles).toEqual(['SUPER_ADMIN']);

    // SUPER_ADMIN allowed
    expect(
      await rolesGuard.canActivate(
        createExecContext(TasksController.prototype.update, { email: 'super@test.local' }),
      ),
    ).toBe(true);
    expect(
      await rolesGuard.canActivate(
        createExecContext(TasksController.prototype.remove, { email: 'super@test.local' }),
      ),
    ).toBe(true);

    // Non-SUPER_ADMIN (FIELD_ENGINEER and even ADMIN) blocked
    expect(
      await rolesGuard.canActivate(
        createExecContext(TasksController.prototype.update, { email: 'emp1@test.local' }),
      ),
    ).toBe(false);
    expect(
      await rolesGuard.canActivate(
        createExecContext(TasksController.prototype.remove, { email: 'mgr@test.local' }),
      ),
    ).toBe(false);
  });

  it('reassigns task in place and updates both employee dashboards without duplication', async () => {
    // Initially emp-1 has task-1 and emp-2 has 0 tasks
    const beforeEmp1: any = await dashboardService.getOverviewStats({ userId: 'emp-1' });
    const beforeEmp2: any = await dashboardService.getOverviewStats({ userId: 'emp-2' });
    expect(beforeEmp1.tasks.map((t: any) => t.id)).toEqual(['task-1']);
    expect(beforeEmp1.pendingTasks).toBe(1);
    expect(beforeEmp2.tasks).toHaveLength(0);
    expect(beforeEmp2.pendingTasks).toBe(0);

    // Reassign task-1 to emp-2 and update title
    const updated = await tasksService.update(
      'task-1',
      {
        title: 'Electrical Hoist - Plant B',
        assigned_to: 'emp-2',
        priority: 'CRITICAL',
      },
      'Super Admin',
    );

    expect(updated.title).toBe('Electrical Hoist - Plant B');
    expect(updated.assigned_to).toBe('emp-2');
    expect(taskStore.size).toBe(1); // No duplicate task created

    // Both dashboards reflect the reassignment accurately
    const afterEmp1: any = await dashboardService.getOverviewStats({ userId: 'emp-1' });
    const afterEmp2: any = await dashboardService.getOverviewStats({ userId: 'emp-2' });
    expect(afterEmp1.tasks).toHaveLength(0);
    expect(afterEmp1.pendingTasks).toBe(0);
    expect(afterEmp2.tasks.map((t: any) => t.id)).toEqual(['task-1']);
    expect(afterEmp2.pendingTasks).toBe(1);

    // Both employees notified cleanly
    expect(notificationStore.some((n) => n.user_id === 'emp-1' && n.title.includes('Reassigned'))).toBe(true);
    expect(notificationStore.some((n) => n.user_id === 'emp-2' && n.title.includes('Assigned'))).toBe(true);
  });

  it('deletes a task while leaving related Project and Inspection records unaffected', async () => {
    await tasksService.remove('task-1', 'Super Admin');

    expect(taskStore.size).toBe(0);
    expect(projectStore.has('proj-1')).toBe(true);
    expect(inspectionStore.has('insp-1')).toBe(true);
    expect(activityStore.some((a) => a.action === 'Task Deleted')).toBe(true);

    await expect(tasksService.remove('missing-task')).rejects.toThrow(NotFoundException);
  });
});
