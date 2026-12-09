import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  buildPayslipPdfBuffer,
  loadDefaultCompanyLogoBuffer,
  formatAttendanceCount,
  PayslipLineItem,
} from './payslip-pdf.util';

export interface SalaryComponentDto {
  name: string;
  component_type: 'EARNING' | 'DEDUCTION' | string;
  amount: number;
  is_active?: boolean;
  effective_date?: string | null;
  sort_order?: number;
}

export interface AttendanceSummarySnapshot {
  total_days: number;
  present: number;
  weekly_off: number;
  week_off_present: number;
  absent: number;
  od_wfh: number;
  el: number;
  lwp: number;
  rhp: number;
  half_leave: number;
  comp_off: number;
  payable_days: number;
}

@Injectable()
export class HRService {
  constructor(private prisma: PrismaService) {}

  async getEmployeeFinancialProfile(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        salary_history: {
          orderBy: { effective_date: 'desc' },
        },
        salary_components: {
          where: { deleted_at: null },
          orderBy: [{ component_type: 'asc' }, { sort_order: 'asc' }, { created_at: 'asc' }],
        },
        payroll_records: {
          orderBy: [{ year: 'desc' }, { month: 'desc' }],
          take: 12,
        },
      },
    });

    if (!user) throw new NotFoundException('Employee not found');
    const { password_hash: _, ...safeUser } = user as any;
    return safeUser;
  }

  private async syncUserBaseSalaryFromComponents(userId: string) {
    const components = await this.prisma.employeeSalaryComponent.findMany({
      where: { user_id: userId, deleted_at: null },
    });
    if (components.length === 0) return;

    const activeEarningsSum = components
      .filter((c) => c.component_type === 'EARNING' && c.is_active)
      .reduce((sum, c) => sum + Number(c.amount || 0), 0);

    await this.prisma.user.update({
      where: { id: userId },
      data: { base_salary: new Prisma.Decimal(activeEarningsSum) },
    });
  }

  async getSalaryComponents(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, base_salary: true },
    });
    if (!user) throw new NotFoundException('Employee not found');

    const components = await this.prisma.employeeSalaryComponent.findMany({
      where: { user_id: userId, deleted_at: null },
      orderBy: [{ component_type: 'asc' }, { sort_order: 'asc' }, { created_at: 'asc' }],
    });

    const activeEarnings = components
      .filter((c) => c.component_type === 'EARNING' && c.is_active)
      .reduce((sum, c) => sum + Number(c.amount || 0), 0);
    const activeDeductions = components
      .filter((c) => c.component_type === 'DEDUCTION' && c.is_active)
      .reduce((sum, c) => sum + Number(c.amount || 0), 0);

    return {
      user_id: userId,
      components,
      summary: {
        gross_earnings: activeEarnings,
        total_deductions: activeDeductions,
        net_salary: activeEarnings - activeDeductions,
      },
    };
  }

  async createSalaryComponent(userId: string, dto: SalaryComponentDto) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('Employee not found');

    const cleanName = (dto.name || '').trim();
    if (!cleanName) {
      throw new BadRequestException('Component name is required.');
    }

    const type = String(dto.component_type || '').toUpperCase();
    if (type !== 'EARNING' && type !== 'DEDUCTION') {
      throw new BadRequestException('component_type must be EARNING or DEDUCTION.');
    }

    const numericAmount = Number(dto.amount);
    if (isNaN(numericAmount) || numericAmount < 0) {
      throw new BadRequestException('Amount must be a non-negative number.');
    }

    const created = await this.prisma.employeeSalaryComponent.create({
      data: {
        user_id: userId,
        name: cleanName,
        component_type: type,
        amount: new Prisma.Decimal(numericAmount),
        is_active: dto.is_active !== undefined ? Boolean(dto.is_active) : true,
        effective_date: dto.effective_date ? new Date(dto.effective_date) : null,
        sort_order: dto.sort_order !== undefined ? Number(dto.sort_order) : 0,
      },
    });

    await this.syncUserBaseSalaryFromComponents(userId);
    return created;
  }

  async updateSalaryComponent(componentId: string, dto: Partial<SalaryComponentDto>) {
    const existing = await this.prisma.employeeSalaryComponent.findUnique({
      where: { id: componentId },
    });
    if (!existing || existing.deleted_at) {
      throw new NotFoundException('Salary component not found.');
    }

    const nextType =
      dto.component_type !== undefined
        ? String(dto.component_type).toUpperCase()
        : existing.component_type;
    if (nextType !== 'EARNING' && nextType !== 'DEDUCTION') {
      throw new BadRequestException('component_type must be EARNING or DEDUCTION.');
    }

    const nextName = dto.name !== undefined ? dto.name.trim() : existing.name;
    if (!nextName) {
      throw new BadRequestException('Component name cannot be empty.');
    }

    let nextAmount = existing.amount;
    if (dto.amount !== undefined) {
      const numericAmount = Number(dto.amount);
      if (isNaN(numericAmount) || numericAmount < 0) {
        throw new BadRequestException('Amount must be a non-negative number.');
      }
      nextAmount = new Prisma.Decimal(numericAmount);
    }

    const updated = await this.prisma.employeeSalaryComponent.update({
      where: { id: componentId },
      data: {
        name: nextName,
        component_type: nextType,
        amount: nextAmount,
        is_active: dto.is_active !== undefined ? Boolean(dto.is_active) : existing.is_active,
        effective_date:
          dto.effective_date === null || dto.effective_date === ''
            ? null
            : dto.effective_date
              ? new Date(dto.effective_date)
              : existing.effective_date,
        sort_order: dto.sort_order !== undefined ? Number(dto.sort_order) : existing.sort_order,
      },
    });

    await this.syncUserBaseSalaryFromComponents(existing.user_id);
    return updated;
  }

  async deleteSalaryComponent(componentId: string) {
    const existing = await this.prisma.employeeSalaryComponent.findUnique({
      where: { id: componentId },
    });
    if (!existing || existing.deleted_at) {
      throw new NotFoundException('Salary component not found.');
    }

    // Protect historical payroll snapshots: soft-delete if referenced by any payroll record
    const userPayrolls = await this.prisma.payrollRecord.findMany({
      where: { user_id: existing.user_id },
      select: { id: true, components_snapshot: true, is_locked: true, status: true },
    });

    const isReferencedInPayroll = userPayrolls.some((pr) => {
      if (!pr.components_snapshot) return false;
      try {
        const snap = JSON.parse(pr.components_snapshot);
        const allItems = [...(snap.earnings || []), ...(snap.deductions || [])];
        return allItems.some((item: any) => item.id === componentId);
      } catch {
        return pr.components_snapshot.includes(componentId);
      }
    });

    if (isReferencedInPayroll) {
      await this.prisma.employeeSalaryComponent.update({
        where: { id: componentId },
        data: {
          deleted_at: new Date(),
          is_active: false,
        },
      });
      await this.syncUserBaseSalaryFromComponents(existing.user_id);
      return {
        deleted: true,
        softDeleted: true,
        message: 'Component archived safely because it is referenced by historical payroll records.',
      };
    }

    await this.prisma.employeeSalaryComponent.delete({
      where: { id: componentId },
    });
    await this.syncUserBaseSalaryFromComponents(existing.user_id);
    return {
      deleted: true,
      softDeleted: false,
      message: 'Salary component removed.',
    };
  }

  async updateSalaryAndDesignation(
    userId: string,
    data: {
      amount: number;
      designation: string;
      effective_date: string;
      reason: string;
    },
  ) {
    return this.prisma.$transaction(async (tx) => {
      // 1. Create history record
      const history = await tx.salaryHistory.create({
        data: {
          user_id: userId,
          amount: data.amount,
          designation: data.designation,
          effective_date: new Date(data.effective_date),
          reason: data.reason,
        },
      });

      // 2. Update user master record
      await tx.user.update({
        where: { id: userId },
        data: {
          base_salary: data.amount,
          designation: data.designation,
        },
      });

      return history;
    });
  }

  async computeMonthAttendanceSummary(
    userId: string,
    month: number,
    year: number,
  ): Promise<AttendanceSummarySnapshot> {
    const startDate = new Date(Date.UTC(year, month - 1, 1));
    const endDate = new Date(Date.UTC(year, month, 0));
    const totalDaysInMonth = endDate.getUTCDate();

    const [attendanceRows, leaveRows] = await Promise.all([
      this.prisma.attendance.findMany({
        where: {
          user_id: userId,
          date: { gte: startDate, lte: endDate },
        },
      }),
      this.prisma.leaveRequest.findMany({
        where: {
          user_id: userId,
          status: 'APPROVED',
          start_date: { lte: endDate },
          end_date: { gte: startDate },
        },
      }),
    ]);

    const summary: AttendanceSummarySnapshot = {
      total_days: totalDaysInMonth,
      present: 0,
      weekly_off: 0,
      week_off_present: 0,
      absent: 0,
      od_wfh: 0,
      el: 0,
      lwp: 0,
      rhp: 0,
      half_leave: 0,
      comp_off: 0,
      payable_days: 0,
    };

    for (const row of attendanceRows) {
      const st = String(row.status || 'PRESENT').toUpperCase();
      if (st === 'PRESENT' || st === 'P') summary.present += 1;
      else if (st === 'WEEKLY_OFF' || st === 'W/OFF' || st === 'WO') summary.weekly_off += 1;
      else if (st === 'WEEK_OFF_PRESENT' || st === 'WOP') summary.week_off_present += 1;
      else if (st === 'ABSENT' || st === 'A') summary.absent += 1;
      else if (st === 'OD' || st === 'WFH' || st === 'OD/WFH') summary.od_wfh += 1;
      else if (st === 'HALF_DAY' || st === 'HALF_LEAVE' || st === 'HL') {
        summary.half_leave += 1;
        summary.present += 0.5;
      } else if (st === 'COMP_OFF' || st === 'C/OFF') summary.comp_off += 1;
      else summary.present += 1;
    }

    for (const lv of leaveRows) {
      const overlapStart = lv.start_date > startDate ? lv.start_date : startDate;
      const overlapEnd = lv.end_date < endDate ? lv.end_date : endDate;
      const days =
        Math.floor((overlapEnd.getTime() - overlapStart.getTime()) / (1000 * 60 * 60 * 24)) + 1;
      if (days <= 0) continue;

      const lt = String(lv.leave_type || '').toUpperCase();
      if (lt === 'EL' || lt === 'EARNED' || lt === 'EARNED_LEAVE') summary.el += days;
      else if (lt === 'LWP' || lt === 'UNPAID') summary.lwp += days;
      else if (lt === 'RHP') summary.rhp += days;
      else if (lt === 'HALF' || lt === 'HALF_LEAVE') summary.half_leave += days;
      else if (lt === 'COMP_OFF') summary.comp_off += days;
      else summary.el += days;
    }

    summary.payable_days =
      summary.present +
      summary.weekly_off +
      summary.week_off_present +
      summary.od_wfh +
      summary.el +
      summary.rhp +
      summary.comp_off;

    return summary;
  }

  async generatePayrollBatch(month: number, year: number) {
    if (!month || month < 1 || month > 12 || !year || year < 2000) {
      throw new BadRequestException('Valid month (1-12) and year are required.');
    }

    const endOfMonth = new Date(Date.UTC(year, month, 0));

    const employees = await this.prisma.user.findMany({
      where: {
        is_active: true,
        OR: [
          { base_salary: { not: null } },
          { salary_components: { some: { deleted_at: null, is_active: true } } },
        ],
      },
      include: {
        roles: { include: { role: true } },
        salary_components: {
          where: { deleted_at: null, is_active: true },
          orderBy: [{ component_type: 'asc' }, { sort_order: 'asc' }, { created_at: 'asc' }],
        },
      },
    });

    const results = [];
    for (const emp of employees) {
      const isClient =
        emp.roles?.some((ur: any) => ur.role?.name === 'CLIENT' || ur.role?.name === 'CLIENTS') ||
        (emp.designation || '').toUpperCase().includes('CLIENT');
      if (isClient) continue;

      try {
        const existingRecord = await this.prisma.payrollRecord.findUnique({
          where: {
            user_id_month_year: {
              user_id: emp.id,
              month,
              year,
            },
          },
        });

        // Never overwrite finalized / PAID / locked historical payroll records
        if (existingRecord && (existingRecord.is_locked || existingRecord.status === 'PAID')) {
          results.push(existingRecord);
          continue;
        }

        const bonus = existingRecord ? Number(existingRecord.bonus) : 0;
        const adjustmentDeductions = existingRecord ? Number(existingRecord.deductions) : 0;

        // Filter components applicable on or before end of the payroll month
        const applicableComponents = (emp.salary_components || []).filter(
          (c) => !c.effective_date || new Date(c.effective_date) <= endOfMonth,
        );

        let baseSal = 0;
        let pf_deduction = 0;
        let esi_deduction = 0;
        let componentOtherDeductions = 0;
        let gross_earnings = 0;
        let total_deductions = 0;
        let snapshotObj: any;

        if (applicableComponents.length > 0) {
          const earnings = applicableComponents
            .filter((c) => c.component_type === 'EARNING')
            .map((c) => ({
              id: c.id,
              name: c.name,
              amount: Number(c.amount),
              component_type: 'EARNING',
            }));

          const deductions = applicableComponents
            .filter((c) => c.component_type === 'DEDUCTION')
            .map((c) => ({
              id: c.id,
              name: c.name,
              amount: Number(c.amount),
              component_type: 'DEDUCTION',
            }));

          baseSal = earnings.reduce((sum, item) => sum + item.amount, 0);
          gross_earnings = baseSal + bonus;

          for (const d of deductions) {
            const upper = d.name.toUpperCase();
            if (upper === 'PF' || upper.includes('PROVIDENT FUND')) {
              pf_deduction += d.amount;
            } else if (upper === 'ESI' || upper.includes('STATE INSURANCE')) {
              esi_deduction += d.amount;
            } else {
              componentOtherDeductions += d.amount;
            }
          }

          total_deductions =
            deductions.reduce((sum, item) => sum + item.amount, 0) + adjustmentDeductions;

          snapshotObj = {
            mode: 'COMPONENTS',
            earnings,
            deductions,
            bonus,
            adjustment_deductions: adjustmentDeductions,
          };
        } else {
          if (!emp.base_salary) continue;
          baseSal = Number(emp.base_salary);

          if (emp.pf_applicable) {
            if (emp.pf_contribution_type === 'PERCENTAGE') {
              pf_deduction = baseSal * (Number(emp.pf_contribution_value || 0) / 100);
            } else if (emp.pf_contribution_type === 'FIXED') {
              pf_deduction = Number(emp.pf_contribution_value || 0);
            }
          }

          if (emp.esi_applicable) {
            if (emp.esi_contribution_type === 'PERCENTAGE') {
              esi_deduction = baseSal * (Number(emp.esi_contribution_value || 0) / 100);
            } else if (emp.esi_contribution_type === 'FIXED') {
              esi_deduction = Number(emp.esi_contribution_value || 0);
            }
          }

          gross_earnings = baseSal + bonus;
          total_deductions = pf_deduction + esi_deduction + adjustmentDeductions;

          const legacyDeductions: Array<{ name: string; amount: number; component_type: string }> = [];
          if (pf_deduction > 0) {
            legacyDeductions.push({ name: 'PF', amount: pf_deduction, component_type: 'DEDUCTION' });
          }
          if (esi_deduction > 0) {
            legacyDeductions.push({ name: 'ESI', amount: esi_deduction, component_type: 'DEDUCTION' });
          }

          snapshotObj = {
            mode: 'LEGACY',
            earnings: [{ name: 'Basic', amount: baseSal, component_type: 'EARNING' }],
            deductions: legacyDeductions,
            bonus,
            adjustment_deductions: adjustmentDeductions,
          };
        }

        const net_pay = gross_earnings - total_deductions;
        const attendanceSummary = await this.computeMonthAttendanceSummary(emp.id, month, year);

        const record = await this.prisma.payrollRecord.upsert({
          where: {
            user_id_month_year: {
              user_id: emp.id,
              month,
              year,
            },
          },
          update: {
            base_salary: new Prisma.Decimal(baseSal),
            pf_deduction: new Prisma.Decimal(pf_deduction),
            esi_deduction: new Prisma.Decimal(esi_deduction),
            deductions: new Prisma.Decimal(
              applicableComponents.length > 0 ? componentOtherDeductions + adjustmentDeductions : adjustmentDeductions,
            ),
            gross_earnings: new Prisma.Decimal(gross_earnings),
            total_deductions: new Prisma.Decimal(total_deductions),
            net_pay: new Prisma.Decimal(net_pay),
            components_snapshot: JSON.stringify(snapshotObj),
            attendance_snapshot: JSON.stringify(attendanceSummary),
          },
          create: {
            user_id: emp.id,
            month,
            year,
            base_salary: new Prisma.Decimal(baseSal),
            bonus: new Prisma.Decimal(0),
            deductions: new Prisma.Decimal(
              applicableComponents.length > 0 ? componentOtherDeductions : 0,
            ),
            pf_deduction: new Prisma.Decimal(pf_deduction),
            esi_deduction: new Prisma.Decimal(esi_deduction),
            gross_earnings: new Prisma.Decimal(gross_earnings),
            total_deductions: new Prisma.Decimal(total_deductions),
            net_pay: new Prisma.Decimal(net_pay),
            components_snapshot: JSON.stringify(snapshotObj),
            attendance_snapshot: JSON.stringify(attendanceSummary),
            is_locked: false,
            status: 'PROCESSING',
          },
        });
        results.push(record);
      } catch (e) {
        console.error(`Failed to upsert payroll for ${emp.name}:`, e);
      }
    }

    return results;
  }

  async getPayrollHistory(month?: number, year?: number) {
    return this.prisma.payrollRecord.findMany({
      where: {
        ...(month && { month }),
        ...(year && { year }),
      },
      include: {
        user: {
          select: {
            name: true,
            employee_id: true,
            designation: true,
            department: true,
            grade: true,
          },
        },
      },
      orderBy: { created_at: 'desc' },
    });
  }

  async updatePayrollStatus(
    id: string,
    status: string,
    paidAt?: string,
    bonus?: number,
    deductions?: number,
  ) {
    const record = await this.prisma.payrollRecord.findUnique({
      where: { id },
    });

    if (!record) {
      throw new NotFoundException(`Payroll record with ID ${id} not found`);
    }

    if (record.is_locked || record.status === 'PAID') {
      throw new BadRequestException(
        'This payroll record is already paid/finalized and locked from further modification.',
      );
    }

    const finalBonus = bonus !== undefined ? Number(bonus) : Number(record.bonus);
    const adjustmentDeductions = deductions !== undefined ? Number(deductions) : 0;

    let snapshotObj: any = null;
    if (record.components_snapshot) {
      try {
        snapshotObj = JSON.parse(record.components_snapshot);
      } catch {
        snapshotObj = null;
      }
    }

    let grossEarnings = Number(record.base_salary) + finalBonus;
    let totalDeductions =
      Number(record.pf_deduction) +
      Number(record.esi_deduction) +
      Number(record.deductions) +
      adjustmentDeductions;

    if (snapshotObj && Array.isArray(snapshotObj.earnings) && Array.isArray(snapshotObj.deductions)) {
      const earningsSum = snapshotObj.earnings.reduce((s: number, e: any) => s + Number(e.amount || 0), 0);
      const deductionsSum = snapshotObj.deductions.reduce((s: number, d: any) => s + Number(d.amount || 0), 0);
      grossEarnings = earningsSum + finalBonus;
      const finalAdj = deductions !== undefined ? adjustmentDeductions : Number(snapshotObj.adjustment_deductions || 0);
      totalDeductions = deductionsSum + finalAdj;
      snapshotObj.bonus = finalBonus;
      snapshotObj.adjustment_deductions = finalAdj;
    } else if (deductions !== undefined) {
      totalDeductions = Number(record.pf_deduction) + Number(record.esi_deduction) + adjustmentDeductions;
    }

    const net_pay = grossEarnings - totalDeductions;
    if (net_pay < 0) {
      throw new BadRequestException(
        'Total deductions exceed gross earnings, resulting in a negative net payout.',
      );
    }

    const willLock = status === 'PAID' || status === 'FINALIZED';

    return this.prisma.payrollRecord.update({
      where: { id },
      data: {
        status,
        is_locked: willLock,
        bonus: new Prisma.Decimal(finalBonus),
        deductions: new Prisma.Decimal(
          deductions !== undefined
            ? (snapshotObj?.mode === 'COMPONENTS'
                ? Number(record.deductions) - Number(snapshotObj?.adjustment_deductions || 0) + adjustmentDeductions
                : adjustmentDeductions)
            : Number(record.deductions),
        ),
        gross_earnings: new Prisma.Decimal(grossEarnings),
        total_deductions: new Prisma.Decimal(totalDeductions),
        net_pay: new Prisma.Decimal(net_pay),
        ...(snapshotObj ? { components_snapshot: JSON.stringify(snapshotObj) } : {}),
        ...(paidAt && { paid_at: new Date(paidAt) }),
        ...(!paidAt && status === 'PAID' ? { paid_at: new Date() } : {}),
      },
    });
  }

  private async assertPayslipAccess(payrollUserId: string, requesterUserId?: string) {
    if (!requesterUserId) return;

    const requester = await this.prisma.user.findUnique({
      where: { id: requesterUserId },
      include: {
        roles: {
          include: {
            role: {
              include: { permissions: { include: { permission: true } } },
            },
          },
        },
      },
    });

    if (!requester || !requester.is_active) {
      throw new ForbiddenException('Not authorized to access this payslip.');
    }

    const adminEmails = ['admin@globalsafety.com', 'amrvbloggers@gmail.com'];
    const isAdmin =
      adminEmails.includes(requester.email) ||
      (requester.roles || []).some((ur: any) =>
        ['SUPER_ADMIN', 'ADMIN', 'ORGANIZATION_ADMIN'].includes(ur.role?.name),
      );
    if (isAdmin) return;

    const isClient =
      (requester.roles || []).some((ur: any) =>
        ['CLIENT', 'CLIENTS'].includes(ur.role?.name),
      ) || String(requester.designation || '').toUpperCase().includes('CLIENT');
    if (isClient) {
      throw new ForbiddenException('Clients cannot access employee payslips.');
    }

    const permNames = new Set<string>();
    for (const ur of requester.roles || []) {
      for (const rp of ur.role?.permissions || []) {
        if (rp.permission?.name) permNames.add(rp.permission.name);
      }
    }

    if (this.prisma.systemSetting?.findUnique) {
      const customSetting = await this.prisma.systemSetting
        .findUnique({ where: { key: `user_perms_${requesterUserId}` } })
        .catch(() => null);
      if (customSetting?.value) {
        try {
          const arr = JSON.parse(customSetting.value);
          if (Array.isArray(arr)) arr.forEach((p: string) => permNames.add(p));
        } catch {
          // Ignore malformed custom permissions JSON
        }
      }
    }

    if (permNames.has('VIEW_PAYROLL') || permNames.has('MANAGE_PAYROLL')) {
      return;
    }

    if (requesterUserId === payrollUserId) {
      return;
    }

    throw new ForbiddenException('You do not have permission to view another employee payslip.');
  }

  async generatePayslipPdf(
    payrollId: string,
    requesterUserId?: string,
  ): Promise<{ buffer: Buffer; filename: string; record: any }> {
    const record = await this.prisma.payrollRecord.findUnique({
      where: { id: payrollId },
      include: { user: true },
    });

    if (!record) {
      throw new NotFoundException(`Payroll record with ID ${payrollId} not found`);
    }

    await this.assertPayslipAccess(record.user_id, requesterUserId);

    const emp: any = record.user || {};

    // Load Company Settings (name, CIN, address, jurisdiction)
    const settingsRows = this.prisma.systemSetting?.findMany
      ? await this.prisma.systemSetting
          .findMany({
            where: {
              key: {
                in: ['company_name', 'cin_number', 'address', 'payslip_jurisdiction'],
              },
            },
          })
          .catch(() => [])
      : [];

    const settingsMap: Record<string, string> = {};
    for (const r of settingsRows || []) {
      settingsMap[String(r.key)] = String(r.value || '');
    }

    // Resolve Attendance Summary: prefer valid snapshotted JSON, fallback to real DB query
    let attendanceSummary: AttendanceSummarySnapshot | null = null;
    if (record.attendance_snapshot) {
      try {
        const parsed = JSON.parse(record.attendance_snapshot);
        if (parsed && typeof parsed === 'object' && typeof parsed.total_days === 'number') {
          attendanceSummary = {
            total_days: Number(parsed.total_days || 0),
            present: Number(parsed.present || 0),
            weekly_off: Number(parsed.weekly_off || 0),
            week_off_present: Number(parsed.week_off_present || 0),
            absent: Number(parsed.absent || 0),
            od_wfh: Number(parsed.od_wfh || 0),
            el: Number(parsed.el || 0),
            lwp: Number(parsed.lwp || 0),
            rhp: Number(parsed.rhp || 0),
            half_leave: Number(parsed.half_leave || 0),
            comp_off: Number(parsed.comp_off || 0),
            payable_days: Number(parsed.payable_days || 0),
          };
        }
      } catch {
        attendanceSummary = null;
      }
    }
    if (!attendanceSummary) {
      attendanceSummary = await this.computeMonthAttendanceSummary(
        record.user_id,
        record.month,
        record.year,
      );
    }

    const totalLoggedDays =
      Number(attendanceSummary.present || 0) +
      Number(attendanceSummary.weekly_off || 0) +
      Number(attendanceSummary.week_off_present || 0) +
      Number(attendanceSummary.absent || 0) +
      Number(attendanceSummary.od_wfh || 0) +
      Number(attendanceSummary.el || 0) +
      Number(attendanceSummary.lwp || 0) +
      Number(attendanceSummary.rhp || 0) +
      Number(attendanceSummary.half_leave || 0) +
      Number(attendanceSummary.comp_off || 0);

    const attendanceText =
      totalLoggedDays > 0
        ? `${formatAttendanceCount(attendanceSummary.payable_days)} out of ${attendanceSummary.total_days}`
        : `0.00 out of ${attendanceSummary.total_days}`;

    // Resolve Actuals, Earnings & Deductions from snapshot or legacy scalar fields
    let actuals: PayslipLineItem[] = [];
    let earnings: PayslipLineItem[] = [];
    let deductions: PayslipLineItem[] = [];

    let snapshotObj: any = null;
    if (record.components_snapshot) {
      try {
        snapshotObj = JSON.parse(record.components_snapshot);
      } catch {
        snapshotObj = null;
      }
    }

    if (snapshotObj && snapshotObj.mode === 'COMPONENTS') {
      actuals = (snapshotObj.earnings || []).map((item: any) => ({
        name: String(item.name || 'Earning'),
        amount: Number(item.amount || 0),
      }));
      earnings = actuals.map((item) => ({ ...item }));
      const bonusVal = Number(snapshotObj.bonus ?? record.bonus ?? 0);
      if (bonusVal > 0) {
        earnings.push({ name: 'Bonus / Incentives', amount: bonusVal });
      }

      deductions = (snapshotObj.deductions || []).map((item: any) => ({
        name: String(item.name || 'Deduction'),
        amount: Number(item.amount || 0),
      }));
      const adjDed = Number(snapshotObj.adjustment_deductions ?? 0);
      if (adjDed > 0) {
        deductions.push({ name: 'Other Deductions', amount: adjDed });
      }
    } else {
      const baseSal = Number(record.base_salary || 0);
      const bonusVal = Number(record.bonus || 0);
      actuals = [{ name: 'Basic Salary', amount: baseSal }];
      earnings = [{ name: 'Basic Salary', amount: baseSal }];
      if (bonusVal > 0) {
        earnings.push({ name: 'Bonus / Incentives', amount: bonusVal });
      }

      if (Number(record.pf_deduction || 0) > 0) {
        deductions.push({ name: 'PF', amount: Number(record.pf_deduction) });
      }
      if (Number(record.esi_deduction || 0) > 0) {
        deductions.push({ name: 'ESI', amount: Number(record.esi_deduction) });
      }
      if (Number(record.deductions || 0) > 0) {
        deductions.push({ name: 'Other Deductions', amount: Number(record.deductions) });
      }
    }

    if (actuals.length === 0) {
      actuals = [{ name: 'Basic Salary', amount: Number(record.base_salary || 0) }];
    }
    if (earnings.length === 0) {
      earnings = actuals.map((a) => ({ ...a }));
    }
    if (deductions.length === 0) {
      deductions = [{ name: 'Nil', amount: 0 }];
    }

    const totalActuals = actuals.reduce((s, item) => s + Number(item.amount || 0), 0);
    const computedEarningsSum = earnings.reduce((s, item) => s + Number(item.amount || 0), 0);
    const computedDeductionsSum = deductions.reduce((s, item) => s + Number(item.amount || 0), 0);

    const grossEarnings =
      Number(record.gross_earnings || 0) > 0 ? Number(record.gross_earnings) : computedEarningsSum;
    const totalDeductions =
      Number(record.total_deductions || 0) > 0 || computedDeductionsSum === 0
        ? Number(record.total_deductions || 0)
        : computedDeductionsSum;
    const netSalary =
      record.net_pay !== undefined && record.net_pay !== null
        ? Number(record.net_pay)
        : grossEarnings - totalDeductions;

    const monthNames = [
      'January',
      'February',
      'March',
      'April',
      'May',
      'June',
      'July',
      'August',
      'September',
      'October',
      'November',
      'December',
    ];
    const monthIdx = Math.max(0, Math.min(11, (Number(record.month) || 1) - 1));
    const monthName = monthNames[monthIdx] || `Month ${record.month}`;

    const parsedJoinDate = emp.join_date ? new Date(emp.join_date) : null;
    const dojFormatted =
      parsedJoinDate && !isNaN(parsedJoinDate.getTime())
        ? parsedJoinDate.toLocaleDateString('en-GB', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
          })
        : 'N/A';

    const buffer = await buildPayslipPdfBuffer({
      company: {
        name: settingsMap['company_name'] || 'Global Safety Solution',
        cinNumber: settingsMap['cin_number'] || '',
        address: settingsMap['address'] || '',
        logoBuffer: loadDefaultCompanyLogoBuffer(),
      },
      period: {
        monthName,
        year: record.year,
      },
      employee: {
        employeeId: emp.employee_id || 'N/A',
        name: emp.name || 'N/A',
        designation: emp.designation || 'N/A',
        department: emp.department || 'N/A',
        doj: dojFormatted,
        grade: emp.grade || 'N/A',
        pfNumber: emp.pf_applicable && emp.pf_number ? emp.pf_number : 'N/A',
        esiNumber: emp.esi_applicable && emp.esi_number ? emp.esi_number : 'N/A',
        bankAccountNumber: emp.bank_account_number || 'N/A',
        bankName: emp.bank_name || 'N/A',
        uanNumber: emp.uan_number || 'N/A',
        attendanceText,
        panNumber: emp.pan_number || 'N/A',
      },
      actuals,
      earnings,
      deductions,
      totals: {
        totalActuals,
        grossEarnings,
        totalDeductions,
        netSalary,
      },
      attendance: attendanceSummary,
      jurisdiction: settingsMap['payslip_jurisdiction'] || '',
    });

    const safeName = String(emp.name || 'Employee')
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, '_');
    return {
      buffer,
      filename: `Payslip_${safeName}_${monthName}_${record.year}.pdf`,
      record,
    };
  }
}
