import { ConflictException, BadRequestException } from '@nestjs/common';
import { ProjectsService } from './projects.service';

describe('ProjectsService Duplicate Order Number Prevention', () => {
  let projectStore: Map<string, any>;
  let activityStore: any[];
  let mockPrisma: any;
  let projectsService: ProjectsService;

  beforeEach(() => {
    projectStore = new Map();
    activityStore = [];

    mockPrisma = {
      project: {
        findMany: jest.fn(async ({ where }: any) => {
          return Array.from(projectStore.values()).filter((p) => {
            if (where?.client_id && p.client_id !== where.client_id) return false;
            if (where?.order_number?.not === null && (p.order_number === null || p.order_number === undefined)) {
              return false;
            }
            if (where?.id?.not && p.id === where.id.not) return false;
            return true;
          });
        }),
        findFirst: jest.fn(async ({ where }: any) => {
          return (
            Array.from(projectStore.values()).find((p) => {
              if (where?.quotation_id && p.quotation_id !== where.quotation_id) return false;
              return true;
            }) || null
          );
        }),
        findUnique: jest.fn(async ({ where }: any) => projectStore.get(where.id) || null),
        create: jest.fn(async ({ data }: any) => {
          const id = `proj-${projectStore.size + 1}`;
          const row = { id, ...data };
          projectStore.set(id, row);
          return row;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const existing = projectStore.get(where.id);
          if (!existing) throw new Error('Not found');
          const updated = { ...existing, ...data };
          projectStore.set(where.id, updated);
          return updated;
        }),
      },
      projectActivity: {
        create: jest.fn(async ({ data }: any) => {
          const row = { id: `act-${activityStore.length + 1}`, ...data };
          activityStore.push(row);
          return row;
        }),
      },
    };

    projectsService = new ProjectsService(mockPrisma);
  });

  it('creates a project and trims order_number', async () => {
    const created = await projectsService.create({
      client_id: 'client-1',
      name: 'Fire Audit 2026',
      order_number: '  WO/MUZ-26/2  ',
    });

    expect(created.order_number).toBe('WO/MUZ-26/2');
    expect(projectStore.size).toBe(1);
  });

  it('blocks duplicate project creation for the same client and order_number (case/whitespace insensitive)', async () => {
    await projectsService.create({
      client_id: 'client-1',
      name: 'First Project',
      order_number: 'WO/MUZ-26/2',
    });

    await expect(
      projectsService.create({
        client_id: 'client-1',
        name: 'Duplicate Project',
        order_number: '  wo/muz-26/2 ',
      }),
    ).rejects.toThrow(ConflictException);

    expect(projectStore.size).toBe(1);
  });

  it('allows multiple projects for the same client when order_number differs or is empty', async () => {
    await projectsService.create({
      client_id: 'client-1',
      name: 'Project A',
      order_number: 'PO/2026/001',
    });
    await projectsService.create({
      client_id: 'client-1',
      name: 'Project B',
      order_number: 'PO/2026/002',
    });
    await projectsService.create({
      client_id: 'client-1',
      name: 'Project Without PO 1',
      order_number: '',
    });
    await projectsService.create({
      client_id: 'client-1',
      name: 'Project Without PO 2',
      order_number: '',
    });

    expect(projectStore.size).toBe(4);
  });

  it('allows the same order_number for different clients', async () => {
    await projectsService.create({
      client_id: 'client-1',
      name: 'Client 1 Project',
      order_number: 'PO/2026/001',
    });
    await projectsService.create({
      client_id: 'client-2',
      name: 'Client 2 Project',
      order_number: 'PO/2026/001',
    });

    expect(projectStore.size).toBe(2);
  });

  it('blocks duplicate quotation_id project creation', async () => {
    await projectsService.create({
      client_id: 'client-1',
      quotation_id: 'quote-1',
      name: 'From Quote',
    });

    await expect(
      projectsService.create({
        client_id: 'client-1',
        quotation_id: 'quote-1',
        name: 'From Quote Again',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('blocks updating a project to an order_number already used by another project of the same client', async () => {
    const p1 = await projectsService.create({
      client_id: 'client-1',
      name: 'Project 1',
      order_number: 'PO-100',
    });
    const p2 = await projectsService.create({
      client_id: 'client-1',
      name: 'Project 2',
      order_number: 'PO-200',
    });

    await expect(
      projectsService.update(p2.id, { order_number: 'po-100' }),
    ).rejects.toThrow(ConflictException);

    const updatedSelf = await projectsService.update(p1.id, { order_number: 'PO-100', name: 'Project 1 Renamed' });
    expect(updatedSelf.name).toBe('Project 1 Renamed');
  });

  it('requires client_id when creating a project', async () => {
    await expect(
      projectsService.create({
        client_id: '',
        name: 'Missing Client',
      }),
    ).rejects.toThrow(BadRequestException);
  });
});
