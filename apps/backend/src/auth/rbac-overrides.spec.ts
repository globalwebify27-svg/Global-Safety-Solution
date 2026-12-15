import * as crypto from 'crypto';
import 'reflect-metadata';

jest.mock('uuid', () => ({
  v4: () => crypto.randomUUID(),
}));

import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { PERMISSIONS_KEY } from './decorators/permissions.decorator';
import { PermissionsGuard } from './guards/permissions.guard';
import { UsersService } from '../users/users.service';
import { UsersController } from '../users/users.controller';
import { LeadsController } from '../leads/leads.controller';
import { QuotationsController } from '../quotations/quotations.controller';
import { InvoicesController } from '../finance/invoices.controller';
import { PaymentsController } from '../finance/payments.controller';
import { WorkOrdersController } from '../work-orders/work-orders.controller';
import { AccountingController } from '../accounting/accounting.controller';
import { InspectionsController } from '../inspections/inspections.controller';
import { CertificateTemplatesController } from '../certificates/certificate-templates.controller';

const SALES_EXEC_PERMISSIONS = [
  'VIEW_DASHBOARD',
  'VIEW_LEADS',
  'MANAGE_LEADS',
  'VIEW_QUOTATIONS',
  'MANAGE_QUOTATIONS',
  'VIEW_CLIENTS',
  'MANAGE_CLIENTS',
  'VIEW_INVOICES',
  'MANAGE_INVOICES',
  'MANAGE_PAYMENTS',
];

const HR_MANAGER_PERMISSIONS = [
  'VIEW_DASHBOARD',
  'VIEW_STAFF',
  'MANAGE_STAFF',
  'VIEW_PAYROLL',
  'MANAGE_PAYROLL',
  'MANAGE_ROLES',
  'MANAGE_SYSTEM_SETTINGS',
];

const FIELD_ENGINEER_PERMISSIONS = [
  'VIEW_DASHBOARD',
  'VIEW_FIELD_TASKS',
  'VIEW_INSPECTIONS',
  'VIEW_PROJECTS',
  'VIEW_INVOICES',
  'CREATE_DOCUMENT',
  'READ_DOCUMENT',
  'DELETE_DOCUMENT',
];

const SUPER_ADMIN_PERMISSIONS = [
  ...SALES_EXEC_PERMISSIONS,
  ...HR_MANAGER_PERMISSIONS,
  'CREATE_DOCUMENT',
  'READ_DOCUMENT',
  'UPDATE_DOCUMENT',
  'DELETE_DOCUMENT',
  'VIEW_INSPECTIONS',
  'MANAGE_INSPECTIONS',
  'VIEW_PROJECTS',
  'MANAGE_PROJECTS',
];

const CLIENT_PERMISSIONS = ['READ_DOCUMENT'];

function makeUserRecord(opts: {
  id: string;
  name: string;
  email: string;
  designation: string;
  roleName: string;
  permissions: string[];
}) {
  return {
    id: opts.id,
    name: opts.name,
    email: opts.email,
    designation: opts.designation,
    is_active: true,
    is_on_hold: false,
    user_feature_overrides: [],
    roles: [
      {
        role: {
          id: `role-${opts.roleName}`,
          name: opts.roleName,
          permissions: opts.permissions.map((perm) => ({
            permission: { name: perm },
          })),
        },
      },
    ],
  };
}

