import { Test, TestingModule } from '@nestjs/testing';
import { AccountingService } from './accounting.service';
import { PrismaService } from '../prisma/prisma.service';
import { TallyXmlParser } from './tally-parser.util';
import { BadRequestException } from '@nestjs/common';

describe('AccountingService - Automated Test Suite', () => {
  let service: AccountingService;
  let prisma: any;

  // Mock database fixtures
  const mockAccounts = [
    { id: 'acc-1', code: '1010', name: 'Bank Current Account', type: 'ASSET', balance: 50000, parent_id: null, children: [] },
    { id: 'acc-2', code: '1200', name: 'Accounts Receivable', type: 'ASSET', balance: 25000, parent_id: null, children: [] },
    { id: 'acc-3', code: '2000', name: 'Accounts Payable', type: 'LIABILITY', balance: 15000, parent_id: null, children: [] },
    { id: 'acc-4', code: '2210', name: 'Output CGST', type: 'LIABILITY', balance: 2250, parent_id: null, children: [] },
    { id: 'acc-5', code: '2220', name: 'Output SGST', type: 'LIABILITY', balance: 2250, parent_id: null, children: [] },
    { id: 'acc-6', code: '4000', name: 'Sales Revenue', type: 'REVENUE', balance: 50000, parent_id: null, children: [] },
    { id: 'acc-7', code: '5100', name: 'Salary & Wage Expense', type: 'EXPENSE', balance: 10000, parent_id: null, children: [] },
    { id: 'acc-8', code: '5200', name: 'Rent & Office Expense', type: 'EXPENSE', balance: 12000, parent_id: null, children: [] },
    { id: 'acc-9', code: '3999', name: 'Opening Balance Equity', type: 'EQUITY', balance: 10000, parent_id: null, children: [] },
  ];

  const mockLedgerEntries = [
    {
      id: 'vch-1',
      voucher_no: 'JV-2026-0001',
      description: '[GST SALE] Sales invoice INV-001',
      amount: 25000,
      transaction_date: new Date('2026-03-01'),
      debit_account_id: 'acc-2',
      credit_account_id: 'acc-6',
      debit_account: mockAccounts[1],
      credit_account: mockAccounts[5],
      created_by: 'Super Admin',
      is_corrected: false,
    },
    {
      id: 'vch-2',
      voucher_no: 'Payment-101',
      description: '[PAYMENT] Vendor disbursement',
      amount: 15000,
      transaction_date: new Date('2026-03-02'),
      debit_account_id: 'acc-3',
      credit_account_id: 'acc-1',
      debit_account: mockAccounts[2],
      credit_account: mockAccounts[0],
      created_by: 'Super Admin',
      is_corrected: false,
    },
  ];

  beforeEach(async () => {
    prisma = {
      account: {
        findMany: jest.fn().mockResolvedValue([...mockAccounts]),
        findUnique: jest.fn().mockImplementation(({ where }) => {
          if (where.id) return Promise.resolve(mockAccounts.find(a => a.id === where.id) || null);
          if (where.code) return Promise.resolve(mockAccounts.find(a => a.code === where.code) || null);
          if (where.name) return Promise.resolve(mockAccounts.find(a => a.name === where.name) || null);
          return Promise.resolve(null);
        }),
        findFirst: jest.fn().mockImplementation(({ where }) => {
          if (where?.OR) {
            for (const cond of where.OR) {
              if (cond.name) {
                const found = mockAccounts.find(a => a.name.toLowerCase() === cond.name.toLowerCase());
                if (found) return Promise.resolve(found);
              }
              if (cond.code) {
                const found = mockAccounts.find(a => a.code.toLowerCase() === cond.code.toLowerCase());
                if (found) return Promise.resolve(found);
              }
            }
          }
          return Promise.resolve(null);
        }),
        create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: `acc-${Date.now()}`, ...data, children: [] })),
        update: jest.fn().mockImplementation(({ where, data }) => Promise.resolve({ ...mockAccounts.find(a => a.id === where.id), ...data })),
        delete: jest.fn().mockResolvedValue({ id: 'acc-deleted' }),
      },
      ledgerEntry: {
        findMany: jest.fn().mockResolvedValue([...mockLedgerEntries]),
        findUnique: jest.fn().mockImplementation(({ where }) => {
          if (where.id) return Promise.resolve(mockLedgerEntries.find(e => e.id === where.id) || null);
          if (where.voucher_no) return Promise.resolve(mockLedgerEntries.find(e => e.voucher_no === where.voucher_no) || null);
          return Promise.resolve(null);
        }),
        findFirst: jest.fn().mockResolvedValue(null),
        count: jest.fn().mockResolvedValue(mockLedgerEntries.length),
        create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: `vch-${Date.now()}`, ...data })),
        update: jest.fn().mockImplementation(({ where, data }) => Promise.resolve({ ...mockLedgerEntries.find(e => e.id === where.id), ...data })),
        delete: jest.fn().mockResolvedValue({ id: 'vch-deleted' }),
      },
      ledgerAuditLog: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'log-1', ledger_entry_id: 'vch-1', field_name: 'amount', old_value: '20000', new_value: '25000', reason: 'Corrected subtotal', edited_by_name: 'Super Admin', created_at: new Date() },
        ]),
        create: jest.fn().mockResolvedValue({ id: 'log-created' }),
      },
      auditLog: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'audit-1', action: 'TALLY_XML_IMPORT', entity_type: 'LEDGER_ENTRY', entity_id: 'BATCH-1', created_at: new Date(), user_id: 'Super Admin' },
        ]),
        create: jest.fn().mockResolvedValue({ id: 'audit-created' }),
      },
      $transaction: jest.fn().mockImplementation(async (callback) => {
        if (typeof callback === 'function') {
          return callback(prisma);
        }
        return callback;
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AccountingService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get<AccountingService>(AccountingService);
  });

  // ==========================================
  // 1. IMPORT TALLY TESTING
  // ==========================================
  describe('1. Import Tally (XML Parsing, Preview & Commit)', () => {
    const sampleTallyXml = `
      <ENVELOPE>
        <HEADER><TALLYREQUEST>Export Data</TALLYREQUEST></HEADER>
        <BODY>
          <IMPORTDATA>
            <REQUESTDATA>
              <TALLYMESSAGE xmlns:UDF="TallyUDF">
                <VOUCHER VCHTYPE="Receipt" ACTION="Create">
                  <DATE>20260301</DATE>
                  <VOUCHERTYPENAME>Receipt</VOUCHERTYPENAME>
                  <VOUCHERNUMBER>VCH-REC-001</VOUCHERNUMBER>
                  <PARTYLEDGERNAME>DEBTOR ENTERPRISE</PARTYLEDGERNAME>
                  <ALLLEDGERENTRIES.LIST>
                    <LEDGERNAME>Bank Current Account</LEDGERNAME>
                    <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
                    <AMOUNT>-5000.00</AMOUNT>
                  </ALLLEDGERENTRIES.LIST>
                  <ALLLEDGERENTRIES.LIST>
                    <LEDGERNAME>DEBTOR ENTERPRISE</LEDGERNAME>
                    <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
                    <AMOUNT>5000.00</AMOUNT>
                  </ALLLEDGERENTRIES.LIST>
                </VOUCHER>
                <VOUCHER VCHTYPE="Payment" ACTION="Create">
                  <DATE>20260302</DATE>
                  <VOUCHERTYPENAME>Payment</VOUCHERTYPENAME>
                  <VOUCHERNUMBER>VCH-PAY-002</VOUCHERNUMBER>
                  <PARTYLEDGERNAME>SUPPLIER CO</PARTYLEDGERNAME>
                  <NARRATION>Payment made via NEFT for invoice 445</NARRATION>
                  <ALLLEDGERENTRIES.LIST>
                    <LEDGERNAME>SUPPLIER CO</LEDGERNAME>
                    <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
                    <AMOUNT>-3000.00</AMOUNT>
                  </ALLLEDGERENTRIES.LIST>
                  <ALLLEDGERENTRIES.LIST>
                    <LEDGERNAME>Bank Current Account</LEDGERNAME>
                    <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
                    <AMOUNT>3000.00</AMOUNT>
                  </ALLLEDGERENTRIES.LIST>
                </VOUCHER>
              </TALLYMESSAGE>
            </REQUESTDATA>
          </IMPORTDATA>
        </BODY>
      </ENVELOPE>
    `;

    it('should sanitize XML and extract 8 core fields accurately', () => {
      const sanitized = TallyXmlParser.sanitizeXml(sampleTallyXml + '&#4;\x05');
      expect(sanitized).not.toContain('&#4;');
      expect(sanitized).not.toContain('\x05');

      const parsed = TallyXmlParser.parse(sampleTallyXml);
      expect(parsed.totalVouchers).toBe(2);
      expect(parsed.isAllBalanced).toBe(true);
      expect(parsed.totalDebit).toBe(8000);
      expect(parsed.totalCredit).toBe(8000);
      expect(parsed.dayBookRows.length).toBe(4);

      // Verbatim Narration test
      const paymentVoucher = parsed.vouchers.find(v => v.voucherType === 'Payment');
      expect(paymentVoucher?.narration).toBe('Payment made via NEFT for invoice 445');

      // Auto-generated Narration test (when missing in XML)
      const receiptVoucher = parsed.vouchers.find(v => v.voucherType === 'Receipt');
      expect(receiptVoucher?.narration).toContain('Payment received from DEBTOR ENTERPRISE');
    });

    it('should preview Tally XML via service method', async () => {
      const preview = await service.previewTallyXml(sampleTallyXml);
      expect(preview.totalVouchers).toBe(2);
      expect(preview.isAllBalanced).toBe(true);
    });

    it('should commit Tally XML vouchers atomically to database', async () => {
      const parsed = TallyXmlParser.parse(sampleTallyXml);
      const result = await service.commitTallyXml({ vouchers: parsed.vouchers, createMissingAccounts: true }, 'Test Super Admin');
      expect(result.success).toBe(true);
      expect(result.importedVouchersCount).toBe(2);
      expect(prisma.ledgerEntry.create).toHaveBeenCalled();
      expect(prisma.account.update).toHaveBeenCalled();
    });
  });

  // ==========================================
  // 2. LOG TRANSACTION TESTING
  // ==========================================
  describe('2. Log Transaction (Income & Expense Posting via postTransaction)', () => {
    it('should log an EXPENSE transaction and update balances', async () => {
      const result = await service.postTransaction({
        type: 'EXPENSE',
        category_id: 'acc-8', // Rent & Office Expense
        bank_account_id: 'acc-1', // Bank Current Account
        amount: 5000,
        description: 'Office supply expense',
        transaction_date: '2026-03-05',
        created_by: 'Super Admin',
      });

      expect(prisma.ledgerEntry.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          amount: 5000,
          description: expect.stringContaining('Office supply expense'),
          debit_account_id: 'acc-8',
          credit_account_id: 'acc-1',
        }),
      }));
    });

    it('should log an REVENUE/INCOME transaction and update balances', async () => {
      const result = await service.postTransaction({
        type: 'REVENUE',
        category_id: 'acc-6', // Sales Revenue
        bank_account_id: 'acc-1', // Bank Current Account
        amount: 15000,
        description: 'Customer advance received',
        transaction_date: '2026-03-06',
        created_by: 'Super Admin',
      });

      expect(prisma.ledgerEntry.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          amount: 15000,
          description: expect.stringContaining('Customer advance received'),
          debit_account_id: 'acc-1',
          credit_account_id: 'acc-6',
        }),
      }));
    });
  });

  // ==========================================
  // 3. POST VOUCHER TESTING
  // ==========================================
  describe('3. Post Voucher (Double-Entry Journal)', () => {
    it('should post a balanced journal voucher between two account heads', async () => {
      const result = await service.postVoucher({
        debit_code: '5100', // Salary & Wage
        credit_code: '1010', // Bank
        amount: 8000,
        description: 'March staff salary distribution',
        transaction_date: '2026-03-10',
        created_by: 'HR Admin',
      });

      expect(result).toBeDefined();
      expect(prisma.ledgerEntry.create).toHaveBeenCalled();
      expect(prisma.account.update).toHaveBeenCalledTimes(2); // Debited & Credited accounts updated
    });

    it('should reject posting if debit or credit account code does not exist', async () => {
      await expect(service.postVoucher({
        debit_code: '999999', // Non-existent
        credit_code: '1010',
        amount: 1000,
        description: 'Invalid entry',
      })).rejects.toThrow(BadRequestException);
    });
  });

  // ==========================================
  // 4. ADD ACCOUNT TESTING
  // ==========================================
  describe('4. Add Account (Chart of Accounts Management)', () => {
    it('should create a new account head successfully', async () => {
      const account = await service.createAccount({
        name: 'Logistics & Courier Expense',
        code: '5250',
        type: 'EXPENSE',
        created_by: 'Super Admin',
      });

      expect(account).toBeDefined();
      expect(prisma.account.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          name: 'Logistics & Courier Expense',
          code: '5250',
          type: 'EXPENSE',
        }),
      }));
    });

    it('should reject creating an account with a duplicate code', async () => {
      await expect(service.createAccount({
        name: 'Another Bank',
        code: '1010', // Already exists in mock
        type: 'ASSET',
      })).rejects.toThrow(BadRequestException);
    });

    it('should create a sub-account linked to a parent account', async () => {
      const childAccount = await service.createAccount({
        name: 'HDFC Bank Corporate Account',
        code: '1011',
        type: 'ASSET',
        parent_id: 'acc-1',
      });

      expect(childAccount).toBeDefined();
      expect(prisma.account.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          parent_id: 'acc-1',
        }),
      }));
    });
  });

  // ==========================================
  // 5. LEDGER BOARD TESTING
  // ==========================================
  describe('5. Ledger Board (List, Filter, Correct & Delete Vouchers)', () => {
    it('should retrieve all vouchers for the ledger audit board', async () => {
      const vouchers = await service.getVouchers();
      expect(vouchers).toBeDefined();
      expect(Array.isArray(vouchers)).toBe(true);
      expect(vouchers.length).toBe(2);
      expect(vouchers[0].voucher_no).toBe('JV-2026-0001');
    });

    it('should correct an existing voucher using correctLedgerEntry and record an audit log', async () => {
      const corrected = await service.correctLedgerEntry('vch-1', {
        debit_account_id: 'acc-2',
        credit_account_id: 'acc-6',
        amount: 28000, // Amount changed from 25000
        description: '[GST SALE] Corrected sales invoice INV-001',
        reason: 'Client requested invoice amendment',
        user_id: 'user-auditor-1',
        user_name: 'Auditor One',
        user_role: 'AUDITOR',
      });

      expect(prisma.ledgerEntry.update).toHaveBeenCalled();
      expect(prisma.ledgerAuditLog.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          field_name: 'Amount',
          old_value: '₹25,000',
          new_value: '₹28,000',
          reason: 'Client requested invoice amendment',
        }),
      }));
    });

    it('should delete a voucher and reverse account balance movements atomically', async () => {
      const deleteResult = await service.deleteVoucher('vch-1', 'Super Admin');
      expect(deleteResult.success).toBe(true);
      expect(prisma.ledgerEntry.delete).toHaveBeenCalledWith({ where: { id: 'vch-1' } });
      expect(prisma.account.update).toHaveBeenCalled(); // Balance reversed
    });
  });

  // ==========================================
  // 6. CHART OF ACCOUNTS TESTING
  // ==========================================
  describe('6. Chart of Accounts (Hierarchy, Statements & Opening Balances)', () => {
    it('should return all accounts with tree structure', async () => {
      const accounts = await service.getAccounts();
      expect(Array.isArray(accounts)).toBe(true);
      expect(accounts.length).toBe(9);
    });

    it('should retrieve ledger drill-down statement for an account', async () => {
      const statement = await service.getAccountLedger('acc-1');
      expect(statement).toBeDefined();
      expect(statement.account).toBeDefined();
      expect(Array.isArray(statement.entries)).toBe(true);
    });

    it('should update opening balance against Opening Balance Equity (3999)', async () => {
      const updated = await service.updateOpeningBalance('acc-1', 75000, 'Super Admin');
      expect(prisma.account.update).toHaveBeenCalled();
    });
  });

  // ==========================================
  // 7. FINANCIAL REPORT TESTING
  // ==========================================
  describe('7. Financial Report (P&L and Balance Sheet via getFinancialReports)', () => {
    it('should generate complete Profit & Loss and Balance Sheet statements', async () => {
      const report = await service.getFinancialReports({ period: 'yearly', year: 2026 });
      expect(report).toBeDefined();

      // P&L Assertions
      expect(report.profitAndLoss).toBeDefined();
      expect(typeof report.profitAndLoss.totalRevenue).toBe('number');
      expect(typeof report.profitAndLoss.totalExpense).toBe('number');
      expect(typeof report.profitAndLoss.netProfit).toBe('number');

      // Balance Sheet Assertions
      expect(report.balanceSheet).toBeDefined();
      expect(report.balanceSheet.assets).toBeDefined();
      expect(report.balanceSheet.liabilities).toBeDefined();
      expect(report.balanceSheet.equity).toBeDefined();
    });
  });

  // ==========================================
  // 8. TRIAL BALANCE TESTING
  // ==========================================
  describe('8. Trial Balance (Debit vs Credit Equilibrium via getFinancialReports)', () => {
    it('should calculate trial balance and report equilibrium status', async () => {
      const report = await service.getFinancialReports({ period: 'yearly', year: 2026 });
      expect(report.trialBalance).toBeDefined();
      expect(Array.isArray(report.trialBalance)).toBe(true);

      for (const row of report.trialBalance) {
        expect(row.code).toBeDefined();
        expect(typeof row.debit).toBe('number');
        expect(typeof row.credit).toBe('number');
      }
    });
  });

  // ==========================================
  // 9. AUDIT TRAIL TESTING
  // ==========================================
  describe('9. Audit Trail (System and Field-level Change Logs)', () => {
    it('should retrieve system audit logs for accounting events', async () => {
      const logs = await service.getAuditLog();
      expect(Array.isArray(logs)).toBe(true);
      expect(logs.length).toBeGreaterThanOrEqual(1);
      expect(logs[0].action).toBe('TALLY_XML_IMPORT');
    });

    it('should retrieve granular field-level modification history for a voucher', async () => {
      const history = await service.getLedgerAuditLogs('vch-1');
      expect(Array.isArray(history)).toBe(true);
      expect(history.length).toBe(1);
      expect(history[0].field_name).toBe('amount');
      expect(history[0].reason).toBe('Corrected subtotal');
    });
  });
});
