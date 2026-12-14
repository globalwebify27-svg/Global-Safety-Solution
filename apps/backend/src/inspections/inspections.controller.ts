import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  UseGuards,
  Req,
  Res,
} from '@nestjs/common';
import { InspectionsService } from './inspections.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { Permissions } from '../auth/decorators/permissions.decorator';
import {
  CreateInspectionDto,
  UpdateInspectionDto,
  UpdateInspectionItemDto,
  AddInspectionItemDto,
} from './dto/create-inspection.dto';

@Controller('inspections')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class InspectionsController {
  constructor(private readonly inspectionsService: InspectionsService) {}

  @Post('item')
  @Permissions('MANAGE_INSPECTIONS', 'VIEW_FIELD_TASKS')
  addItem(@Body() data: AddInspectionItemDto) {
    return this.inspectionsService.addItem(data);
  }

  @Post()
  @Permissions('MANAGE_INSPECTIONS')
  create(@Body() data: CreateInspectionDto) {
    return this.inspectionsService.create(data);
  }

  @Post('schedule/:workOrderId')
  @Permissions('MANAGE_INSPECTIONS')
  schedule(
    @Param('workOrderId') workOrderId: string,
    @Body() body: { engineerId: string; scheduledDate: string },
  ) {
    return this.inspectionsService.scheduleWorkOrder(
      workOrderId,
      body.engineerId,
      body.scheduledDate,
    );
  }

  @Get()
  @Permissions('VIEW_INSPECTIONS', 'MANAGE_INSPECTIONS', 'VIEW_FIELD_TASKS')
  findAll(@Req() req: any) {
    return this.inspectionsService.findAll(req.user);
  }

  @Get('my')
  @Permissions('VIEW_INSPECTIONS', 'MANAGE_INSPECTIONS', 'VIEW_FIELD_TASKS')
  findMyInspections(@Req() req: any) {
    return this.inspectionsService.findByEngineer(req.user.userId);
  }

  @Get('engineer/:engineerId')
  @Permissions('VIEW_INSPECTIONS', 'MANAGE_INSPECTIONS', 'VIEW_FIELD_TASKS')
  findByEngineerId(@Param('engineerId') engineerId: string) {
    return this.inspectionsService.findByEngineer(engineerId);
  }

  @Get(':id')
  @Permissions('VIEW_INSPECTIONS', 'MANAGE_INSPECTIONS', 'VIEW_FIELD_TASKS')
  findOne(@Param('id') id: string) {
    return this.inspectionsService.findOne(id);
  }

  @Patch(':id')
  @Permissions('MANAGE_INSPECTIONS', 'VIEW_FIELD_TASKS')
  update(@Param('id') id: string, @Body() data: UpdateInspectionDto) {
    return this.inspectionsService.update(id, data);
  }

  @Patch('item/:itemId')
  @Permissions('MANAGE_INSPECTIONS', 'VIEW_FIELD_TASKS')
  updateItem(
    @Param('itemId') itemId: string,
    @Body() data: UpdateInspectionItemDto,
  ) {
    return this.inspectionsService.updateItem(itemId, data);
  }

  @Delete('item/:itemId')
  @Permissions('MANAGE_INSPECTIONS', 'VIEW_FIELD_TASKS')
  deleteItem(@Param('itemId') itemId: string) {
    return this.inspectionsService.deleteItem(itemId);
  }

  @Get('item/:itemId/certificate-pdf')
  @Permissions('VIEW_INSPECTIONS', 'MANAGE_INSPECTIONS', 'VIEW_FIELD_TASKS', 'READ_DOCUMENT')
  async downloadItemCertificate(
    @Param('itemId') itemId: string,
    @Res() res: any,
  ) {
    try {
      const buffer = await this.inspectionsService.generateCertificatePdfForItem(itemId);
      res.set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename=certificate-item-${itemId.substring(0, 8)}.pdf`,
        'Content-Length': buffer.length,
      });
      res.end(buffer);
    } catch (err) {
      console.error('[PDF Error] inspections/item/:itemId/certificate-pdf failed:', err?.message);
      res.status(err?.status || 500).json({ error: err?.message || 'PDF generation failed' });
    }
  }

  @Get(':id/certificate')
  @Permissions('VIEW_INSPECTIONS', 'MANAGE_INSPECTIONS', 'VIEW_FIELD_TASKS', 'READ_DOCUMENT')
  async downloadCertificate(
    @Param('id') id: string,
    @Req() req: any,
    @Res() res: any,
  ) {
    try {
      const buffer = await this.inspectionsService.generateCertificate(id);
      res.set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename=safety-certificate-${id.substring(0, 8)}.pdf`,
        'Content-Length': buffer.length,
      });
      res.end(buffer);
    } catch (err: any) {
      console.error('[PDF Error] inspections/:id/certificate failed:', err?.message);
      res.status(err?.status || 500).json({ error: err?.message || 'PDF generation failed' });
    }
  }

  @Get(':id/certificates/download-all')
  @Permissions('VIEW_INSPECTIONS', 'MANAGE_INSPECTIONS', 'VIEW_FIELD_TASKS', 'READ_DOCUMENT')
  async downloadAllCertificates(
    @Param('id') id: string,
    @Res() res: any,
  ) {
    try {
      const buffer = await this.inspectionsService.generateAllCertificatesPdf(id);
      res.set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename=all-certificates-${id.substring(0, 8)}.pdf`,
        'Content-Length': buffer.length,
      });
      res.end(buffer);
    } catch (err) {
      console.error('[PDF Error] inspections/:id/certificates/download-all failed:', err?.message, err?.stack);
      res.status(err?.status || 500).json({ error: err?.message || 'PDF generation failed', detail: err?.stack });
    }
  }

  @Post(':id/approve')
  @Permissions('MANAGE_INSPECTIONS')
  approve(@Param('id') id: string) {
    return this.inspectionsService.approve(id);
  }

  @Post(':id/reject')
  @Permissions('MANAGE_INSPECTIONS')
  reject(@Param('id') id: string, @Body() body: { feedback: string }) {
    return this.inspectionsService.reject(id, body.feedback);
  }

  @Post(':id/send-schedule')
  @Permissions('MANAGE_INSPECTIONS')
  sendScheduleEmail(@Param('id') id: string, @Body('email') email?: string) {
    return this.inspectionsService.sendScheduleEmail(id, email);
  }

  @Delete(':id')
  @Permissions('MANAGE_INSPECTIONS')
  remove(@Param('id') id: string) {
    return this.inspectionsService.remove(id);
  }
}
