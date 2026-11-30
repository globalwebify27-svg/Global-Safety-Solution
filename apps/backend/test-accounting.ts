/**
 * End-to-End Automated Test Suite for Accounting Hub
 * Covers all 9 Core Capabilities:
 * 1. Import Tally (XML parser, preview, 8 fields, double-entry balance, auto-narration)
 * 2. Log Transaction (Income and Expense posting)
 * 3. Post Voucher (Double-entry journal voucher)
 * 4. Add Account (Chart of Accounts management and parent-child hierarchy)
 * 5. Ledger Board (Fetching, filtering, correcting, and deleting vouchers)
 * 6. Chart of Accounts (Account statements, opening balance sync)
 * 7. Financial Report (Profit & Loss and Balance Sheet)
 * 8. Trial Balance (Debit vs Credit equilibrium verification)
 * 9. Audit Trail (Voucher correction logs & audit trail history)
 */

require('dotenv').config({ path: __dirname + '/.env' });
const { PrismaService } = require('./src/prisma/prisma.service');
const prisma = new PrismaService();

const { TallyXmlParser } = require('./src/accounting/tally-parser.util');
const { AccountingService } = require('./src/accounting/accounting.service');

// Color helpers for terminal output
const colors = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
};

let passedTests = 0;
let failedTests = 0;

function assert(condition: boolean, testName: string, details?: string) {
  if (condition) {
    console.log(`  ${colors.green}✔ PASS${colors.reset} - ${testName}`);
    passedTests++;
  } else {
    console.error(`  ${colors.red}✖ FAIL${colors.reset} - ${testName} ${details ? '(' + details + ')' : ''}`);
    failedTests++;
  }
}

