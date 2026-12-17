import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { MailService } from '../email-management/mail.service';
import { TemplateEngineService } from '../email-management/template-engine.service';

@Injectable()
export class LeadsService {
  constructor(
    private prisma: PrismaService,
    @Optional() private mailService?: MailService,
    @Optional() private templateEngine?: TemplateEngineService,
  ) { }

  async findAll() {
    return this.prisma.lead.findMany({
      include: { quotations: true },
      orderBy: { created_at: 'desc' },
    });
  }

  async create(data: any, userPayload?: any) {
    const next_follow_up = data.next_follow_up
      ? new Date(data.next_follow_up)
      : null;
    const assigned_to = data.assigned_to || userPayload?.userId || null;
    const lead = await this.prisma.lead.create({
      data: {
        ...data,
        assigned_to,
        next_follow_up,
      },
    });

    // Log the audit
    await this.prisma.auditLog.create({
      data: {
        entity_type: 'LEAD',
        entity_id: lead.id,
        action: 'CREATED',
        new_data: JSON.stringify({ company_name: lead.company_name, contact_person: lead.contact_person, expected_value: lead.expected_value }),
        user_id: userPayload?.userId || 'System'
      }
    });

    return lead;
  }

  async update(id: string, data: any) {
    let next_follow_up = undefined;
    if (data.next_follow_up !== undefined) {
      next_follow_up = data.next_follow_up
        ? new Date(data.next_follow_up)
        : null;
    }
    const updatedLead = await this.prisma.lead.update({
      where: { id },
      data: {
        ...data,
        ...(next_follow_up !== undefined ? { next_follow_up } : {}),
      },
    });

    // Log the audit
    await this.prisma.auditLog.create({
      data: {
        entity_type: 'LEAD',
        entity_id: id,
        action: 'UPDATED',
        new_data: JSON.stringify({ ...data }),
        user_id: 'System'
      }
    });

    return updatedLead;
  }

  async findOne(id: string) {
    const lead = await this.prisma.lead.findUnique({
      where: { id },
      include: {
        quotations: true,
        transactions: { orderBy: { created_at: 'desc' } },
        activities: { orderBy: { date: 'desc' } },
        documents: { orderBy: { created_at: 'desc' } },
      },
    });
    if (!lead) throw new NotFoundException('Lead not found');

    const auditLogs = await this.prisma.auditLog.findMany({
      where: { entity_id: id },
      orderBy: { created_at: 'desc' }
    });

    return {
      ...lead,
      auditLogs
    };
  }

  async convertToClient(id: string) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        // Fetch lead inside transaction
        const lead = await tx.lead.findUnique({
          where: { id },
        });

        if (!lead) throw new NotFoundException('Lead not found');

        // Use type casting to bypass temporary IDE stale type issues if necessary
        const leadData = lead as any;

        // 1. Handle pre-existing client association
        if (leadData.client_id) {
          // If already linked, ensure the client is active and update lead status to WON
          await tx.client.update({
            where: { id: leadData.client_id },
            data: { is_active: true },
          });
          return await tx.lead.update({
            where: { id },
            data: { status: 'WON' },
          });
        }

        let assignedStaffId = lead.assigned_to;
        if (!assignedStaffId) {
          const superAdmin = await tx.user.findFirst({
            where: { email: 'admin@globalsafety.com' }
          });
          assignedStaffId = superAdmin?.id || null;
        }

        // 2. Create the Client record
        const client = await tx.client.create({
          data: {
            name: lead.company_name,
            email: lead.email,
            phone: lead.phone,
            industry: lead.source || 'General',
            is_active: true,
            assigned_staff_id: assignedStaffId,
          },
        });

        const createdClientId = client.id;

        // 3. Create a primary contact for the client
        await tx.clientContact.create({
          data: {
            client_id: createdClientId,
            name: lead.contact_person,
            email: lead.email,
            phone: lead.phone,
            is_primary: true,
          },
        });

