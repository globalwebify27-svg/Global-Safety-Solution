import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

@Injectable()
export class UsersService {
  constructor(private prisma: PrismaService) {}

  async findByEmail(email: string): Promise<any | null> {
    if (!email || typeof email !== 'string' || !email.trim()) return null;
    const user = await this.prisma.user.findUnique({
      where: { email: email.trim() },
      include: {
        roles: {
          include: {
            role: {
              include: {
                permissions: { include: { permission: true } },
                feature_permissions: true,
              },
            },
          },
        },
        user_feature_overrides: true,
      },
    });
    if (user) {
      const effective = await this.computeUserPermissionState(user);
      return {
        ...user,
        role_permissions: effective.rolePermissions,
        custom_permissions: effective.customPermissions,
        denied_permissions: effective.deniedPermissions,
        effective_permissions: effective.allPermissions,
      };
    }
    return null;
  }

  async findById(id: string): Promise<any | null> {
    if (!id || typeof id !== 'string' || !id.trim()) return null;
    const user = await this.prisma.user.findUnique({
      where: { id: id.trim() },
      include: {
        roles: {
          include: {
            role: {
              include: {
                permissions: { include: { permission: true } },
                feature_permissions: true,
              },
            },
          },
        },
        attendance: {
          take: 10,
          orderBy: { created_at: 'desc' },
        },
      },
    });
    if (user) {
      const effective = await this.computeUserPermissionState(user);
      return {
        ...user,
        role_permissions: effective.rolePermissions,
        custom_permissions: effective.customPermissions,
        denied_permissions: effective.deniedPermissions,
        effective_permissions: effective.allPermissions,
      };
    }
    return null;
  }

