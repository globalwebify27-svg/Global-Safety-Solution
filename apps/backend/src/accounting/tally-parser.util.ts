/**
 * Tally XML Parser Utility for GSS ERP Accounting Hub
 * Extracts only essential Day Book fields matching standard accounting register:
 * 1. Voucher Date
 * 2. Voucher Type
 * 3. Voucher Number
 * 4. Ledger Name
 * 5. Amount & Dr/Cr
 * 6. Narration / Reference
 */

export interface TallyDayBookEntry {
  date: string;              // YYYY-MM-DD
  rawDate: string;           // YYYYMMDD
  voucherType: string;       // e.g. GST SALE, Purchase, Receipt, Payment, Journal, Credit Note
  voucherNumber: string;     // e.g. GSS/189/25, 34, 226
  guid?: string;
  reference?: string;
  partyName?: string;
  narration?: string;
  ledgerName: string;        // e.g. UNION BANK OF INDIA, ISHAN SNACKS...
  amount: number;            // Absolute amount
  isDebit: boolean;          // true = Dr, false = Cr
  drCr: 'Dr' | 'Cr';
  source: 'INVENTORY_ALLOCATION' | 'LEDGER_ENTRY';
  stockItem?: string;
}

export interface TallyVoucherSummary {
  voucherType: string;
  voucherNumber: string;
  date: string;
  partyName: string;
  narration: string;
  reference: string;
  guid: string;
  totalDebit: number;
  totalCredit: number;
  isBalanced: boolean;
  entries: {
    ledgerName: string;
    amount: number;
    drCr: 'Dr' | 'Cr';
    isDebit: boolean;
    stockItem?: string;
  }[];
}

export interface TallyParsedResult {
  companyName: string;
  totalVouchers: number;
  totalDebit: number;
  totalCredit: number;
  isAllBalanced: boolean;
  uniqueLedgers: string[];
  vouchers: TallyVoucherSummary[];
  dayBookRows: TallyDayBookEntry[];
}

