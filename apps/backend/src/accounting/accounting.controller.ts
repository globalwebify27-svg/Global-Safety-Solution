import { Controller, Get, Post, Put, Patch, Delete, Body, Query, Param, Req, UseGuards, UseInterceptors, UploadedFile, BadRequestException } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { AccountingService } from "./accounting.service";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { PermissionsGuard } from "../auth/guards/permissions.guard";
import { Permissions } from "../auth/decorators/permissions.decorator";

@Controller("accounting")
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AccountingController {
  constructor(private readonly accountingService: AccountingService) {}

  @Get("accounts")
  @Permissions("VIEW_INVOICES", "MANAGE_INVOICES")
  async getAccounts() {
    return this.accountingService.getAccounts();
  }

  @Post("accounts")
  @Permissions("MANAGE_INVOICES")
  async createAccount(@Body() body: { name: string; code: string; type: string; parent_id?: string; opening_balance?: number }, @Req() req: any) {
    const user = req.user?.name 
      ? `${req.user.name}${req.user.employee_id ? " (" + req.user.employee_id + ")" : ""}` 
      : (req.user?.email === "admin@globalsafety.com" || req.user?.email === "amrvbloggers@gmail.com" ? "Super Admin (SYSTEM)" : req.user?.email || "System");
    return this.accountingService.createAccount({ ...body, created_by: user });
  }

  @Get("accounts/:id/ledger")
  @Permissions("VIEW_INVOICES", "MANAGE_INVOICES")
  async getAccountLedger(@Param("id") id: string, @Query("startDate") startDate?: string, @Query("endDate") endDate?: string) {
    return this.accountingService.getAccountLedger(id, startDate, endDate);
  }

  @Put("accounts/:id/opening-balance")
  @Permissions("MANAGE_INVOICES")
  async updateOpeningBalance(@Param("id") id: string, @Body() body: { amount: number }, @Req() req: any) {
    const user = req.user?.name 
      ? `${req.user.name}${req.user.employee_id ? " (" + req.user.employee_id + ")" : ""}` 
      : (req.user?.email === "admin@globalsafety.com" || req.user?.email === "amrvbloggers@gmail.com" ? "Super Admin (SYSTEM)" : req.user?.email || "System");
    return this.accountingService.updateOpeningBalance(id, body.amount, user);
  }

  @Delete("accounts/:id")
  @Permissions("MANAGE_INVOICES")
  async deleteAccount(@Param("id") id: string, @Req() req: any) {
    const user = req.user?.name 
      ? `${req.user.name}${req.user.employee_id ? " (" + req.user.employee_id + ")" : ""}` 
      : (req.user?.email === "admin@globalsafety.com" || req.user?.email === "amrvbloggers@gmail.com" ? "Super Admin (SYSTEM)" : req.user?.email || "System");
    return this.accountingService.deleteAccount(id, user);
  }

  @Get("vouchers")
  @Permissions("VIEW_INVOICES", "MANAGE_INVOICES")
  async getVouchers() {
    return this.accountingService.getVouchers();
  }

  @Post("vouchers")
  @Permissions("MANAGE_INVOICES")
  async postVoucher(@Body() body: any, @Req() req: any) {
    const user = req.user?.name 
      ? `${req.user.name}${req.user.employee_id ? " (" + req.user.employee_id + ")" : ""}` 
      : (req.user?.email === "admin@globalsafety.com" || req.user?.email === "amrvbloggers@gmail.com" ? "Super Admin (SYSTEM)" : req.user?.email || "System");
    return this.accountingService.postVoucher({ ...body, created_by: user });
  }

  @Patch("vouchers/:id/correct")
  @Permissions("MANAGE_INVOICES")
  async correctLedgerEntry(
    @Param("id") id: string,
    @Body() body: {
      debit_account_id?: string;
      credit_account_id?: string;
      amount?: number;
      description?: string;
      reason: string;
    },
    @Req() req: any
  ) {
    const userName = req.user?.name || req.user?.email || "User";
    const userRole = req.user?.role || req.user?.roles?.[0]?.role?.name || "Chartered Accountant (CA)";
    const userId = req.user?.userId || req.user?.id || "user-id";

    return this.accountingService.correctLedgerEntry(id, {
      ...body,
      user_id: userId,
      user_name: userName,
      user_role: userRole,
    });
  }

  @Get("vouchers/:id/audit-trail")
  @Permissions("VIEW_INVOICES", "MANAGE_INVOICES")
  async getLedgerAuditLogs(@Param("id") id: string) {
    return this.accountingService.getLedgerAuditLogs(id);
  }

  @Delete("vouchers/:id")
  @Permissions("MANAGE_INVOICES")
  async deleteVoucher(@Param("id") id: string, @Req() req: any) {
    const user = req.user?.name 
      ? `${req.user.name}${req.user.employee_id ? " (" + req.user.employee_id + ")" : ""}` 
      : (req.user?.email === "admin@globalsafety.com" || req.user?.email === "amrvbloggers@gmail.com" ? "Super Admin (SYSTEM)" : req.user?.email || "System");
    return this.accountingService.deleteVoucher(id, user);
  }

  @Post("transactions")
  @Permissions("MANAGE_INVOICES")
  async postTransaction(@Body() body: any, @Req() req: any) {
    const user = req.user?.name 
      ? `${req.user.name}${req.user.employee_id ? " (" + req.user.employee_id + ")" : ""}` 
      : (req.user?.email === "admin@globalsafety.com" || req.user?.email === "amrvbloggers@gmail.com" ? "Super Admin (SYSTEM)" : req.user?.email || "System");
    return this.accountingService.postTransaction({ ...body, created_by: user });
  }

  @Get("reports")
  @Permissions("VIEW_INVOICES", "MANAGE_INVOICES")
  async getReports(@Query("period") period: "monthly" | "halfyearly" | "yearly", @Query("year") year: string, @Query("month") month?: string) {
    return this.accountingService.getFinancialReports({ period, year: Number(year), month: month ? Number(month) : undefined });
  }

  @Get("reports/cashflow")
  @Permissions("VIEW_INVOICES", "MANAGE_INVOICES")
  async getCashFlow(@Query("period") period: "monthly" | "halfyearly" | "yearly", @Query("year") year: string, @Query("month") month?: string) {
    return this.accountingService.getCashFlowStatement({ period, year: Number(year), month: month ? Number(month) : undefined });
  }

  @Get("audit")
  @Permissions("VIEW_INVOICES", "MANAGE_INVOICES")
  async getAuditLog() {
    return this.accountingService.getAuditLog();
  }

  @Post("tally/preview")
  @Permissions("MANAGE_INVOICES")
  @UseInterceptors(FileInterceptor("file"))
  async previewTallyXml(@UploadedFile() file: any, @Body() body: { xml?: string }) {
    let xmlContent = "";
    if (file && file.buffer) {
      xmlContent = file.buffer.toString("utf-8");
    } else if (body && body.xml) {
      xmlContent = body.xml;
    } else {
      throw new BadRequestException("Please upload a Tally XML file or supply 'xml' in request body");
    }
    return this.accountingService.previewTallyXml(xmlContent);
  }

  @Post("tally/commit")
  @Permissions("MANAGE_INVOICES")
  async commitTallyXml(@Body() body: { vouchers: any[]; createMissingAccounts?: boolean }, @Req() req: any) {
    const user = req.user?.name 
      ? `${req.user.name}${req.user.employee_id ? " (" + req.user.employee_id + ")" : ""}` 
      : (req.user?.email === "admin@globalsafety.com" || req.user?.email === "amrvbloggers@gmail.com" ? "Super Admin (SYSTEM)" : req.user?.email || "System");
    return this.accountingService.commitTallyXml(body, user);
  }
}