  async findAll() {
    return this.prisma.user.findMany({
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        is_active: true,
        is_on_hold: true,
        designation: true,
        department: true,
        employee_id: true,
        join_date: true,
        base_salary: true,
        leave_balance: true,
        pan_number: true,
        aadhar_number: true,
        address: true,
        emergency_contact_name: true,
        emergency_contact_phone: true,
        pf_number: true,
        esi_number: true,
        pf_applicable: true,
        pf_contribution_type: true,
        pf_contribution_value: true,
        esi_applicable: true,
        esi_contribution_type: true,
        esi_contribution_value: true,
        grade: true,
        bank_name: true,
        bank_account_number: true,
        uan_number: true,
        salary_components: {
          where: { deleted_at: null },
          orderBy: [{ component_type: 'asc' }, { sort_order: 'asc' }, { created_at: 'asc' }],
        },
        roles: {
          include: {
            role: true,
          },
        },
      },
      orderBy: { name: 'asc' },
    });
  }

  async updateProfile(id: string, data: any) {
    return this.prisma.user.update({
      where: { id },
      data: {
        name: data.name || undefined,
        email: data.email || undefined,
        phone: data.phone || undefined,
        is_active: data.is_active !== undefined ? data.is_active : undefined,
        is_on_hold: data.is_on_hold !== undefined ? data.is_on_hold : undefined,
        designation: data.designation || undefined,
        department: data.department || undefined,
        address: data.address || undefined,
        pan_number: data.pan_number || undefined,
        aadhar_number: data.aadhar_number || undefined,
        pf_number: data.pf_number || undefined,
        esi_number: data.esi_number || undefined,
        pf_applicable: data.pf_applicable !== undefined ? data.pf_applicable : undefined,
        pf_contribution_type: data.pf_contribution_type !== undefined ? data.pf_contribution_type : undefined,
        pf_contribution_value:
          data.pf_contribution_value !== undefined &&
          data.pf_contribution_value !== null &&
          data.pf_contribution_value !== ''
            ? new Prisma.Decimal(data.pf_contribution_value)
            : data.pf_contribution_value === null || data.pf_contribution_value === ''
              ? null
              : undefined,
        esi_applicable: data.esi_applicable !== undefined ? data.esi_applicable : undefined,
        esi_contribution_type: data.esi_contribution_type !== undefined ? data.esi_contribution_type : undefined,
        esi_contribution_value:
          data.esi_contribution_value !== undefined &&
          data.esi_contribution_value !== null &&
          data.esi_contribution_value !== ''
            ? new Prisma.Decimal(data.esi_contribution_value)
            : data.esi_contribution_value === null || data.esi_contribution_value === ''
              ? null
              : undefined,
        base_salary: data.base_salary !== undefined && data.base_salary !== ''
          ? new Prisma.Decimal(data.base_salary)
          : undefined,
        grade: data.grade !== undefined ? (data.grade || null) : undefined,
        bank_name: data.bank_name !== undefined ? (data.bank_name || null) : undefined,
        bank_account_number: data.bank_account_number !== undefined ? (data.bank_account_number || null) : undefined,
        uan_number: data.uan_number !== undefined ? (data.uan_number || null) : undefined,
        emergency_contact_name: data.emergency_contact_name || undefined,
        emergency_contact_phone: data.emergency_contact_phone || undefined,
      },
    });
  }

  async create(data: any) {
    // Auto-generate Professional Employee ID: GSS/EMP/YYYY/NNN
    const year = new Date().getFullYear();
    const count = await this.prisma.user.count({
      where: {
        created_at: {
          gte: new Date(year, 0, 1),
          lt: new Date(year + 1, 0, 1),
        },
      },
    });
    const employeeId = `GSS/EMP/${year}/${String(count + 1).padStart(3, '0')}`;

    if (data.password_hash) {
      data.password_hash = await bcrypt.hash(data.password_hash, 10);
    } else {
      data.password_hash = await bcrypt.hash('Staff@123', 10);
    }

    const { role_id, pf_contribution_value, esi_contribution_value, salary_components, ...userData } = data;

    const validComponents = Array.isArray(salary_components)
      ? salary_components
          .filter((c: any) => c && typeof c.name === 'string' && c.name.trim())
          .map((c: any, index: number) => ({
            name: c.name.trim(),
            component_type: String(c.component_type || 'EARNING').toUpperCase() === 'DEDUCTION' ? 'DEDUCTION' : 'EARNING',
            amount: new Prisma.Decimal(Math.max(0, Number(c.amount || 0))),
            is_active: c.is_active !== undefined ? Boolean(c.is_active) : true,
            effective_date: c.effective_date ? new Date(c.effective_date) : null,
            sort_order: c.sort_order !== undefined ? Number(c.sort_order) : index,
          }))
      : [];

    const activeEarningsSum = validComponents
      .filter((c) => c.component_type === 'EARNING' && c.is_active)
      .reduce((sum, c) => sum + Number(c.amount), 0);

    const resolvedBaseSalary =
      validComponents.length > 0
        ? new Prisma.Decimal(activeEarningsSum)
        : data.base_salary
          ? new Prisma.Decimal(data.base_salary)
          : undefined;

    const createdUser = await this.prisma.user.create({
      data: {
        ...userData,
        employee_id: employeeId,
        base_salary: resolvedBaseSalary,
        pf_contribution_value:
          pf_contribution_value !== undefined &&
          pf_contribution_value !== null &&
          pf_contribution_value !== ''
            ? new Prisma.Decimal(pf_contribution_value)
            : undefined,
        esi_contribution_value:
          esi_contribution_value !== undefined &&
          esi_contribution_value !== null &&
          esi_contribution_value !== ''
            ? new Prisma.Decimal(esi_contribution_value)
            : undefined,
        join_date: data.join_date ? new Date(data.join_date) : new Date(),
        roles: role_id ? {
          create: {
            role_id: role_id
          }
        } : undefined,
        salary_components: validComponents.length > 0 ? {
          create: validComponents
        } : undefined,
      },
      include: {
        salary_components: {
          where: { deleted_at: null },
          orderBy: [{ component_type: 'asc' }, { sort_order: 'asc' }],
        },
      },
    });

    // Handle automatically linking or creating Client company record when CLIENT user is added
    let isClientRole = false;
    if (role_id) {
      const role = await this.prisma.role.findUnique({
        where: { id: role_id },
      });
      if (role?.name === 'CLIENT' || role?.name === 'CLIENTS') {
        isClientRole = true;
      }
    }
    const isClientDesignation = (userData.designation || '').toUpperCase().includes('CLIENT');
    const isClient = isClientRole || isClientDesignation;

    if (isClient && userData.email) {
      let clientRecord = await this.prisma.client.findFirst({
        where: { email: userData.email },
      });

      if (!clientRecord) {
        clientRecord = await this.prisma.client.create({
          data: {
            name: userData.name,
            email: userData.email,
            phone: userData.phone || '',
            industry: 'General',
            is_active: true,
          },
        });
      }

      // Link any matching leads with this email to the client record
      await this.prisma.lead.updateMany({
        where: {
          email: userData.email,
          client_id: null,
        },
        data: {
          client_id: clientRecord.id,
          status: 'WON',
        },
      });

      // Find any quotations belonging to leads with the same email
      const matchingQuotations = await this.prisma.quotation.findMany({
        where: {
          client_id: null,
          lead: {
            email: userData.email,
          },
        },
      });

      if (matchingQuotations.length > 0) {
        await this.prisma.quotation.updateMany({
          where: {
            id: { in: matchingQuotations.map(q => q.id) },
          },
          data: {
            client_id: clientRecord.id,
          },
        });
      }
    }

    return createdUser;
  }

  async getEmployeeProfile(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      include: {
        attendance: {
          orderBy: { created_at: 'desc' },
          take: 30, // Last 30 days
        },
        leave_requests: {
          orderBy: { created_at: 'desc' },
        },
        tasks: {
          where: { status: { not: 'COMPLETED' } },
        },
        assets: true,
      },
    });

    if (!user) throw new Error('Employee not found');

    // Calculate attendance percentage for current month
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const monthAttendance = user.attendance.filter(
      (a) => new Date(a.created_at) >= startOfMonth,
    );

    return {
      ...user,
      stats: {
        present_days: monthAttendance.length,
        attendance_rate: (
          (monthAttendance.length / now.getDate()) *
          100
        ).toFixed(1),
        pending_tasks: user.tasks.length,
      },
    };
  }

  async createSuperAdmin() {
    const password_hash = await bcrypt.hash('superadmin123', 10);
    const existing = await this.prisma.user.findUnique({
      where: { email: 'admin@globalsafety.com' },
    });
    if (!existing) {
      return this.prisma.user.create({
        data: {
          name: 'Super Admin',
          email: 'admin@globalsafety.com',
          password_hash,
          is_active: true,
          is_email_verified: true,
        },
      });
    }
    return existing;
  }

  async changePassword(userId: string, oldPass: string, newPass: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new Error('User not found');
    const match = await bcrypt.compare(oldPass, user.password_hash);
    if (!match) throw new Error('Incorrect current password');
    const newHash = await bcrypt.hash(newPass, 10);
    return this.prisma.user.update({
      where: { id: userId },
      data: { password_hash: newHash },
    });
  }

  private extractRolePermissions(user: any): { rolePermissions: string[]; roleNames: string[] } {
    const rolePerms = new Set<string>();
    const roleNames: string[] = [];
    if (user?.roles) {
      user.roles.forEach((ur: any) => {
        if (ur.role?.name) {
          roleNames.push(ur.role.name);
        }
        if (ur.role?.permissions) {
          ur.role.permissions.forEach((rp: any) => {
            if (rp.permission?.name) rolePerms.add(rp.permission.name);
          });
        }
      });
    }
    return { rolePermissions: Array.from(rolePerms), roleNames };
  }

  async getPermissionOverrides(userId: string): Promise<{ allow: string[]; deny: string[] }> {
    if (!userId) return { allow: [], deny: [] };
    try {
      const setting = await this.prisma.systemSetting.findUnique({
        where: { key: `user_perms_${userId}` },
      });
      if (!setting || !setting.value) return { allow: [], deny: [] };
      const parsed = JSON.parse(setting.value);
      if (Array.isArray(parsed)) {
        const allow: string[] = [];
        const deny: string[] = [];
        for (const entry of parsed) {
          if (typeof entry !== 'string' || !entry.trim()) continue;
          if (entry.startsWith('-')) {
            deny.push(entry.slice(1).trim());
          } else {
            allow.push(entry.trim());
          }
        }
        const denySet = new Set(deny);
        return {
          allow: Array.from(new Set(allow)).filter((p) => !denySet.has(p)),
          deny: Array.from(denySet),
        };
      }
      if (parsed && typeof parsed === 'object') {
        const denySet = new Set<string>(
          Array.isArray(parsed.deny) ? parsed.deny.filter((p: any) => typeof p === 'string' && p.trim()) : [],
        );
        const allowSet = new Set<string>(
          Array.isArray(parsed.allow)
            ? parsed.allow.filter((p: any) => typeof p === 'string' && p.trim() && !denySet.has(p))
            : [],
        );
        return {
          allow: Array.from(allowSet),
          deny: Array.from(denySet),
        };
      }
      return { allow: [], deny: [] };
    } catch (err: any) {
      console.warn(`[UsersService] Failed to load custom permissions for ${userId}:`, err?.message);
      return { allow: [], deny: [] };
    }
  }

  async getCustomPermissions(userId: string): Promise<string[]> {
    const overrides = await this.getPermissionOverrides(userId);
    return overrides.allow;
  }

  async setPermissionOverrides(
    userId: string,
    allowPermissions: string[],
    denyPermissions: string[] = [],
  ): Promise<{
    allowPermissions: string[];
    denyPermissions: string[];
    rolePermissions: string[];
    effectivePermissions: string[];
    roleNames: string[];
  }> {
    if (!userId) {
      return {
        allowPermissions: [],
        denyPermissions: [],
        rolePermissions: [],
        effectivePermissions: [],
        roleNames: [],
      };
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        roles: {
          include: {
            role: {
              include: {
                permissions: { include: { permission: true } },
              },
            },
          },
        },
      },
    });
    const { rolePermissions, roleNames } = this.extractRolePermissions(user);
    const roleSet = new Set(rolePermissions);

    // Explicit deny applies to permissions inherited from role; explicit allow applies to permissions outside the role.
    // Removing an override leaves it out of both lists so role inheritance applies cleanly without duplicate records.
    const sanitizedDeny = Array.from(
      new Set((Array.isArray(denyPermissions) ? denyPermissions : []).filter((p) => typeof p === 'string' && p.trim())),
    ).filter((p) => roleSet.has(p));
    const denySet = new Set(sanitizedDeny);

    const sanitizedAllow = Array.from(
      new Set((Array.isArray(allowPermissions) ? allowPermissions : []).filter((p) => typeof p === 'string' && p.trim())),
    ).filter((p) => !roleSet.has(p) && !denySet.has(p));

    const storedValue =
      sanitizedDeny.length > 0
        ? JSON.stringify({ allow: sanitizedAllow, deny: sanitizedDeny })
        : JSON.stringify(sanitizedAllow);

    await this.prisma.systemSetting.upsert({
      where: { key: `user_perms_${userId}` },
      create: {
        key: `user_perms_${userId}`,
        value: storedValue,
        category: 'USER_PERMISSIONS',
        description: `Custom permissions override for user ${userId}`,
      },
      update: {
        value: storedValue,
      },
    });

    const effectiveSet = new Set<string>([...rolePermissions, ...sanitizedAllow]);
    sanitizedDeny.forEach((p) => effectiveSet.delete(p));

    return {
      allowPermissions: sanitizedAllow,
      denyPermissions: sanitizedDeny,
      rolePermissions,
      effectivePermissions: Array.from(effectiveSet),
      roleNames,
    };
  }

  async setCustomPermissions(userId: string, permissions: string[]): Promise<string[]> {
    const result = await this.setPermissionOverrides(userId, permissions, []);
    return result.allowPermissions;
  }

  private async computeUserPermissionState(user: any): Promise<{
    rolePermissions: string[];
    customPermissions: string[];
    deniedPermissions: string[];
    allPermissions: string[];
    roleNames: string[];
  }> {
    const { rolePermissions, roleNames } = this.extractRolePermissions(user);
    const overrides = await this.getPermissionOverrides(user.id);
    const effective = new Set<string>([...rolePermissions, ...overrides.allow]);
    overrides.deny.forEach((p) => effective.delete(p));

    return {
      rolePermissions,
      customPermissions: overrides.allow,
      deniedPermissions: overrides.deny,
      allPermissions: Array.from(effective),
      roleNames,
    };
  }

  async getAllUserPermissions(userId: string): Promise<{
    rolePermissions: string[];
    customPermissions: string[];
    deniedPermissions: string[];
    allPermissions: string[];
    roleNames: string[];
  }> {
    if (!userId) {
      return {
        rolePermissions: [],
        customPermissions: [],
        deniedPermissions: [],
        allPermissions: [],
        roleNames: [],
      };
    }
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        roles: {
          include: {
            role: {
              include: {
                permissions: { include: { permission: true } },
              },
            },
          },
        },
      },
    });

    return this.computeUserPermissionState(user || { id: userId, roles: [] });
  }
}