function makeExecutionContext(
  userId: string,
  requiredPermissions: string[] | undefined,
  method = 'GET',
): { context: ExecutionContext; reflector: Reflector } {
  const handler = () => {};
  class TestController {}
  if (requiredPermissions) {
    Reflect.defineMetadata(PERMISSIONS_KEY, requiredPermissions, handler);
  }
  const reflector = new Reflector();
  const request = {
    method,
    headers: {},
    user: { userId, id: userId, sub: userId },
  };
  const context = {
    getHandler: () => handler,
    getClass: () => TestController,
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;
  return { context, reflector };
}

describe('RBAC Role Inheritance & Individual Section Overrides', () => {
  const ankitId = '421f60ce-ab36-4d86-ba67-ccdc046ce152';
  const otherSalesId = '57b706ad-5123-4f1e-8590-e91beb947e7d';
  const hrId = 'user-hr-1';
  const engineerId = 'user-eng-1';
  const superAdminId = 'user-sa-1';
  const clientId = 'user-client-1';

  let usersMap: Map<string, any>;
  let settingsMap: Map<string, any>;
  let mockPrisma: any;
  let usersService: UsersService;
  let usersController: UsersController;
  let guardForPerms: (userId: string, perms: string[], method?: string) => Promise<boolean>;

  beforeEach(() => {
    const ankit = makeUserRecord({
      id: ankitId,
      name: 'Ankit paswan',
      email: 'ap@gmail.com',
      designation: 'SALES AM',
      roleName: 'SALES_EXECUTIVE',
      permissions: SALES_EXEC_PERMISSIONS,
    });
    const otherSales = makeUserRecord({
      id: otherSalesId,
      name: 'Other Sales Exec',
      email: 'sales2@gmail.com',
      designation: 'Sales Executive',
      roleName: 'SALES_EXECUTIVE',
      permissions: SALES_EXEC_PERMISSIONS,
    });
    const hrUser = makeUserRecord({
      id: hrId,
      name: 'HR Manager',
      email: 'hr@globalsafety.com',
      designation: 'HR Manager',
      roleName: 'HR_MANAGER',
      permissions: HR_MANAGER_PERMISSIONS,
    });
    const engUser = makeUserRecord({
      id: engineerId,
      name: 'Field Engineer',
      email: 'eng@globalsafety.com',
      designation: 'Field Engineer',
      roleName: 'FIELD_ENGINEER',
      permissions: FIELD_ENGINEER_PERMISSIONS,
    });
    const superAdmin = makeUserRecord({
      id: superAdminId,
      name: 'Super Admin',
      email: 'admin@globalsafety.com',
      designation: 'Super Admin',
      roleName: 'SUPER_ADMIN',
      permissions: SUPER_ADMIN_PERMISSIONS,
    });
    const clientUser = makeUserRecord({
      id: clientId,
      name: 'Acme Client',
      email: 'client@acme.com',
      designation: 'CLIENT',
      roleName: 'CLIENT',
      permissions: CLIENT_PERMISSIONS,
    });

    usersMap = new Map([
      [ankit.id, ankit],
      [otherSales.id, otherSales],
      [hrUser.id, hrUser],
      [engUser.id, engUser],
      [superAdmin.id, superAdmin],
      [clientUser.id, clientUser],
    ]);

    settingsMap = new Map([
      [
        `user_perms_${ankitId}`,
        { key: `user_perms_${ankitId}`, value: '[]', category: 'USER_PERMISSIONS' },
      ],
      [
        `user_perms_${otherSalesId}`,
        { key: `user_perms_${otherSalesId}`, value: '[]', category: 'USER_PERMISSIONS' },
      ],
    ]);

    mockPrisma = {
      user: {
        findUnique: jest.fn(async ({ where }: any) => {
          if (where.id) return usersMap.get(where.id) || null;
          if (where.email) {
            return Array.from(usersMap.values()).find((u) => u.email === where.email) || null;
          }
          return null;
        }),
      },
      systemSetting: {
        findUnique: jest.fn(async ({ where }: any) => settingsMap.get(where.key) || null),
        upsert: jest.fn(async ({ where, create, update }: any) => {
          const existing = settingsMap.get(where.key);
          const next = existing ? { ...existing, ...update } : { ...create };
          settingsMap.set(where.key, next);
          return next;
        }),
      },
    };

    usersService = new UsersService(mockPrisma);
    usersController = new UsersController(usersService);

    guardForPerms = async (userId: string, perms: string[], method = 'GET') => {
      const { context, reflector } = makeExecutionContext(userId, perms, method);
      const guard = new PermissionsGuard(reflector, usersService);
      return guard.canActivate(context);
    };
  });

  it('Test Case 1: Ankit Paswan inherits SALES_EXECUTIVE role permissions and no longer receives internalStaffPermissions bypass', async () => {
    const state = await usersService.getAllUserPermissions(ankitId);
    expect(state.roleNames).toEqual(['SALES_EXECUTIVE']);
    expect(state.rolePermissions).toEqual(SALES_EXEC_PERMISSIONS);
    expect(state.customPermissions).toEqual([]);
    expect(state.deniedPermissions).toEqual([]);
    expect(new Set(state.allPermissions)).toEqual(new Set(SALES_EXEC_PERMISSIONS));

    const modalData = await usersController.getUserCustomPermissions(ankitId);
    expect(modalData.rolePermissions).toEqual(SALES_EXEC_PERMISSIONS);
    expect(modalData.allowPermissions).toEqual([]);
    expect(modalData.denyPermissions).toEqual([]);
    expect(new Set(modalData.effectivePermissions)).toEqual(new Set(SALES_EXEC_PERMISSIONS));

    // Sales & billing routes allowed
    expect(await guardForPerms(ankitId, ['VIEW_DASHBOARD'])).toBe(true);
    expect(await guardForPerms(ankitId, ['VIEW_LEADS'])).toBe(true);
    expect(await guardForPerms(ankitId, ['MANAGE_LEADS'], 'POST')).toBe(true);
    expect(await guardForPerms(ankitId, ['VIEW_QUOTATIONS'])).toBe(true);
    expect(await guardForPerms(ankitId, ['MANAGE_QUOTATIONS'], 'POST')).toBe(true);
    expect(await guardForPerms(ankitId, ['READ_CLIENT'])).toBe(true);
    expect(await guardForPerms(ankitId, ['CREATE_CLIENT'], 'POST')).toBe(true);
    expect(await guardForPerms(ankitId, ['VIEW_INVOICES'])).toBe(true);
    expect(await guardForPerms(ankitId, ['MANAGE_INVOICES'], 'POST')).toBe(true);
    expect(await guardForPerms(ankitId, ['MANAGE_PAYMENTS'], 'POST')).toBe(true);

    // Non-sales ERP modules strictly denied
    expect(await guardForPerms(ankitId, ['READ_DOCUMENT'])).toBe(false);
    expect(await guardForPerms(ankitId, ['CREATE_DOCUMENT'], 'POST')).toBe(false);
    expect(await guardForPerms(ankitId, ['VIEW_INSPECTIONS'])).toBe(false);
    expect(await guardForPerms(ankitId, ['MANAGE_INSPECTIONS'], 'POST')).toBe(false);
    expect(await guardForPerms(ankitId, ['READ_PROJECT'])).toBe(false);
    expect(await guardForPerms(ankitId, ['VIEW_FIELD_TASKS'])).toBe(false);
    expect(await guardForPerms(ankitId, ['READ_COMPLIANCE'])).toBe(false);
    expect(await guardForPerms(ankitId, ['READ_USER'])).toBe(false);
    expect(await guardForPerms(ankitId, ['VIEW_PAYROLL'])).toBe(false);
    expect(await guardForPerms(ankitId, ['UPDATE_SETTING'], 'PATCH')).toBe(false);
  });

  it('Test Case 2: Updating Ankit Paswan overrides does not affect other Sales Executives', async () => {
    await usersController.updateUserCustomPermissions(ankitId, {
      allowPermissions: ['READ_DOCUMENT'],
      denyPermissions: ['MANAGE_PAYMENTS'],
    });

    const otherState = await usersService.getAllUserPermissions(otherSalesId);
    expect(otherState.rolePermissions).toEqual(SALES_EXEC_PERMISSIONS);
    expect(otherState.customPermissions).toEqual([]);
    expect(otherState.deniedPermissions).toEqual([]);
    expect(await guardForPerms(otherSalesId, ['READ_DOCUMENT'])).toBe(false);
    expect(await guardForPerms(otherSalesId, ['MANAGE_PAYMENTS'], 'POST')).toBe(true);
  });

  it('Test Case 3: HR Manager, Field Engineer, Super Admin, and Client Portal retain their expected permissions', async () => {
    // HR Manager
    expect(await guardForPerms(hrId, ['VIEW_DASHBOARD'])).toBe(true);
    expect(await guardForPerms(hrId, ['READ_USER'])).toBe(true);
    expect(await guardForPerms(hrId, ['VIEW_PAYROLL'])).toBe(true);
    expect(await guardForPerms(hrId, ['MANAGE_ROLES'], 'POST')).toBe(true);
    expect(await guardForPerms(hrId, ['UPDATE_SETTING'], 'PATCH')).toBe(true);
    expect(await guardForPerms(hrId, ['MANAGE_QUOTATIONS'], 'POST')).toBe(false);
    expect(await guardForPerms(hrId, ['READ_DOCUMENT'])).toBe(false);

    // Field Engineer
    expect(await guardForPerms(engineerId, ['VIEW_DASHBOARD'])).toBe(true);
    expect(await guardForPerms(engineerId, ['VIEW_FIELD_TASKS'])).toBe(true);
    expect(await guardForPerms(engineerId, ['READ_TASK'])).toBe(true);
    expect(await guardForPerms(engineerId, ['UPDATE_TASK'], 'PATCH')).toBe(true);
    expect(await guardForPerms(engineerId, ['VIEW_INSPECTIONS'])).toBe(true);
    expect(await guardForPerms(engineerId, ['READ_DOCUMENT'])).toBe(true);
    expect(await guardForPerms(engineerId, ['CREATE_DOCUMENT'], 'POST')).toBe(true);
    expect(await guardForPerms(engineerId, ['DELETE_DOCUMENT'], 'DELETE')).toBe(true);
    expect(await guardForPerms(engineerId, ['READ_PROJECT'])).toBe(true);
    expect(await guardForPerms(engineerId, ['MANAGE_PAYROLL'], 'POST')).toBe(false);

    // Super Admin
    expect(await guardForPerms(superAdminId, ['READ_DOCUMENT'])).toBe(true);
    expect(await guardForPerms(superAdminId, ['MANAGE_INSPECTIONS'], 'POST')).toBe(true);
    expect(await guardForPerms(superAdminId, ['MANAGE_PAYROLL'], 'POST')).toBe(true);

    // Client Portal (read/GET allowed, mutations denied)
    expect(await guardForPerms(clientId, ['READ_DOCUMENT'], 'GET')).toBe(true);
    expect(await guardForPerms(clientId, ['VIEW_QUOTATIONS'], 'GET')).toBe(true);
    expect(await guardForPerms(clientId, ['MANAGE_QUOTATIONS'], 'POST')).toBe(false);
    expect(await guardForPerms(clientId, ['CREATE_DOCUMENT'], 'POST')).toBe(false);
  });

  it('Test Case 4: Explicit Allow, Explicit Deny precedence, Duplicate Prevention, and Override Removal', async () => {
    // Allow READ_DOCUMENT + pass inherited VIEW_LEADS (must not create duplicate override for VIEW_LEADS)
    // Explicitly deny MANAGE_PAYMENTS and VIEW_CLIENTS
    const saved = await usersController.updateUserCustomPermissions(ankitId, {
      allowPermissions: ['READ_DOCUMENT', 'VIEW_LEADS'],
      denyPermissions: ['MANAGE_PAYMENTS', 'VIEW_CLIENTS', 'NON_ROLE_PERM'],
    });

    expect(saved.allowPermissions).toEqual(['READ_DOCUMENT']);
    expect(saved.denyPermissions).toEqual(['MANAGE_PAYMENTS', 'VIEW_CLIENTS']);
    expect(saved.effectivePermissions).toContain('READ_DOCUMENT');
    expect(saved.effectivePermissions).not.toContain('MANAGE_PAYMENTS');
    expect(saved.effectivePermissions).not.toContain('VIEW_CLIENTS');

    // Guard reflects allow & deny overrides including PERMISSION_MAP canonical deny
    expect(await guardForPerms(ankitId, ['READ_DOCUMENT'])).toBe(true);
    expect(await guardForPerms(ankitId, ['CREATE_DOCUMENT'], 'POST')).toBe(false);
    expect(await guardForPerms(ankitId, ['MANAGE_PAYMENTS'], 'POST')).toBe(false);
    expect(await guardForPerms(ankitId, ['READ_CLIENT'])).toBe(false);
    expect(await guardForPerms(ankitId, ['CREATE_CLIENT'], 'POST')).toBe(true);

    // Remove all overrides -> restores role inheritance cleanly and stores "[]"
    const reset = await usersController.updateUserCustomPermissions(ankitId, {
      allowPermissions: [],
      denyPermissions: [],
    });
    expect(reset.allowPermissions).toEqual([]);
    expect(reset.denyPermissions).toEqual([]);
    expect(new Set(reset.effectivePermissions)).toEqual(new Set(SALES_EXEC_PERMISSIONS));
    expect(settingsMap.get(`user_perms_${ankitId}`)?.value).toBe('[]');

    expect(await guardForPerms(ankitId, ['READ_DOCUMENT'])).toBe(false);
    expect(await guardForPerms(ankitId, ['MANAGE_PAYMENTS'], 'POST')).toBe(true);
    expect(await guardForPerms(ankitId, ['READ_CLIENT'])).toBe(true);
  });

  it('Verifies PermissionsGuard is attached at class level to previously unprotected controllers', () => {
    const guardedControllers = [
      LeadsController,
      QuotationsController,
      InvoicesController,
      PaymentsController,
      WorkOrdersController,
      AccountingController,
      InspectionsController,
      CertificateTemplatesController,
    ];
    for (const ctrl of guardedControllers) {
      const guards = Reflect.getMetadata(GUARDS_METADATA, ctrl) || [];
      expect(guards).toContain(PermissionsGuard);
    }
  });

  it('Allows assigned Field Engineers (VIEW_FIELD_TASKS only) to read certificate templates while keeping template mutations admin-only', async () => {
    const seededEngineerId = 'user-seeded-eng-1';
    const seededEngUser = makeUserRecord({
      id: seededEngineerId,
      name: 'Seeded Field Engineer',
      email: 'seeded-eng@globalsafety.com',
      designation: 'Field Engineer',
      roleName: 'FIELD_ENGINEER',
      permissions: ['VIEW_DASHBOARD', 'VIEW_FIELD_TASKS'],
    });
    usersMap.set(seededEngineerId, seededEngUser);

    const findAllPerms = Reflect.getMetadata(
      PERMISSIONS_KEY,
      CertificateTemplatesController.prototype.findAll,
    );
    const findOnePerms = Reflect.getMetadata(
      PERMISSIONS_KEY,
      CertificateTemplatesController.prototype.findOne,
    );
    const createPerms = Reflect.getMetadata(
      PERMISSIONS_KEY,
      CertificateTemplatesController.prototype.create,
    );
    const updatePerms = Reflect.getMetadata(
      PERMISSIONS_KEY,
      CertificateTemplatesController.prototype.update,
    );
    const removePerms = Reflect.getMetadata(
      PERMISSIONS_KEY,
      CertificateTemplatesController.prototype.remove,
    );

    expect(findAllPerms).toContain('VIEW_FIELD_TASKS');
    expect(findOnePerms).toContain('VIEW_FIELD_TASKS');

    expect(await guardForPerms(seededEngineerId, findAllPerms, 'GET')).toBe(true);
    expect(await guardForPerms(seededEngineerId, findOnePerms, 'GET')).toBe(true);
    expect(await guardForPerms(seededEngineerId, createPerms, 'POST')).toBe(false);
    expect(await guardForPerms(seededEngineerId, updatePerms, 'PATCH')).toBe(false);
    expect(await guardForPerms(seededEngineerId, removePerms, 'DELETE')).toBe(false);

    // Unrelated non-field staff (Sales Executive without overrides) remain blocked from templates
    expect(await guardForPerms(ankitId, findAllPerms, 'GET')).toBe(false);
    // Super Admin keeps full access
    expect(await guardForPerms(superAdminId, findAllPerms, 'GET')).toBe(true);
    expect(await guardForPerms(superAdminId, createPerms, 'POST')).toBe(true);
  });
});