export class TallyXmlParser {
  /**
   * Sanitizes XML stream by removing illegal W3C XML 1.0 control codes
   * Removes &#4; entity references and ASCII \x05 ENQ control bytes
   */
  public static sanitizeXml(rawXml: string): string {
    if (!rawXml) return '';
    return rawXml
      .replace(/&#4;/g, '')
      .replace(/\x05/g, ' ')
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
  }

  /**
   * Formats YYYYMMDD into YYYY-MM-DD
   */
  public static formatDate(rawDate: string): string {
    if (!rawDate || rawDate.length !== 8) return rawDate || new Date().toISOString().slice(0, 10);
    const y = rawDate.slice(0, 4);
    const m = rawDate.slice(4, 6);
    const d = rawDate.slice(6, 8);
    return `${y}-${m}-${d}`;
  }

  /**
   * Resolves voucher narration: uses client XML narration verbatim if present,
   * or generates intelligent double-entry standard narration if empty or missing.
   */
  public static resolveNarration(
    rawNarration: string,
    voucherType: string,
    voucherNumber: string,
    partyName: string,
    primaryDebitLedger: string,
    primaryCreditLedger: string,
    reference?: string
  ): string {
    const trimmed = (rawNarration || "").trim();
    if (trimmed.length > 0) {
      return trimmed;
    }

    const vType = (voucherType || "Voucher").toUpperCase();
    const vNo = voucherNumber ? `Vch #${voucherNumber}` : "Direct Entry";
    const refText = reference ? ` (Ref: ${reference})` : "";

    if (vType.includes("SALE")) {
      const client = partyName || primaryDebitLedger || "Customer";
      return `Auto-generated: Sales revenue from ${client} [${vNo}]${refText}`;
    } else if (vType.includes("PURCHASE")) {
      const supplier = partyName || primaryCreditLedger || "Supplier";
      return `Auto-generated: Purchase bill from ${supplier} [${vNo}]${refText}`;
    } else if (vType.includes("RECEIPT")) {
      const client = partyName || primaryCreditLedger || "Client";
      const bank = primaryDebitLedger || "Bank";
      return `Auto-generated: Payment received from ${client} into ${bank} [${vNo}]${refText}`;
    } else if (vType.includes("PAYMENT")) {
      const payee = partyName || primaryDebitLedger || "Vendor";
      const source = primaryCreditLedger || "Bank/Cash";
      return `Auto-generated: Payment disbursed to ${payee} from ${source} [${vNo}]${refText}`;
    } else if (vType.includes("CREDIT NOTE")) {
      const client = partyName || primaryCreditLedger || "Client";
      return `Auto-generated: Credit note adjustment for ${client} [${vNo}]${refText}`;
    } else {
      return `Auto-generated: ${voucherType} between ${primaryDebitLedger || "Debit"} and ${primaryCreditLedger || "Credit"} [${vNo}]${refText}`;
    }
  }

  /**
   * Parses raw Tally XML string and extracts Day Book entries
   */
  public static parse(rawXml: string): TallyParsedResult {
    const cleanXml = this.sanitizeXml(rawXml);

    // Extract Company Name
    const companyMatch = cleanXml.match(/<REMOTECMPNAME>([^<]+)<\/REMOTECMPNAME>/) ||
                         cleanXml.match(/<SVCURRENTCOMPANY>([^<]+)<\/SVCURRENTCOMPANY>/) ||
                         cleanXml.match(/<BASICBUYERNAME>([^<]+)<\/BASICBUYERNAME>/);
    const companyName = companyMatch ? companyMatch[1].trim() : 'Global Safety Solution';

    const voucherRegex = /<VOUCHER\b([^>]*)>([\s\S]*?)<\/VOUCHER>/g;
    const vouchers: TallyVoucherSummary[] = [];
    const dayBookRows: TallyDayBookEntry[] = [];
    const allLedgerNames = new Set<string>();

    let grandTotalDebit = 0;
    let grandTotalCredit = 0;
    let isAllBalanced = true;

    let vMatch: RegExpExecArray | null;

    while ((vMatch = voucherRegex.exec(cleanXml)) !== null) {
      const vAttr = vMatch[1];
      const vBody = vMatch[2];

      const vchTypeMatch = vBody.match(/<VOUCHERTYPENAME>([^<]+)<\/VOUCHERTYPENAME>/) || vAttr.match(/VCHTYPE="([^"]+)"/);
      const voucherType = vchTypeMatch ? vchTypeMatch[1].trim() : 'Journal';

      const vNumMatch = vBody.match(/<VOUCHERNUMBER>([^<]+)<\/VOUCHERNUMBER>/);
      const voucherNumber = vNumMatch ? vNumMatch[1].trim() : '';

      const rawDateMatch = vBody.match(/<DATE>([^<]+)<\/DATE>/);
      const rawDate = rawDateMatch ? rawDateMatch[1].trim() : '';
      const formattedDate = this.formatDate(rawDate);

      const guidMatch = vBody.match(/<GUID>([^<]+)<\/GUID>/);
      const guid = guidMatch ? guidMatch[1].trim() : '';

      const partyMatch = vBody.match(/<PARTYLEDGERNAME>([^<]+)<\/PARTYLEDGERNAME>/) || vBody.match(/<PARTYNAME>([^<]+)<\/PARTYNAME>/);
      const partyName = partyMatch ? partyMatch[1].trim() : '';

      const narrationMatch = vBody.match(/<NARRATION>([^<]+)<\/NARRATION>/);
      const narration = narrationMatch ? narrationMatch[1].trim() : '';

      const refMatch = vBody.match(/<REFERENCE>([^<]+)<\/REFERENCE>/);
      const reference = refMatch ? refMatch[1].trim() : '';

      const currentVoucherEntries: TallyDayBookEntry[] = [];

      // 1. Extract from ALLINVENTORYENTRIES.LIST -> ACCOUNTINGALLOCATIONS.LIST (Item Invoices)
      const invRegex = /<ALLINVENTORYENTRIES\.LIST>([\s\S]*?)<\/ALLINVENTORYENTRIES\.LIST>/g;
      let invMatch: RegExpExecArray | null;
      while ((invMatch = invRegex.exec(vBody)) !== null) {
        const invBody = invMatch[1];
        const stockItemMatch = invBody.match(/<STOCKITEMNAME>([^<]+)<\/STOCKITEMNAME>/);
        const stockItem = stockItemMatch ? stockItemMatch[1].trim() : undefined;

        const accAllocRegex = /<ACCOUNTINGALLOCATIONS\.LIST>([\s\S]*?)<\/ACCOUNTINGALLOCATIONS\.LIST>/g;
        let accMatch: RegExpExecArray | null;
        while ((accMatch = accAllocRegex.exec(invBody)) !== null) {
          const accBody = accMatch[1];
          const lnameMatch = accBody.match(/<LEDGERNAME>([^<]+)<\/LEDGERNAME>/);
          if (!lnameMatch) continue;

          let lname = lnameMatch[1].trim().replace(/&amp;/g, '&');
          const isDeemedPosMatch = accBody.match(/<ISDEEMEDPOSITIVE>([^<]+)<\/ISDEEMEDPOSITIVE>/);
          const isDeemedPos = isDeemedPosMatch ? isDeemedPosMatch[1].trim() : '';
          const amtMatch = accBody.match(/<AMOUNT>([^<]+)<\/AMOUNT>/);
          const rawAmt = amtMatch ? parseFloat(amtMatch[1]) : 0;
          const absAmt = Math.abs(rawAmt);

          // In Tally: ISDEEMEDPOSITIVE = "Yes" -> Debit, "No" -> Credit
          const isDebit = isDeemedPos.toLowerCase() === 'yes';

          allLedgerNames.add(lname);
          currentVoucherEntries.push({
            date: formattedDate,
            rawDate,
            voucherType,
            voucherNumber,
            guid,
            reference,
            partyName,
            narration,
            ledgerName: lname,
            amount: absAmt,
            isDebit,
            drCr: isDebit ? 'Dr' : 'Cr',
            source: 'INVENTORY_ALLOCATION',
            stockItem,
          });
        }
      }

      // 2. Extract from (ALL)?LEDGERENTRIES.LIST (Top level ledgers: Party, Tax, Cash/Bank, Discounts)
      const legRegex = /<(?:ALL)?LEDGERENTRIES\.LIST>([\s\S]*?)<\/(?:ALL)?LEDGERENTRIES\.LIST>/g;
      let legMatch: RegExpExecArray | null;
      while ((legMatch = legRegex.exec(vBody)) !== null) {
        const legBody = legMatch[1];
        const lnameMatch = legBody.match(/<LEDGERNAME>([^<]+)<\/LEDGERNAME>/);
        if (!lnameMatch) continue;

        let lname = lnameMatch[1].trim().replace(/&amp;/g, '&');
        const isDeemedPosMatch = legBody.match(/<ISDEEMEDPOSITIVE>([^<]+)<\/ISDEEMEDPOSITIVE>/);
        const isDeemedPos = isDeemedPosMatch ? isDeemedPosMatch[1].trim() : '';
        const amtMatch = legBody.match(/<AMOUNT>([^<]+)<\/AMOUNT>/);
        const rawAmt = amtMatch ? parseFloat(amtMatch[1]) : 0;
        const absAmt = Math.abs(rawAmt);

        const isDebit = isDeemedPos.toLowerCase() === 'yes';

        allLedgerNames.add(lname);
        currentVoucherEntries.push({
          date: formattedDate,
          rawDate,
          voucherType,
          voucherNumber,
          guid,
          reference,
          partyName,
          narration,
          ledgerName: lname,
          amount: absAmt,
          isDebit,
          drCr: isDebit ? 'Dr' : 'Cr',
          source: 'LEDGER_ENTRY',
        });
      }

      // Calculate voucher balance
      let vDebit = 0;
      let vCredit = 0;
      for (const entry of currentVoucherEntries) {
        if (entry.isDebit) vDebit += entry.amount;
        else vCredit += entry.amount;
      }

      // Round to 2 decimal places to prevent IEEE 754 precision issues
      vDebit = Math.round(vDebit * 100) / 100;
      vCredit = Math.round(vCredit * 100) / 100;
      const isBalanced = Math.abs(vDebit - vCredit) < 0.05;

      if (!isBalanced) {
        isAllBalanced = false;
      }

      grandTotalDebit += vDebit;
      grandTotalCredit += vCredit;

      // Resolve intelligent narration: verbatim from XML if present, auto-generated fallback if blank
      const firstDebitLedger = currentVoucherEntries.find(e => e.isDebit)?.ledgerName || "";
      const firstCreditLedger = currentVoucherEntries.find(e => !e.isDebit)?.ledgerName || "";
      const resolvedNarration = this.resolveNarration(
        narration,
        voucherType,
        voucherNumber,
        partyName,
        firstDebitLedger,
        firstCreditLedger,
        reference
      );

      // Apply resolved narration to all Day Book rows for this voucher
      currentVoucherEntries.forEach(e => {
        e.narration = resolvedNarration;
      });

      vouchers.push({
        voucherType,
        voucherNumber,
        date: formattedDate,
        partyName,
        narration: resolvedNarration,
        reference,
        guid,
        totalDebit: vDebit,
        totalCredit: vCredit,
        isBalanced,
        entries: currentVoucherEntries.map(e => ({
          ledgerName: e.ledgerName,
          amount: e.amount,
          drCr: e.drCr,
          isDebit: e.isDebit,
          stockItem: e.stockItem,
        })),
      });

      dayBookRows.push(...currentVoucherEntries);
    }

    return {
      companyName,
      totalVouchers: vouchers.length,
      totalDebit: Math.round(grandTotalDebit * 100) / 100,
      totalCredit: Math.round(grandTotalCredit * 100) / 100,
      isAllBalanced,
      uniqueLedgers: Array.from(allLedgerNames).sort(),
      vouchers,
      dayBookRows,
    };
  }
}