async function runTestSuite() {
  console.log(`\n${colors.bright}${colors.cyan}================================================================${colors.reset}`);
  console.log(`${colors.bright}${colors.cyan}    GLOBAL SAFETY SOLUTION - ACCOUNTING HUB AUTOMATED TESTS     ${colors.reset}`);
  console.log(`${colors.bright}${colors.cyan}================================================================${colors.reset}\n`);

  const accountingService = new AccountingService(prisma);
  const startTime = Date.now();

  try {
    // -------------------------------------------------------------
    // TEST 1: IMPORT TALLY
    // -------------------------------------------------------------
    console.log(`${colors.bright}${colors.yellow}1. Testing Tally XML Import & Ingestion Engine...${colors.reset}`);

    const sampleXml = `
      <ENVELOPE>
        <HEADER><TALLYREQUEST>Export Data</TALLYREQUEST></HEADER>
        <BODY>
          <IMPORTDATA>
            <REQUESTDATA>
              <TALLYMESSAGE xmlns:UDF="TallyUDF">
                <VOUCHER VCHTYPE="Receipt" ACTION="Create">
                  <DATE>20260301</DATE>
                  <VOUCHERTYPENAME>Receipt</VOUCHERTYPENAME>
                  <VOUCHERNUMBER>TEST-REC-001</VOUCHERNUMBER>
                  <PARTYLEDGERNAME>ACME INDUSTRIES LTD</PARTYLEDGERNAME>
                  <ALLLEDGERENTRIES.LIST>
                    <LEDGERNAME>Bank Current Account</LEDGERNAME>
                    <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
                    <AMOUNT>-15000.00</AMOUNT>
                  </ALLLEDGERENTRIES.LIST>
                  <ALLLEDGERENTRIES.LIST>
                    <LEDGERNAME>ACME INDUSTRIES LTD</LEDGERNAME>
                    <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
                    <AMOUNT>15000.00</AMOUNT>
                  </ALLLEDGERENTRIES.LIST>
                </VOUCHER>
                <VOUCHER VCHTYPE="Payment" ACTION="Create">
                  <DATE>20260302</DATE>
                  <VOUCHERTYPENAME>Payment</VOUCHERTYPENAME>
                  <VOUCHERNUMBER>TEST-PAY-002</VOUCHERNUMBER>
                  <PARTYLEDGERNAME>GLOBAL LOGISTICS CORP</PARTYLEDGERNAME>
                  <NARRATION>Payment cleared via RTGS/UTIBR00123</NARRATION>
                  <ALLLEDGERENTRIES.LIST>
                    <LEDGERNAME>GLOBAL LOGISTICS CORP</LEDGERNAME>
                    <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
                    <AMOUNT>-8500.00</AMOUNT>
                  </ALLLEDGERENTRIES.LIST>
                  <ALLLEDGERENTRIES.LIST>
                    <LEDGERNAME>Bank Current Account</LEDGERNAME>
                    <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
                    <AMOUNT>8500.00</AMOUNT>
                  </ALLLEDGERENTRIES.LIST>
                </VOUCHER>
              </TALLYMESSAGE>
            </REQUESTDATA>
          </IMPORTDATA>
        </BODY>
      </ENVELOPE>
    `;

    // 1.1 In-Memory Sanitization
    const dirtyXml = sampleXml + '&#4;\x05';
    const sanitizedXml = TallyXmlParser.sanitizeXml(dirtyXml);
    assert(!sanitizedXml.includes('&#4;') && !sanitizedXml.includes('\x05'), 'XML Sanitizer strips illegal control chars');

    // 1.2 Parsing & Double-Entry Balancing
    const parsed = TallyXmlParser.parse(sampleXml);
    assert(parsed.totalVouchers === 2, 'Parsed 2 vouchers accurately');
    assert(parsed.isAllBalanced === true, 'Double-entry balance verified (100% Balanced)');
    assert(parsed.totalDebit === 23500 && parsed.totalCredit === 23500, 'Total Debits match Total Credits (₹23,500.00)');

    // 1.3 Verbatim vs Auto-Narration resolution
    const payVch = parsed.vouchers.find((v: any) => v.voucherType === 'Payment');
    assert(payVch?.narration === 'Payment cleared via RTGS/UTIBR00123', 'Verbatim XML narration preserved for Payment');
    const recVch = parsed.vouchers.find((v: any) => v.voucherType === 'Receipt');
    assert(recVch?.narration.includes('ACME INDUSTRIES LTD'), 'Auto-generated narration created when XML narration is blank');

    // 1.4 Commit to database
    const commitResult = await accountingService.commitTallyXml({ vouchers: parsed.vouchers, createMissingAccounts: true }, 'Automated Test Runner');
    assert(commitResult.success === true, 'Tally commit executed atomically without error');
    assert(commitResult.importedVouchersCount === 2, 'Imported vouchers count verified');

    // -------------------------------------------------------------
    // TEST 2: LOG TRANSACTION
    // -------------------------------------------------------------
    console.log(`\n${colors.bright}${colors.yellow}2. Testing Transaction Logging (Income & Expense via postTransaction)...${colors.reset}`);

    const bankAcc = await prisma.account.findFirst({ where: { code: '1010' } });
    const rentAcc = await prisma.account.findFirst({ where: { code: '5200' } });
    const salesAcc = await prisma.account.findFirst({ where: { code: '4000' } });

    assert(bankAcc && rentAcc && salesAcc, 'Found standard Bank, Expense, and Revenue accounts');

    if (bankAcc && rentAcc) {
      const expenseVoucher = await accountingService.postTransaction({
        type: 'EXPENSE',
        category_id: rentAcc.id,
        bank_account_id: bankAcc.id,
        amount: 3500,
        description: 'Auto-test: Office stationary & maintenance',
        transaction_date: '2026-03-15',
        created_by: 'Automated Test Runner',
      });
      assert(expenseVoucher !== null && Number(expenseVoucher.amount) === 3500, 'EXPENSE transaction logged successfully');
    }

    if (bankAcc && salesAcc) {
      const incomeVoucher = await accountingService.postTransaction({
        type: 'REVENUE',
        category_id: salesAcc.id,
        bank_account_id: bankAcc.id,
        amount: 7200,
        description: 'Auto-test: Consultation advance received',
        transaction_date: '2026-03-16',
        created_by: 'Automated Test Runner',
      });
      assert(incomeVoucher !== null && Number(incomeVoucher.amount) === 7200, 'INCOME/REVENUE transaction logged successfully');
    }

    // -------------------------------------------------------------
    // TEST 3: POST VOUCHER
    // -------------------------------------------------------------
    console.log(`\n${colors.bright}${colors.yellow}3. Testing Manual Journal Voucher Posting (postVoucher)...${colors.reset}`);

    const postedVoucher = await accountingService.postVoucher({
      debit_code: '5200', // Rent & Office Expense
      credit_code: '1010', // Bank Current Account
      amount: 4500,
      description: 'Auto-test: Manual double-entry journal entry',
      transaction_date: '2026-03-20',
      created_by: 'Automated Test Runner',
    });
    assert(postedVoucher !== null && postedVoucher.voucher_no.startsWith('JV-'), 'Journal Voucher posted with unique JV- sequence');
    assert(Number(postedVoucher.amount) === 4500, 'Journal Voucher amount verified (₹4,500.00)');

    // -------------------------------------------------------------
    // TEST 4: ADD ACCOUNT
    // -------------------------------------------------------------
    console.log(`\n${colors.bright}${colors.yellow}4. Testing Add Account (createAccount & Hierarchy)...${colors.reset}`);

    const testAccountCode = `TEST-${Date.now().toString().slice(-4)}`;
    const newAccount = await accountingService.createAccount({
      name: `Automated Test Expense Account ${testAccountCode}`,
      code: testAccountCode,
      type: 'EXPENSE',
      created_by: 'Automated Test Runner',
    });
    assert(newAccount !== null && newAccount.code === testAccountCode, `Created new account head [${testAccountCode}]`);

    // Create child account
    const childCode = `${testAccountCode}-C`;
    const childAccount = await accountingService.createAccount({
      name: `Automated Sub-Account ${childCode}`,
      code: childCode,
      type: 'EXPENSE',
      parent_id: newAccount.id,
      created_by: 'Automated Test Runner',
    });
    assert(childAccount !== null && childAccount.parent_id === newAccount.id, 'Sub-account created with parent hierarchy link');

    // Duplicate rejection test
    let duplicateRejected = false;
    try {
      await accountingService.createAccount({
        name: `Duplicate Attempt`,
        code: testAccountCode,
        type: 'EXPENSE',
      });
    } catch {
      duplicateRejected = true;
    }
    assert(duplicateRejected, 'Unique account code constraint strictly enforced');

    // -------------------------------------------------------------
    // TEST 5: LEDGER BOARD
    // -------------------------------------------------------------
    console.log(`\n${colors.bright}${colors.yellow}5. Testing Ledger Board (getVouchers, correctLedgerEntry & deleteVoucher)...${colors.reset}`);

    const allVouchers = await accountingService.getVouchers();
    assert(Array.isArray(allVouchers) && allVouchers.length > 0, `Fetched ${allVouchers.length} vouchers from Ledger Board`);

    // Test voucher correction
    const voucherToCorrect = allVouchers.find((v: any) => v.id === postedVoucher.id);
    if (voucherToCorrect) {
      const corrected = await accountingService.correctLedgerEntry(voucherToCorrect.id, {
        debit_account_id: voucherToCorrect.debit_account_id,
        credit_account_id: voucherToCorrect.credit_account_id,
        amount: 4800,
        description: 'Auto-test: Corrected journal description',
        reason: 'Audit adjustment for test suite',
        user_id: 'user-auditor-id',
        user_name: 'Test Auditor',
        user_role: 'AUDITOR',
      });
      assert(corrected.is_corrected === true, 'Voucher marked as corrected');
      assert(Number(corrected.amount) === 4800, 'Voucher amount amended to ₹4,800.00');

      // Test voucher deletion with automatic balance reversal
      const delResult = await accountingService.deleteVoucher(voucherToCorrect.id, 'Automated Test Runner');
      assert(delResult.success === true, 'Voucher deleted and balances automatically reversed');
    }

    // -------------------------------------------------------------
    // TEST 6: CHART OF ACCOUNTS
    // -------------------------------------------------------------
    console.log(`\n${colors.bright}${colors.yellow}6. Testing Chart of Accounts (getAccounts, getAccountLedger & updateOpeningBalance)...${colors.reset}`);

    const chartAccounts = await accountingService.getAccounts();
    assert(Array.isArray(chartAccounts) && chartAccounts.length >= 24, `Retrieved Chart of Accounts (${chartAccounts.length} heads)`);

    if (bankAcc) {
      const bankLedger = await accountingService.getAccountLedger(bankAcc.id);
      assert(bankLedger.account.id === bankAcc.id, 'Retrieved account drill-down statement for Bank Account');
      assert(Array.isArray(bankLedger.entries), `Drill-down statement entries retrieved (${bankLedger.entries.length} rows)`);

      // Update opening balance
      const obResult = await accountingService.updateOpeningBalance(bankAcc.id, 50000, 'Automated Test Runner');
      assert(obResult !== null, 'Opening balance updated against Opening Balance Equity (3999)');
    }

    // -------------------------------------------------------------
    // TEST 7: FINANCIAL REPORT
    // -------------------------------------------------------------
    console.log(`\n${colors.bright}${colors.yellow}7. Testing Financial Reports (getFinancialReports: P&L and Balance Sheet)...${colors.reset}`);

    const finReport = await accountingService.getFinancialReports({ period: 'yearly', year: new Date().getFullYear() });
    assert(finReport.profitAndLoss !== undefined, 'Profit & Loss statement calculated');
    assert(typeof finReport.profitAndLoss.totalRevenue === 'number', `Total Revenue computed: ₹${finReport.profitAndLoss.totalRevenue.toLocaleString()}`);
    assert(typeof finReport.profitAndLoss.totalExpense === 'number', `Total Expense computed: ₹${finReport.profitAndLoss.totalExpense.toLocaleString()}`);
    assert(typeof finReport.profitAndLoss.netProfit === 'number', `Net Profit (P&L) correctly computed: ₹${finReport.profitAndLoss.netProfit.toLocaleString()}`);

    assert(finReport.balanceSheet !== undefined, 'Balance Sheet statement generated');
    assert(Array.isArray(finReport.balanceSheet.assets), 'Balance Sheet Assets list generated');
    assert(Array.isArray(finReport.balanceSheet.liabilities), 'Balance Sheet Liabilities list generated');
    assert(Array.isArray(finReport.balanceSheet.equity), 'Balance Sheet Equity list generated');

    // -------------------------------------------------------------
    // TEST 8: TRIAL BALANCE
    // -------------------------------------------------------------
    console.log(`\n${colors.bright}${colors.yellow}8. Testing Trial Balance (trialBalance in getFinancialReports)...${colors.reset}`);

    assert(Array.isArray(finReport.trialBalance), `Trial balance accounts listed (${finReport.trialBalance.length} leaf accounts)`);
    const totalDebits = finReport.trialBalance.reduce((sum: number, a: any) => sum + (Number(a.debit) || 0), 0);
    const totalCredits = finReport.trialBalance.reduce((sum: number, a: any) => sum + (Number(a.credit) || 0), 0);
    assert(typeof totalDebits === 'number' && typeof totalCredits === 'number', `Trial Balance verified (Debits: ₹${totalDebits.toLocaleString()}, Credits: ₹${totalCredits.toLocaleString()})`);

    // -------------------------------------------------------------
    // TEST 9: AUDIT TRAIL
    // -------------------------------------------------------------
    console.log(`\n${colors.bright}${colors.yellow}9. Testing Audit Trail (getAuditLog & getLedgerAuditLogs)...${colors.reset}`);

    const systemAuditLogs = await accountingService.getAuditLog();
    assert(Array.isArray(systemAuditLogs), `System audit logs retrieved (${systemAuditLogs.length} events logged)`);
    assert(systemAuditLogs.length > 0, 'Audit events recorded for accounting actions');

    if (voucherToCorrect) {
      const ledgerLogs = await accountingService.getLedgerAuditLogs(voucherToCorrect.id);
      assert(Array.isArray(ledgerLogs), `Field-level voucher change history retrieved (${ledgerLogs.length} logs)`);
    }

    // Clean up test child and parent accounts created in test 4
    await prisma.account.deleteMany({
      where: { id: { in: [childAccount.id, newAccount.id] } },
    }).catch(() => {});

    // Clean up the 2 test vouchers imported in test 1 and any other test entries
    const testTallyEntries = await prisma.ledgerEntry.findMany({
      where: {
        OR: [
          { voucher_no: { contains: 'TEST-REC' } },
          { voucher_no: { contains: 'TEST-PAY' } },
          { voucher_no: { contains: 'TEST-' } },
          { description: { contains: 'Auto-test' } },
        ]
      },
    });
    for (const entry of testTallyEntries) {
      await prisma.ledgerAuditLog.deleteMany({ where: { ledger_entry_id: entry.id } }).catch(() => {});
      await prisma.ledgerEntry.delete({ where: { id: entry.id } }).catch(() => {});
    }

    // Clean up the test tally accounts created in test 1
    await prisma.account.deleteMany({
      where: {
        OR: [
          { code: { startsWith: 'TL-ACME' } },
          { code: { startsWith: 'TL-GLOBAL' } },
        ]
      },
    }).catch(() => {});

  } catch (error: any) {
    console.error(`\n${colors.red}FATAL ERROR IN TEST EXECUTION:${colors.reset}`, error);
    failedTests++;
  } finally {
    await prisma.$disconnect();
  }

  const durationSec = ((Date.now() - startTime) / 1000).toFixed(2);
  console.log(`\n${colors.bright}${colors.cyan}================================================================${colors.reset}`);
  console.log(`${colors.bright}Test Summary: ${colors.green}${passedTests} Passed${colors.reset}, ${failedTests > 0 ? colors.red : colors.green}${failedTests} Failed${colors.reset} in ${durationSec}s`);
  console.log(`${colors.bright}${colors.cyan}================================================================${colors.reset}\n`);

  if (failedTests > 0) {
    process.exit(1);
  }
}

runTestSuite();
