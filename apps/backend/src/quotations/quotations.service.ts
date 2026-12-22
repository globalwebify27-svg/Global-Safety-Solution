import {
  Injectable,
  BadRequestException,
  ConflictException,
  NotFoundException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { TemplateEngineService } from '../email-management/template-engine.service';
import { LocalStorageService } from '../common/services/local-storage.service';
import { getPersistentUploadsDir } from '../common/utils/storage-utils';
import { getResolvedState } from '../finance/invoices.service';
import {
  QuotationTerms,
  buildQuotationTermRows,
  getDefaultQuotationTerms,
  htmlToPlainLines,
  parseQuotationTermsFromNotes,
  serializeQuotationTermsToNotes,
  stripQuotationTermsMarker,
} from './quotation-terms.util';

@Injectable()
export class QuotationsService {
  constructor(
    private prisma: PrismaService,
    private notificationsService: NotificationsService,
    private templateEngine: TemplateEngineService,
    private localStorageService: LocalStorageService,
  ) { }

  async findAll(userPayload?: any) {
    let clientId: string | undefined;

    if (userPayload) {
      const user = await this.prisma.user.findUnique({
        where: { id: userPayload.userId },
        include: {
          roles: {
            include: {
              role: true,
            },
          },
        },
      });

      const isClient =
        user?.roles?.some(
          (ur: any) =>
            ur.role.name === 'CLIENT' || ur.role.name === 'CLIENTS',
        ) || (user?.designation || '').toUpperCase().includes('CLIENT');

      if (isClient && user?.email) {
        const clientRecord = await this.prisma.client.findFirst({
          where: { email: user.email },
        });
        clientId = clientRecord?.id;
      }
    }

    const rows = await this.prisma.quotation.findMany({
      where: clientId ? {
        OR: [
          { client_id: clientId },
          { lead: { client_id: clientId } }
        ]
      } : undefined,
      include: {
        items: { orderBy: { sort_order: 'asc' } },
        lead: true,
        client: true,
        invoice: true,
      },
      orderBy: { created_at: 'desc' },
    });

    return rows.map((q: any) => this.attachParsedTerms(q));
  }

  private attachParsedTerms<T extends { notes?: string | null }>(quotation: T | null): T | null {
    if (!quotation) return quotation;
    return {
      ...quotation,
      terms_conditions: parseQuotationTermsFromNotes(quotation.notes),
    };
  }

  private async getOrganizationProfile(): Promise<{
    companyName: string;
    address: string;
    gstNumber: string;
    website: string;
    phone: string;
    email: string;
    bankAccountHolder: string;
    bankName: string;
    bankBranch: string;
    bankAccountNumber: string;
    bankIfscCode: string;
    updatedAtMs: number;
  }> {
    const keys = [
      'company_name',
      'address',
      'gst_number',
      'website',
      'company_phone',
      'company_email',
      'phone',
      'email',
      'bank_account_holder',
      'bank_name',
      'bank_branch',
      'bank_account_number',
      'bank_ifsc_code',
    ];

    const rows = this.prisma.systemSetting?.findMany
      ? await this.prisma.systemSetting
          .findMany({ where: { key: { in: keys } } })
          .catch(() => [])
      : [];

    const map: Record<string, string> = {};
    let maxUpdatedMs = 0;
    for (const r of rows || []) {
      map[String(r.key)] = String(r.value || '').trim();
      if (r.updated_at) {
        const ms = new Date(r.updated_at).getTime();
        if (!isNaN(ms) && ms > maxUpdatedMs) maxUpdatedMs = ms;
      }
    }

    const branding = this.prisma.emailBranding?.findFirst
      ? await this.prisma.emailBranding.findFirst({ orderBy: { created_at: 'desc' } }).catch(() => null)
      : null;

    if (branding?.updated_at) {
      const bMs = new Date(branding.updated_at).getTime();
      if (!isNaN(bMs) && bMs > maxUpdatedMs) maxUpdatedMs = bMs;
    }

    return {
      companyName: map['company_name'] || branding?.company_name || 'Global Safety Solution',
      address: map['address'] || branding?.address || '',
      gstNumber: map['gst_number'] || '',
      website: map['website'] || branding?.website || '',
      phone: map['company_phone'] || map['phone'] || branding?.phone || '',
      email: map['company_email'] || map['email'] || '',
      bankAccountHolder: map['bank_account_holder'] || '',
      bankName: map['bank_name'] || '',
      bankBranch: map['bank_branch'] || '',
      bankAccountNumber: map['bank_account_number'] || '',
      bankIfscCode: map['bank_ifsc_code'] || '',
      updatedAtMs: maxUpdatedMs,
    };
  }

  private async buildCreateQuotationPayload(data: any, txClient: any = this.prisma) {
    const { items, apply_gst, terms_conditions, ...quoteData } = data;

    if (!Array.isArray(items) || items.length === 0) {
      throw new BadRequestException('At least one quotation line item is required.');
    }

    // Clean up empty strings for IDs to prevent Prisma UUID validation errors
    if (quoteData.lead_id === '') quoteData.lead_id = null;
    if (quoteData.client_id === '') quoteData.client_id = null;

    if (quoteData.date) {
      quoteData.date = new Date(quoteData.date);
    } else {
      delete quoteData.date;
    }

    // Generate or validate quote number
    let quoteNumber = quoteData.quote_number?.trim();
    delete quoteData.quote_number;

    if (quoteNumber) {
      const existing = await txClient.quotation.findUnique({
        where: { quote_number: quoteNumber }
      });
      if (existing) {
        throw new BadRequestException(`Quotation number "${quoteNumber}" already exists.`);
      }
    } else {
      // Auto-generate: GSS/QT/YYYY/SEQUENCE (Scoped to current year)
      const year = new Date().getFullYear();
      const prefix = `GSS/QT/${year}/`;
      const latestQuote = await txClient.quotation.findFirst({
        where: {
          quote_number: {
            startsWith: prefix,
          },
        },
        orderBy: [
          { created_at: 'desc' },
          { quote_number: 'desc' },
        ],
      });

      let nextSerial = 1;
      if (latestQuote) {
        const parts = latestQuote.quote_number.split('/');
        const lastSerial = parseInt(parts[parts.length - 1], 10);
        if (!isNaN(lastSerial)) {
          nextSerial = lastSerial + 1;
        }
      }
      quoteNumber = `${prefix}${String(nextSerial).padStart(3, '0')}`;
    }

    // Calculate totals on server-side for integrity
    const subtotal = items.reduce(
      (acc: number, item: any) =>
        acc + Number(item.unit_price) * Number(item.quantity),
      0,
    );

    const discount = Number(quoteData.discount) || 0;
    const taxableValue = Math.max(0, subtotal - discount);

    // GST Calculation (Assume 18% total if apply_gst is active)
    const activeGst = apply_gst !== false;
    const cgst = activeGst ? taxableValue * 0.09 : 0;
    const sgst = activeGst ? taxableValue * 0.09 : 0;
    const igst = 0; // Interstate would be 18% IGST
    const taxAmount = cgst + sgst + igst;
    const totalAmount = taxableValue + taxAmount;

    if (terms_conditions && typeof terms_conditions === 'object') {
      const org = await this.getOrganizationProfile();
      quoteData.notes = serializeQuotationTermsToNotes(
        terms_conditions as Partial<QuotationTerms>,
        org.gstNumber,
        activeGst,
      );
    }

    // Auto-populate Authorized Representative if not provided
    if (!quoteData.authorized_rep_name) {
      if (quoteData.client_id) {
        const primaryContact = await txClient.clientContact.findFirst({
          where: { client_id: quoteData.client_id, is_primary: true },
        });
        if (primaryContact) {
          quoteData.authorized_rep_name = primaryContact.name;
          quoteData.authorized_rep_designation = primaryContact.designation || null;
          quoteData.authorized_rep_email = primaryContact.email || null;
          quoteData.authorized_rep_phone = primaryContact.phone || null;
        } else {
          const client = await txClient.client.findUnique({ where: { id: quoteData.client_id } });
          if (client) {
            quoteData.authorized_rep_name = client.contact_person || client.name;
            quoteData.authorized_rep_designation = client.contact_designation || null;
            quoteData.authorized_rep_email = client.email || null;
            quoteData.authorized_rep_phone = client.phone || null;
          }
        }
      } else if (quoteData.lead_id) {
        const lead = await txClient.lead.findUnique({ where: { id: quoteData.lead_id } });
        if (lead) {
          quoteData.authorized_rep_name = lead.contact_person;
          quoteData.authorized_rep_email = lead.email || null;
          quoteData.authorized_rep_phone = lead.phone || null;
        }
      }
    }

    return {
      totalAmount,
      quoteNumber,
      createData: {
        ...quoteData,
        quote_number: quoteNumber,
        subtotal,
        discount,
        total_amount: totalAmount,
        tax_amount: taxAmount,
        cgst,
        sgst,
        igst,
        items: {
          create: items.map((item: any, index: number) => ({
            description: item.description,
            quantity: Number(item.quantity),
            unit_price: Number(item.unit_price),
            uom: item.uom || 'NOS',
            total: Number(item.quantity) * Number(item.unit_price),
            sort_order: index,
          })),
        },
      },
    };
  }

  private async runPostQuotationCreateSideEffects(
    quotation: { lead_id?: string | null; quote_number: string },
    totalAmount: number,
  ) {
    // Auto-update the Lead to PROPOSAL status and update expected_value
    if (quotation.lead_id) {
      try {
        const lead = await this.prisma.lead.findUnique({ where: { id: quotation.lead_id } });
        if (lead) {
          await this.prisma.lead.update({
            where: { id: lead.id },
            data: {
              status: lead.status === 'NEW' || lead.status === 'CONTACTED' || lead.status === 'QUALIFIED' ? 'PROPOSAL' : lead.status,
              expected_value: Number(lead.expected_value) < totalAmount ? totalAmount : lead.expected_value
            }
          });
        }
      } catch (err) {
        console.warn('[QuoteCreate] Failed to update lead status:', err?.message);
      }
    }

    try {
      await this.notificationsService.notifyAdmins(
        'New Quotation Created',
        `Quotation ${quotation.quote_number} has been generated for ${totalAmount.toLocaleString()} INR.`,
        'INFO',
        `/dashboard/quotations`,
      );
    } catch (err) {
      console.warn('[QuoteCreate] Failed to send admin notification:', err?.message);
    }
  }

  async create(data: any) {
    const { createData, totalAmount } = await this.buildCreateQuotationPayload(data);

    const quotation = await this.prisma.quotation.create({
      data: createData,
      include: { items: { orderBy: { sort_order: 'asc' } }, lead: true, client: true },
    });

    await this.runPostQuotationCreateSideEffects(quotation, totalAmount);

    return this.attachParsedTerms(quotation);
  }

  async reviseQuotation(sourceId: string, data: any) {
    const source = await this.prisma.quotation.findUnique({
      where: { id: sourceId },
      include: { items: { orderBy: { sort_order: 'asc' } } },
    });

    if (!source) {
      throw new NotFoundException('Original quotation not found.');
    }

    if (source.status === 'ACCEPTED' || source.status === 'VOID') {
      throw new BadRequestException(
        `Quotation ${source.quote_number} is marked ${source.status} and cannot be revised.`,
      );
    }

    const revisionInput = {
      ...data,
      lead_id: data.lead_id !== undefined ? data.lead_id : source.lead_id,
      client_id: data.client_id !== undefined ? data.client_id : source.client_id,
      billing_address: data.billing_address !== undefined ? data.billing_address : source.billing_address,
      authorized_rep_name: source.authorized_rep_name || undefined,
      authorized_rep_designation: source.authorized_rep_designation || undefined,
      authorized_rep_email: source.authorized_rep_email || undefined,
      authorized_rep_phone: source.authorized_rep_phone || undefined,
      status: 'DRAFT',
    };

    const { revisedQuotation, totalAmount } = await this.prisma.$transaction(
      async (tx: any) => {
        const built = await this.buildCreateQuotationPayload(revisionInput, tx);

        await tx.quotation.update({
          where: { id: sourceId },
          data: { status: 'REVISED' },
        });

        const created = await tx.quotation.create({
          data: built.createData,
          include: { items: { orderBy: { sort_order: 'asc' } }, lead: true, client: true },
        });

        return { revisedQuotation: created, totalAmount: built.totalAmount };
      },
    );

    await this.runPostQuotationCreateSideEffects(revisedQuotation, totalAmount);

    return this.attachParsedTerms(revisedQuotation);
  }

  async quickQuote(leadId: string) {
    const lead = await this.prisma.lead.findUnique({ where: { id: leadId } });
    if (!lead) throw new NotFoundException('Lead not found');

    let amount = Number(lead.expected_value) || 20000;

    // For quick quote, we generate a quote equivalent to the expected deal value.
    // Assuming the amount is inclusive of 18% GST (if GST applies), but let's just make the unit_price equal to amount to match the expected value directly (no GST).
    return this.create({
      lead_id: leadId,
      items: [
        {
          description: `Custom Proposal for ${lead.company_name}`,
          quantity: 1,
          unit_price: amount
        }
      ],
      apply_gst: false,
      terms_conditions: {
        ...getDefaultQuotationTerms(false),
        additional_notes: 'Auto-generated quick quote based on lead expectations.',
      },
    });
  }

  async findOne(id: string) {
    const quotation = await this.prisma.quotation.findUnique({
      where: { id },
      include: { items: { orderBy: { sort_order: 'asc' } }, lead: true, client: true },
    });
    return this.attachParsedTerms(quotation);
  }

  async updateStatus(id: string, status: string) {
    const quotation = await this.prisma.quotation.findUnique({ where: { id } });
    if (!quotation) throw new NotFoundException('Quotation not found');

    if (status === 'ACCEPTED' && quotation.status !== 'ACCEPTED' && quotation.lead_id) {
      // Auto-Debit Lead Ledger
      const lastTx = await this.prisma.leadTransaction.findFirst({
        where: { lead_id: quotation.lead_id },
        orderBy: { created_at: 'desc' }
      });
      const currentBalance = (lastTx ? Number(lastTx.balance) : 0) - Number(quotation.total_amount);

      await this.prisma.leadTransaction.create({
        data: {
          lead_id: quotation.lead_id,
          description: `Auto-generated: Quotation ${quotation.quote_number} Accepted`,
          type: 'DEBIT',
          amount: quotation.total_amount,
          balance: currentBalance,
        }
      });

      // Automatically move the Lead to WON in the Sales Pipeline
      await this.prisma.lead.update({
        where: { id: quotation.lead_id },
        data: { status: 'WON' }
      });
    }

    return this.prisma.quotation.update({
      where: { id },
      data: { status },
    });
  }

  async update(id: string, data: any) {
    const current = await this.prisma.quotation.findUnique({ where: { id } });
    if (!current) {
      throw new NotFoundException('Quotation not found.');
    }

    if (current.status === 'ACCEPTED' || current.status === 'REVISED') {
      throw new BadRequestException(
        current.status === 'REVISED'
          ? 'Superseded (REVISED) quotations are locked and cannot be modified.'
          : 'Accepted quotations are locked and cannot be modified.',
      );
    }

    const { items, apply_gst, terms_conditions, ...quoteData } = data;

    // Preserve SENT status if editing a SENT quotation
    if (!quoteData.status && current.status === 'SENT') {
      quoteData.status = 'SENT';
    }

    if (quoteData.lead_id === '') quoteData.lead_id = null;
    if (quoteData.client_id === '') quoteData.client_id = null;

    if (quoteData.quote_number) {
      quoteData.quote_number = quoteData.quote_number.trim();
      const existing = await this.prisma.quotation.findFirst({
        where: {
          quote_number: quoteData.quote_number,
          id: { not: id }
        }
      });
      if (existing) {
        throw new BadRequestException(`Quotation number "${quoteData.quote_number}" already exists.`);
      }
    }

    if (quoteData.date) {
      quoteData.date = new Date(quoteData.date);
    } else {
      delete quoteData.date;
    }

    // Calculate totals on server-side for integrity
    const subtotal = items.reduce(
      (acc: number, item: any) =>
        acc + Number(item.unit_price) * Number(item.quantity),
      0,
    );

    const discount = Number(quoteData.discount) || 0;
    const taxableValue = Math.max(0, subtotal - discount);

    // GST Calculation (Assume 18% total if apply_gst is active)
    const activeGst = apply_gst !== false;
    const cgst = activeGst ? taxableValue * 0.09 : 0;
    const sgst = activeGst ? taxableValue * 0.09 : 0;
    const igst = 0; // Interstate would be 18% IGST
    const taxAmount = cgst + sgst + igst;
    const totalAmount = taxableValue + taxAmount;

    if (terms_conditions && typeof terms_conditions === 'object') {
      const org = await this.getOrganizationProfile();
      quoteData.notes = serializeQuotationTermsToNotes(
        terms_conditions as Partial<QuotationTerms>,
        org.gstNumber,
        activeGst,
      );
    }

    const updatedQuotation = await this.prisma.$transaction(async (tx: any) => {
      // Delete existing line items
      await tx.quoteItem.deleteMany({
        where: { quotation_id: id }
      });

      // Update quotation and create new line items
      return tx.quotation.update({
        where: { id },
        data: {
          ...quoteData,
          subtotal: subtotal,
          discount: discount,
          total_amount: totalAmount,
          tax_amount: taxAmount,
          cgst,
          sgst,
          igst,
          items: {
            create: items.map((item: any, index: number) => ({
              description: item.description,
              quantity: Number(item.quantity),
              unit_price: Number(item.unit_price),
              uom: item.uom || 'NOS',
              total: Number(item.quantity) * Number(item.unit_price),
              sort_order: index,
            })),
          },
        },
        include: { items: { orderBy: { sort_order: 'asc' } }, lead: true, client: true },
      });
    });

    // Invalidate cached PDF so subsequent previews/downloads reflect updated line items
    try {
      const cachedPdfPath = this.getCanonicalQuotationPdfPath(id);
      if (fs.existsSync(cachedPdfPath)) {
        fs.unlinkSync(cachedPdfPath);
      }
    } catch {
      // Non-fatal cache cleanup
    }

    return this.attachParsedTerms(updatedQuotation);
  }

  async remove(id: string) {
    try {
      const cachedPdfPath = this.getCanonicalQuotationPdfPath(id);
      if (fs.existsSync(cachedPdfPath)) {
        fs.unlinkSync(cachedPdfPath);
      }
    } catch {
      // Non-fatal cache cleanup
    }
    return this.prisma.quotation.delete({
      where: { id },
    });
  }

  async convertToProjectAndInvoice(id: string) {
    try {
      return await this.prisma.$transaction(
        async (tx: any) => {
          const year = new Date().getFullYear();
          const quotation = await tx.quotation.findUnique({
            where: { id },
            include: { items: { orderBy: { sort_order: 'asc' } }, lead: true, client: true },
          });

          if (!quotation) throw new NotFoundException('Quotation not found');

          if (
            quotation.status === 'REVISED' ||
            quotation.status === 'REJECTED' ||
            quotation.status === 'VOID'
          ) {
            throw new BadRequestException(
              `Quotation ${quotation.quote_number} is marked ${quotation.status} and cannot be converted to a Project and Invoice.`,
            );
          }

          // Check if already converted (Invoice or Project)
          const existingInvoice = await tx.invoice.findUnique({
            where: { quotation_id: id },
          });
          if (existingInvoice) {
            throw new BadRequestException(
              'This quotation has already been converted to a Project and Invoice.',
            );
          }

          const existingProject = await tx.project.findFirst({
            where: { quotation_id: id },
            select: { id: true, name: true },
          });
          if (existingProject) {
            throw new ConflictException(
              `A project ("${existingProject.name}") has already been created from quotation ${quotation.quote_number}.`,
            );
          }

          // Determine Client ID - either from quotation directly or from linked lead
          let clientId = quotation.client_id;
          if (!clientId && quotation.lead?.client_id) {
            clientId = quotation.lead.client_id;
          }

          // Auto-convert lead to client if client_id is still missing but lead is linked!
          if (!clientId && quotation.lead_id) {
            const lead = await tx.lead.findUnique({
              where: { id: quotation.lead_id },
            });
            if (lead) {
              let assignedStaffId = lead.assigned_to;
              if (!assignedStaffId) {
                const superAdmin = await tx.user.findFirst({
                  where: { email: 'admin@globalsafety.com' }
                });
                assignedStaffId = superAdmin?.id || null;
              }

              // 1. Create the Client record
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

              clientId = client.id;

              // 2. Create primary contact
              await tx.clientContact.create({
                data: {
                  client_id: clientId,
                  name: lead.contact_person,
                  email: lead.email,
                  phone: lead.phone,
                  is_primary: true,
                },
              });

              // 3. Update Lead status and client_id
              await tx.lead.update({
                where: { id: lead.id },
                data: {
                  client_id: clientId,
                  status: 'WON',
                },
              });

              // 4. Update the Quotation itself with the new client_id
              await tx.quotation.update({
                where: { id },
                data: { client_id: clientId },
              });
            }
          }

          if (!clientId) {
            throw new BadRequestException(
              'Cannot convert quotation: No associated client or lead found.',
            );
          }

          // Prevent duplicate/similar invoices for this client
          const similarInvoice = await tx.invoice.findFirst({
            where: {
              client_id: clientId,
              total_amount: quotation.total_amount,
              status: { not: 'VOID' },
            },
          });
          if (similarInvoice) {
            throw new BadRequestException(
              `A similar invoice (${similarInvoice.invoice_number}) with the total amount of ₹${Number(quotation.total_amount).toLocaleString()} already exists for this client. Conversion blocked to prevent duplicate billing.`,
            );
          }

          // 1. Update Quotation Status
          await tx.quotation.update({
            where: { id },
            data: { status: 'ACCEPTED' },
          });

          // 1.5 Log Debit if it has a lead
          if (quotation.status !== 'ACCEPTED' && quotation.lead_id) {
            const currentBalanceRecord = await tx.leadTransaction.findFirst({
              where: { lead_id: quotation.lead_id },
              orderBy: { created_at: 'desc' }
            });
            const currentBalance = currentBalanceRecord ? currentBalanceRecord.balance : 0;

            await tx.leadTransaction.create({
              data: {
                lead_id: quotation.lead_id,
                description: `Auto-generated: Quotation ${quotation.quote_number} Converted to Invoice`,
                type: 'DEBIT',
                amount: quotation.total_amount,
                balance: currentBalance,
              }
            });
          }

          // 2. Create Project
          const project = await tx.project.create({
            data: {
              client_id: clientId,
              quotation_id: id,
              name: `Project: ${quotation.quote_number}`,
              description: stripQuotationTermsMarker(quotation.notes)
                ? htmlToPlainLines(quotation.notes).join('\n')
                : `Automatically created from Quotation ${quotation.quote_number}`,
              contract_value: quotation.total_amount,
              stage: 'PROJECT_CREATED',
              status: 'PENDING',
              tasks: {
                create: quotation.items.map((item: any) => ({
                  title: item.description,
                  description: `Task for ${item.description}`,
                  priority: 'MEDIUM',
                  status: 'TODO',
                })),
              },
              activities: {
                create: {
                  action: 'Project Initialized from Quotation',
                  performed_by: 'System Automation',
                  remarks: `Project converted automatically from approved Proposal ${quotation.quote_number} for total amount ₹${Number(quotation.total_amount).toLocaleString()}`,
                },
              },
            },
          });
          // 2.5 Generate Work Orders for each item
          const latestWO = await tx.workOrder.findFirst({
            where: {
              work_order_no: {
                startsWith: `WO-${year}-`,
              },
            },
            orderBy: {
              work_order_no: 'desc',
            },
          });

          let nextWOSerial = 1;
          if (latestWO) {
            const parts = latestWO.work_order_no.split('-');
            const lastSerial = parseInt(parts[parts.length - 1], 10);
            if (!isNaN(lastSerial)) {
              nextWOSerial = lastSerial + 1;
            }
          }

          for (const item of quotation.items) {
            // Try to find a matching service product by name
            const service = await tx.serviceProduct.findFirst({
              where: {
                name: {
                  contains: item.description,
                },
              },
            });

            const workOrderNo = `WO-${year}-${String(nextWOSerial).padStart(4, '0')}`;
            nextWOSerial++;

            await tx.workOrder.create({
              data: {
                project_id: project.id,
                quotation_id: quotation.id,
                service_id: service?.id,
                work_order_no: workOrderNo,
                description: item.description,
                status: 'PENDING',
                items: {
                  create: {
                    description: item.description,
                    quantity: Number(item.quantity) || 1,
                    unit_price: item.unit_price,
                    gst_rate: 18.0,
                    total_amount:
                      Number(item.quantity || 1) * Number(item.unit_price),
                  },
                },
              },
            });
          }

          // 3. Create Invoice (Status: UNPAID/Draft)
          const latestInvoice = await tx.invoice.findFirst({
            where: {
              invoice_number: {
                startsWith: `INV-${year}-`,
              },
            },
            orderBy: {
              invoice_number: 'desc',
            },
          });

          let nextInvSerial = 1;
          if (latestInvoice) {
            const parts = latestInvoice.invoice_number.split('-');
            const lastSerial = parseInt(parts[parts.length - 1], 10);
            if (!isNaN(lastSerial)) {
              nextInvSerial = lastSerial + 1;
            }
          }

          const invoiceNumber = `INV-${year}-${String(nextInvSerial).padStart(4, '0')}`;

          // Determine state classification
          const client = await tx.client.findUnique({ where: { id: clientId } });
          const settings = await tx.systemSetting.findMany({ where: { key: { in: ['address', 'gst_number'] } } });
          const settingsMap = settings.reduce((acc: any, s: any) => ({ ...acc, [s.key]: s.value }), {} as Record<string, string>);
          const companyState = getResolvedState(settingsMap['gst_number'] || '', settingsMap['address'] || '');
          const clientState = client?.state || getResolvedState(client?.gst_number || '', client?.billing_address || '', companyState);
          const isIntraState = companyState.trim().toLowerCase() === clientState.trim().toLowerCase();

          const sub = Number(quotation.subtotal);
          const discount = Number(quotation.discount || 0);
          const cgst = isIntraState ? sub * 0.09 : 0;
          const sgst = isIntraState ? sub * 0.09 : 0;
          const igst = isIntraState ? 0 : sub * 0.18;
          const taxAmount = cgst + sgst + igst;
          const totalAmount = sub + taxAmount - discount;

          const invoice = await tx.invoice.create({
            data: {
              client_id: clientId,
              quotation_id: quotation.id,
              invoice_number: invoiceNumber,
              subtotal: sub,
              discount: discount,
              tax_amount: taxAmount,
              cgst: cgst,
              sgst: sgst,
              igst: igst,
              total_amount: totalAmount,
              status: 'UNPAID',
              due_date: new Date(Date.now() + 15 * 24 * 60 * 60 * 1000), // Default 15 days
              notes: `Invoice generated for Quotation ${quotation.quote_number}`,
              items: {
                create: quotation.items.map((item: any) => ({
                  description: item.description,
                  quantity: item.quantity,
                  unit_price: item.unit_price,
                  uom: item.uom || 'NOS',
                  total: item.total,
                })),
              },
            },
          });

          // Post accounting voucher for the auto-created invoice
          try {
            const debitAcc = await tx.account.findUnique({ where: { code: '1200' } });
            const creditAcc = await tx.account.findUnique({ where: { code: '4000' } });

            // Ensure Output GST Accounts exist in the Chart of Accounts
            const checkAndCreateAccountTx = async (code: string, name: string) => {
              let acc = await tx.account.findUnique({ where: { code } });
              if (!acc) {
                acc = await tx.account.create({
                  data: {
                    code,
                    name,
                    type: 'LIABILITY',
                    balance: 0,
                  },
                });
              }
              return acc;
            };

            const cgstAcc = await checkAndCreateAccountTx('2210', 'Output CGST');
            const sgstAcc = await checkAndCreateAccountTx('2220', 'Output SGST');
            const igstAcc = await checkAndCreateAccountTx('2230', 'Output IGST');

            if (debitAcc && creditAcc) {
              const netSales = sub - discount;

              if (taxAmount > 0) {
                const count = await tx.ledgerEntry.count();
                let voucherIndex = 1;

                // 1. Post taxable revenue portion
                await tx.ledgerEntry.create({
                  data: {
                    voucher_no: `JV-${year}-${String(count + (voucherIndex++)).padStart(4, '0')}`,
                    description: `Auto-generated: Invoice subtotal for ${invoiceNumber} (Converted from Quotation ${quotation.quote_number})`,
                    amount: netSales,
                    debit_account_id: debitAcc.id,
                    credit_account_id: creditAcc.id,
                    created_by: 'System',
                    invoice_id: invoice.id,
                  }
                });

                // Sales Revenue (4000) increases on Credit
                await tx.account.update({
                  where: { id: creditAcc.id },
                  data: { balance: { increment: netSales } }
                });

                // 2. Post tax portion
                if (igst > 0 && igstAcc) {
                  await tx.ledgerEntry.create({
                    data: {
                      voucher_no: `JV-${year}-${String(count + (voucherIndex++)).padStart(4, '0')}`,
                      description: `Auto-generated: Output IGST for ${invoiceNumber} (Converted from Quotation ${quotation.quote_number})`,
                      amount: igst,
                      debit_account_id: debitAcc.id,
                      credit_account_id: igstAcc.id,
                      created_by: 'System',
                      invoice_id: invoice.id,
                    }
                  });

                  await tx.account.update({
                    where: { id: igstAcc.id },
                    data: { balance: { increment: igst } }
                  });
                } else {
                  if (cgst > 0 && cgstAcc) {
                    await tx.ledgerEntry.create({
                      data: {
                        voucher_no: `JV-${year}-${String(count + (voucherIndex++)).padStart(4, '0')}`,
                        description: `Auto-generated: Output CGST for ${invoiceNumber} (Converted from Quotation ${quotation.quote_number})`,
                        amount: cgst,
                        debit_account_id: debitAcc.id,
                        credit_account_id: cgstAcc.id,
                        created_by: 'System',
                        invoice_id: invoice.id,
                      }
                    });

                    await tx.account.update({
                      where: { id: cgstAcc.id },
                      data: { balance: { increment: cgst } }
                    });
                  }

                  if (sgst > 0 && sgstAcc) {
                    await tx.ledgerEntry.create({
                      data: {
                        voucher_no: `JV-${year}-${String(count + (voucherIndex++)).padStart(4, '0')}`,
                        description: `Auto-generated: Output SGST for ${invoiceNumber} (Converted from Quotation ${quotation.quote_number})`,
                        amount: sgst,
                        debit_account_id: debitAcc.id,
                        credit_account_id: sgstAcc.id,
                        created_by: 'System',
                        invoice_id: invoice.id,
                      }
                    });

                    await tx.account.update({
                      where: { id: sgstAcc.id },
                      data: { balance: { increment: sgst } }
                    });
                  }
                }

                // AR (1200) increases on Debit
                await tx.account.update({
                  where: { id: debitAcc.id },
                  data: { balance: { increment: totalAmount } }
                });
              } else {
                const count = await tx.ledgerEntry.count();
                const voucherNo = `JV-${year}-${String(count + 1).padStart(4, '0')}`;

                await tx.ledgerEntry.create({
                  data: {
                    voucher_no: voucherNo,
                    description: `Auto-generated: Invoice created for ${invoiceNumber} (Converted from Quotation ${quotation.quote_number})`,
                    amount: totalAmount,
                    debit_account_id: debitAcc.id,
                    credit_account_id: creditAcc.id,
                    created_by: 'System',
                    invoice_id: invoice.id,
                  }
                });

                await tx.account.update({
                  where: { id: debitAcc.id },
                  data: { balance: { increment: totalAmount } }
                });

                await tx.account.update({
                  where: { id: creditAcc.id },
                  data: { balance: { increment: totalAmount } }
                });
              }
            }
          } catch (err) {
            console.warn('[Auto-Accounting] Failed to post converted invoice voucher:', err.message);
          }

          // Notify Admin
          await this.notificationsService.notifyAdmins(
            'Sales Conversion Success',
            `Quotation ${quotation.quote_number} was accepted and converted to Project and Invoice.`,
            'SUCCESS',
            `/dashboard/finance`,
          );

          return { project, invoice, quotationId: quotation.id };
        },
        { timeout: 15000 },
      );
    } catch (error: any) {
      if (
        error instanceof BadRequestException ||
        error instanceof ConflictException ||
        error instanceof NotFoundException
      ) {
        throw error;
      }
      throw new BadRequestException(error.message || 'Conversion failed.');
    }
  }

  private getProposalTokenSecret(): string {
    return (
      process.env.PROPOSAL_TOKEN_SECRET ||
      process.env.JWT_SECRET ||
      'fallback_secret_for_development'
    );
  }

  generateProposalToken(
    quotation: { id: string; quote_number: string; valid_until?: Date | string | null },
    recipientEmail?: string,
  ): string {
    const now = Date.now();
    const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
    let validUntilMs = 0;
    if (quotation.valid_until) {
      const parsed = new Date(quotation.valid_until);
      if (!isNaN(parsed.getTime())) {
        validUntilMs = parsed.getTime() + 24 * 60 * 60 * 1000 - 1;
      }
    }
    const exp = Math.max(now + thirtyDaysMs, validUntilMs);
    const payload = {
      qid: quotation.id,
      qno: quotation.quote_number,
      email: (recipientEmail || '').trim().toLowerCase(),
      purpose: 'QUOTATION_PROPOSAL',
      iat: now,
      exp,
    };
    const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sigB64 = crypto
      .createHmac('sha256', this.getProposalTokenSecret())
      .update(payloadB64)
      .digest('base64url');
    return `${payloadB64}.${sigB64}`;
  }

  verifyProposalToken(quotationId: string, token?: string) {
    const cleanToken = String(token || '').trim();
    if (!cleanToken) {
      throw new UnauthorizedException('Proposal access token is required.');
    }

    const parts = cleanToken.split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      throw new UnauthorizedException('Invalid proposal access token.');
    }

    const [payloadB64, sigB64] = parts;
    const expectedSig = crypto
      .createHmac('sha256', this.getProposalTokenSecret())
      .update(payloadB64)
      .digest();

    let providedSig: Buffer;
    try {
      providedSig = Buffer.from(sigB64, 'base64url');
    } catch {
      throw new UnauthorizedException('Malformed proposal access token.');
    }

    if (
      providedSig.length !== expectedSig.length ||
      !crypto.timingSafeEqual(providedSig, expectedSig)
    ) {
      throw new ForbiddenException('Invalid or tampered proposal token.');
    }

    let payload: any;
    try {
      payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    } catch {
      throw new UnauthorizedException('Unreadable proposal token payload.');
    }

    if (
      !payload ||
      payload.purpose !== 'QUOTATION_PROPOSAL' ||
      payload.qid !== quotationId
    ) {
      throw new ForbiddenException('Token is not authorized for this quotation.');
    }

    if (typeof payload.exp !== 'number' || Date.now() > payload.exp) {
      throw new UnauthorizedException('This proposal link has expired. Please request a fresh proposal link.');
    }

    return payload;
  }

  private sanitizePublicQuotation(
    quotation: any,
    org?: {
      companyName: string;
      address: string;
      gstNumber: string;
      website: string;
    },
  ) {
    return {
      id: quotation.id,
      quote_number: quotation.quote_number,
      date: quotation.date,
      valid_until: quotation.valid_until,
      status: quotation.status,
      subtotal: Number(quotation.subtotal || 0),
      discount: Number(quotation.discount || 0),
      tax_amount: Number(quotation.tax_amount || 0),
      cgst: Number(quotation.cgst || 0),
      sgst: Number(quotation.sgst || 0),
      igst: Number(quotation.igst || 0),
      total_amount: Number(quotation.total_amount || 0),
      notes: quotation.notes || null,
      terms_conditions: parseQuotationTermsFromNotes(quotation.notes),
      organization: org
        ? {
            company_name: org.companyName,
            address: org.address,
            gst_number: org.gstNumber,
            website: org.website,
          }
        : undefined,
      billing_address:
        quotation.billing_address || quotation.client?.billing_address || null,
      authorized_rep_name:
        quotation.authorized_rep_name ||
        quotation.client?.contact_person ||
        quotation.lead?.contact_person ||
        null,
      authorized_rep_designation: quotation.authorized_rep_designation || null,
      recipient: {
        name:
          quotation.client?.name ||
          quotation.lead?.company_name ||
          'Valued Client',
        contact_person:
          quotation.client?.contact_person ||
          quotation.lead?.contact_person ||
          null,
      },
      items: (quotation.items || []).map((item: any) => ({
        id: item.id,
        description: item.description,
        quantity: Number(item.quantity || 0),
        uom: item.uom || 'NOS',
        unit_price: Number(item.unit_price || 0),
        total: Number(item.total || 0),
      })),
    };
  }

  async getPublicProposalByToken(quotationId: string, token?: string) {
    this.verifyProposalToken(quotationId, token);

    const quotation = await this.prisma.quotation.findUnique({
      where: { id: quotationId },
      include: {
        items: { orderBy: { sort_order: 'asc' } },
        lead: true,
        client: true,
      },
    });

    if (!quotation) {
      throw new NotFoundException('Quotation not found.');
    }

    if (quotation.status === 'REVISED' || quotation.status === 'VOID') {
      throw new BadRequestException(
        `Quotation ${quotation.quote_number} is marked ${quotation.status} and cannot be sent.`,
      );
    }

    const org = await this.getOrganizationProfile();
    return this.sanitizePublicQuotation(quotation, org);
  }

  async acceptProposalWithToken(
    quotationId: string,
    token?: string,
    acceptedByName?: string,
  ) {
    const payload = this.verifyProposalToken(quotationId, token);

    const quotation = await this.prisma.quotation.findUnique({
      where: { id: quotationId },
      include: {
        items: { orderBy: { sort_order: 'asc' } },
        lead: true,
        client: true,
      },
    });

    if (!quotation) {
      throw new NotFoundException('Quotation not found.');
    }

    if (quotation.status === 'REVISED' || quotation.status === 'VOID') {
      throw new BadRequestException(
        `Quotation ${quotation.quote_number} is marked ${quotation.status} and cannot be sent.`,
      );
    }

    if (
      quotation.status === 'REJECTED' ||
      quotation.status === 'VOID' ||
      quotation.status === 'REVISED'
    ) {
      throw new BadRequestException(
        quotation.status === 'REVISED'
          ? `Quotation ${quotation.quote_number} has been revised and superseded. Please refer to the latest revised quotation.`
          : `Quotation ${quotation.quote_number} is marked ${quotation.status} and cannot be accepted.`,
      );
    }

    if (quotation.status === 'ACCEPTED') {
      return {
        success: true,
        alreadyAccepted: true,
        message: `Quotation ${quotation.quote_number} has already been accepted.`,
        quotation: this.sanitizePublicQuotation(quotation),
      };
    }

    await this.updateStatus(quotationId, 'ACCEPTED');

    const updated = await this.prisma.quotation.findUnique({
      where: { id: quotationId },
      include: {
        items: { orderBy: { sort_order: 'asc' } },
        lead: true,
        client: true,
      },
    });

    try {
      const actor = acceptedByName?.trim() || payload?.email || quotation.client?.name || quotation.lead?.company_name || 'Client';
      await this.notificationsService.notifyAdmins(
        'Quotation Proposal Accepted',
        `Quotation ${quotation.quote_number} was accepted online by ${actor}.`,
        'SUCCESS',
        '/dashboard/quotations',
      );
    } catch {
      // Non-fatal notification failure
    }

    return {
      success: true,
      alreadyAccepted: false,
      message: `Quotation ${quotation.quote_number} has been accepted!`,
      quotation: this.sanitizePublicQuotation(updated || { ...quotation, status: 'ACCEPTED' }),
    };
  }

  private getCanonicalQuotationPdfPath(quotationId: string): string {
    const safeId = String(quotationId || '').replace(/[^a-zA-Z0-9_-]/g, '');
    return path.join(getPersistentUploadsDir(), 'quotations', `${safeId}.pdf`);
  }

  private sanitizePdfFilename(quoteNumber: string): string {
    const cleanNum = String(quoteNumber || 'Quotation')
      .trim()
      .replace(/[\/\\:*?"<>|]+/g, '-');
    return `Quotation-${cleanNum}.pdf`;
  }

  async getQuotationPdfForUser(
    quotationId: string,
    userPayload?: any,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const quotation = await this.prisma.quotation.findUnique({
      where: { id: quotationId },
      include: { client: true, lead: true },
    });

    if (!quotation) {
      throw new NotFoundException('Quotation not found.');
    }

    if (quotation.status === 'REVISED' || quotation.status === 'VOID') {
      throw new BadRequestException(
        `Quotation ${quotation.quote_number} is marked ${quotation.status} and cannot be sent.`,
      );
    }

    if (userPayload) {
      const userId = userPayload.userId || userPayload.id || userPayload.sub;
      if (userId) {
        const user = await this.prisma.user.findUnique({
          where: { id: userId },
          include: { roles: { include: { role: true } } },
        });
        const isClient =
          user?.roles?.some(
            (ur: any) => ur.role?.name === 'CLIENT' || ur.role?.name === 'CLIENTS',
          ) || (user?.designation || '').toUpperCase().includes('CLIENT');

        if (isClient) {
          const clientRecord = user?.email
            ? await this.prisma.client.findFirst({ where: { email: user.email } })
            : null;
          const ownsQuotation =
            Boolean(clientRecord?.id) &&
            (quotation.client_id === clientRecord?.id ||
              quotation.lead?.client_id === clientRecord?.id);
          if (!ownsQuotation) {
            throw new ForbiddenException('You are not authorized to access this quotation PDF.');
          }
        }
      }
    }

    return this.getOrCreateQuotationPdf(quotationId);
  }

  async sendQuotationProposal(id: string, recipientEmail?: string) {
    const quotation = await this.prisma.quotation.findUnique({
      where: { id },
      include: { client: true, lead: true, items: { orderBy: { sort_order: 'asc' } } },
    });

    if (!quotation) {
      throw new NotFoundException('Quotation not found.');
    }

    if (quotation.status === 'REVISED' || quotation.status === 'VOID') {
      throw new BadRequestException(
        `Quotation ${quotation.quote_number} is marked ${quotation.status} and cannot be sent.`,
      );
    }

    const emailTo = recipientEmail || quotation.client?.email || quotation.lead?.email;
    if (!emailTo) {
      throw new BadRequestException('Client email address is missing for this quotation.');
    }

    const frontendUrl = (
      process.env.FRONTEND_URL || 'https://global-safety-solution.vercel.app'
    ).replace(/\/$/, '');
    const proposalToken = this.generateProposalToken(quotation, emailTo);
    const reviewLink = `${frontendUrl}/verify/proposal/${quotation.id}?action=review&token=${encodeURIComponent(proposalToken)}`;
    const acceptLink = `${frontendUrl}/verify/proposal/${quotation.id}?action=accept&token=${encodeURIComponent(proposalToken)}`;

    const context = {
      client_name: quotation.client?.name || quotation.lead?.company_name || 'Valued Client',
      quotation_number: quotation.quote_number,
      total_amount: quotation.total_amount ? Number(quotation.total_amount).toLocaleString('en-IN') : '0.00',
      amount: quotation.total_amount ? `Rs. ${Number(quotation.total_amount).toLocaleString('en-IN')}` : 'Rs. 0.00',
      review_link: reviewLink,
      accept_link: acceptLink,
      acceptance_link: reviewLink,
    };

    // 1. Get/Generate the Quotation PDF
    let pdfBuffer: Buffer;
    let pdfFilename: string;
    try {
      const pdfData = await this.getOrCreateQuotationPdf(quotation.id);
      pdfBuffer = pdfData.buffer;
      pdfFilename = pdfData.filename;
    } catch (pdfErr: any) {
      throw new BadRequestException(`Failed to generate quotation PDF: ${pdfErr.message || pdfErr}`);
    }

    const attachments = [{
      filename: pdfFilename,
      content: pdfBuffer,
    }];

    const result = await this.templateEngine.sendTemplatedEmail({
      templateCode: 'QUOTATION_PROPOSAL',
      to: emailTo,
      context,
      attachments,
      module: 'QUOTATIONS',
    });

    // Update status to SENT (preserve ACCEPTED if already accepted)
    if (quotation.status === 'DRAFT') {
      await this.prisma.quotation.update({
        where: { id },
        data: { status: 'SENT' },
      });
    }

    const isSkipped = (result as any)?.status === 'SKIPPED_DISABLED';

    return {
      success: true,
      message: isSkipped
        ? `Quotation marked as SENT. Email dispatch skipped (Notification rule is disabled).`
        : `Quotation proposal email sent successfully to ${emailTo}`,
      result,
    };
  }

  async getOrCreateQuotationPdf(
    quotationId: string,
    forceRegenerate: boolean = false,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const quotation = await this.prisma.quotation.findUnique({
      where: { id: quotationId },
      include: { client: true, lead: true, items: { orderBy: { sort_order: 'asc' } } },
    });

    if (!quotation) {
      throw new NotFoundException('Quotation not found.');
    }

    if (quotation.status === 'REVISED' || quotation.status === 'VOID') {
      throw new BadRequestException(
        `Quotation ${quotation.quote_number} is marked ${quotation.status} and cannot be sent.`,
      );
    }

    const filename = this.sanitizePdfFilename(quotation.quote_number);
    const canonicalPath = this.getCanonicalQuotationPdfPath(quotation.id);
    const versionMarkerPath = `${canonicalPath}.v4`;
    const canonicalUrl = `/quotations/${quotation.id}/pdf`;
    const org = await this.getOrganizationProfile();

    // 1. Serve cached canonical PDF if present, version-matched, non-empty, and newer than last quotation or organization setting update
    if (!forceRegenerate && fs.existsSync(canonicalPath) && fs.existsSync(versionMarkerPath)) {
      try {
        const stat = fs.statSync(canonicalPath);
        const quotationUpdatedMs = quotation.updated_at ? new Date(quotation.updated_at).getTime() : 0;
        const latestRelevantUpdateMs = Math.max(quotationUpdatedMs, org.updatedAtMs || 0);
        if (stat.isFile() && stat.size > 0 && stat.mtimeMs >= latestRelevantUpdateMs) {
          const buffer = fs.readFileSync(canonicalPath);
          return { buffer, filename };
        }
      } catch {
        // Fall through to regeneration
      }
    }

    // 2. Generate a fresh PDF using PDFKit
    const buffer = await this.generateQuotationPdfBuffer(quotation, org);

    // Persist canonically in persistent_uploads/quotations/<id>.pdf (best-effort)
    try {
      const dir = path.dirname(canonicalPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      await fs.promises.writeFile(canonicalPath, buffer);
      await fs.promises.writeFile(versionMarkerPath, 'v4');
    } catch (writeErr: any) {
      console.warn('[QuotationPDF] Non-fatal disk cache write warning:', writeErr?.message);
    }

    // 3. Upsert Document record in Vault with portable endpoint URL `/quotations/:id/pdf`
    try {
      const legacyFilename = `Quotation-${quotation.quote_number}.pdf`;
      const existingDoc = await this.prisma.document.findFirst({
        where: {
          category: 'QUOTATION',
          OR: [
            { file_url: canonicalUrl },
            { name: filename },
            { name: legacyFilename },
          ],
        },
      });

      if (existingDoc) {
        await this.prisma.document.update({
          where: { id: existingDoc.id },
          data: {
            name: filename,
            file_url: canonicalUrl,
            file_type: 'PDF',
            file_size: buffer.length,
            client_id: quotation.client_id || existingDoc.client_id,
            lead_id: quotation.lead_id || existingDoc.lead_id,
          },
        });
      } else {
        await this.prisma.document.create({
          data: {
            name: filename,
            file_url: canonicalUrl,
            file_type: 'PDF',
            file_size: buffer.length,
            category: 'QUOTATION',
            client_id: quotation.client_id || null,
            lead_id: quotation.lead_id || null,
          },
        });
      }
    } catch (docErr: any) {
      console.warn('[QuotationPDF] Non-fatal Vault sync warning:', docErr?.message);
    }

    return { buffer, filename };
  }

  async generateQuotationPdfBuffer(
    quotation: any,
    orgProfile?: {
      companyName: string;
      address: string;
      gstNumber: string;
      website: string;
      phone: string;
      email: string;
      bankAccountHolder?: string;
      bankName?: string;
      bankBranch?: string;
      bankAccountNumber?: string;
      bankIfscCode?: string;
      updatedAtMs?: number;
    },
  ): Promise<Buffer> {
    const fs = require('fs');
    const path = require('path');
    const org = orgProfile || (await this.getOrganizationProfile());
    
    // Logo loading
    let logoBuffer: Buffer | null = null;
    try {
      const possiblePaths = [
        path.join(__dirname, '..', 'assets', 'gss-logo.png'),
        path.join(__dirname, 'assets', 'gss-logo.png'),
        path.join(process.cwd(), 'assets', 'gss-logo.png'),
        path.join(process.cwd(), 'dist', 'assets', 'gss-logo.png'),
        path.join(process.cwd(), 'apps/backend/src/assets/gss-logo.png'),
        path.join(process.cwd(), 'src/assets/gss-logo.png'),
      ];
      for (const logoPath of possiblePaths) {
        if (fs.existsSync(logoPath)) {
          logoBuffer = fs.readFileSync(logoPath);
          break;
        }
      }
    } catch (err) {
      console.error('Failed to load logo:', err);
    }

    // Stamp and signature loading
    let stampSigBuffer: Buffer | null = null;
    try {
      const possiblePaths = [
        path.join(__dirname, '..', 'assets', 'gss-stamp-signature.png'),
        path.join(__dirname, 'assets', 'gss-stamp-signature.png'),
        path.join(process.cwd(), 'assets', 'gss-stamp-signature.png'),
        path.join(process.cwd(), 'dist', 'assets', 'gss-stamp-signature.png'),
        path.join(process.cwd(), 'apps/backend/src/assets/gss-stamp-signature.png'),
        path.join(process.cwd(), 'src/assets/gss-stamp-signature.png'),
      ];
      for (const sigPath of possiblePaths) {
        if (fs.existsSync(sigPath)) {
          stampSigBuffer = fs.readFileSync(sigPath);
          break;
        }
      }
    } catch (err) {
      console.error('Failed to load stamp and signature:', err);
    }

    const _PDFDocument = require('pdfkit');
    const PDFDocument = _PDFDocument.default || _PDFDocument;

    return new Promise((resolve, reject) => {
      // Set bufferPages: true to allow footer drawing with correct page count at the end
      const docOptions: any = {
        margins: { top: 40, bottom: 20, left: 40, right: 40 },
        size: 'A4',
        bufferPages: true,
      };
      const doc = new PDFDocument(docOptions);
      const buffers: Buffer[] = [];

      doc.on('data', buffers.push.bind(buffers));
      doc.on('end', () => resolve(Buffer.concat(buffers)));
      doc.on('error', (err: Error) => {
        console.error('[PDFKit] Document error in generateQuotationPdfBuffer:', err);
        reject(err);
      });

      // Colors
      const primaryColor = '#0f172a'; // Slate-900
      const goldColor = '#b8860b'; // Gold
      const lightGrey = '#f8fafc'; // Slate-50
      const borderGrey = '#e2e8f0'; // Slate-200

      // Enterprise Header (Top information)
      doc.fillColor('#000000').fontSize(7.5).font('Helvetica-Bold');
      let rightHeaderY = 26;
      if (org.gstNumber) {
        doc.text(`GSTIN: ${org.gstNumber}`, 40, rightHeaderY, { align: 'right', width: 510 });
        rightHeaderY += 10;
      }
      doc.text('ISO:9001:2015', 40, rightHeaderY, { align: 'right', width: 510 });

      // Logo
      if (logoBuffer) {
        doc.image(logoBuffer, 35, 28, { width: 50, height: 50 });
      }

      // Company details (dynamically sourced from Settings -> Organization)
      const companyName = org.companyName || 'Global Safety Solution';
      const headerTextWidth = 315;
      doc.fontSize(16).font('Helvetica-Bold').fillColor(primaryColor);
      const companyNameHeight = doc.heightOfString(companyName, { width: headerTextWidth });
      doc.text(companyName, 95, 32, { width: headerTextWidth });

      let headerCursorY = 32 + companyNameHeight + 3;
      doc.fontSize(7.5).font('Helvetica').fillColor('#334155');
      if (org.address) {
        const cleanAddress = org.address.trim();
        const addrHeight = doc.heightOfString(cleanAddress, { width: headerTextWidth, lineGap: 1.5 });
        doc.text(cleanAddress, 95, headerCursorY, { width: headerTextWidth, lineGap: 1.5 });
        headerCursorY += addrHeight + 3;
      }

      const contactParts = [
        org.phone ? `Phone: ${org.phone}` : '',
        org.email ? `Email: ${org.email}` : '',
        org.website ? `Website: ${org.website}` : '',
      ].filter(Boolean);
      if (contactParts.length > 0) {
        const contactLine = contactParts.join('   |   ');
        const contactHeight = doc.heightOfString(contactLine, { width: headerTextWidth });
        doc.fontSize(7).font('Helvetica').fillColor('#475569');
        doc.text(contactLine, 95, headerCursorY, { width: headerTextWidth });
        headerCursorY += contactHeight + 3;
      }

      // Gold accent divider line
      const dividerY = Math.max(85, headerCursorY + 4);
      doc.moveTo(35, dividerY).lineTo(560, dividerY).lineWidth(1.5).stroke(goldColor);

      // Quotation Title Banner
      const bannerY = dividerY + 10;
      doc.rect(35, bannerY, 525, 25).fill(primaryColor);
      doc.fillColor('#ffffff').fontSize(11).font('Helvetica-Bold').text('QUOTATION PROPOSAL', 35, bannerY + 8, { align: 'center', width: 525 });

      // Metadata Layout (Side-by-side Columns)
      const clientName = quotation.client?.name || quotation.lead?.company_name || 'N/A';
      const contactPerson =
        quotation.authorized_rep_name ||
        quotation.client?.contact_person ||
        quotation.lead?.contact_person ||
        'N/A';
      const email = quotation.client?.email || quotation.lead?.email || 'N/A';
      const phone = quotation.client?.phone || quotation.lead?.phone || 'N/A';
      const address = quotation.billing_address || quotation.client?.billing_address || 'N/A';

      const metadataY = bannerY + 40;
      
      // Left Column: Quotation Details
      doc.fontSize(9.5).font('Helvetica-Bold').fillColor(primaryColor).text('Quotation Details:', 40, metadataY);
      doc.fontSize(8.5).font('Helvetica-Bold').fillColor('#334155').text('Quote No:', 40, metadataY + 15);
      doc.font('Helvetica').text(quotation.quote_number, 100, metadataY + 15);
      doc.font('Helvetica-Bold').text('Date:', 40, metadataY + 28);
      doc.font('Helvetica').text(new Date(quotation.date).toLocaleDateString('en-IN'), 100, metadataY + 28);
      let leftEndY = metadataY + 41;
      if (quotation.valid_until) {
        doc.font('Helvetica-Bold').text('Valid Upto:', 40, metadataY + 41);
        doc.font('Helvetica').text(new Date(quotation.valid_until).toLocaleDateString('en-IN'), 100, metadataY + 41);
        leftEndY += 13;
      }

      // Right Column: Client / Lead Details (Company Name -> Address -> Remaining Details)
      const rightColWidth = 250;
      doc.fontSize(9.5).font('Helvetica-Bold').fillColor(primaryColor).text('Bill To (Client / Lead):', 300, metadataY);
      let rightCursorY = metadataY + 15;

      doc.fontSize(9).font('Helvetica-Bold').fillColor(goldColor);
      const clientNameHeight = doc.heightOfString(clientName, { width: rightColWidth });
      doc.text(clientName, 300, rightCursorY, { width: rightColWidth });
      rightCursorY += clientNameHeight + 2;

      doc.fontSize(8.5).font('Helvetica').fillColor('#334155');
      const addressLine = `Address: ${address}`;
      const addressHeight = doc.heightOfString(addressLine, { width: rightColWidth });
      doc.text(addressLine, 300, rightCursorY, { width: rightColWidth });
      rightCursorY += addressHeight + 2;

      const attnLine = `Attn: ${contactPerson}`;
      const attnHeight = doc.heightOfString(attnLine, { width: rightColWidth });
      doc.text(attnLine, 300, rightCursorY, { width: rightColWidth });
      rightCursorY += attnHeight + 2;

      const emailLine = `Email: ${email}`;
      const emailHeight = doc.heightOfString(emailLine, { width: rightColWidth });
      doc.text(emailLine, 300, rightCursorY, { width: rightColWidth });
      rightCursorY += emailHeight + 2;

      const phoneLine = `Phone: ${phone}`;
      const phoneHeight = doc.heightOfString(phoneLine, { width: rightColWidth });
      doc.text(phoneLine, 300, rightCursorY, { width: rightColWidth });
      const rightEndY = rightCursorY + phoneHeight;

      const tableStartY = Math.max(leftEndY, rightEndY) + 25;

      // Table Draw Header Helper
      const drawTableHeader = (y: number) => {
        doc.rect(40, y, 515, 22).fill(primaryColor);
        doc.fillColor('#ffffff').fontSize(8.5).font('Helvetica-Bold');
        doc.text('S.No', 40, y + 7, { width: 35, align: 'center' });
        doc.text('Description', 80, y + 7, { width: 230 });
        doc.text('Qty', 315, y + 7, { width: 35, align: 'center' });
        doc.text('UOM', 350, y + 7, { width: 40, align: 'center' });
        doc.text('Unit Price (INR)', 390, y + 7, { width: 80, align: 'right' });
        doc.text('Total (INR)', 470, y + 7, { width: 75, align: 'right' });
      };

      // Table items loop
      let currentY = tableStartY;
      const maxY = 740; // Safe height boundary before adding a new page

      drawTableHeader(currentY);
      currentY += 22;

      const items = quotation.items || [];
      items.forEach((item: any, idx: number) => {
        doc.font('Helvetica').fontSize(8.5);
        const descHeight = doc.heightOfString(item.description || '', { width: 230 });
        const rowHeight = Math.max(22, descHeight + 10);

        // Page break if row goes beyond boundary
        if (currentY + rowHeight > maxY) {
          doc.addPage();
          currentY = 50;
          drawTableHeader(currentY);
          currentY += 22;
        }

        // Zebra striping
        if (idx % 2 === 1) {
          doc.rect(40, currentY, 515, rowHeight).fill(lightGrey);
        }

        doc.fillColor('#000000');
        doc.text(String(idx + 1), 40, currentY + 7, { width: 35, align: 'center' });
        doc.text(item.description || '', 80, currentY + 7, { width: 230 });
        doc.text(String(item.quantity || 1), 315, currentY + 7, { width: 35, align: 'center' });
        doc.text(item.uom || 'Nos', 350, currentY + 7, { width: 40, align: 'center' });
        doc.text(Number(item.unit_price || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 }), 390, currentY + 7, { width: 80, align: 'right' });
        doc.text(Number(item.total || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 }), 470, currentY + 7, { width: 75, align: 'right' });

        // Draw light grey row border
        doc.moveTo(40, currentY + rowHeight).lineTo(555, currentY + rowHeight).lineWidth(0.5).stroke(borderGrey);
        currentY += rowHeight;
      });

      // Summary block calculations
      const subtotal = Number(quotation.subtotal || 0);
      const discount = Number(quotation.discount || 0);
      const cgst = Number(quotation.cgst || 0);
      const sgst = Number(quotation.sgst || 0);
      const igst = Number(quotation.igst || 0);
      const totalAmount = Number(quotation.total_amount || 0);

      let summaryLines = 2; // Subtotal and Grand Total
      if (discount > 0) summaryLines++;
      if (cgst > 0) summaryLines++;
      if (sgst > 0) summaryLines++;
      if (igst > 0) summaryLines++;

      const summaryBlockHeight = (summaryLines * 16) + 10;

      if (currentY + summaryBlockHeight > maxY) {
        doc.addPage();
        currentY = 50;
      }

      let currentSummaryY = currentY + 10;
      doc.fontSize(8.5);

      // Subtotal line
      doc.font('Helvetica-Bold').fillColor(primaryColor).text('Subtotal:', 370, currentSummaryY, { width: 100, align: 'right' });
      doc.font('Helvetica').text(`INR ${subtotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, 480, currentSummaryY, { width: 75, align: 'right' });
      currentSummaryY += 16;

      // Discount line
      if (discount > 0) {
        doc.font('Helvetica-Bold').text('Discount:', 370, currentSummaryY, { width: 100, align: 'right' });
        doc.font('Helvetica').text(`- INR ${discount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, 480, currentSummaryY, { width: 75, align: 'right' });
        currentSummaryY += 16;
      }

      // CGST line
      if (cgst > 0) {
        doc.font('Helvetica-Bold').text('CGST:', 370, currentSummaryY, { width: 100, align: 'right' });
        doc.font('Helvetica').text(`INR ${cgst.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, 480, currentSummaryY, { width: 75, align: 'right' });
        currentSummaryY += 16;
      }

      // SGST line
      if (sgst > 0) {
        doc.font('Helvetica-Bold').text('SGST:', 370, currentSummaryY, { width: 100, align: 'right' });
        doc.font('Helvetica').text(`INR ${sgst.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, 480, currentSummaryY, { width: 75, align: 'right' });
        currentSummaryY += 16;
      }

      // IGST line
      if (igst > 0) {
        doc.font('Helvetica-Bold').text('IGST:', 370, currentSummaryY, { width: 100, align: 'right' });
        doc.font('Helvetica').text(`INR ${igst.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, 480, currentSummaryY, { width: 75, align: 'right' });
        currentSummaryY += 16;
      }

      // Grand Total line
      doc.font('Helvetica-Bold').fillColor(goldColor).fontSize(10).text('Grand Total:', 370, currentSummaryY, { width: 100, align: 'right' });
      doc.font('Helvetica-Bold').fillColor(primaryColor).fontSize(10).text(`INR ${totalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`, 480, currentSummaryY, { width: 75, align: 'right' });
      currentSummaryY += 22;

      currentY = currentSummaryY;

      // Special Notes / Terms & Conditions and Signature block
      const parsedTerms = parseQuotationTermsFromNotes(quotation.notes);
      const termRows = parsedTerms ? buildQuotationTermRows(parsedTerms, org.gstNumber) : [];
      const extraNotesText = parsedTerms?.additional_notes
        ? htmlToPlainLines(parsedTerms.additional_notes).join('\n')
        : '';

      let legacyNotesText = '';
      if (!parsedTerms && quotation.notes) {
        const noteLines = htmlToPlainLines(quotation.notes);
        let noteIdx = 1;
        legacyNotesText = noteLines
          .map((line: string) => {
            const stripped = line.replace(/^(?:•|\d+[\.\)]|\s)+/, '').trim();
            return stripped ? `${noteIdx++}. ${stripped}` : '';
          })
          .filter(Boolean)
          .join('\n');
      }

      const labelColWidth = 108;
      const valueColWidth = 176;
      let measuredTermsHeight = 0;

      if (parsedTerms) {
        measuredTermsHeight += 18; // Heading + spacing
        for (const row of termRows) {
          doc.font('Helvetica-Bold').fontSize(7.5);
          const lh = doc.heightOfString(row.label, { width: labelColWidth });
          doc.font('Helvetica').fontSize(7.5);
          const vh = doc.heightOfString(row.value, { width: valueColWidth });
          measuredTermsHeight += Math.max(lh, vh) + 4;
        }
        if (extraNotesText) {
          doc.font('Helvetica').fontSize(7.5);
          measuredTermsHeight += doc.heightOfString(extraNotesText, { width: 295 }) + 10;
        }
        measuredTermsHeight += 24; // Thank you line space
      } else if (quotation.notes) {
        doc.font('Helvetica').fontSize(7.5);
        measuredTermsHeight = doc.heightOfString(legacyNotesText || quotation.notes, { width: 280 }) + 40;
      }

      // Prepare Bank Account Details rows (sourced dynamically from Organization Settings)
      const bankRows: Array<{ label: string; value: string }> = [];
      if (org.bankAccountHolder) {
        bankRows.push({ label: 'A/c Holder', value: org.bankAccountHolder });
      }
      if (org.bankName) {
        const bankDisplay = org.bankBranch ? `${org.bankName}, ${org.bankBranch}` : org.bankName;
        bankRows.push({ label: 'Bank Name', value: bankDisplay });
      } else if (org.bankBranch) {
        bankRows.push({ label: 'Branch', value: org.bankBranch });
      }
      if (org.bankAccountNumber) {
        bankRows.push({ label: 'A/c No.', value: org.bankAccountNumber });
      }
      if (org.bankIfscCode) {
        bankRows.push({ label: 'IFSC Code', value: org.bankIfscCode });
      }

      const bankColWidth = 195;
      let measuredBankHeight = 0;
      if (bankRows.length > 0) {
        measuredBankHeight += 20; // Heading + divider + top padding
        doc.font('Helvetica').fontSize(7.5);
        for (const br of bankRows) {
          const lineText = `${br.label}: ${br.value}`;
          measuredBankHeight += doc.heightOfString(lineText, { width: bankColWidth }) + 2.5;
        }
      }

      const sigHeight = 80;
      const rightColSpaceNeeded = sigHeight + (measuredBankHeight > 0 ? measuredBankHeight + 6 : 0);
      const blockSpaceNeeded = Math.max(measuredTermsHeight, rightColSpaceNeeded);

      if (currentY + 15 + blockSpaceNeeded > maxY) {
        doc.addPage();
        currentY = 50;
      }

      const sigY = currentY + 15;
      let termsEndY = sigY;

      // Draw left side: Terms & Conditions and Thank You
      if (parsedTerms) {
        doc.font('Helvetica-Bold').fontSize(9.5).fillColor(primaryColor).text('Terms & Conditions', 40, sigY);
        doc.moveTo(40, sigY + 12).lineTo(135, sigY + 12).lineWidth(0.75).stroke(primaryColor);

        let rowY = sigY + 18;
        for (const row of termRows) {
          doc.rect(42, rowY + 2.5, 3, 3).fill(primaryColor);
          doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#1e293b');
          doc.text(row.label, 50, rowY, { width: labelColWidth });
          const lh = doc.heightOfString(row.label, { width: labelColWidth });

          doc.text(':', 160, rowY, { width: 8 });

          doc.font('Helvetica').fontSize(7.5).fillColor('#334155');
          doc.text(row.value, 169, rowY, { width: valueColWidth });
          const vh = doc.heightOfString(row.value, { width: valueColWidth });

          rowY += Math.max(lh, vh) + 4;
        }

        if (extraNotesText) {
          doc.font('Helvetica').fontSize(7.5).fillColor('#475569').text(extraNotesText, 40, rowY + 4, { width: 300 });
          rowY += doc.heightOfString(extraNotesText, { width: 300 }) + 8;
        }

        termsEndY = rowY;
      } else if (quotation.notes) {
        doc.font('Helvetica-Bold').fontSize(9).fillColor(primaryColor).text('Terms & Special Notes:', 40, sigY);
        const bodyText = legacyNotesText || quotation.notes;
        doc.font('Helvetica').fontSize(7.5).fillColor('#334155').text(bodyText, 40, sigY + 15, { width: 280 });
        termsEndY = sigY + 15 + doc.heightOfString(bodyText, { width: 280 });
      }

      const thankYouY = Math.max(termsEndY + 8, sigY + 82);
      doc.font('Helvetica-Oblique').fontSize(9.5).fillColor(goldColor).text('Thank you for your business!', 40, thankYouY, { lineBreak: false });

      // Draw right side: Company sign-off & Stamp
      const signOffCompany = companyName.toLowerCase().startsWith('m/s') ? companyName : `M/s ${companyName}`;

      doc.font('Helvetica-Bold').fontSize(8.5).fillColor(primaryColor).text(`For ${signOffCompany}:`, 360, sigY);

      if (stampSigBuffer) {
        doc.image(stampSigBuffer, 360, sigY + 15, { width: 140, height: 60 });
      }

      // Bank Account Details directly below authorized signature & stamp
      if (bankRows.length > 0) {
        let bankY = sigY + 82;
        doc.moveTo(360, bankY).lineTo(555, bankY).lineWidth(0.5).stroke(borderGrey);
        bankY += 6;
        doc.font('Helvetica-Bold').fontSize(8).fillColor(primaryColor).text('Bank Account Details:', 360, bankY, { width: bankColWidth });
        bankY += 11;
        for (const br of bankRows) {
          const lineText = `${br.label}: ${br.value}`;
          doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#1e293b').text(`${br.label}: `, 360, bankY, { continued: true, width: bankColWidth });
          doc.font('Helvetica').fillColor('#334155').text(br.value, { width: bankColWidth });
          const lineH = doc.heightOfString(lineText, { width: bankColWidth });
          bankY += lineH + 2.5;
        }
      }

      // Add page numbers and borders dynamically to all pages
      const range = doc.bufferedPageRange();
      const footerParts = [
        companyName,
        org.phone ? `Phone: ${org.phone}` : '',
        org.email ? `Email: ${org.email}` : '',
        org.website || '',
      ].filter(Boolean);
      const footerSuffix = footerParts.join('   |   ');

      for (let i = 0; i < range.count; i++) {
        doc.switchToPage(i);

        // Outer border
        doc.rect(20, 20, 555, 802).lineWidth(0.5).stroke(primaryColor);

        // Footer text (temporarily zero bottom margin + lineBreak: false so PDFKit never spawns a blank page)
        const prevBottomMargin = doc.page.margins.bottom;
        doc.page.margins.bottom = 0;
        doc.fillColor('#64748b').fontSize(7.5).font('Helvetica');
        doc.text(
          `Page ${i + 1} of ${range.count}${footerSuffix ? `   |   ${footerSuffix}` : ''}`,
          40,
          805,
          { align: 'center', width: 515, lineBreak: false }
        );
        doc.page.margins.bottom = prevBottomMargin;
      }

      // Finish PDF doc
      doc.end();
    });
  }
}