        // 4. Update the Lead with the new client_id and mark as WON
        const wonLead = await tx.lead.update({
          where: { id },
          data: {
            client_id: createdClientId,
            status: 'WON',
          },
        });

        // 5. Update all associated quotations with the new client_id
        await tx.quotation.updateMany({
          where: { lead_id: id },
          data: { client_id: createdClientId },
        });

        // Log the audit
        await tx.auditLog.create({
          data: {
            entity_type: 'LEAD',
            entity_id: id,
            action: 'CONVERTED_TO_CLIENT',
            new_data: JSON.stringify({ client_id: createdClientId, status: 'WON' }),
            user_id: 'System'
          }
        });

        return wonLead;
      });
    } catch (error: any) {
      console.error('[LEAD CONVERSION ERROR]:', error);
      if (
        error instanceof NotFoundException ||
        error instanceof BadRequestException
      ) {
        throw error;
      }
      throw new BadRequestException(
        `Conversion failed: ${error.message || 'Internal error'}`,
      );
    }
  }

  async sendEmail(id: string, subject: string, message: string) {
    const lead = await this.findOne(id);
    if (!lead.email) {
      throw new BadRequestException(
        'Lead does not have a registered email address',
      );
    }
    let result: any = null;
    if (this.templateEngine) {
      const safeHtmlMessage = String(message || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/\n/g, '<br />');
      result = await this.templateEngine.sendTemplatedEmail({
        templateCode: 'CUSTOM_EMAIL',
        to: lead.email,
        subjectOverride: subject || undefined,
        context: {
          client_name: lead.contact_person || lead.company_name || 'Valued Client',
          custom_message: safeHtmlMessage,
        },
        module: 'LEADS',
      });
    } else if (this.mailService) {
      result = await this.mailService.sendMail({
        to: lead.email,
        subject,
        html: `<p>${message.replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br />')}</p>`,
        text: message,
      });
    }

    const isSkipped = result?.status === 'SKIPPED_DISABLED';
    if (!isSkipped) {
      // Log the audit
      await this.prisma.auditLog.create({
        data: {
          entity_type: 'LEAD',
          entity_id: id,
          action: 'EMAIL_DISPATCHED',
          new_data: JSON.stringify({ subject, recipient: lead.email }),
          user_id: 'System'
        }
      });
    }

    return {
      success: true,
      message: isSkipped
        ? 'Email dispatch skipped (Notification rule is disabled).'
        : 'Email dispatched successfully',
      result,
    };
  }

  async addTransaction(leadId: string, data: any, userId: string) {
    const amount = Number(data.amount);

    // Calculate new balance
    const lastTx = await this.prisma.leadTransaction.findFirst({
      where: { lead_id: leadId },
      orderBy: { created_at: 'desc' }
    });

    let currentBalance = lastTx ? Number(lastTx.balance) : 0;
    if (data.type === 'CREDIT') {
      currentBalance += amount;
    } else {
      currentBalance -= amount;
    }

    const tx = await this.prisma.leadTransaction.create({
      data: {
        lead_id: leadId,
        description: data.description,
        type: data.type,
        amount: amount,
        balance: currentBalance,
      }
    });

    // Log the audit
    await this.prisma.auditLog.create({
      data: {
        entity_type: 'LEAD_TRANSACTION',
        entity_id: leadId,
        action: 'CREATED',
        new_data: JSON.stringify({ description: data.description, amount, type: data.type }),
        user_id: userId
      }
    });

    return tx;
  }

  async getPipelineMetrics() {
    const leads = await this.prisma.lead.findMany();
    const total = leads.length;
    const stages: Record<string, number> = { NEW: 0, CONTACTED: 0, QUALIFIED: 0, PROPOSAL: 0, WON: 0, LOST: 0 };
    let pipelineValue = 0;

    leads.forEach(l => {
      if (stages[l.status] !== undefined) {
        stages[l.status]++;
      }
      pipelineValue += Number(l.expected_value || 0);
    });

    return { total, stages, pipelineValue };
  }
}
