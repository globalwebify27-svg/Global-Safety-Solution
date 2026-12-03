import { BadRequestException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { HRService } from './hr.service';
import { HRController } from './hr.controller';
import { UsersService } from '../users/users.service';
import { PERMISSIONS_KEY } from '../auth/decorators/permissions.decorator';

describe('Phase 2: Employee Salary Structure CRUD & Payroll Snapshot', () => {
  let userStore: Map<string, any>;
  let roleStore: Map<string, any>;
  let compStore: Map<string, any>;
  let payrollStore: Map<string, any>;
  let attendanceStore: any[];
  let leaveRequestStore: any[];
  let salaryHistoryStore: any[];
  let mockPrisma: any;
  let hrService: HRService;
  let usersService: UsersService;

  beforeEach(() => {
    userStore = new Map();
    roleStore = new Map([
      ['role-emp', { id: 'role-emp', name: 'EMPLOYEE', permissions: ['VIEW_ATTENDANCE'] }],
      ['role-client', { id: 'role-client', name: 'CLIENT', permissions: [] }],
    ]);
    compStore = new Map();
    payrollStore = new Map();
    attendanceStore = [];
    leaveRequestStore = [];
    salaryHistoryStore = [];

    mockPrisma = {
      role: {
        findUnique: jest.fn(async ({ where }: any) => {
          if (where.id) return roleStore.get(where.id) || null;
          if (where.name) {
            return Array.from(roleStore.values()).find((r) => r.name === where.name) || null;
          }
          return null;
        }),
      },
      user: {
        count: jest.fn(async () => userStore.size),
        findUnique: jest.fn(async ({ where, include }: any) => {
          const found = where.id
            ? userStore.get(where.id)
            : Array.from(userStore.values()).find((u) => u.email === where.email);
          if (!found) return null;
          const result = { ...found };
          if (include?.salary_components) {
            result.salary_components = Array.from(compStore.values()).filter(
              (c) => c.user_id === found.id && c.deleted_at === null,
            );
          }
          return result;
        }),
        findMany: jest.fn(async ({ where, include }: any = {}) => {
          let list = Array.from(userStore.values());
          if (where?.is_active !== undefined) {
            list = list.filter((u) => u.is_active === where.is_active);
          }
          if (where?.role?.name?.notIn) {
            list = list.filter((u) => {
              const role = roleStore.get(u.role_id);
              return !where.role.name.notIn.includes(role?.name);
            });
          }
          return list.map((u) => ({
            ...u,
            role: roleStore.get(u.role_id),
            ...(include?.salary_components
              ? {
                  salary_components: Array.from(compStore.values()).filter(
                    (c) =>
                      c.user_id === u.id &&
                      c.deleted_at === null &&
                      (include.salary_components.where?.is_active === undefined ||
                        c.is_active === include.salary_components.where.is_active),
                  ),
                }
              : {}),
          }));
        }),
        create: jest.fn(async ({ data }: any) => {
          const id = data.id || `user-${userStore.size + 1}`;
          const { salary_components, ...rest } = data;
          const record = {
            id,
            is_active: true,
            is_on_hold: false,
            created_at: new Date(),
            ...rest,
          };
          userStore.set(id, record);
          const createdComponents: any[] = [];
          if (salary_components?.create) {
            for (const c of salary_components.create) {
              const cid = `comp-${compStore.size + 1}`;
              const comp = {
                id: cid,
                user_id: id,
                is_active: true,
                effective_date: null,
                deleted_at: null,
                sort_order: 0,
                created_at: new Date(),
                updated_at: new Date(),
                ...c,
              };
              compStore.set(cid, comp);
              createdComponents.push(comp);
            }
          }
          return {
            ...record,
            role: roleStore.get(record.role_id),
            salary_components: createdComponents,
          };
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const existing = userStore.get(where.id);
          if (!existing) throw new Error('User not found');
          const updated = { ...existing, ...data, updated_at: new Date() };
          userStore.set(where.id, updated);
          return updated;
        }),
      },
      employeeSalaryComponent: {
        findMany: jest.fn(async ({ where }: any = {}) => {
          let list = Array.from(compStore.values());
          if (where?.user_id) list = list.filter((c) => c.user_id === where.user_id);
          if (where?.deleted_at === null) list = list.filter((c) => c.deleted_at === null);
          if (where?.is_active !== undefined) {
            list = list.filter((c) => c.is_active === where.is_active);
          }
          return list;
        }),
        findUnique: jest.fn(async ({ where }: any) => compStore.get(where.id) || null),
        create: jest.fn(async ({ data }: any) => {
          const id = `comp-${compStore.size + 1}`;
          const comp = {
            id,
            is_active: true,
            deleted_at: null,
            sort_order: 0,
            created_at: new Date(),
            updated_at: new Date(),
            ...data,
          };
          compStore.set(id, comp);
          return comp;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const existing = compStore.get(where.id);
          if (!existing) throw new Error('Component not found');
          const updated = { ...existing, ...data, updated_at: new Date() };
          compStore.set(where.id, updated);
          return updated;
        }),
        delete: jest.fn(async ({ where }: any) => {
          const existing = compStore.get(where.id);
          compStore.delete(where.id);
          return existing;
        }),
      },
      salaryHistory: {
        create: jest.fn(async ({ data }: any) => {
          const rec = { id: `sh-${salaryHistoryStore.length + 1}`, ...data };
          salaryHistoryStore.push(rec);
          return rec;
        }),
        findMany: jest.fn(async () => salaryHistoryStore),
      },
      attendance: {
        findMany: jest.fn(async ({ where }: any = {}) => {
          return attendanceStore.filter((a) => {
            if (where?.user_id && a.user_id !== where.user_id) return false;
            if (where?.date?.gte && new Date(a.date) < new Date(where.date.gte)) return false;
            if (where?.date?.lte && new Date(a.date) > new Date(where.date.lte)) return false;
            return true;
          });
        }),
      },
      leaveRequest: {
        findMany: jest.fn(async ({ where }: any = {}) => {
          return leaveRequestStore.filter((lv) => {
            if (where?.user_id && lv.user_id !== where.user_id) return false;
            if (where?.status && lv.status !== where.status) return false;
            return true;
          });
        }),
      },
      payrollRecord: {
        findMany: jest.fn(async ({ where }: any = {}) => {
          let list = Array.from(payrollStore.values());
          if (where?.user_id) list = list.filter((p) => p.user_id === where.user_id);
          if (where?.month !== undefined) list = list.filter((p) => p.month === where.month);
          if (where?.year !== undefined) list = list.filter((p) => p.year === where.year);
          return list.map((p) => ({ ...p, user: userStore.get(p.user_id) }));
        }),
        findFirst: jest.fn(async ({ where }: any = {}) => {
          return (
            Array.from(payrollStore.values()).find((p) => {
              if (where?.user_id && p.user_id !== where.user_id) return false;
              if (where?.month !== undefined && p.month !== where.month) return false;
              if (where?.year !== undefined && p.year !== where.year) return false;
              return true;
            }) || null
          );
        }),
        findUnique: jest.fn(async ({ where }: any) => {
          if (where.id) return payrollStore.get(where.id) || null;
          if (where.user_id_month_year) {
            const { user_id, month, year } = where.user_id_month_year;
            return (
              Array.from(payrollStore.values()).find(
                (p) => p.user_id === user_id && p.month === month && p.year === year,
              ) || null
            );
          }
          return null;
        }),
        create: jest.fn(async ({ data }: any) => {
          const id = `pay-${payrollStore.size + 1}`;
          const rec = { id, is_locked: false, created_at: new Date(), ...data };
          payrollStore.set(id, rec);
          return rec;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const existing = payrollStore.get(where.id);
          if (!existing) throw new Error('Payroll record not found');
          const updated = { ...existing, ...data, updated_at: new Date() };
          payrollStore.set(where.id, updated);
          return updated;
        }),
        upsert: jest.fn(async ({ where, create, update }: any) => {
          const { user_id, month, year } = where.user_id_month_year;
          const existing = Array.from(payrollStore.values()).find(
            (p) => p.user_id === user_id && p.month === month && p.year === year,
          );
          if (existing) {
            const updated = { ...existing, ...update, updated_at: new Date() };
            payrollStore.set(existing.id, updated);
            return updated;
          }
          const id = `pay-${payrollStore.size + 1}`;
          const created = { id, is_locked: false, created_at: new Date(), ...create };
          payrollStore.set(id, created);
          return created;
        }),
      },
      $transaction: jest.fn(async (cb: any) => cb(mockPrisma)),
    };

    hrService = new HRService(mockPrisma);
    usersService = new UsersService(mockPrisma);
  });

  it('onboards an employee with independent salary structure and auto-computes base_salary from active earnings', async () => {
    const created = await usersService.create({
      email: 'anita.sharma@gss.test',
      name: 'Anita Sharma',
      password_hash: 'Secret@123',
      role_id: 'role-emp',
      grade: 'G2',
      bank_name: 'HDFC Bank',
      bank_account_number: '50100123456789',
      uan_number: '100998877665',
      salary_components: [
        { name: 'Basic', component_type: 'EARNING', amount: 19334, is_active: true },
        { name: 'HRA', component_type: 'EARNING', amount: 7734, is_active: true },
        { name: 'Special Allowance', component_type: 'EARNING', amount: 2900, is_active: true },
        { name: 'PF', component_type: 'DEDUCTION', amount: 1800, is_active: true },
        { name: 'Professional Tax', component_type: 'DEDUCTION', amount: 200, is_active: true },
      ],
    } as any);

    expect(Number(created.base_salary)).toBe(29968);
    expect(created.grade).toBe('G2');
    expect(created.bank_name).toBe('HDFC Bank');

    const structure = await hrService.getSalaryComponents(created.id);
    expect(structure.components).toHaveLength(5);
    expect(structure.summary.gross_earnings).toBe(29968);
    expect(structure.summary.total_deductions).toBe(2000);
    expect(structure.summary.net_salary).toBe(27968);
  });

  it('calculates reference full salary structure (Gross 43,993, Deductions 2,000, Net 41,993) and supports CRUD', async () => {
    userStore.set('emp-1', {
      id: 'emp-1',
      name: 'Rajesh Kumar',
      email: 'rajesh@gss.test',
      role_id: 'role-emp',
      is_active: true,
      base_salary: 0,
    });

    const earnings = [
      ['Basic', 19334],
      ['HRA', 7734],
      ['CEA', 200],
      ['Special Allowance', 2900],
      ['Add. Special Allowance', 10278],
      ['CCA', 1547],
      ['Uniform Allowance', 2000],
    ] as const;

    for (const [name, amount] of earnings) {
      await hrService.createSalaryComponent('emp-1', {
        name,
        component_type: 'EARNING',
        amount,
        is_active: true,
      });
    }
    const pt = await hrService.createSalaryComponent('emp-1', {
      name: 'PT',
      component_type: 'DEDUCTION',
      amount: 200,
      is_active: true,
    });
    await hrService.createSalaryComponent('emp-1', {
      name: 'PF',
      component_type: 'DEDUCTION',
      amount: 1800,
      is_active: true,
    });
    const tds = await hrService.createSalaryComponent('emp-1', {
      name: 'TDS',
      component_type: 'DEDUCTION',
      amount: 0,
      is_active: true,
    });

    let structure = await hrService.getSalaryComponents('emp-1');
    expect(structure.summary.gross_earnings).toBe(43993);
    expect(structure.summary.total_deductions).toBe(2000);
    expect(structure.summary.net_salary).toBe(41993);

    // Update PT from 200 -> 250 and verify summary updates
    await hrService.updateSalaryComponent(pt.id, { amount: 250 });
    structure = await hrService.getSalaryComponents('emp-1');
    expect(structure.summary.total_deductions).toBe(2050);
    expect(structure.summary.net_salary).toBe(41943);

    // Unused component should be hard-deleted cleanly
    const delResult = await hrService.deleteSalaryComponent(tds.id);
    expect(delResult.softDeleted).toBe(false);
    expect(compStore.has(tds.id)).toBe(false);
  });

  it('snapshots payroll components and attendance, protects soft-deleted referenced components, and locks PAID records', async () => {
    userStore.set('emp-snap', {
      id: 'emp-snap',
      name: 'Priya Singh',
      email: 'priya@gss.test',
      role_id: 'role-emp',
      is_active: true,
      base_salary: 0,
      pf_applicable: false,
      esi_applicable: false,
    });

    const basic = await hrService.createSalaryComponent('emp-snap', {
      name: 'Basic',
      component_type: 'EARNING',
      amount: 19334,
    });
    await hrService.createSalaryComponent('emp-snap', {
      name: 'HRA',
      component_type: 'EARNING',
      amount: 7734,
    });
    await hrService.createSalaryComponent('emp-snap', {
      name: 'Special Allowance',
      component_type: 'EARNING',
      amount: 2900,
    });
    await hrService.createSalaryComponent('emp-snap', {
      name: 'PF',
      component_type: 'DEDUCTION',
      amount: 1800,
    });
    await hrService.createSalaryComponent('emp-snap', {
      name: 'PT',
      component_type: 'DEDUCTION',
      amount: 200,
    });

    attendanceStore.push(
      { user_id: 'emp-snap', date: new Date('2026-04-02T09:00:00Z'), status: 'PRESENT' },
      { user_id: 'emp-snap', date: new Date('2026-04-03T09:00:00Z'), status: 'ABSENT' },
    );

    const batch = await hrService.generatePayrollBatch(4, 2026);
    expect(batch).toHaveLength(1);
    const rec = batch[0];
    expect(Number(rec.gross_earnings)).toBe(29968);
    expect(Number(rec.total_deductions)).toBe(2000);
    expect(Number(rec.net_pay)).toBe(27968);

    const parsedSnapshot = JSON.parse(rec.components_snapshot);
    expect(parsedSnapshot.earnings).toHaveLength(3);
    expect(parsedSnapshot.deductions).toHaveLength(2);
    const parsedAttendance = JSON.parse(rec.attendance_snapshot);
    expect(parsedAttendance.present).toBe(1);
    expect(parsedAttendance.absent).toBe(1);

    // Finalize payment -> locks payroll record
    const paid = await hrService.updatePayrollStatus(rec.id, 'PAID', undefined, 500, 100);
    expect(paid.status).toBe('PAID');
    expect(paid.is_locked).toBe(true);
    expect(Number(paid.net_pay)).toBe(28368); // 29968 + 500 - 2000 - 100

    // Attempt to modify finalized/locked payroll must throw BadRequestException
    await expect(hrService.updatePayrollStatus(rec.id, 'PROCESSING')).rejects.toThrow(
      BadRequestException,
    );

    // Deleting a component referenced in PayrollRecord.components_snapshot triggers soft-delete instead of hard-delete
    const deleteRes = await hrService.deleteSalaryComponent(basic.id);
    expect(deleteRes.softDeleted).toBe(true);
    expect(compStore.get(basic.id)?.is_active).toBe(false);

    // Increasing remaining salary components + re-running batch for the same month leaves PAID snapshot untouched
    await hrService.createSalaryComponent('emp-snap', {
      name: 'Revision Bonus Component',
      component_type: 'EARNING',
      amount: 10000,
    });
    const rerun = await hrService.generatePayrollBatch(4, 2026);
    expect(rerun).toHaveLength(1);
    expect(Number(rerun[0].net_pay)).toBe(28368);
    expect(JSON.parse(rerun[0].components_snapshot).earnings).toHaveLength(3);
  });

  it('preserves legacy base_salary and statutory PF/ESI formula when no salary components exist', async () => {
    userStore.set('emp-legacy', {
      id: 'emp-legacy',
      name: 'Legacy Staff',
      email: 'legacy@gss.test',
      role_id: 'role-emp',
      is_active: true,
      base_salary: 30000,
      pf_applicable: true,
      pf_contribution_type: 'PERCENTAGE',
      pf_contribution_value: 10,
      esi_applicable: false,
    });

    const batch = await hrService.generatePayrollBatch(5, 2026);
    expect(batch).toHaveLength(1);
    expect(Number(batch[0].gross_earnings)).toBe(30000);
    expect(Number(batch[0].pf_deduction)).toBe(3000);
    expect(Number(batch[0].total_deductions)).toBe(3000);
    expect(Number(batch[0].net_pay)).toBe(27000);
  });

  it('enforces @Permissions metadata on HRController routes', () => {
    const reflector = new Reflector();
    expect(
      reflector.get<string[]>(PERMISSIONS_KEY, HRController.prototype.getSalaryComponents),
    ).toEqual(expect.arrayContaining(['VIEW_STAFF', 'MANAGE_STAFF', 'VIEW_PAYROLL', 'MANAGE_PAYROLL']));
    expect(
      reflector.get<string[]>(PERMISSIONS_KEY, HRController.prototype.createSalaryComponent),
    ).toEqual(expect.arrayContaining(['MANAGE_STAFF', 'MANAGE_PAYROLL']));
    expect(
      reflector.get<string[]>(PERMISSIONS_KEY, HRController.prototype.generateBatch),
    ).toEqual(['MANAGE_PAYROLL']);
    expect(
      reflector.get<string[]>(PERMISSIONS_KEY, HRController.prototype.updateStatus),
    ).toEqual(['MANAGE_PAYROLL']);
  });
});
