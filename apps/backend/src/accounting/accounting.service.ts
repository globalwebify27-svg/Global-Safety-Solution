import { Injectable, BadRequestException, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { TallyXmlParser } from "./tally-parser.util";

export function getAccountClassification(code: string, type: string, name: string): string {
  const codeNum = parseInt(code, 10);
  const normalizedName = name.toLowerCase();

  if (type === 'ASSET') {
    const isCashOrBank = 
      (code.startsWith('10') && code !== '10') || 
      normalizedName.includes('cash') || 
      normalizedName.includes('bank') || 
      normalizedName.includes('hdfc') || 
      normalizedName.includes('sbi');

    const isAR = code.startsWith('12') || normalizedName.includes('receivable');
    const isInventory = code.startsWith('14') || normalizedName.includes('inventory');

    if (isCashOrBank || isAR || isInventory) {
      return 'Current Assets';
    }

    const isFixedAsset = 
      codeNum === 30 || 
      codeNum === 20 || 
      codeNum === 240 || 
      codeNum === 200 || 
      normalizedName.includes('laptop') || 
      normalizedName.includes('machine') || 
      normalizedName.includes('equipment') || 
      normalizedName.includes('fixed asset') || 
      normalizedName.includes('property');

    if (isFixedAsset) {
      return 'Non-Current Assets';
    }

    return 'Current Assets';
  }

  if (type === 'LIABILITY') {
    const isGST = 
      code.startsWith('22') || 
      normalizedName.includes('gst') || 
      normalizedName.includes('tax') || 
      normalizedName.includes('duties') || 
      normalizedName.includes('itc');

    const isAP = code === '2000' || (normalizedName.includes('payable') && !isGST);

    if (isGST || isAP) {
      return 'Current Liabilities';
    }

    const isLongTerm = 
      normalizedName.includes('loan') || 
      normalizedName.includes('long term') || 
      normalizedName.includes('long-term') || 
      normalizedName.includes('borrowing') || 
      normalizedName.includes('liabilities');

    if (isLongTerm) {
      return 'Non-Current Liabilities';
    }

    return 'Current Liabilities';
  }

  if (type === 'EQUITY') {
    return 'Equity';
  }

  if (type === 'REVENUE') {
    return 'Revenue';
  }

  if (type === 'EXPENSE') {
    return 'Expenses';
  }

  return type;
}

@Injectable()
export class AccountingService {
  constructor(private prisma: PrismaService) {}

  async getAccounts() {
    const accounts = await this.prisma.account.findMany({ orderBy: { code: "asc" } });
    const balancesMap = new Map<string, number>();
    accounts.forEach(acc => { balancesMap.set(acc.id, Number(acc.balance)); });
    const getAggregateBalance = (accId: string): number => {
      let total = balancesMap.get(accId) || 0;
      accounts.filter(a => a.parent_id === accId).forEach(child => { total += getAggregateBalance(child.id); });
      return total;
    };
    return accounts.map(acc => ({ 
      ...acc, 
      balance: getAggregateBalance(acc.id),
      classification: getAccountClassification(acc.code, acc.type, acc.name)
    }));
  }

  async createAccount(data: { name: string; code: string; type: string; parent_id?: string; opening_balance?: number; created_by?: string; }) {
    const existingCode = await this.prisma.account.findUnique({ where: { code: data.code } });
    if (existingCode) throw new BadRequestException("Account code already exists");
    const existingName = await this.prisma.account.findUnique({ where: { name: data.name } });
    if (existingName) throw new BadRequestException("Account name already exists");
    if (data.parent_id) {
      const parentAcc = await this.prisma.account.findUnique({ where: { id: data.parent_id } });
      if (!parentAcc) throw new BadRequestException("Parent account not found");
    }
    const account = await this.prisma.account.create({
      data: { name: data.name, code: data.code, type: data.type, parent_id: data.parent_id || null, balance: 0 },
    });
    await this.prisma.auditLog.create({
      data: { action: "CREATE_ACCOUNT", entity_type: "ACCOUNT", entity_id: account.id, new_data: JSON.stringify({ name: data.name, code: data.code, type: data.type, created_by: data.created_by || "System" }), user_id: data.created_by || "System" },
    }).catch(() => {});
    const openingBal = Number(data.opening_balance);
    if (openingBal && openingBal > 0) {
      let obeAcc = await this.prisma.account.findUnique({ where: { code: "3999" } });
      if (!obeAcc) {
        obeAcc = await this.prisma.account.create({ data: { name: "Opening Balance Equity", code: "3999", type: "EQUITY", balance: 0 } });
      }
      const isDebitClass = data.type === "ASSET" || data.type === "EXPENSE";
      await this.postVoucher({ description: `Opening Balance for ${data.name}`, amount: openingBal, debit_code: isDebitClass ? data.code : "3999", credit_code: isDebitClass ? "3999" : data.code, created_by: data.created_by || "System" });
    }
    return this.prisma.account.findUnique({ where: { id: account.id } });
  }

  async postVoucher(data: { 
    description: string; 
    amount: number; 
    debit_code: string; 
    credit_code: string; 
    voucher_type?: "PAYMENT" | "RECEIPT" | "CONTRA" | "JOURNAL" | "SALES" | "PURCHASE" | string;
    created_by?: string; 
    transaction_date?: string; 
    invoice_id?: string; 
    payment_id?: string; 
    voucher_no?: string; 
  }) {
    const amt = Number(data.amount);
    if (isNaN(amt) || amt <= 0) throw new BadRequestException("Invalid amount");
    const debitAcc = await this.prisma.account.findUnique({ where: { code: data.debit_code } });
    const creditAcc = await this.prisma.account.findUnique({ where: { code: data.credit_code } });
    if (!debitAcc) throw new BadRequestException(`Debit account with code ${data.debit_code} not found`);
    if (!creditAcc) throw new BadRequestException(`Credit account with code ${data.credit_code} not found`);
    if (debitAcc.id === creditAcc.id) throw new BadRequestException("Debit and credit accounts must be different");

    const vType = (data.voucher_type || "JOURNAL").toUpperCase();

    // Validation guards by Voucher Type
    if (vType === "CONTRA") {
      if (debitAcc.type !== "ASSET" || creditAcc.type !== "ASSET") {
        throw new BadRequestException("Contra vouchers can only be recorded between Bank or Cash (Asset) accounts");
      }
    } else if (vType === "PAYMENT") {
      if (creditAcc.type !== "ASSET") {
        throw new BadRequestException("Payment voucher Credit side must be a Bank or Cash (Asset) account");
      }
    } else if (vType === "RECEIPT") {
      if (debitAcc.type !== "ASSET") {
        throw new BadRequestException("Receipt voucher Debit side must be a Bank or Cash (Asset) account");
      }
    }

    return this.prisma.$transaction(async (tx) => {
      let prefix = "JV";
      if (vType === "PAYMENT") prefix = "PMT";
      else if (vType === "RECEIPT") prefix = "RCT";
      else if (vType === "CONTRA") prefix = "CNT";
      else if (vType === "SALES" || vType === "SALE") prefix = "SLS";
      else if (vType === "PURCHASE") prefix = "PUR";
      else if (vType === "CREDIT_NOTE" || vType === "CREDITNOTE") prefix = "CRN";
      else if (vType === "DEBIT_NOTE" || vType === "DEBITNOTE") prefix = "DBN";
      else prefix = "JV";

      const year = new Date().getFullYear();
      const typeCount = await tx.ledgerEntry.count({
        where: { voucher_no: { startsWith: `${prefix}-${year}` } }
      });
      const baseVoucherNo = data.voucher_no || `${prefix}-${year}-${String(typeCount + 1).padStart(4, "0")}`;
      let finalVoucherNo = baseVoucherNo;
      let suffix = 1;
      while (await tx.ledgerEntry.findUnique({ where: { voucher_no: finalVoucherNo } })) {
        finalVoucherNo = `${baseVoucherNo}-${suffix++}`;
      }

      const rawDesc = data.description?.trim() || "";
      const desc = rawDesc.startsWith("[") ? rawDesc : `[${vType}] ${rawDesc}`;

      const entry = await tx.ledgerEntry.create({
        data: { 
          voucher_no: finalVoucherNo, 
          description: desc, 
          amount: amt, 
          debit_account_id: debitAcc.id, 
          credit_account_id: creditAcc.id, 
          created_by: data.created_by || "System", 
          transaction_date: data.transaction_date ? new Date(data.transaction_date) : new Date(),
          invoice_id: data.invoice_id || null,
          payment_id: data.payment_id || null
        },
      });
      const debitMult = (debitAcc.type === "ASSET" || debitAcc.type === "EXPENSE") ? 1 : -1;
      await tx.account.update({ where: { id: debitAcc.id }, data: { balance: { increment: amt * debitMult } } });
      const creditMult = (creditAcc.type === "ASSET" || creditAcc.type === "EXPENSE") ? -1 : 1;
      await tx.account.update({ where: { id: creditAcc.id }, data: { balance: { increment: amt * creditMult } } });
      tx.auditLog.create({ 
        data: { 
          action: "POST_VOUCHER", 
          entity_type: "LEDGER_ENTRY", 
          entity_id: entry.id, 
          new_data: JSON.stringify({ 
            voucher_no: finalVoucherNo, 
            voucher_type: vType,
            debit: `${debitAcc.name} (${debitAcc.code})`, 
            credit: `${creditAcc.name} (${creditAcc.code})`, 
            amount: amt, 
            created_by: data.created_by || "System" 
          }), 
          user_id: data.created_by || "System" 
        } 
      }).catch(() => {});
      return entry;
    });
  }

  async getVouchers() {
    return this.prisma.ledgerEntry.findMany({
      include: {
        debit_account: true,
        credit_account: true,
        audit_logs: {
          orderBy: { created_at: "desc" },
        },
      },
      orderBy: { transaction_date: "desc" },
    });
  }

  async correctLedgerEntry(
    id: string,
    data: {
      debit_account_id?: string;
      credit_account_id?: string;
      amount?: number;
      description?: string;
      reason: string;
      user_id: string;
      user_name: string;
      user_role: string;
    },
  ) {
    if (!data.reason || !data.reason.trim()) {
      throw new BadRequestException("Reason for correction is mandatory");
    }

    const entry = await this.prisma.ledgerEntry.findUnique({
      where: { id },
      include: { debit_account: true, credit_account: true },
    });
    if (!entry) throw new NotFoundException("Ledger entry not found");

    return this.prisma.$transaction(async (tx) => {
      const oldAmount = Number(entry.amount);
      const oldDebitAccId = entry.debit_account_id;
      const oldCreditAccId = entry.credit_account_id;
      const oldDesc = entry.description;

      const newAmount = data.amount !== undefined ? Number(data.amount) : oldAmount;
      const newDebitAccId = data.debit_account_id || oldDebitAccId;
      const newCreditAccId = data.credit_account_id || oldCreditAccId;
      const newDesc = data.description !== undefined ? data.description : oldDesc;

      if (isNaN(newAmount) || newAmount <= 0) {
        throw new BadRequestException("Invalid amount for ledger entry");
      }

      // Revert old account balance changes
      const oldDebitAcc = entry.debit_account;
      const oldCreditAcc = entry.credit_account;
      const oldDebitMult = (oldDebitAcc.type === "ASSET" || oldDebitAcc.type === "EXPENSE") ? 1 : -1;
      await tx.account.update({
        where: { id: oldDebitAccId },
        data: { balance: { decrement: oldAmount * oldDebitMult } },
      });

      const oldCreditMult = (oldCreditAcc.type === "ASSET" || oldCreditAcc.type === "EXPENSE") ? -1 : 1;
      await tx.account.update({
        where: { id: oldCreditAccId },
        data: { balance: { decrement: oldAmount * oldCreditMult } },
      });

      // Fetch new accounts if changed
      const newDebitAcc = newDebitAccId === oldDebitAccId ? oldDebitAcc : await tx.account.findUnique({ where: { id: newDebitAccId } });
      const newCreditAcc = newCreditAccId === oldCreditAccId ? oldCreditAcc : await tx.account.findUnique({ where: { id: newCreditAccId } });

      if (!newDebitAcc || !newCreditAcc) {
        throw new BadRequestException("Debit or Credit account not found");
      }

      // Apply new account balance changes
      const newDebitMult = (newDebitAcc.type === "ASSET" || newDebitAcc.type === "EXPENSE") ? 1 : -1;
      await tx.account.update({
        where: { id: newDebitAccId },
        data: { balance: { increment: newAmount * newDebitMult } },
      });

      const newCreditMult = (newCreditAcc.type === "ASSET" || newCreditAcc.type === "EXPENSE") ? -1 : 1;
      await tx.account.update({
        where: { id: newCreditAccId },
        data: { balance: { increment: newAmount * newCreditMult } },
      });

      // Log changes into LedgerAuditLog table
      const changes: { field: string; oldVal: string; newVal: string }[] = [];
      if (oldAmount !== newAmount) changes.push({ field: "Amount", oldVal: `₹${oldAmount.toLocaleString()}`, newVal: `₹${newAmount.toLocaleString()}` });
      if (oldDebitAccId !== newDebitAccId) changes.push({ field: "Debit Account", oldVal: `${oldDebitAcc.name} (${oldDebitAcc.code})`, newVal: `${newDebitAcc.name} (${newDebitAcc.code})` });
      if (oldCreditAccId !== newCreditAccId) changes.push({ field: "Credit Account", oldVal: `${oldCreditAcc.name} (${oldCreditAcc.code})`, newVal: `${newCreditAcc.name} (${newCreditAcc.code})` });
      if (oldDesc !== newDesc) changes.push({ field: "Description / Narration", oldVal: oldDesc, newVal: newDesc });

      for (const change of changes) {
        await tx.ledgerAuditLog.create({
          data: {
            ledger_entry_id: id,
            field_name: change.field,
            old_value: change.oldVal,
            new_value: change.newVal,
            reason: data.reason,
            edited_by_user_id: data.user_id,
            edited_by_name: data.user_name,
            edited_by_role: data.user_role,
          },
        });
      }

      // Update LedgerEntry record
      const updatedEntry = await tx.ledgerEntry.update({
        where: { id },
        data: {
          amount: newAmount,
          debit_account_id: newDebitAccId,
          credit_account_id: newCreditAccId,
          description: newDesc,
          is_corrected: true,
          last_corrected_by: data.user_name,
          last_corrected_at: new Date(),
        },
        include: {
          debit_account: true,
          credit_account: true,
          audit_logs: { orderBy: { created_at: "desc" } },
        },
      });

      return updatedEntry;
    });
  }

  async getLedgerAuditLogs(id: string) {
    return this.prisma.ledgerAuditLog.findMany({
      where: { ledger_entry_id: id },
      orderBy: { created_at: "desc" },
    });
  }

  async getAccountLedger(accountId: string, startDate?: string, endDate?: string) {
    const account = await this.prisma.account.findUnique({ where: { id: accountId } });
    if (!account) throw new NotFoundException("Account not found");
    const dateFilter: any = {};
    if (startDate) dateFilter.gte = new Date(startDate);
    if (endDate) { const end = new Date(endDate); end.setHours(23, 59, 59, 999); dateFilter.lte = end; }
    const entries = await this.prisma.ledgerEntry.findMany({
      where: { OR: [{ debit_account_id: accountId }, { credit_account_id: accountId }], ...(Object.keys(dateFilter).length > 0 ? { transaction_date: dateFilter } : {}) },
      include: { debit_account: true, credit_account: true },
      orderBy: { transaction_date: "asc" },
    });
    let runningBalance = 0;
    const rows = entries.map(e => {
      const isDebit = e.debit_account_id === accountId;
      const amt = Number(e.amount);
      const isNormalDebit = account.type === "ASSET" || account.type === "EXPENSE";
      runningBalance += isDebit ? (isNormalDebit ? amt : -amt) : (isNormalDebit ? -amt : amt);
      return { id: e.id, voucher_no: e.voucher_no, transaction_date: e.transaction_date, description: e.description, debit: isDebit ? amt : 0, credit: !isDebit ? amt : 0, balance: runningBalance, created_by: e.created_by, particulars: isDebit ? e.credit_account.name : e.debit_account.name, particulars_code: isDebit ? e.credit_account.code : e.debit_account.code, invoice_id: e.invoice_id, payment_id: e.payment_id };
    });
    // Reverse the rows so that the newest transaction appears at the top of the UI list
    const newestFirstRows = [...rows].reverse();
    return { account, entries: newestFirstRows };
  }

  async updateOpeningBalance(accountId: string, newAmount: number, updatedBy?: string) {
    const account = await this.prisma.account.findUnique({ where: { id: accountId } });
    if (!account) throw new NotFoundException("Account not found");
    const obeAcc = await this.prisma.account.findUnique({ where: { code: "3999" } });
    if (!obeAcc) throw new BadRequestException("Opening Balance Equity account (3999) not found.");
    const existingEntry = await this.prisma.ledgerEntry.findFirst({
      where: { description: { startsWith: `Opening Balance for ${account.name}` }, OR: [{ debit_account_id: accountId }, { credit_account_id: accountId }] },
    });
    const isDebitClass = account.type === "ASSET" || account.type === "EXPENSE";
    const newAmt = Number(newAmount);
    if (existingEntry) {
      const oldAmt = Number(existingEntry.amount);
      const diff = newAmt - oldAmt;
      const isDebitClass = account.type === "ASSET" || account.type === "EXPENSE";
      
      // For ASSETS, debit increases (+diff) and credit increases (+diff)
      // For EQUITY/LIABILITY/REVENUE, credit increases (+diff) and debit decreases (-diff)
      const targetInc = diff;
      const obeInc = isDebitClass ? diff : -diff;

      await this.prisma.$transaction(async (tx) => {
        // Adjust main account balance
        await tx.account.update({ where: { id: accountId }, data: { balance: { increment: targetInc } } });
        // Adjust balancing Opening Balance Equity account
        await tx.account.update({ where: { id: obeAcc.id }, data: { balance: { increment: obeInc } } });
        // Update the transaction amount in ledger
        await tx.ledgerEntry.update({ where: { id: existingEntry.id }, data: { amount: newAmt, created_by: updatedBy || "System" } });
        
        await tx.auditLog.create({ 
          data: { 
            action: "EDIT_OPENING_BALANCE", 
            entity_type: "ACCOUNT", 
            entity_id: accountId, 
            old_data: JSON.stringify({ opening_balance: oldAmt }), 
            new_data: JSON.stringify({ opening_balance: newAmt, updated_by: updatedBy || "System" }), 
            user_id: updatedBy || "System"
          }
        }).catch(() => {});
      });
    } else {
      await this.postVoucher({ description: `Opening Balance for ${account.name}`, amount: newAmt, debit_code: isDebitClass ? account.code : "3999", credit_code: isDebitClass ? "3999" : account.code, created_by: updatedBy || "System" });
      await this.prisma.auditLog.create({
        data: {
          action: "EDIT_OPENING_BALANCE",
          entity_type: "ACCOUNT",
          entity_id: accountId,
          old_data: JSON.stringify({ opening_balance: 0 }),
          new_data: JSON.stringify({ opening_balance: newAmt, updated_by: updatedBy || "System" }),
          user_id: updatedBy || "System"
        }
      }).catch(() => {});
    }
    return this.prisma.account.findUnique({ where: { id: accountId } });
  }

  async getCashFlowStatement(filter: { period: "monthly" | "halfyearly" | "yearly"; year: number; month?: number }) {
    const { period, year, month } = filter;
    let startDate: Date, endDate: Date;
    if (period === "monthly") {
      const m = month !== undefined ? month : new Date().getMonth();
      startDate = new Date(year, m, 1); endDate = new Date(year, m + 1, 0, 23, 59, 59);
    } else if (period === "halfyearly") {
      const isFirstHalf = month && month < 6;
      startDate = isFirstHalf ? new Date(year, 0, 1) : new Date(year, 6, 1);
      endDate = isFirstHalf ? new Date(year, 5, 30, 23, 59, 59) : new Date(year, 11, 31, 23, 59, 59);
    } else {
      startDate = new Date(year, 0, 1); endDate = new Date(year, 11, 31, 23, 59, 59);
    }
    const cashBankAccounts = await this.prisma.account.findMany({ where: { type: "ASSET" } });
    const entries = await this.prisma.ledgerEntry.findMany({
      where: { transaction_date: { gte: startDate, lte: endDate }, OR: [{ debit_account_id: { in: cashBankAccounts.map(a => a.id) } }, { credit_account_id: { in: cashBankAccounts.map(a => a.id) } }] },
      include: { debit_account: true, credit_account: true },
    });
    const operating: any[] = [], investing: any[] = [], financing: any[] = [];
    entries.forEach(e => {
      const isCashDebit = cashBankAccounts.some(a => a.id === e.debit_account_id);
      const oppositeAccount = isCashDebit ? e.credit_account : e.debit_account;
      const cashChange = isCashDebit ? Number(e.amount) : -Number(e.amount);
      const item = { voucher_no: e.voucher_no, description: e.description, transaction_date: e.transaction_date, amount: cashChange, created_by: e.created_by, opposite_account: `${oppositeAccount.name} (${oppositeAccount.code})` };
      if (oppositeAccount.type === "REVENUE" || oppositeAccount.type === "EXPENSE" || oppositeAccount.type === "LIABILITY") operating.push(item);
      else if (oppositeAccount.type === "ASSET") investing.push(item);
      else financing.push(item);
    });
    const sum = (arr: any[]) => arr.reduce((s, i) => s + i.amount, 0);
    return { period: { startDate, endDate }, operating: { items: operating, total: sum(operating) }, investing: { items: investing, total: sum(investing) }, financing: { items: financing, total: sum(financing) }, netCashFlow: sum(operating) + sum(investing) + sum(financing) };
  }

  async getFinancialReports(filter: { period: "monthly" | "halfyearly" | "yearly"; year: number; month?: number }) {
    const { period, year, month } = filter;
    let startDate: Date, endDate: Date;
    if (period === "monthly") {
      const m = month !== undefined ? month : new Date().getMonth();
      startDate = new Date(year, m, 1); endDate = new Date(year, m + 1, 0, 23, 59, 59);
    } else if (period === "halfyearly") {
      const isFirstHalf = month && month < 6;
      if (isFirstHalf) { startDate = new Date(year, 0, 1); endDate = new Date(year, 5, 30, 23, 59, 59); }
      else { startDate = new Date(year, 6, 1); endDate = new Date(year, 11, 31, 23, 59, 59); }
    } else {
      startDate = new Date(year, 0, 1); endDate = new Date(year, 11, 31, 23, 59, 59);
    }
    const accounts = await this.prisma.account.findMany();
    const ledgerEntries = await this.prisma.ledgerEntry.findMany({ where: { transaction_date: { gte: startDate, lte: endDate } }, include: { debit_account: true, credit_account: true } });
    const baseBalances = accounts.map(acc => {
      let balance = 0;
      ledgerEntries.forEach(entry => {
        if (entry.debit_account_id === acc.id) balance += Number(entry.amount) * ((acc.type === "ASSET" || acc.type === "EXPENSE") ? 1 : -1);
        if (entry.credit_account_id === acc.id) balance += Number(entry.amount) * ((acc.type === "ASSET" || acc.type === "EXPENSE") ? -1 : 1);
      });
      return { ...acc, baseBalance: balance };
    });
    const balancesMap = new Map<string, number>();
    baseBalances.forEach(acc => { balancesMap.set(acc.id, acc.baseBalance); });
    const getAggregatePeriodBalance = (accId: string): number => {
      let total = balancesMap.get(accId) || 0;
      baseBalances.filter(a => a.parent_id === accId).forEach(child => { total += getAggregatePeriodBalance(child.id); });
      return total;
    };
    const statementBalances = baseBalances.map(acc => ({ ...acc, periodBalance: getAggregatePeriodBalance(acc.id) }));
    const isLeafAccount = (accId: string) => !accounts.some(a => a.parent_id === accId);
    const trialBalance = statementBalances
      .filter(acc => isLeafAccount(acc.id))
      .map(acc => {
        const isOBE = acc.code === "3999";
        return {
          id: acc.id,
          name: isOBE ? "Difference in Opening Balances" : acc.name,
          code: acc.code,
          type: isOBE ? "DIFF_OP_BALANCE" : acc.type,
          debit: (acc.type === "ASSET" || acc.type === "EXPENSE") ? acc.periodBalance : (isOBE && acc.periodBalance < 0 ? Math.abs(acc.periodBalance) : 0),
          credit: !(acc.type === "ASSET" || acc.type === "EXPENSE") ? (isOBE ? (acc.periodBalance >= 0 ? acc.periodBalance : 0) : acc.periodBalance) : 0,
          classification: getAccountClassification(acc.code, acc.type, acc.name)
        };
      });
    const profitAndLoss = {
      revenues: statementBalances.filter(a => a.type === "REVENUE").map(a => ({
        ...a,
        classification: getAccountClassification(a.code, a.type, a.name)
      })),
      expenses: statementBalances.filter(a => a.type === "EXPENSE").map(a => ({
        ...a,
        classification: getAccountClassification(a.code, a.type, a.name)
      })),
      totalRevenue: statementBalances.filter(a => a.type === "REVENUE" && isLeafAccount(a.id)).reduce((sum, a) => sum + a.periodBalance, 0),
      totalExpense: statementBalances.filter(a => a.type === "EXPENSE" && isLeafAccount(a.id)).reduce((sum, a) => sum + a.periodBalance, 0),
    };
    const balanceSheet = {
      assets: statementBalances.filter(a => a.type === "ASSET").map(a => ({
        ...a,
        classification: getAccountClassification(a.code, a.type, a.name)
      })),
      liabilities: statementBalances.filter(a => a.type === "LIABILITY").map(a => ({
        ...a,
        classification: getAccountClassification(a.code, a.type, a.name)
      })),
      equity: statementBalances.filter(a => a.type === "EQUITY" && a.code !== "3999").map(a => ({
        ...a,
        classification: getAccountClassification(a.code, a.type, a.name)
      })),
      differenceInOpeningBalances: statementBalances.find(a => a.code === "3999")?.periodBalance || 0,
      totalAssets: statementBalances.filter(a => a.type === "ASSET" && isLeafAccount(a.id)).reduce((sum, a) => sum + a.periodBalance, 0),
      totalLiabilities: statementBalances.filter(a => a.type === "LIABILITY" && isLeafAccount(a.id)).reduce((sum, a) => sum + a.periodBalance, 0),
      totalEquity: statementBalances.filter(a => a.type === "EQUITY" && isLeafAccount(a.id) && a.code !== "3999").reduce((sum, a) => sum + a.periodBalance, 0),
    };
    return { trialBalance, profitAndLoss: { ...profitAndLoss, netProfit: profitAndLoss.totalRevenue - profitAndLoss.totalExpense }, balanceSheet, period: { startDate, endDate } };
  }

  async getAuditLog() {
    return this.prisma.auditLog.findMany({ where: { entity_type: { in: ["ACCOUNT", "LEDGER_ENTRY"] } }, orderBy: { created_at: "desc" }, take: 200 });
  }

  async postTransaction(data: { type: "EXPENSE" | "REVENUE"; category_id: string; bank_account_id: string; amount: number; description: string; transaction_date?: string; created_by?: string; }) {
    const categoryAcc = await this.prisma.account.findUnique({ where: { id: data.category_id } });
    const bankAcc = await this.prisma.account.findUnique({ where: { id: data.bank_account_id } });
    if (!categoryAcc) throw new BadRequestException("Selected category account not found");
    if (!bankAcc) throw new BadRequestException("Selected bank account not found");
    if (bankAcc.type !== "ASSET") throw new BadRequestException("Payment/Deposit account must be of classification ASSET");
    const debit_code = data.type === "EXPENSE" ? categoryAcc.code : bankAcc.code;
    const credit_code = data.type === "EXPENSE" ? bankAcc.code : categoryAcc.code;
    const voucher_type = data.type === "EXPENSE" ? "PAYMENT" : "RECEIPT";
    return this.postVoucher({ 
      description: data.description, 
      amount: data.amount, 
      debit_code, 
      credit_code, 
      voucher_type,
      created_by: data.created_by, 
      transaction_date: data.transaction_date 
    });
  }

  async deleteVouchersForInvoice(invoiceId: string) {
    const entries = await this.prisma.ledgerEntry.findMany({
      where: { invoice_id: invoiceId },
      include: { debit_account: true, credit_account: true }
    });
    
    for (const entry of entries) {
      await this.reverseVoucher(entry);
    }
  }

  async deleteVouchersForPayment(paymentId: string) {
    const entries = await this.prisma.ledgerEntry.findMany({
      where: { payment_id: paymentId },
      include: { debit_account: true, credit_account: true }
    });
    
    for (const entry of entries) {
      await this.reverseVoucher(entry);
    }
  }

  private async reverseVoucher(entry: any) {
    const amt = Number(entry.amount);
    const debitAcc = entry.debit_account;
    const creditAcc = entry.credit_account;
    
    await this.prisma.$transaction(async (tx) => {
      // Revert debit account balance change
      const debitMult = (debitAcc.type === "ASSET" || debitAcc.type === "EXPENSE") ? 1 : -1;
      await tx.account.update({ where: { id: debitAcc.id }, data: { balance: { decrement: amt * debitMult } } });
      
      // Revert credit account balance change
      const creditMult = (creditAcc.type === "ASSET" || creditAcc.type === "EXPENSE") ? -1 : 1;
      await tx.account.update({ where: { id: creditAcc.id }, data: { balance: { decrement: amt * creditMult } } });
      
      // Delete the entry
      await tx.ledgerEntry.delete({ where: { id: entry.id } });
    });
  }

  async deleteVoucher(id: string, deletedBy: string) {
    const entry = await this.prisma.ledgerEntry.findUnique({
      where: { id },
      include: {
        debit_account: true,
        credit_account: true,
      },
    });
    if (!entry) throw new NotFoundException(`Voucher with ID ${id} not found`);

    const amt = Number(entry.amount);

    return this.prisma.$transaction(async (tx) => {
      // Revert debit account balance change
      const debitMult = (entry.debit_account.type === "ASSET" || entry.debit_account.type === "EXPENSE") ? 1 : -1;
      await tx.account.update({
        where: { id: entry.debit_account_id },
        data: { balance: { decrement: amt * debitMult } }
      });

      // Revert credit account balance change
      const creditMult = (entry.credit_account.type === "ASSET" || entry.credit_account.type === "EXPENSE") ? -1 : 1;
      await tx.account.update({
        where: { id: entry.credit_account_id },
        data: { balance: { decrement: amt * creditMult } }
      });

      // Delete the entry
      await tx.ledgerEntry.delete({
        where: { id }
      });

      // Record Audit Log
      await tx.auditLog.create({
        data: {
          action: "DELETE_VOUCHER",
          entity_type: "LEDGER_ENTRY",
          entity_id: id,
          old_data: JSON.stringify({
            voucher_no: entry.voucher_no,
            description: entry.description,
            amount: entry.amount,
            debit_account: `${entry.debit_account.name} (${entry.debit_account.code})`,
            credit_account: `${entry.credit_account.name} (${entry.credit_account.code})`,
            invoice_id: entry.invoice_id,
            payment_id: entry.payment_id,
            transaction_date: entry.transaction_date,
            created_by: entry.created_by,
          }),
          user_id: deletedBy,
        }
      });

      return { success: true };
    });
  }

  async deleteAccount(id: string, deletedBy?: string) {
    const account = await this.prisma.account.findUnique({
      where: { id },
      include: {
        children: true,
        debits: true,
        credits: true,
        credited_assets: true,
      },
    });

    if (!account) {
      throw new NotFoundException("Account not found");
    }

    if (account.children.length > 0) {
      throw new BadRequestException("Cannot delete account because it has child accounts. Please delete child accounts first.");
    }

    const totalEntries = account.debits.length + account.credits.length;
    if (totalEntries > 0) {
      throw new BadRequestException(`Cannot delete account "${account.name}" because it has ${totalEntries} linked ledger transaction(s). Delete the associated vouchers/transactions first.`);
    }

    if (account.credited_assets.length > 0) {
      throw new BadRequestException(`Cannot delete account "${account.name}" because it is linked to ${account.credited_assets.length} asset record(s).`);
    }

    await this.prisma.account.delete({
      where: { id },
    });

    await this.prisma.auditLog.create({
      data: {
        action: "DELETE_ACCOUNT",
        entity_type: "ACCOUNT",
        entity_id: id,
        old_data: JSON.stringify({ name: account.name, code: account.code, type: account.type }),
        user_id: deletedBy || "System",
      },
    }).catch(() => {});

    return { success: true, message: `Account "${account.name}" (${account.code}) deleted successfully.` };
  }

  async previewTallyXml(xmlContent: string) {
    if (!xmlContent || typeof xmlContent !== "string") {
      throw new BadRequestException("No XML content provided");
    }
    const parsed = TallyXmlParser.parse(xmlContent);
    if (!parsed || parsed.totalVouchers === 0) {
      throw new BadRequestException("No valid vouchers found in Tally XML");
    }

    // Check existing accounts in database
    const accounts = await this.prisma.account.findMany();
    const accountMap = new Map<string, any>();
    accounts.forEach(a => {
      accountMap.set(a.name.toLowerCase().trim(), a);
      accountMap.set(a.code.toLowerCase().trim(), a);
    });

    const ledgersStatus = parsed.uniqueLedgers.map(lname => {
      const match = accountMap.get(lname.toLowerCase().trim());
      let suggestedType = "ASSET";
      const lLower = lname.toLowerCase();
      if (lLower.includes("bank") || lLower.includes("cash")) suggestedType = "ASSET";
      else if (lLower.includes("gst") || lLower.includes("tax") || lLower.includes("vat") || lLower.includes("payable") || lLower.includes("payble")) suggestedType = "LIABILITY";
      else if (lLower.includes("fee") || lLower.includes("sales") || lLower.includes("revenue") || lLower.includes("income")) suggestedType = "REVENUE";
      else if (lLower.includes("exp") || lLower.includes("consumable") || lLower.includes("tools") || lLower.includes("advertisement") || lLower.includes("round off")) suggestedType = "EXPENSE";

      return {
        ledgerName: lname,
        exists: !!match,
        account: match ? { id: match.id, name: match.name, code: match.code, type: match.type } : null,
        suggestedType,
      };
    });

    return {
      ...parsed,
      ledgersStatus,
    };
  }

  async commitTallyXml(data: { vouchers: any[]; createMissingAccounts?: boolean }, createdBy: string) {
    if (!data.vouchers || !Array.isArray(data.vouchers) || data.vouchers.length === 0) {
      throw new BadRequestException("No vouchers provided for import");
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        // 1. Pre-fetch all current accounts and build case-insensitive lookup
        const currentAccounts = await tx.account.findMany();
        const accountMap = new Map<string, any>();
        currentAccounts.forEach(a => {
          if (a.name) accountMap.set(a.name.toLowerCase().trim(), a);
          if (a.code) accountMap.set(a.code.toLowerCase().trim(), a);
        });

        // Helper to resolve or auto-create account
        const getOrCreateAccount = async (name: string, defaultType: string = "ASSET") => {
          const cleanName = (name || "Unknown Account").replace(/\s+/g, " ").trim().slice(0, 250);
          const key = cleanName.toLowerCase();
          if (accountMap.has(key)) return accountMap.get(key);

          // Check if exists in DB directly
          const existingInDb = await tx.account.findFirst({
            where: {
              OR: [
                { name: cleanName },
                { code: cleanName }
              ]
            }
          });
          if (existingInDb) {
            accountMap.set(key, existingInDb);
            return existingInDb;
          }

          let type = defaultType;
          const lLower = cleanName.toLowerCase();
          if (lLower.includes("bank") || lLower.includes("cash")) type = "ASSET";
          else if (lLower.includes("gst") || lLower.includes("tax") || lLower.includes("vat") || lLower.includes("payable") || lLower.includes("payble") || lLower.includes("tds")) type = "LIABILITY";
          else if (lLower.includes("fee") || lLower.includes("sales") || lLower.includes("revenue") || lLower.includes("income")) type = "REVENUE";
          else if (lLower.includes("exp") || lLower.includes("consumable") || lLower.includes("tools") || lLower.includes("advertisement") || lLower.includes("round off") || lLower.includes("int on tds")) type = "EXPENSE";

          const sanitizedPrefix = cleanName.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 8);
          const codePrefix = "TL-" + (sanitizedPrefix || "ACC");
          let finalCode = codePrefix;
          let counter = 1;
          while (accountMap.has(finalCode.toLowerCase()) || await tx.account.findUnique({ where: { code: finalCode } })) {
            finalCode = `${codePrefix}${counter++}`;
          }

          let newAcc;
          try {
            newAcc = await tx.account.create({
              data: {
                name: cleanName,
                code: finalCode,
                type,
                balance: 0.00,
              },
            });
          } catch (createErr: any) {
            // If already exists due to case-insensitivity or collation, reuse existing
            const fallback = await tx.account.findFirst({
              where: {
                OR: [
                  { name: cleanName },
                  { code: finalCode },
                ],
              },
            });
            if (fallback) {
              newAcc = fallback;
            } else {
              throw createErr;
            }
          }

          accountMap.set(key, newAcc);
          accountMap.set(finalCode.toLowerCase(), newAcc);
          accountMap.set(newAcc.name.toLowerCase().trim(), newAcc);
          return newAcc;
        };

        // 2. Pre-fetch existing voucher numbers to guarantee zero unique collision (case-insensitive)
        const existingEntries = await tx.ledgerEntry.findMany({
          select: { voucher_no: true },
        });
        const existingVoucherNos = new Set(existingEntries.map(e => (e.voucher_no || "").toLowerCase().trim()));

        // 3. Track balance deltas in-memory to reduce DB round-trips from thousands to dozens
        const balanceDeltas = new Map<string, number>();
        let importedEntriesCount = 0;

        for (let i = 0; i < data.vouchers.length; i++) {
          const v = data.vouchers[i];
          
          let vDate = new Date();
          if (v.date) {
            const parsedD = new Date(v.date);
            if (!isNaN(parsedD.getTime())) vDate = parsedD;
          }

          const baseVNum = v.voucherNumber ? String(v.voucherNumber).trim() : `TL-${i + 1}`;
          const entries = v.entries || [];
          if (entries.length < 2) continue;

          // Filter out zero or NaN amount entries
          const validEntries = entries.filter((e: any) => {
            const amt = Number(e.amount);
            return !isNaN(amt) && amt > 0 && e.ledgerName;
          });
          if (validEntries.length < 2) continue;

          const debits = validEntries.filter((e: any) => e.isDebit || e.drCr === "Dr");
          const credits = validEntries.filter((e: any) => !e.isDebit && e.drCr !== "Dr");

          // Skip if missing one side of double-entry
          if (debits.length === 0 || credits.length === 0) continue;

          // Helper to post single binary entry
          const postBinaryEntry = async (debitLedgerName: string, creditLedgerName: string, amt: number, suffix: string = "") => {
            const roundedAmt = Math.round(Number(amt) * 100) / 100;
            if (isNaN(roundedAmt) || roundedAmt <= 0) return;

            const debitAcc = await getOrCreateAccount(debitLedgerName, "ASSET");
            const creditAcc = await getOrCreateAccount(creditLedgerName, "LIABILITY");

            const safePrefix = (v.voucherType || "VCH").replace(/[^a-zA-Z0-9_-]/g, "").toUpperCase().slice(0, 20);
            const safeVNum = String(baseVNum).replace(/[^a-zA-Z0-9_/-]/g, "").slice(0, 40);
            const safeSuffix = suffix ? `-${suffix}` : "";
            let safeBase = `${safePrefix}-${safeVNum}${safeSuffix}`.slice(0, 80);
            let voucherNo = safeBase;
            let attempt = 1;
            while (existingVoucherNos.has(voucherNo.toLowerCase().trim())) {
              voucherNo = `${safeBase}-${attempt++}`;
            }
            existingVoucherNos.add(voucherNo.toLowerCase().trim());

            const vTypeTag = (v.voucherType || "JOURNAL").toUpperCase();
            const cleanNarration = v.narration ? v.narration.trim() : `Auto-generated: ${v.voucherType || 'Transaction'} between ${debitLedgerName} and ${creditLedgerName}`;
            const desc = `[${vTypeTag}] ${cleanNarration}`.slice(0, 5000);

            await tx.ledgerEntry.create({
              data: {
                voucher_no: voucherNo,
                description: desc,
                amount: roundedAmt,
                transaction_date: vDate,
                debit_account_id: debitAcc.id,
                credit_account_id: creditAcc.id,
                created_by: (createdBy || "Tally Import").slice(0, 255),
              },
            });

            // Accumulate balance adjustments
            const debitMult = (debitAcc.type === "ASSET" || debitAcc.type === "EXPENSE") ? 1 : -1;
            const currentDebitDelta = balanceDeltas.get(debitAcc.id) || 0;
            balanceDeltas.set(debitAcc.id, currentDebitDelta + (roundedAmt * debitMult));

            const creditMult = (creditAcc.type === "ASSET" || creditAcc.type === "EXPENSE") ? -1 : 1;
            const currentCreditDelta = balanceDeltas.get(creditAcc.id) || 0;
            balanceDeltas.set(creditAcc.id, currentCreditDelta + (roundedAmt * creditMult));

            importedEntriesCount++;
          };

          if (debits.length === 1 && credits.length === 1) {
            await postBinaryEntry(debits[0].ledgerName, credits[0].ledgerName, debits[0].amount);
          } else if (debits.length === 1 && credits.length > 1) {
            for (let j = 0; j < credits.length; j++) {
              await postBinaryEntry(debits[0].ledgerName, credits[j].ledgerName, credits[j].amount, `${j + 1}`);
            }
          } else if (credits.length === 1 && debits.length > 1) {
            for (let j = 0; j < debits.length; j++) {
              await postBinaryEntry(debits[j].ledgerName, credits[0].ledgerName, debits[j].amount, `${j + 1}`);
            }
          } else {
            let dIdx = 0, cIdx = 0;
            let dRem = debits[dIdx]?.amount || 0;
            let cRem = credits[cIdx]?.amount || 0;
            let subCount = 1;

            while (dIdx < debits.length && cIdx < credits.length) {
              const dAmt = Math.round(dRem * 100) / 100;
              const cAmt = Math.round(cRem * 100) / 100;
              const matchAmt = Math.round(Math.min(dAmt, cAmt) * 100) / 100;
              if (matchAmt > 0) {
                await postBinaryEntry(debits[dIdx].ledgerName, credits[cIdx].ledgerName, matchAmt, `${subCount++}`);
                dRem = Math.round((dRem - matchAmt) * 100) / 100;
                cRem = Math.round((cRem - matchAmt) * 100) / 100;
              }
              if (dRem <= 0.005) { dIdx++; dRem = debits[dIdx]?.amount || 0; }
              if (cRem <= 0.005) { cIdx++; cRem = credits[cIdx]?.amount || 0; }
            }
          }
        }

        // 4. Batch update all affected account balances (ultra-fast!)
        for (const [accId, delta] of balanceDeltas.entries()) {
          const roundedDelta = Math.round(delta * 100) / 100;
          if (Math.abs(roundedDelta) >= 0.01) {
            await tx.account.update({
              where: { id: accId },
              data: { balance: { increment: roundedDelta } },
            });
          }
        }

        // 5. Record Audit Log (safe varchar 36 for user_id)
        await tx.auditLog.create({
          data: {
            action: "TALLY_XML_IMPORT",
            entity_type: "LEDGER_ENTRY",
            entity_id: `BATCH-${Date.now()}`.slice(0, 36),
            new_data: JSON.stringify({
              vouchersCount: data.vouchers.length,
              entriesCount: importedEntriesCount,
              importedBy: createdBy,
            }),
            user_id: (createdBy || "System").slice(0, 36),
          },
        }).catch(() => {});

        // Calculate primary year and month from imported vouchers
        const monthCounts: Record<string, number> = {};
        for (const v of data.vouchers) {
          if (v.date) {
            const d = new Date(v.date);
            if (!isNaN(d.getTime())) {
              const ym = `${d.getFullYear()}-${d.getMonth()}`;
              monthCounts[ym] = (monthCounts[ym] || 0) + 1;
            }
          }
        }
        let topYm = '';
        let maxCount = 0;
        for (const [ym, count] of Object.entries(monthCounts)) {
          if (count > maxCount) {
            maxCount = count;
            topYm = ym;
          }
        }
        const [suggestedYear, suggestedMonth] = topYm
          ? topYm.split('-').map(Number)
          : [new Date().getFullYear(), new Date().getMonth()];

        return {
          success: true,
          importedVouchersCount: data.vouchers.length,
          importedEntriesCount,
          suggestedYear,
          suggestedMonth,
          message: `Successfully imported ${data.vouchers.length} vouchers (${importedEntriesCount} ledger entries) into Accounting Hub.`,
        };
      }, {
        timeout: 120000, // 2 minutes timeout for large XML imports
        maxWait: 20000,
      });
    } catch (err: any) {
      console.error('[commitTallyXml Error]:', err);
      const detail = err.meta?.target ? `Duplicate constraint on: ${JSON.stringify(err.meta.target)}` : (err.message || String(err));
      throw new BadRequestException(`Import failed: ${detail}`);
    }
  }
}
