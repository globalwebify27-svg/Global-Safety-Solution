import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  UseGuards,
  Query,
} from '@nestjs/common';
import { WorkOrdersService } from './work-orders.service';
import {
  CreateWorkOrderDto,
  UpdateWorkOrderDto,
} from './dto/create-work-order.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { Permissions } from '../auth/decorators/permissions.decorator';

@Controller('work-orders')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class WorkOrdersController {
  constructor(private readonly workOrdersService: WorkOrdersService) {}

  @Post()
  @Permissions('MANAGE_PROJECTS')
  create(@Body() createWorkOrderDto: CreateWorkOrderDto) {
    return this.workOrdersService.create(createWorkOrderDto);
  }

  @Get()
  @Permissions('VIEW_PROJECTS', 'MANAGE_PROJECTS', 'VIEW_INSPECTIONS')
  findAll(@Query('projectId') projectId?: string) {
    return this.workOrdersService.findAll(projectId);
  }

  @Get(':id')
  @Permissions('VIEW_PROJECTS', 'MANAGE_PROJECTS', 'VIEW_INSPECTIONS')
  findOne(@Param('id') id: string) {
    return this.workOrdersService.findOne(id);
  }

  @Patch(':id')
  @Permissions('MANAGE_PROJECTS')
  update(
    @Param('id') id: string,
    @Body() updateWorkOrderDto: UpdateWorkOrderDto,
  ) {
    return this.workOrdersService.update(id, updateWorkOrderDto);
  }

  @Delete(':id')
  @Permissions('MANAGE_PROJECTS')
  remove(@Param('id') id: string) {
    return this.workOrdersService.remove(id);
  }
}
