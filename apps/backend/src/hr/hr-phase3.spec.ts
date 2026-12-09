import { ForbiddenException } from '@nestjs/common';
import { PDFDocument } from 'pdf-lib';
import { HRService } from './hr.service';
import { amountInWordsINR, buildPayslipPdfBuffer } from './payslip-pdf.util';

describe('Phase 3: PaySlipFormat9 PDFKit Generator & Payslip API', () => {
  let userStore: Map<string, any>;
  let payrollStore: Map<string, any>;
  let settingsStore: Map<string, any>;
  let attendanceStore: any[];
  let leaveStore: any[];
  let mockPrisma: any;
  let hrService: HRService;

  beforeEach(() => {
    userStore = new Map();
    payrollStore = new Map();
    settingsStore = new Map([
      ['company_name', { key: 'company_name', value: 'Global Safety Solution' }],
      ['cin_number', { key: 'cin_number', value: 'U74999JH2020PTC014512' }],
      [
        'address',
        {
          key: 'address',
          value: '101 Safety Chambers, Main Road, Ranchi, Jharkhand - 834001',
        },
      ],
      ['payslip_jurisdiction', { key: 'payslip_jurisdiction', value: 'Ranchi' }],
    ]);
    attendanceStore = [];
    leaveStore = [];

    mockPrisma = {
      user: {
        findUnique: jest.fn(async ({ where }: any) => userStore.get(where.id) || null),
      },
      payrollRecord: {
        findUnique: jest.fn(async ({ where, include }: any) => {
          const rec = payrollStore.get(where.id);
          if (!rec) return null;
          return {
            ...rec,
            ...(include?.user ? { user: userStore.get(rec.user_id) || null } : {}),
          };
        }),
      },
      systemSetting: {
        findMany: jest.fn(async ({ where }: any = {}) => {
          const all = Array.from(settingsStore.values());
          if (where?.key?.in) {
            return all.filter((s) => where.key.in.includes(s.key));
          }
          return all;
        }),
        findUnique: jest.fn(async ({ where }: any) => settingsStore.get(where.key) || null),
      },
      attendance: {
        findMany: jest.fn(async ({ where }: any = {}) =>
          attendanceStore.filter((a) => !where?.user_id || a.user_id === where.user_id),
        ),
      },
      leaveRequest: {
        findMany: jest.fn(async ({ where }: any = {}) =>
          leaveStore.filter((l) => !where?.user_id || l.user_id === where.user_id),
        ),
      },
    };

    hrService = new HRService(mockPrisma);
  });

  it('converts INR net salary to exact Indian English words', () => {
    expect(amountInWordsINR(41993)).toBe(
      'Rupees Forty One Thousand Nine Hundred Ninety Three Only.',
    );
    expect(amountInWordsINR(0)).toBe('Rupees Zero Only.');
    expect(amountInWordsINR(150000)).toBe('Rupees One Lakh Fifty Thousand Only.');
    expect(amountInWordsINR(10203040)).toBe(
      'Rupees One Crore Two Lakh Three Thousand Forty Only.',
    );
  });

  it('generates a valid single-page A4 portrait Payslip PDF for the reference sample salary structure', async () => {
    userStore.set('emp-ref', {
      id: 'emp-ref',
      name: 'Md Gufran Alam',
      email: 'gufran@gss.test',
      employee_id: 'PB5314',
      designation: 'Sr. Engineer',
      department: 'Construction',
      grade: 'P4',
      join_date: new Date('2024-11-28T00:00:00Z'),
      pf_applicable: true,
      pf_number: 'GJ/AHD/56669/13430',
      esi_applicable: false,
      esi_number: null,
      bank_account_number: '924010051856320',
      bank_name: 'Axis Bank Ltd.',
      uan_number: '101494511419',
      pan_number: 'BPOPA2628N',
      is_active: true,
      roles: [{ role: { name: 'EMPLOYEE', permissions: [] } }],
    });

    payrollStore.set('pay-ref', {
      id: 'pay-ref',
      user_id: 'emp-ref',
      month: 7,
      year: 2025,
      base_salary: 43993,
      bonus: 0,
      deductions: 200,
      pf_deduction: 1800,
      esi_deduction: 0,
      gross_earnings: 43993,
      total_deductions: 2000,
      net_pay: 41993,
      status: 'PAID',
      is_locked: true,
      components_snapshot: JSON.stringify({
        mode: 'COMPONENTS',
        earnings: [
          { name: 'Basic', amount: 19334 },
          { name: 'HRA', amount: 7734 },
          { name: 'CEA', amount: 200 },
          { name: 'Special Allowance', amount: 2900 },
          { name: 'Add. Special Allowance', amount: 10278 },
          { name: 'CCA', amount: 1547 },
          { name: 'Uniform Allowance', amount: 2000 },
        ],
        deductions: [
          { name: 'PT', amount: 200 },
          { name: 'PF', amount: 1800 },
          { name: 'TDS', amount: 0 },
        ],
        bonus: 0,
        adjustment_deductions: 0,
      }),
      attendance_snapshot: JSON.stringify({
        total_days: 31,
        present: 25,
        weekly_off: 0,
        week_off_present: 4,
        absent: 0,
        od_wfh: 0,
        el: 0,
        lwp: 0,
        rhp: 0,
        half_leave: 0,
        comp_off: 2,
        payable_days: 31,
      }),
    });

    const result = await hrService.generatePayslipPdf('pay-ref');
    expect(result.filename).toBe('Payslip_Md_Gufran_Alam_July_2025.pdf');
    expect(result.buffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    const loaded = await PDFDocument.load(result.buffer);
    expect(loaded.getPageCount()).toBe(1);
    const { width, height } = loaded.getPage(0).getSize();
    expect(Math.round(width)).toBe(595);
    expect(Math.round(height)).toBe(842);
  });

  it('keeps long employee names and 18+ long salary component names on a single A4 page without overflow', async () => {
    const manyEarnings = Array.from({ length: 18 }, (_, i) => ({
      name: `Custom Field Operations Risk & Safety Allowance Tier ${i + 1}`,
      amount: 1500 + i * 100,
    }));
    const manyDeductions = [
      { name: 'Provident Fund Statutory Contribution', amount: 1800 },
      { name: 'Professional Tax State Levy', amount: 200 },
      { name: 'Tax Deducted at Source', amount: 500 },
    ];
    const gross = manyEarnings.reduce((s, e) => s + e.amount, 0);
    const ded = manyDeductions.reduce((s, d) => s + d.amount, 0);

    const buffer = await buildPayslipPdfBuffer({
      company: {
        name: 'Global Safety Solution Industrial Engineering Services Pvt. Ltd.',
        cinNumber: 'U74999JH2020PTC014512',
        address: '101 Safety Chambers, Industrial Area Phase II, Main Highway, Ranchi, Jharkhand 834001',
        logoBuffer: null,
      },
      period: { monthName: 'December', year: 2026 },
      employee: {
        employeeId: 'GSS/EMP/2026/099',
        name: 'Dr. Venkatasubramanian Narayanaswamy Krishnamurthy-Chattopadhyay',
        designation: 'Principal Structural & Lifting Safety Lead Inspector',
        department: 'Engineering & Field Operations Division',
        doj: '01/04/2022',
        grade: 'E5',
        pfNumber: 'JH/RAN/12345/999',
        esiNumber: 'N/A',
        bankAccountNumber: '5010012345678901',
        bankName: 'State Bank of India Commercial Branch',
        uanNumber: '100998877665',
        attendanceText: '0.00 out of 31',
        panNumber: 'ABCDE1234F',
      },
      actuals: manyEarnings,
      earnings: manyEarnings,
      deductions: manyDeductions,
      totals: {
        totalActuals: gross,
        grossEarnings: gross,
        totalDeductions: ded,
        netSalary: gross - ded,
      },
      attendance: {
        total_days: 31,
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
      },
      jurisdiction: '',
    });

    const loaded = await PDFDocument.load(buffer);
    expect(loaded.getPageCount()).toBe(1);
  });

  it('enforces RBAC and self-access rules on generatePayslipPdf', async () => {
    userStore.set('emp-owner', {
      id: 'emp-owner',
      name: 'Owner Staff',
      email: 'owner@gss.test',
      is_active: true,
      roles: [{ role: { name: 'EMPLOYEE', permissions: [] } }],
    });
    userStore.set('emp-other', {
      id: 'emp-other',
      name: 'Other Staff',
      email: 'other@gss.test',
      is_active: true,
      roles: [{ role: { name: 'EMPLOYEE', permissions: [] } }],
    });
    userStore.set('client-1', {
      id: 'client-1',
      name: 'Client User',
      email: 'client@client.test',
      is_active: true,
      roles: [{ role: { name: 'CLIENT', permissions: [] } }],
    });
    userStore.set('hr-1', {
      id: 'hr-1',
      name: 'HR Manager',
      email: 'hr@gss.test',
      is_active: true,
      roles: [
        {
          role: {
            name: 'HR_MANAGER',
            permissions: [{ permission: { name: 'VIEW_PAYROLL' } }],
          },
        },
      ],
    });

    payrollStore.set('pay-own', {
      id: 'pay-own',
      user_id: 'emp-owner',
      month: 6,
      year: 2026,
      base_salary: 25000,
      bonus: 0,
      deductions: 0,
      pf_deduction: 0,
      esi_deduction: 0,
      gross_earnings: 25000,
      total_deductions: 0,
      net_pay: 25000,
      status: 'PAID',
      is_locked: true,
      components_snapshot: null,
      attendance_snapshot: null,
    });

    // Owner employee can download their own payslip
    const selfRes = await hrService.generatePayslipPdf('pay-own', 'emp-owner');
    expect(selfRes.buffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    // HR with VIEW_PAYROLL can download employee payslip
    const hrRes = await hrService.generatePayslipPdf('pay-own', 'hr-1');
    expect(hrRes.buffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    // Another employee without VIEW_PAYROLL is rejected
    await expect(hrService.generatePayslipPdf('pay-own', 'emp-other')).rejects.toThrow(
      ForbiddenException,
    );

    // Client user is rejected
    await expect(hrService.generatePayslipPdf('pay-own', 'client-1')).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('handles legacy empty attendance_snapshot and invalid join_date gracefully without 500 error', async () => {
    userStore.set('emp-legacy', {
      id: 'emp-legacy',
      name: 'Legacy Employee',
      email: 'legacy@gss.test',
      join_date: 'invalid-date',
      is_active: true,
      roles: [{ role: { name: 'EMPLOYEE', permissions: [] } }],
    });
    payrollStore.set('pay-legacy', {
      id: 'pay-legacy',
      user_id: 'emp-legacy',
      month: 12,
      year: 2026,
      base_salary: 30000,
      bonus: 0,
      deductions: 0,
      pf_deduction: 0,
      esi_deduction: 0,
      gross_earnings: 30000,
      total_deductions: 0,
      net_pay: 30000,
      status: 'PAID',
      is_locked: true,
      components_snapshot: '{"bad": true}',
      attendance_snapshot: '{}',
    });

    const result = await hrService.generatePayslipPdf('pay-legacy', 'emp-legacy');
    expect(result.buffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    expect(result.filename).toBe('Payslip_Legacy_Employee_December_2026.pdf');
  });
});
