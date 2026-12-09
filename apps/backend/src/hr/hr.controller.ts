import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { HRService } from './hr.service';
import type { SalaryComponentDto } from './hr.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { Permissions } from '../auth/decorators/permissions.decorator';

@Controller('hr')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class HRController {
  constructor(private readonly hrService: HRService) {}

  @Get('employee/:id/profile')
  @Permissions('VIEW_STAFF', 'MANAGE_STAFF', 'VIEW_PAYROLL', 'MANAGE_PAYROLL')
  getEmployeeFinancialProfile(@Param('id') id: string) {
    return this.hrService.getEmployeeFinancialProfile(id);
  }

  @Post('employee/:id/promote')
  @Permissions('MANAGE_STAFF', 'MANAGE_PAYROLL')
  updateSalary(@Param('id') id: string, @Body() data: any) {
    return this.hrService.updateSalaryAndDesignation(id, data);
  }

  @Get('employee/:id/salary-components')
  @Permissions('VIEW_STAFF', 'MANAGE_STAFF', 'VIEW_PAYROLL', 'MANAGE_PAYROLL')
  getSalaryComponents(@Param('id') id: string) {
    return this.hrService.getSalaryComponents(id);
  }

  @Post('employee/:id/salary-components')
  @Permissions('MANAGE_STAFF', 'MANAGE_PAYROLL')
  createSalaryComponent(
    @Param('id') id: string,
    @Body() dto: SalaryComponentDto,
  ) {
    return this.hrService.createSalaryComponent(id, dto);
  }

  @Patch('salary-components/:componentId')
  @Permissions('MANAGE_STAFF', 'MANAGE_PAYROLL')
  updateSalaryComponent(
    @Param('componentId') componentId: string,
    @Body() dto: Partial<SalaryComponentDto>,
  ) {
    return this.hrService.updateSalaryComponent(componentId, dto);
  }

  @Delete('salary-components/:componentId')
  @Permissions('MANAGE_STAFF', 'MANAGE_PAYROLL')
  deleteSalaryComponent(@Param('componentId') componentId: string) {
    return this.hrService.deleteSalaryComponent(componentId);
  }

  @Get('payroll')
  @Permissions('VIEW_PAYROLL', 'MANAGE_PAYROLL')
  getPayrollHistory(
    @Query('month') month?: string,
    @Query('year') year?: string,
  ) {
    return this.hrService.getPayrollHistory(
      month ? parseInt(month) : undefined,
      year ? parseInt(year) : undefined,
    );
  }

  @Post('payroll/generate')
  @Permissions('MANAGE_PAYROLL')
  generateBatch(@Body() data: { month: number; year: number }) {
    return this.hrService.generatePayrollBatch(data.month, data.year);
  }

  @Put('payroll/:id/status')
  @Permissions('MANAGE_PAYROLL')
  updateStatus(
    @Param('id') id: string,
    @Body() data: { status: string; paid_at?: string; bonus?: number; deductions?: number },
  ) {
    return this.hrService.updatePayrollStatus(
      id,
      data.status,
      data.paid_at,
      data.bonus,
      data.deductions,
    );
  }

  @Get('payroll/:id/payslip')
  async downloadPayslip(
    @Param('id') id: string,
    @Query('view') view: string,
    @Req() req: any,
    @Res() res: Response,
  ) {
    try {
      const requesterId = req.user?.userId || req.user?.id || req.user?.sub;
      const { buffer, filename } = await this.hrService.generatePayslipPdf(id, requesterId);
      const safeFilename = filename.replace(/["\\\r\n]/g, '_');
      res.set({
        'Content-Type': 'application/pdf',
        'Content-Disposition':
          view === 'true' ? `inline; filename="${safeFilename}"` : `attachment; filename="${safeFilename}"`,
        'Content-Length': buffer.length,
        'Cache-Control': 'no-store',
      });
      res.send(buffer);
    } catch (err: any) {
      console.error('[Payslip Error] hr/payroll/:id/payslip failed:', err?.stack || err?.message || err);
      const status = typeof err?.getStatus === 'function' ? err.getStatus() : err?.status || 500;
      const message = err?.message || 'Failed to generate payslip PDF';
      res.status(status).json({ statusCode: status, message });
    }
  }
}
