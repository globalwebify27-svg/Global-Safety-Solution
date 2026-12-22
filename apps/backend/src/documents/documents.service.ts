import { Injectable, NotFoundException, BadRequestException, InternalServerErrorException, Inject, forwardRef } from '@nestjs/common';
import * as path from 'path';
import * as fs from 'fs';
import { PDFDocument } from 'pdf-lib';
import { PrismaService } from '../prisma/prisma.service';
import { LocalStorageService } from '../common/services/local-storage.service';
import { TemplateEngineService } from '../email-management/template-engine.service';
import { CertificatesService } from '../certificates/certificates.service';
import { EditCertificateDto } from './dto/edit-certificate.dto';
import { computeExpiryDate, computeCertificateStatus, toIstDateString } from '../common/utils/date-utils';
import { parseCertificateMetadata } from './certificate-extractor.util';

@Injectable()
export class DocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly localStorageService: LocalStorageService,
    private readonly templateEngine: TemplateEngineService,
    @Inject(forwardRef(() => CertificatesService))
    private readonly certificatesService: CertificatesService,
  ) { }

  // Automatically sync any existing DB certificates that are missing from Digital Vault
  async syncExistingCertificatesToVault() {
    try {
      const certificates = await this.prisma.certificate.findMany({
        include: {
          inspection: {
            include: {
              client: true,
              work_order: true,
            },
          },
        },
      });

      for (const cert of certificates) {
        if (!cert.inspection) continue;
        if (cert.inspection.status && cert.inspection.status !== 'COMPLETED') continue;
        const clientId = cert.inspection.client_id;
        const projectId = cert.inspection.project_id || cert.inspection.work_order?.project_id || null;
        const fileUrl = cert.pdf_url || `/certificates/${cert.id}/pdf`;
        const certName = `${cert.inspection.client?.name || 'Safety'} - Certificate ${cert.certificate_no}`;

        // Validate Foreign Keys exist in target tables to avoid Foreign Key Constraint errors
        let validClientId: string | null = null;
        if (clientId) {
          const c = await this.prisma.client.findUnique({ where: { id: clientId } });
          if (c) validClientId = clientId;
        }

        let validProjectId: string | null = null;
        if (projectId) {
          const p = await this.prisma.project.findUnique({ where: { id: projectId } });
          if (p) validProjectId = projectId;
        }

        let validEngineerId: string | null = null;
        if (cert.inspection.engineer_id) {
          const u = await this.prisma.user.findUnique({ where: { id: cert.inspection.engineer_id } });
          if (u) validEngineerId = cert.inspection.engineer_id;
        }

        const existingDoc = await this.prisma.document.findFirst({
          where: {
            OR: [
              { file_url: fileUrl },
              { notes: { contains: cert.certificate_no } },
            ],
          },
        });

        if (existingDoc) {
          await this.prisma.document.update({
            where: { id: existingDoc.id },
            data: {
              name: certName,
              file_url: fileUrl,
              file_type: 'PDF',
              category: 'CERTIFICATE',
              client_id: validClientId || existingDoc.client_id,
              project_id: validProjectId || existingDoc.project_id,
              expiry_date: cert.expiry_date,
              test_date: cert.issue_date,
              notes: `Certificate No. ${cert.certificate_no} | Status: ${cert.status || 'ACTIVE'}`,
            },
          });
        } else {
          await this.prisma.document.create({
            data: {
              name: certName,
              file_url: fileUrl,
              file_type: 'PDF',
              file_size: 102400,
              category: 'CERTIFICATE',
              client_id: validClientId,
              project_id: validProjectId,
              expiry_date: cert.expiry_date,
              test_date: cert.issue_date,
              notes: `Certificate No. ${cert.certificate_no} | Status: ${cert.status || 'ACTIVE'}`,
              uploaded_by: validEngineerId,
            },
          });
        }

        // Also sync to Compliance table
        if (validClientId) {
          const existingComp = await this.prisma.compliance.findFirst({
            where: {
              client_id: validClientId,
              reference_number: cert.certificate_no,
            },
          });

          if (existingComp) {
            await this.prisma.compliance.update({
              where: { id: existingComp.id },
              data: {
                issue_date: cert.issue_date,
                expiry_date: cert.expiry_date,
                status: cert.status || 'ACTIVE',
              },
            });
          } else {
            await this.prisma.compliance.create({
              data: {
                client_id: validClientId,
                compliance_type: 'Safety Certificate',
                reference_number: cert.certificate_no,
                issue_date: cert.issue_date,
                expiry_date: cert.expiry_date,
                status: cert.status || 'ACTIVE',
              },
            });
          }
        }
      }
    } catch (e) {
      console.error('Error syncing existing certificates to vault:', e);
    }
  }

  private parsePhotos(photoUrl?: string | null): string[] {
    if (!photoUrl) return [];
    let clean = photoUrl.trim();
    if (clean.startsWith('data:')) return [clean];
    if (clean.startsWith('[') && clean.endsWith(']')) {
      try {
        const parsed = JSON.parse(clean);
        if (Array.isArray(parsed)) {
          return parsed.map((url) => (typeof url === 'string' ? url.trim() : url));
        }
      } catch (e) {}
    }
    return clean
      .split(',')
      .map((url) => url.trim())
      .filter(Boolean);
  }

  async getImageVaultTree(userPayload?: any) {
    try {
      let userClientId: string | undefined;
      const userId = userPayload?.userId || userPayload?.id || userPayload?.sub;
      if (userId) {
        const user = await this.prisma.user.findUnique({
          where: { id: userId },
          include: {
            roles: { include: { role: true } },
          },
        });
        const isClient =
          user?.roles?.some(
            (ur: any) => ur.role.name === 'CLIENT' || ur.role.name === 'CLIENTS',
          ) || (user?.designation || '').toUpperCase().includes('CLIENT');

        if (isClient && user?.email) {
          const clientRecord = await this.prisma.client.findFirst({
            where: { email: user.email },
          });
          userClientId = clientRecord?.id;
        }
      }

      const clients = await this.prisma.client.findMany({
        where: {
          ...(userClientId ? { id: userClientId } : {}),
        },
        include: {
          inspections: {
            include: {
              items: true,
              work_order: true,
              project: true,
            },
            orderBy: { scheduled_date: 'desc' },
          },
        },
        orderBy: { name: 'asc' },
      });

      let grandTotalInspections = 0;
      let grandTotalEquipments = 0;
      let grandTotalPhotos = 0;

      const clientNodes = clients
        .map((client) => {
          const inspectionNodes = client.inspections
            .map((inspection) => {
              const equipmentNodes = inspection.items
                .map((item) => {
                  const rawPhotos = this.parsePhotos(item.photo_url);
                  if (rawPhotos.length === 0) return null;

                  const photos = rawPhotos.map((url, idx) => ({
                    id: `${item.id}_p${idx}`,
                    url,
                    name: `Inspection Photo ${idx + 1}`,
                    uploaded_at: item.cert_test_date || inspection.completed_date || inspection.scheduled_date,
                  }));

                  return {
                    item_id: item.id,
                    description: item.description || 'Equipment Inspection Item',
                    status: item.status || 'PENDING',
                    notes: item.notes || '',
                    cert_ref_no: item.cert_ref_no || null,
                    cert_test_date: item.cert_test_date || null,
                    cert_expiry_date: item.cert_expiry_date || null,
                    photos,
                    total_photos: photos.length,
                  };
                })
                .filter(Boolean);

              if (equipmentNodes.length === 0) return null;

              const totalPhotosInInspection = equipmentNodes.reduce(
                (sum, eq) => sum + (eq?.total_photos || 0),
                0,
              );

              return {
                inspection_id: inspection.id,
                scheduled_date: inspection.scheduled_date,
                completed_date: inspection.completed_date,
                status: inspection.status,
                title: inspection.work_order?.description || inspection.project?.name || `Inspection (${new Date(inspection.scheduled_date).toLocaleDateString()})`,
                work_order_no: inspection.work_order?.work_order_no || null,
                equipments: equipmentNodes,
                total_equipments: equipmentNodes.length,
                total_photos: totalPhotosInInspection,
              };
            })
            .filter(Boolean);

          if (inspectionNodes.length === 0) return null;

          const totalPhotosInClient = inspectionNodes.reduce(
            (sum, insp) => sum + (insp?.total_photos || 0),
            0,
          );
          const totalEquipmentsInClient = inspectionNodes.reduce(
            (sum, insp) => sum + (insp?.total_equipments || 0),
            0,
          );

          grandTotalInspections += inspectionNodes.length;
          grandTotalEquipments += totalEquipmentsInClient;
          grandTotalPhotos += totalPhotosInClient;

          return {
            client_id: client.id,
            client_name: client.name,
            industry: (client as any).industry || 'Safety Operations',
            city: (client as any).city || 'Headquarters',
            inspections: inspectionNodes,
            total_inspections: inspectionNodes.length,
            total_equipments: totalEquipmentsInClient,
            total_photos: totalPhotosInClient,
          };
        })
        .filter(Boolean);

      return {
        hierarchy: clientNodes,
        stats: {
          total_clients: clientNodes.length,
          total_inspections: grandTotalInspections,
          total_equipments: grandTotalEquipments,
          total_photos: grandTotalPhotos,
        },
      };
    } catch (error) {
      console.error('Error in getImageVaultTree:', error);
      return {
        hierarchy: [],
        stats: { total_clients: 0, total_inspections: 0, total_equipments: 0, total_photos: 0 },
      };
    }
  }

  async getVaultHierarchy(userPayload?: any) {
    try {
      // 1. Ensure pre-existing certificates are synced to Digital Vault
      await this.syncExistingCertificatesToVault();

      // 2. Identify if request is from a Client user
      let userClientId: string | undefined;

      const userId = userPayload?.userId || userPayload?.id || userPayload?.sub;
      if (userId) {
        const user = await this.prisma.user.findUnique({
          where: { id: userId },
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
          userClientId = clientRecord?.id;
        }
      }

      // 3. Query all certificate documents with their relations to ensure NO document is ever missed
      const allCertDocs = await this.prisma.document.findMany({
        where: {
          category: 'CERTIFICATE',
          ...(userClientId ? { client_id: userClientId } : {}),
        },
        include: {
          client: true,
          project: true,
          receipt_uploader: { select: { id: true, name: true } },
        },
        orderBy: { created_at: 'desc' },
      });

      // 4. Query all certificates, templates, and compliances in parallel for fast template-name resolution
      const [allCertificates, allTemplates, allCompliances] = await Promise.all([
        this.prisma.certificate.findMany({
          include: {
            inspection_item: { select: { cert_template_id: true } },
            inspection: {
              select: {
                client_id: true,
                project_id: true,
                work_order: { select: { project_id: true } },
              },
            },
          },
        }),
        this.prisma.certificateTemplate?.findMany
          ? this.prisma.certificateTemplate.findMany({
              select: { id: true, name: true },
            })
          : Promise.resolve([]),
        this.prisma.compliance?.findMany
          ? this.prisma.compliance.findMany({
              select: { id: true, client_id: true, reference_number: true, compliance_type: true },
            })
          : Promise.resolve([]),
      ]);

      const templateNameById = new Map<string, string>();
      for (const tpl of allTemplates || []) {
        if (tpl.id && tpl.name) templateNameById.set(tpl.id, tpl.name);
      }

      const certById = new Map<string, any>();
      const certByNo = new Map<string, any>();
      const certByFileUrl = new Map<string, any>();
      for (const c of allCertificates || []) {
        if (c.id) certById.set(c.id, c);
        if (c.certificate_no) certByNo.set(c.certificate_no.trim().toLowerCase(), c);
        if (c.pdf_url) certByFileUrl.set(c.pdf_url, c);
        certByFileUrl.set(`/certificates/${c.id}/pdf`, c);
      }

      const complianceById = new Map<string, any>();
      const complianceByClientRef = new Map<string, any>();
      for (const comp of allCompliances || []) {
        if (comp.id) complianceById.set(comp.id, comp);
        if (comp.client_id && comp.reference_number) {
          complianceByClientRef.set(
            `${comp.client_id}::${comp.reference_number.trim().toLowerCase()}`,
            comp,
          );
        }
      }

      // 5. Query all clients to preserve client metadata
      const allClients = await this.prisma.client.findMany({
        where: userClientId ? { id: userClientId } : {},
        include: {
          projects: {
            orderBy: { created_at: 'desc' },
          },
        },
        orderBy: { name: 'asc' },
      });

      const now = new Date();
      const thirtyDaysFromNow = new Date();
      thirtyDaysFromNow.setDate(thirtyDaysFromNow.getDate() + 30);

      let totalCertificates = 0;
      let activeCount = 0;
      let dueSoonCount = 0;
      let expiredCount = 0;

      // Group certificates by client_id -> project_id
      const clientMap = new Map<string, any>();

      // Pre-initialize known clients
      for (const client of allClients) {
        const projectMap = new Map<string, any>();
        for (const project of client.projects) {
          projectMap.set(project.id, {
            project_id: project.id,
            project_name: project.name,
            description: project.description,
            status: project.status,
            certificates: [],
          });
        }
        // General project bucket for direct client documents
        projectMap.set('general', {
          project_id: 'general',
          project_name: 'General / Direct Client Certificates',
          description: 'Certificates linked directly to the client',
          status: 'ACTIVE',
          certificates: [],
        });

        clientMap.set(client.id, {
          client_id: client.id,
          client_name: client.name,
          industry: client.industry,
          city: client.city,
          projectMap,
          total_certificates: 0,
        });
      }

      // Pre-initialize General Unassigned Client for documents without client_id
      const generalClientKey = 'general_unassigned';
      const generalProjectMap = new Map<string, any>();
      generalProjectMap.set('general', {
        project_id: 'general',
        project_name: 'General / Direct Certificates',
        description: 'Certificates stored directly in vault',
        status: 'ACTIVE',
        certificates: [],
      });
      clientMap.set(generalClientKey, {
        client_id: generalClientKey,
        client_name: 'General & Direct Safety Certificates',
        industry: 'General Vault',
        city: 'System',
        projectMap: generalProjectMap,
        total_certificates: 0,
      });

      // Process every single certificate document
      for (const doc of allCertDocs) {
        totalCertificates++;

        // Status calculation
        let computedStatus = 'ACTIVE';
        if (doc.expiry_date) {
          const exp = new Date(doc.expiry_date);
          if (exp.getTime() < now.getTime()) {
            computedStatus = 'EXPIRED';
            expiredCount++;
          } else if (exp.getTime() <= thirtyDaysFromNow.getTime()) {
            computedStatus = 'DUE_SOON';
            dueSoonCount++;
          } else {
            computedStatus = 'ACTIVE';
            activeCount++;
          }
        } else {
          activeCount++;
        }

        // Calculate Due Date (15 days before expiry, if expiry exists)
        let dueDateStr: string | null = null;
        if (doc.expiry_date) {
          const dueDateObj = new Date(doc.expiry_date);
          dueDateObj.setDate(dueDateObj.getDate() - 15);
          dueDateStr = dueDateObj.toISOString().split('T')[0];
        }

        // Extract cert number and matching Certificate record in-memory (no N+1 queries)
        let certRec: any =
          (doc.compliance_id ? certById.get(doc.compliance_id) : null) ||
          certById.get(doc.id) ||
          (doc.file_url ? certByFileUrl.get(doc.file_url) : null) ||
          null;

        let certNumber: string | null = certRec?.certificate_no || doc.certificate_number || null;

        if (!certNumber && doc.notes) {
          const match = doc.notes.match(/Certificate No\.\s*([A-Za-z0-9\/-]+)/i);
          if (match) certNumber = match[1];
        }

        if (!certNumber && doc.notes) {
          const match = doc.notes.match(/GSS\/[A-Za-z0-9\/-]+/i);
          if (match) certNumber = match[0];
        }

        if (!certNumber && doc.name) {
          const match = doc.name.match(/GSS\/[A-Za-z0-9\/-]+/i);
          if (match) certNumber = match[0];
        }

        if (!certRec && certNumber) {
          certRec = certByNo.get(certNumber.trim().toLowerCase()) || null;
        }

        // Resolve actual Certificate Template name selected during generation
        let templateId: string | null = null;
        if (certRec?.metadata) {
          try {
            const parsedMeta = JSON.parse(certRec.metadata);
            if (parsedMeta?.template_id) {
              templateId = String(parsedMeta.template_id);
            }
          } catch {
            // Ignore malformed metadata JSON
          }
        }
        if (!templateId && certRec?.inspection_item?.cert_template_id) {
          templateId = String(certRec.inspection_item.cert_template_id);
        }

        const templateNameFromCatalog = templateId ? templateNameById.get(templateId) || null : null;
        const matchedCompliance =
          (doc.compliance_id ? complianceById.get(doc.compliance_id) : null) ||
          (doc.client_id && certNumber
            ? complianceByClientRef.get(`${doc.client_id}::${certNumber.trim().toLowerCase()}`)
            : null);

        const isGenericLabel = (val?: string | null) => {
          const normalized = (val || '').trim().toLowerCase();
          return !normalized || normalized === 'safety certificate' || normalized === 'safety compliance';
        };

        const resolvedTemplateName =
          templateNameFromCatalog ||
          (!isGenericLabel(doc.certificate_type) ? doc.certificate_type : null) ||
          (!isGenericLabel(matchedCompliance?.compliance_type) ? matchedCompliance?.compliance_type : null) ||
          doc.certificate_type ||
          'Safety Certificate';

        let resolvedClientId = doc.client_id;
        if (!resolvedClientId && certRec?.inspection?.client_id) {
          resolvedClientId = certRec.inspection.client_id;
          this.prisma.document.update({
            where: { id: doc.id },
            data: { client_id: resolvedClientId }
          }).catch(() => {});
        }

        const targetClientId = (resolvedClientId && clientMap.has(resolvedClientId)) ? resolvedClientId : generalClientKey;
        const targetClientNode = clientMap.get(targetClientId) || clientMap.get(generalClientKey);
        const clientName = doc.client?.name || targetClientNode?.client_name || 'General Safety Client';
        targetClientNode.total_certificates++;

        let resolvedProjectId = doc.project_id || certRec?.inspection?.project_id || certRec?.inspection?.work_order?.project_id;
        const targetProjectKey = (resolvedProjectId && targetClientNode.projectMap.has(resolvedProjectId)) ? resolvedProjectId : 'general';

        if (!targetClientNode.projectMap.has(targetProjectKey)) {
          targetClientNode.projectMap.set(targetProjectKey, {
            project_id: targetProjectKey,
            project_name: doc.project?.name || 'General / Direct Client Certificates',
            description: 'Project certificates',
            status: 'ACTIVE',
            certificates: [],
          });
        }

        const certItem = {
          id: doc.id,
          certificate_id: doc.id,
          name: doc.name,
          certificate_number: certNumber || 'GSS-CERT-' + doc.id.substring(0, 6).toUpperCase(),
          certificate_type: resolvedTemplateName,
          template_id: templateId,
          template_name: resolvedTemplateName,
          validity_period: certRec?.validity_period || null,
          client_id: targetClientId,
          client_name: clientName,
          project_id: targetProjectKey,
          project_name: targetClientNode.projectMap.get(targetProjectKey).project_name,
          issue_date: doc.test_date ? doc.test_date.toISOString().split('T')[0] : doc.created_at.toISOString().split('T')[0],
          expiry_date: doc.expiry_date ? doc.expiry_date.toISOString().split('T')[0] : null,
          due_date: dueDateStr,
          status: computedStatus,
          file_url: doc.file_url,
          file_type: doc.file_type || 'PDF',
          file_size: doc.file_size || 0,
          created_at: doc.created_at,
          updated_at: doc.updated_at ? doc.updated_at.toISOString() : doc.created_at.toISOString(),
          delivery_receipt_url: doc.delivery_receipt_url || null,
          delivery_receipt_name: doc.delivery_receipt_name || null,
          delivery_receipt_type: doc.delivery_receipt_type || null,
          delivery_receipt_size: doc.delivery_receipt_size || 0,
          delivery_receipt_uploaded_at: doc.delivery_receipt_uploaded_at ? doc.delivery_receipt_uploaded_at.toISOString() : null,
          delivery_receipt_uploaded_by: doc.delivery_receipt_uploaded_by || null,
          receipt_uploader_name: (doc as any).receipt_uploader?.name || null,
        };

        targetClientNode.projectMap.get(targetProjectKey).certificates.push(certItem);
      }

      // Convert clientMap and projectMaps to clean response hierarchy
      const hierarchy = Array.from(clientMap.values())
        .map((clientNode) => {
          const projectsList = Array.from(clientNode.projectMap.values())
            .filter((p: any) => p.certificates.length > 0)
            .map((p: any) => ({
              ...p,
              is_general: p.project_id === 'general',
            }));
          return {
            client_id: clientNode.client_id,
            client_name: clientNode.client_name,
            industry: clientNode.industry,
            city: clientNode.city,
            total_projects: projectsList.length,
            projects: projectsList,
            total_certificates: clientNode.total_certificates,
          };
        })
        .filter((c) => c.total_certificates > 0 || c.projects.length > 0);

      const totalDocumentsCount = await this.prisma.document.count({
        where: userClientId ? { client_id: userClientId } : {},
      });

      return {
        hierarchy,
        stats: {
          total_certificates: totalCertificates,
          active: activeCount,
          due_soon: dueSoonCount,
          expired: expiredCount,
          available_documents: totalDocumentsCount,
        },
      };
    } catch (error) {
      console.error('Error in getVaultHierarchy:', error);
      return {
        hierarchy: [],
        stats: { total_certificates: 0, active: 0, due_soon: 0, expired: 0, available_documents: 0 }
      };
    }
  }

  async findAll(filters: any, userPayload?: any) {
    try {
      let clientId: string | undefined;

      const userId = userPayload?.userId || userPayload?.id || userPayload?.sub;
      if (userId) {
        const user = await this.prisma.user.findUnique({
          where: { id: userId },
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

      const docs = await this.prisma.document.findMany({
        where: {
          category: filters.category,
          client_id: clientId ? clientId : filters.client_id,
          project_id: filters.project_id,
          lead_id: filters.lead_id,
        },
        include: {
          client: { select: { id: true, name: true } },
          project: { select: { id: true, name: true } },
          lead: { select: { id: true, company_name: true } },
          uploader: { select: { id: true, name: true } },
        },
        orderBy: { created_at: 'desc' },
      });

      const quotationLookup = new Map<string, string>();
      const quotationDocsNeedingHeal = docs.filter(
        (d: any) =>
          String(d.category || '').toUpperCase() === 'QUOTATION' &&
          !String(d.file_url || '').startsWith('/quotations/'),
      );
      if (quotationDocsNeedingHeal.length > 0 && this.prisma.quotation?.findMany) {
        try {
          const allQuotes = await this.prisma.quotation.findMany({
            select: { id: true, quote_number: true },
          });
          for (const q of allQuotes || []) {
            quotationLookup.set(`Quotation-${q.quote_number}.pdf`.toLowerCase(), q.id);
            const sanitized = `Quotation-${String(q.quote_number).replace(/[\/\\:*?"<>|]+/g, '-')}.pdf`.toLowerCase();
            quotationLookup.set(sanitized, q.id);
          }
        } catch {
          // Non-fatal quotation lookup
        }
      }

      return docs.map((d: any) => {
        let resolvedDoc = d;
        if (
          String(d.category || '').toUpperCase() === 'QUOTATION' &&
          !String(d.file_url || '').startsWith('/quotations/')
        ) {
          const matchedQuoteId = quotationLookup.get(String(d.name || '').trim().toLowerCase());
          if (matchedQuoteId) {
            resolvedDoc = { ...d, file_url: `/quotations/${matchedQuoteId}/pdf` };
          }
        }
        if (!resolvedDoc.expiry_date) return resolvedDoc;
        const computed = computeCertificateStatus(
          resolvedDoc.expiry_date,
          resolvedDoc.notification_lead_days ?? 30,
        );
        return {
          ...resolvedDoc,
          computed_status: computed.status,
          days_remaining: computed.daysRemaining,
        };
      });
    } catch (error) {
      console.error('Error in DocumentsService.findAll:', error);
      return [];
    }
  }

  async findOne(id: string) {
    const doc = await this.prisma.document.findUnique({
      where: { id },
      include: {
        client: true,
        project: true,
        compliance: true,
        uploader: true,
      },
    });
    if (!doc) throw new NotFoundException('Document not found');

    const certRecord = await this.findMatchingCertificateRecord(doc);
    let certificate: any = null;
    let template: any = null;

    if (certRecord) {
      certificate = certRecord;
      let templateId: string | null = null;
      if (certRecord.metadata) {
        try {
          const meta = JSON.parse(certRecord.metadata);
          templateId = meta.template_id || null;
        } catch (e) {}
      }
      if (templateId) {
        template = await this.prisma.certificateTemplate.findUnique({
          where: { id: templateId }
        });
      }
    }

    let resolvedDoc: any = doc;
    if (
      String(doc.category || '').toUpperCase() === 'QUOTATION' &&
      !String(doc.file_url || '').startsWith('/quotations/') &&
      this.prisma.quotation?.findFirst
    ) {
      try {
        const match = String(doc.name || '').match(/^Quotation-(.+)\.pdf$/i);
        if (match && match[1]) {
          const q = await this.prisma.quotation.findFirst({
            where: { quote_number: match[1] },
            select: { id: true },
          });
          if (q) {
            resolvedDoc = { ...doc, file_url: `/quotations/${q.id}/pdf` };
          }
        }
      } catch {
        // Non-fatal fallback
      }
    }

    return {
      ...resolvedDoc,
      certificate,
      template
    };
  }

  async create(data: any, uploaderId?: string) {
    try {
      const cleanUuid = (val: any): string | null => {
        if (!val || val === 'null' || val === 'undefined' || val === 'None' || typeof val !== 'string') return null;
        const trimmed = val.trim();
        return (trimmed === '' || trimmed === 'null' || trimmed === 'undefined') ? null : trimmed;
      };

      const clientId = cleanUuid(data.client_id);
      const projectId = cleanUuid(data.project_id);
      const leadId = cleanUuid(data.lead_id);
      const complianceId = cleanUuid(data.compliance_id);
      const uploadedBy = cleanUuid(uploaderId);

      // Validate foreign keys against DB to prevent 500 Foreign Key Constraint Violation errors
      let validClientId: string | null = null;
      if (clientId) {
        const c = await this.prisma.client.findUnique({ where: { id: clientId } });
        if (c) validClientId = clientId;
      }

      let validProjectId: string | null = null;
      if (projectId) {
        const p = await this.prisma.project.findUnique({ where: { id: projectId } });
        if (p) validProjectId = projectId;
      }

      let validLeadId: string | null = null;
      if (leadId) {
        const l = await this.prisma.lead.findUnique({ where: { id: leadId } });
        if (l) validLeadId = leadId;
      }

      let validComplianceId: string | null = null;
      if (complianceId) {
        const c = await this.prisma.compliance.findUnique({ where: { id: complianceId } });
        if (c) validComplianceId = complianceId;
      }

      let validUploadedBy: string | null = null;
      if (uploadedBy) {
        const u = await this.prisma.user.findUnique({ where: { id: uploadedBy } });
        if (u) validUploadedBy = uploadedBy;
      }

      const rawIssueDate = data.issue_date || data.test_date;
      const issueDate =
        rawIssueDate && !isNaN(Date.parse(rawIssueDate)) ? new Date(rawIssueDate) : null;
      const expiryDate =
        data.expiry_date && !isNaN(Date.parse(data.expiry_date))
          ? new Date(data.expiry_date)
          : null;

      if (issueDate && expiryDate && expiryDate.getTime() < issueDate.getTime()) {
        throw new BadRequestException(
          'Expiry date cannot be earlier than original issue date.',
        );
      }

      const category = String(data.category || 'OTHER').toUpperCase();
      const certificateName = (data.certificate_name || data.name || '').trim() || 'Untitled Document';
      const certificateNumber =
        typeof data.certificate_number === 'string' && data.certificate_number.trim()
          ? data.certificate_number.trim()
          : null;
      const certificateType =
        typeof data.certificate_type === 'string' && data.certificate_type.trim()
          ? data.certificate_type.trim()
          : null;
      const issuingAuthority =
        typeof data.issuing_authority === 'string' && data.issuing_authority.trim()
          ? data.issuing_authority.trim()
          : null;
      const parsedLead =
        data.notification_lead_days !== undefined &&
        data.notification_lead_days !== null &&
        String(data.notification_lead_days).trim() !== ''
          ? Number(data.notification_lead_days)
          : null;
      const leadDays =
        parsedLead !== null && !isNaN(parsedLead) && parsedLead >= 0 ? parsedLead : null;
      const isHistorical =
        data.is_historical === true ||
        data.is_historical === 'true' ||
        data.is_historical === '1';
      const remarks =
        (typeof data.notes === 'string' && data.notes.trim()) ||
        (typeof data.description === 'string' && data.description.trim()) ||
        (typeof data.remarks === 'string' && data.remarks.trim()) ||
        null;

      const computed = expiryDate
        ? computeCertificateStatus(expiryDate, leadDays ?? 30)
        : { status: 'ACTIVE' as const, daysRemaining: null };

      // Sync linked or newly created Compliance record when certificate belongs to a client or compliance
      let syncedCompliance: any = null;
      const shouldSyncCompliance =
        (category === 'CERTIFICATE' || isHistorical) && (validClientId || validComplianceId);

      if (shouldSyncCompliance) {
        if (validComplianceId) {
          syncedCompliance = await this.prisma.compliance.update({
            where: { id: validComplianceId },
            data: {
              ...(validProjectId ? { project_id: validProjectId } : {}),
              ...(certificateName ? { certificate_name: certificateName } : {}),
              ...(certificateType ? { compliance_type: certificateType } : {}),
              ...(certificateNumber ? { reference_number: certificateNumber } : {}),
              ...(issuingAuthority ? { issuing_authority: issuingAuthority } : {}),
              ...(issueDate ? { issue_date: issueDate } : {}),
              ...(expiryDate ? { expiry_date: expiryDate } : {}),
              ...(leadDays !== null ? { notification_lead_days: leadDays } : {}),
              ...(remarks ? { description: remarks } : {}),
              ...(isHistorical ? { is_historical: true } : {}),
              status: computed.status,
            },
          });
        } else if (validClientId) {
          if (certificateNumber) {
            const existingComp = await this.prisma.compliance.findFirst({
              where: {
                client_id: validClientId,
                reference_number: certificateNumber,
              },
            });
            if (existingComp) {
              syncedCompliance = await this.prisma.compliance.update({
                where: { id: existingComp.id },
                data: {
                  project_id: validProjectId || existingComp.project_id,
                  certificate_name: certificateName,
                  compliance_type: certificateType || existingComp.compliance_type,
                  issuing_authority: issuingAuthority || existingComp.issuing_authority,
                  issue_date: issueDate || existingComp.issue_date,
                  expiry_date: expiryDate || existingComp.expiry_date,
                  notification_lead_days: leadDays ?? existingComp.notification_lead_days,
                  description: remarks || existingComp.description,
                  is_historical: isHistorical || existingComp.is_historical,
                  status: computed.status,
                },
              });
            }
          }

          if (!syncedCompliance) {
            syncedCompliance = await this.prisma.compliance.create({
              data: {
                client_id: validClientId,
                project_id: validProjectId,
                compliance_type: certificateType || 'Historical Safety Certificate',
                certificate_name: certificateName,
                reference_number: certificateNumber,
                issuing_authority: issuingAuthority,
                issue_date: issueDate,
                expiry_date: expiryDate,
                notification_lead_days: leadDays ?? 30,
                description: remarks,
                is_historical: isHistorical,
                status: computed.status,
              },
            });
          }
        }

        if (syncedCompliance) {
          validComplianceId = syncedCompliance.id;
          if (this.prisma.complianceLog?.create) {
            await this.prisma.complianceLog
              .create({
                data: {
                  compliance_id: syncedCompliance.id,
                  action: isHistorical ? 'HISTORICAL_CERTIFICATE_UPLOADED' : 'CERTIFICATE_UPLOADED',
                  performed_by: validUploadedBy,
                  remarks:
                    remarks ||
                    `Uploaded ${certificateName}${certificateNumber ? ` (${certificateNumber})` : ''} with status ${computed.status}`,
                },
              })
              .catch(() => {});
          }
        }
      }

      const createdDoc = await this.prisma.document.create({
        data: {
          name: certificateName,
          file_url: data.file_url || '#',
          file_type: data.file_type || 'PDF',
          file_size: Number(data.file_size) || 0,
          category,
          certificate_number: certificateNumber,
          certificate_type: certificateType,
          issuing_authority: issuingAuthority,
          notification_lead_days: leadDays,
          is_historical: isHistorical,
          client_id: validClientId,
          lead_id: validLeadId,
          project_id: validProjectId,
          compliance_id: validComplianceId,
          expiry_date: expiryDate,
          test_date: issueDate,
          notes: remarks,
          uploaded_by: validUploadedBy,
        },
      });

      return {
        ...createdDoc,
        compliance: syncedCompliance,
        computed_status: computed.status,
        days_remaining: computed.daysRemaining,
      };
    } catch (error) {
      console.error('Error creating document in DB:', error);
      throw error;
    }
  }

  async parseHistoricalCertificatePreview(
    files: Array<{ buffer: Buffer; originalname: string; mimetype: string; size?: number }>,
  ) {
    if (!files || files.length === 0) {
      throw new BadRequestException('Please select at least one certificate file.');
    }

    const [clients, projects, existingDocs, existingComps] = await Promise.all([
      this.prisma.client.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      this.prisma.project.findMany({
        select: { id: true, name: true, client_id: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.document.findMany({
        where: { certificate_number: { not: null } },
        select: { certificate_number: true, client_id: true },
      }),
      this.prisma.compliance.findMany({
        where: { reference_number: { not: null } },
        select: { reference_number: true, client_id: true },
      }),
    ]);

    const existingCertNumbers = new Set<string>();
    for (const d of existingDocs || []) {
      if (d.certificate_number) {
        existingCertNumbers.add(d.certificate_number.trim().toLowerCase());
      }
    }
    for (const c of existingComps || []) {
      if (c.reference_number) {
        existingCertNumbers.add(c.reference_number.trim().toLowerCase());
      }
    }

    const items = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const fileSize = f.size || f.buffer?.length || 0;

      try {
        this.localStorageService.validateFile(
          f.buffer,
          f.originalname || `certificate-${i + 1}.pdf`,
          f.mimetype,
        );
      } catch (err: any) {
        items.push({
          temp_index: i,
          original_filename: f.originalname || `file-${i + 1}`,
          file_size: fileSize,
          valid: false,
          error: err?.message || 'Unsupported or invalid file.',
          is_duplicate: false,
          certificate_name: '',
          file_type: 'PDF',
          certificate_number: '',
          certificate_type: 'Safety Certificate',
          issuing_authority: '',
          notification_lead_days: 30,
          client_id: '',
          project_id: '',
          detected_client_name: '',
          detected_project_name: '',
          client_match_status: 'UNSPECIFIED',
          issue_date: '',
          expiry_date: '',
          notes: '',
          computed_status: 'ACTIVE',
          days_remaining: null,
          extraction_mode: 'FILENAME_ONLY',
          is_scanned_fallback: true,
          warnings: [err?.message || 'Unsupported or invalid file.'],
        });
        continue;
      }

      const extracted = await parseCertificateMetadata({
        buffer: f.buffer,
        originalName: f.originalname || `certificate-${i + 1}.pdf`,
        mimetype: f.mimetype,
        clients,
        projects,
      });

      const certNoLower = (extracted.certificate_number || '').trim().toLowerCase();
      const isDuplicate = Boolean(certNoLower && existingCertNumbers.has(certNoLower));
      if (isDuplicate) {
        extracted.warnings.push(
          `Certificate number "${extracted.certificate_number}" already exists in the vault/compliance registry.`,
        );
      }

      items.push({
        temp_index: i,
        original_filename: f.originalname || `certificate-${i + 1}.pdf`,
        file_size: fileSize,
        valid: true,
        is_duplicate: isDuplicate,
        ...extracted,
      });
    }

    return {
      total: items.length,
      items,
    };
  }

  async bulkUploadHistoricalCertificates(
    files: Array<{ buffer: Buffer; originalname: string; mimetype: string; size?: number }>,
    items: Array<Record<string, any>>,
    uploaderId?: string,
  ) {
    if (!files || files.length === 0) {
      throw new BadRequestException('At least one file is required.');
    }
    if (!Array.isArray(items) || items.length !== files.length) {
      throw new BadRequestException('Metadata items array must match uploaded files count.');
    }

    const succeeded: any[] = [];
    const failed: any[] = [];

    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const meta = items[i] || {};
      const certName = String(meta.certificate_name || meta.name || '').trim();
      const origName = f.originalname || `certificate-${i + 1}.pdf`;

      if (!certName) {
        failed.push({
          index: i,
          original_filename: origName,
          status: 'FAILED',
          error: 'Certificate name is required.',
        });
        continue;
      }

      let savedUrl: string | undefined;
      try {
        savedUrl = await this.localStorageService.saveFile(f.buffer, origName, f.mimetype);

        const created = await this.create(
          {
            name: certName,
            certificate_name: certName,
            file_url: savedUrl,
            file_type:
              meta.file_type ||
              (String(f.mimetype || '').includes('pdf') ? 'PDF' : 'IMAGE'),
            file_size: f.size || f.buffer?.length || 0,
            category: 'CERTIFICATE',
            is_historical: true,
            certificate_number: meta.certificate_number || '',
            certificate_type: meta.certificate_type || '',
            issuing_authority: meta.issuing_authority || '',
            notification_lead_days:
              meta.notification_lead_days !== undefined ? meta.notification_lead_days : 30,
            client_id: meta.client_id || '',
            project_id: meta.project_id || '',
            issue_date: meta.issue_date || meta.test_date || '',
            test_date: meta.issue_date || meta.test_date || '',
            expiry_date: meta.expiry_date || '',
            notes: meta.notes || '',
          },
          uploaderId,
        );

        succeeded.push({
          index: i,
          original_filename: origName,
          status: 'SUCCESS',
          document: created,
          compliance: (created as any).compliance || null,
          computed_status: (created as any).computed_status || 'ACTIVE',
        });
      } catch (err: any) {
        if (savedUrl) {
          await this.localStorageService.rollbackSavedFile(savedUrl).catch(() => {});
        }
        failed.push({
          index: i,
          original_filename: origName,
          status: 'FAILED',
          error: err?.message || 'Failed to upload certificate.',
        });
      }
    }

    return {
      total: files.length,
      succeeded_count: succeeded.length,
      failed_count: failed.length,
      succeeded,
      failed,
    };
  }

  async delete(id: string) {
    // 1. Fetch document to get file URLs before deletion
    const doc = await this.prisma.document.findUnique({ where: { id } });
    if (!doc) throw new NotFoundException('Document not found');

    // 2. Find matching certificate and compliance records to delete them as well
    const certRecord = await this.findMatchingCertificateRecord(doc);
    if (certRecord) {
      try {
        if (doc.client_id && certRecord.certificate_no) {
          await this.prisma.compliance.deleteMany({
            where: {
              client_id: doc.client_id,
              reference_number: certRecord.certificate_no,
            },
          });
        }
        await this.prisma.certificate.delete({
          where: { id: certRecord.id },
        });
      } catch (e) {
        console.error('Non-blocking error deleting linked certificate/compliance:', e);
      }
    }

    // 3. Delete DB record first
    const result = await this.prisma.document.delete({
      where: { id },
    });

    // 4. Delete physical files from disk (non-blocking, best-effort)
    if (doc.file_url) {
      await this.localStorageService.deleteFile(doc.file_url);
    }
    if (doc.delivery_receipt_url) {
      await this.localStorageService.deleteFile(doc.delivery_receipt_url);
    }

    return result;
  }

  async uploadDeliveryReceipt(id: string, file: any, uploaderId?: string) {
    const doc = await this.prisma.document.findUnique({ where: { id } });
    if (!doc) throw new NotFoundException('Document not found');

    if (!file || !file.buffer) {
      throw new BadRequestException('File is required');
    }

    // Validate file size (max 10MB)
    const maxSize = 10 * 1024 * 1024;
    if (file.size > maxSize) {
      throw new BadRequestException('File size exceeds maximum allowed limit of 10MB');
    }

    // Validate file type (JPG, PNG, PDF)
    const originalName = file.originalname || 'receipt.pdf';
    const ext = originalName.split('.').pop()?.toLowerCase() || '';
    const allowedExts = ['jpg', 'jpeg', 'png', 'pdf'];
    const allowedMimeTypes = ['image/jpeg', 'image/jpg', 'image/png', 'application/pdf'];

    if (!allowedExts.includes(ext) && !allowedMimeTypes.includes(file.mimetype)) {
      throw new BadRequestException('Invalid file format. Only JPG, PNG, and PDF files are allowed for delivery receipts.');
    }

    const receiptUrl = await this.localStorageService.saveFile(file.buffer, originalName);

    let validUploadedBy: string | null = null;
    if (uploaderId) {
      const u = await this.prisma.user.findUnique({ where: { id: uploaderId } });
      if (u) validUploadedBy = uploaderId;
    }

    const fileType = ext === 'pdf' ? 'PDF' : 'IMAGE';

    const updatedDoc = await this.prisma.document.update({
      where: { id },
      data: {
        delivery_receipt_url: receiptUrl,
        delivery_receipt_name: originalName,
        delivery_receipt_type: fileType,
        delivery_receipt_size: file.size || 0,
        delivery_receipt_uploaded_at: new Date(),
        delivery_receipt_uploaded_by: validUploadedBy,
      },
      include: {
        receipt_uploader: { select: { id: true, name: true } },
      },
    });

    if (doc.project_id) {
      try {
        await this.prisma.project.update({
          where: { id: doc.project_id },
          data: { stage: 'DOCUMENTS_DELIVERED' },
        });
        await this.prisma.projectActivity.create({
          data: {
            project_id: doc.project_id,
            action: 'Document Delivery Receipt Uploaded',
            performed_by: 'Staff',
            remarks: `Physical delivery receipt (${originalName}) uploaded and verified.`,
          },
        });
      } catch (err) {
        console.warn('[DocumentsService] Failed to update project stage on delivery receipt upload:', err?.message);
      }
    }

    return updatedDoc;
  }

  async deleteDeliveryReceipt(id: string) {
    const doc = await this.prisma.document.findUnique({ where: { id } });
    if (!doc) throw new NotFoundException('Document not found');

    // Store the receipt URL before clearing it
    const receiptUrl = doc.delivery_receipt_url;

    // 1. Clear delivery receipt metadata in DB
    const result = await this.prisma.document.update({
      where: { id },
      data: {
        delivery_receipt_url: null,
        delivery_receipt_name: null,
        delivery_receipt_type: null,
        delivery_receipt_size: null,
        delivery_receipt_uploaded_at: null,
        delivery_receipt_uploaded_by: null,
      },
    });

    // 2. Delete the physical receipt file from disk (non-blocking, best-effort)
    if (receiptUrl) {
      await this.localStorageService.deleteFile(receiptUrl);
    }

    return result;
  }

  private async createCertificatePdfBuffer(doc: any): Promise<Buffer> {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const _PDFDocument = require('pdfkit');
    const PDFDocument = _PDFDocument?.default || _PDFDocument;
    return new Promise((resolve, reject) => {
      try {
        const pdfDoc = new PDFDocument({ margin: 40, size: 'A4' });
        const chunks: Buffer[] = [];

        pdfDoc.on('data', (chunk: Buffer) => chunks.push(chunk));
        pdfDoc.on('end', () => resolve(Buffer.concat(chunks)));
        pdfDoc.on('error', (err: any) => reject(err));

        // Header Banner
        pdfDoc.rect(0, 0, pdfDoc.page.width, 90).fill('#0f172a');
        pdfDoc.fillColor('#ffffff').fontSize(20).font('Helvetica-Bold').text('GLOBAL SAFETY SOLUTION', 40, 25);
        pdfDoc.fontSize(10).font('Helvetica').text('Industrial Safety Audit & Compliance Engineering', 40, 52);
        pdfDoc.fontSize(8).text('Government Recognized Competent Person Authority', 40, 68);

        // Certificate Title Box
        pdfDoc.moveDown(4);
        pdfDoc.fillColor('#0f172a').fontSize(18).font('Helvetica-Bold').text('CERTIFICATE OF SAFETY COMPLIANCE', { align: 'center' });
        pdfDoc.moveDown(0.3);
        pdfDoc.fillColor('#64748b').fontSize(9).font('Helvetica').text(`Document ID: ${doc.id}`, { align: 'center' });

        // Border Card
        const startY = 175;
        pdfDoc.rect(40, startY, pdfDoc.page.width - 80, 360).strokeColor('#cbd5e1').lineWidth(1.5).stroke();

        // Certificate Details
        let currentY = startY + 20;
        pdfDoc.fillColor('#334155').fontSize(11).font('Helvetica-Bold').text('CERTIFICATE DETAILS', 60, currentY);
        currentY += 25;

        const details = [
          ['Certificate Name:', doc.name || 'Safety Inspection Certificate'],
          ['Category:', doc.category || 'CERTIFICATE'],
          ['Client Name:', doc.client?.name || 'Valued Client'],
          ['Project Name:', doc.project?.name || 'General Operations'],
          ['Issue / Test Date:', doc.test_date ? new Date(doc.test_date).toLocaleDateString('en-IN') : new Date(doc.created_at || Date.now()).toLocaleDateString('en-IN')],
          ['Expiry Date:', doc.expiry_date ? new Date(doc.expiry_date).toLocaleDateString('en-IN') : 'Permanent / Valid'],
          ['Notes / Scope:', doc.notes || 'Full safety inspection carried out as per statutory regulations.'],
        ];

        details.forEach(([label, value]) => {
          pdfDoc.fillColor('#64748b').fontSize(10).font('Helvetica-Bold').text(label, 60, currentY);
          pdfDoc.fillColor('#0f172a').fontSize(10).font('Helvetica').text(value, 190, currentY, { width: 330 });
          currentY += 28;
        });

        // Signatory Footer
        pdfDoc.fillColor('#0f172a').fontSize(10).font('Helvetica-Bold').text('Authorized Signatory:', 60, startY + 295);
        pdfDoc.fillColor('#10b981').fontSize(11).font('Helvetica-Bold').text('Er. Rahul Sharma (Competent Person)', 60, startY + 312);
        pdfDoc.fillColor('#64748b').fontSize(8).font('Helvetica').text('Global Safety Solution - Chief Safety Inspector', 60, startY + 328);

        pdfDoc.end();
      } catch (err) {
        reject(err);
      }
    });
  }

  private resolveValidAttachment(fileUrl: string | null | undefined, docName: string) {
    if (!fileUrl) return null;
    if (fileUrl.startsWith('http://') || fileUrl.startsWith('https://')) {
      const filename = docName.toLowerCase().endsWith('.pdf') ? docName : `${docName}.pdf`;
      return { filename, path: fileUrl };
    }

    const cleanPath = fileUrl.startsWith('/') ? fileUrl.substring(1) : fileUrl;
    const filenameOnly = path.basename(cleanPath);

    const candidatePaths = [
      path.join(process.cwd(), cleanPath),
      path.join(process.cwd(), cleanPath + '.pdf'),
      path.join(process.cwd(), 'persistent_uploads', cleanPath),
      path.join(process.cwd(), 'persistent_uploads', filenameOnly),
      path.join(process.cwd(), '..', 'persistent_uploads', cleanPath),
      path.join(process.cwd(), '..', 'persistent_uploads', filenameOnly),
      path.join(process.cwd(), 'uploads', cleanPath),
      path.join(process.cwd(), 'uploads', filenameOnly),
      path.join(process.cwd(), 'public', cleanPath),
      path.join(process.cwd(), 'public', filenameOnly),
    ];

    for (const p of candidatePaths) {
      if (fs.existsSync(p) && fs.statSync(p).isFile()) {
        const filename = docName.toLowerCase().endsWith('.pdf') ? docName : `${docName}.pdf`;
        return { filename, path: p };
      }
    }

    return null;
  }

  private async findMatchingCertificateRecord(doc: any) {
    let certRecord: any = null;

    if (doc.compliance_id) {
      certRecord = await this.prisma.certificate.findUnique({
        where: { id: doc.compliance_id },
      });
    }

    if (!certRecord) {
      certRecord = await this.prisma.certificate.findUnique({
        where: { id: doc.id },
      });
    }

    if (!certRecord) {
      const fullText = `${doc.name || ''} ${doc.notes || ''}`;
      const certNoMatch = fullText.match(/GSS\/[A-Z0-9\/-]+/i);
      if (certNoMatch && certNoMatch[0]) {
        const certNo = certNoMatch[0].trim();
        certRecord = await this.prisma.certificate.findFirst({
          where: {
            OR: [
              { certificate_no: certNo },
              { certificate_no: { contains: certNo } },
            ],
          },
        });
      }
    }

    return certRecord;
  }

  async deliverCertificateEmail(id: string, recipientEmail?: string) {
    const doc = await this.prisma.document.findUnique({
      where: { id },
      include: { client: true, project: true },
    });

    if (!doc) throw new NotFoundException('Document / Certificate not found in Vault.');

    const targetEmail = recipientEmail || doc.client?.email;
    if (!targetEmail) throw new BadRequestException('Client email address is missing for this document.');

    const attachments: any[] = [];
    const validAttachment = this.resolveValidAttachment(doc.file_url, doc.name);
    const filename = doc.name.toLowerCase().endsWith('.pdf') ? doc.name : `${doc.name}.pdf`;

    if (validAttachment) {
      attachments.push(validAttachment);
    } else {
      // 1. Match Certificate record in DB to generate the EXACT official Factories Act PDF!
      const certRecord = await this.findMatchingCertificateRecord(doc);

      if (certRecord) {
        try {
          const pdfBuffer = await this.certificatesService.getOrGeneratePdf(certRecord.id);
          attachments.push({ filename, content: pdfBuffer.toString('base64'), encoding: 'base64' });
        } catch (e) {
          console.error('Error generating official certificate PDF from CertificatesService:', e);
        }
      }

      // 2. Fallback if no matching Certificate record found
      if (attachments.length === 0) {
        try {
          const pdfBuffer = await this.createCertificatePdfBuffer(doc);
          attachments.push({ filename, content: pdfBuffer.toString('base64'), encoding: 'base64' });
        } catch (e) {
          console.error('Error generating fallback certificate PDF:', e);
        }
      }
    }

    const result = await this.templateEngine.sendTemplatedEmail({
      templateCode: 'CERTIFICATE_DELIVERY',
      to: targetEmail,
      context: {
        client_name: doc.client?.name || 'Valued Client',
        certificate_name: doc.name,
        expiry_date: doc.expiry_date ? new Date(doc.expiry_date).toLocaleDateString('en-IN') : 'N/A',
        company_name: 'Global Safety Solution ERP',
      },
      attachments,
      module: 'COMPLIANCE',
    });

    return { success: true, message: `Certificate email delivered to ${targetEmail}`, result };
  }

  async deliverProjectCertificatesEmail(clientId: string, projectId: string, userPayload: any) {
    // 1. Fetch authorized hierarchy for this user to perform scoping/security checks
    const hierarchyResult = await this.getVaultHierarchy(userPayload);
    const clientNode = hierarchyResult.hierarchy.find(c => c.client_id === clientId);
    
    if (!clientNode) {
      // Validate client scoping security
      let userClientId: string | undefined;
      const userId = userPayload?.userId || userPayload?.id || userPayload?.sub;
      if (userId) {
        const user = await this.prisma.user.findUnique({
          where: { id: userId },
          include: { roles: { include: { role: true } } },
        });
        const isClient = user?.roles?.some((ur: any) => ur.role.name === 'CLIENT' || ur.role.name === 'CLIENTS') || (user?.designation || '').toUpperCase().includes('CLIENT');
        if (isClient && user?.email) {
          const clientRecord = await this.prisma.client.findFirst({ where: { email: user.email } });
          userClientId = clientRecord?.id;
        }
      }
      if (userClientId && userClientId !== clientId) {
        throw new NotFoundException('Client not found or you do not have permission to access it.');
      }

      // Check if client/project exist in DB to throw descriptive BadRequestException
      if (clientId !== 'general_unassigned') {
        const clientExists = await this.prisma.client.findUnique({ where: { id: clientId } });
        if (!clientExists) throw new NotFoundException('Client not found.');
      }
      if (projectId !== 'general') {
        const projectExists = await this.prisma.project.findUnique({ where: { id: projectId } });
        if (!projectExists) throw new NotFoundException('Project folder not found.');
      }

      throw new BadRequestException('The project has no generated certificates to send.');
    }

    const projectNode = clientNode.projects.find(p => p.project_id === projectId);
    if (!projectNode) {
      if (projectId !== 'general') {
        const projectExists = await this.prisma.project.findUnique({ where: { id: projectId } });
        if (!projectExists) throw new NotFoundException('Project folder not found.');
      }
      throw new BadRequestException('The project has no generated certificates to send.');
    }

    const certificates = projectNode.certificates;
    if (!certificates || certificates.length === 0) {
      throw new BadRequestException('The project has no generated certificates to send.');
    }

    // 2. Fetch the client's email address
    let targetEmail: string | undefined;
    let clientName = clientNode.client_name;
    if (clientId !== 'general_unassigned') {
      const client = await this.prisma.client.findUnique({
        where: { id: clientId },
      });
      targetEmail = client?.email || undefined;
      if (client?.name) {
        clientName = client.name;
      }
    }

    if (!targetEmail) {
      throw new BadRequestException('Client email address is missing for this project.');
    }

    // 3. Collect and generate/resolve PDF attachments for all certificates in the project
    const attachments: any[] = [];
    for (const cert of certificates) {
      const doc = await this.prisma.document.findUnique({
        where: { id: cert.id },
        include: { client: true, project: true },
      });

      if (!doc) {
        throw new NotFoundException(`Certificate document "${cert.name}" not found.`);
      }

      const validAttachment = this.resolveValidAttachment(doc.file_url, doc.name);
      const filename = doc.name.toLowerCase().endsWith('.pdf') ? doc.name : `${doc.name}.pdf`;

      if (validAttachment) {
        attachments.push(validAttachment);
      } else {
        // Match Certificate record in DB to generate the official Factories Act PDF
        const certRecord = await this.findMatchingCertificateRecord(doc);
        let pdfBuffer: Buffer | null = null;

        if (certRecord) {
          try {
            pdfBuffer = await this.certificatesService.getOrGeneratePdf(certRecord.id);
          } catch (e: any) {
            console.error(`Error generating official certificate PDF from CertificatesService for doc ${doc.id}:`, e);
            throw new InternalServerErrorException(`Failed to generate PDF for certificate: ${doc.name}. Error: ${e.message}`);
          }
        }

        // Fallback if no matching Certificate record found
        if (!pdfBuffer) {
          try {
            pdfBuffer = await this.createCertificatePdfBuffer(doc);
          } catch (e: any) {
            console.error(`Error generating fallback certificate PDF for doc ${doc.id}:`, e);
            throw new InternalServerErrorException(`Failed to generate fallback PDF for certificate: ${doc.name}. Error: ${e.message}`);
          }
        }

        if (pdfBuffer) {
          attachments.push({ filename, content: pdfBuffer.toString('base64'), encoding: 'base64' });
        } else {
          throw new InternalServerErrorException(`Failed to generate or attach PDF for certificate: ${doc.name}`);
        }
      }
    }

    // 4. Send all attachments in ONE email
    const result = await this.templateEngine.sendTemplatedEmail({
      templateCode: 'CERTIFICATE_DELIVERY',
      to: targetEmail,
      context: {
        client_name: clientName,
        certificate_name: projectNode.project_name || 'Project Certificates',
        expiry_date: 'As per attached files',
        inspection_summary: `<p style="margin: 4px 0 0 0; font-size: 14px;">Total Certificates Attached: <strong>${certificates.length}</strong></p>
        <p style="margin: 8px 0 0 0; font-size: 14px; font-weight: bold; color: #475569;">Certificates included:</p>
        <ul style="margin: 4px 0 0 0; padding-left: 20px; font-size: 13px; color: #475569;">
          ${certificates.map((c: any) => `<li>${c.name} (${c.certificate_number})</li>`).join('')}
        </ul>`,
        company_name: 'Global Safety Solution ERP',
      },
      attachments,
      module: 'COMPLIANCE',
    });

    return { success: true, message: `Project certificates email delivered to ${targetEmail}`, result };
  }

  async downloadProjectCertificatesPdf(clientId: string, projectId: string, userPayload: any): Promise<{ buffer: Buffer; filename: string }> {
    // 1. Fetch authorized hierarchy for this user to perform scoping and security checks
    const hierarchyResult = await this.getVaultHierarchy(userPayload);
    const clientNode = hierarchyResult.hierarchy.find(c => c.client_id === clientId);

    if (!clientNode) {
      let userClientId: string | undefined;
      const userId = userPayload?.userId || userPayload?.id || userPayload?.sub;
      if (userId) {
        const user = await this.prisma.user.findUnique({
          where: { id: userId },
          include: { roles: { include: { role: true } } },
        });
        const isClient = user?.roles?.some((ur: any) => ur.role.name === 'CLIENT' || ur.role.name === 'CLIENTS') || (user?.designation || '').toUpperCase().includes('CLIENT');
        if (isClient && user?.email) {
          const clientRecord = await this.prisma.client.findFirst({ where: { email: user.email } });
          userClientId = clientRecord?.id;
        }
      }
      if (userClientId && userClientId !== clientId) {
        throw new NotFoundException('Client not found or you do not have permission to access it.');
      }

      if (clientId !== 'general_unassigned') {
        const clientExists = await this.prisma.client.findUnique({ where: { id: clientId } });
        if (!clientExists) throw new NotFoundException('Client not found.');
      }
      if (projectId !== 'general') {
        const projectExists = await this.prisma.project.findUnique({ where: { id: projectId } });
        if (!projectExists) throw new NotFoundException('Project folder not found.');
      }

      throw new BadRequestException('The project has no generated certificates to download.');
    }

    const projectNode = clientNode.projects.find(p => p.project_id === projectId);
    if (!projectNode) {
      if (projectId !== 'general') {
        const projectExists = await this.prisma.project.findUnique({ where: { id: projectId } });
        if (!projectExists) throw new NotFoundException('Project folder not found.');
      }
      throw new BadRequestException('The project has no generated certificates to download.');
    }

    const certificates = projectNode.certificates;
    if (!certificates || certificates.length === 0) {
      throw new BadRequestException('The project has no generated certificates to download.');
    }

    // 2. Collect PDF buffers for all certificates in the project
    const pdfBuffers: { buffer: Buffer; name: string }[] = [];

    for (const cert of certificates) {
      const doc = await this.prisma.document.findUnique({
        where: { id: cert.id },
        include: { client: true, project: true },
      });

      if (!doc) {
        continue;
      }

      const validAttachment = this.resolveValidAttachment(doc.file_url, doc.name);
      let pdfBuffer: Buffer | null = null;

      if (validAttachment && validAttachment.path) {
        try {
          pdfBuffer = fs.readFileSync(validAttachment.path);
        } catch (e) {
          console.error(`Error reading local attachment for doc ${doc.id}:`, e);
        }
      }

      if (!pdfBuffer) {
        const certRecord = await this.findMatchingCertificateRecord(doc);
        if (certRecord) {
          try {
            pdfBuffer = await this.certificatesService.getOrGeneratePdf(certRecord.id);
          } catch (e: any) {
            console.error(`Error generating official certificate PDF from CertificatesService for doc ${doc.id}:`, e);
          }
        }
      }

      if (!pdfBuffer) {
        try {
          pdfBuffer = await this.createCertificatePdfBuffer(doc);
        } catch (e: any) {
          console.error(`Error generating fallback certificate PDF for doc ${doc.id}:`, e);
        }
      }

      if (pdfBuffer && pdfBuffer.length > 0) {
        pdfBuffers.push({ buffer: pdfBuffer, name: doc.name });
      }
    }

    if (pdfBuffers.length === 0) {
      throw new BadRequestException('Could not retrieve or generate any valid PDF certificates for this project.');
    }

    // 3. Merge all collected PDF pages into one unified document
    const mergedPdf = await PDFDocument.create();
    let totalMergedPages = 0;

    for (const item of pdfBuffers) {
      try {
        const pdf = await PDFDocument.load(item.buffer, { ignoreEncryption: true });
        const copiedPages = await mergedPdf.copyPages(pdf, pdf.getPageIndices());
        copiedPages.forEach((page) => mergedPdf.addPage(page));
        totalMergedPages += copiedPages.length;
      } catch (err: any) {
        console.error(`Error merging PDF pages for ${item.name}:`, err);
      }
    }

    if (totalMergedPages === 0) {
      throw new InternalServerErrorException('Failed to process and merge certificate pages into a single document.');
    }

    const mergedPdfBytes = await mergedPdf.save();
    const finalBuffer = Buffer.from(mergedPdfBytes);

    const safeProjName = (projectNode.project_name || projectNode.project_code || 'Project')
      .replace(/[^a-zA-Z0-9_\-\.]/g, '_')
      .substring(0, 50);
    const filename = `Certificates_${safeProjName}.pdf`;

    return {
      buffer: finalBuffer,
      filename,
    };
  }

  async sendRenewalReminder(id: string, recipientEmail?: string) {
    const doc = await this.prisma.document.findUnique({
      where: { id },
      include: { client: true, project: true },
    });

    if (!doc) throw new NotFoundException('Document not found.');

    const targetEmail = recipientEmail || doc.client?.email;
    if (!targetEmail) throw new BadRequestException('Client email address is missing.');

    const attachments: any[] = [];
    const validAttachment = this.resolveValidAttachment(doc.file_url, doc.name);
    const filename = doc.name.toLowerCase().endsWith('.pdf') ? doc.name : `${doc.name}.pdf`;

    if (validAttachment) {
      attachments.push(validAttachment);
    } else {
      const certRecord = await this.findMatchingCertificateRecord(doc);

      if (certRecord) {
        try {
          const pdfBuffer = await this.certificatesService.getOrGeneratePdf(certRecord.id);
          attachments.push({ filename, content: pdfBuffer.toString('base64'), encoding: 'base64' });
        } catch (e) {
          console.error('Error generating official certificate PDF from CertificatesService:', e);
        }
      }

      if (attachments.length === 0) {
        try {
          const pdfBuffer = await this.createCertificatePdfBuffer(doc);
          attachments.push({ filename, content: pdfBuffer.toString('base64'), encoding: 'base64' });
        } catch (e) {
          console.error('Error generating fallback certificate PDF:', e);
        }
      }
    }

    const result = await this.templateEngine.sendTemplatedEmail({
      templateCode: 'CERTIFICATE_EXPIRING_15',
      to: targetEmail,
      context: {
        client_name: doc.client?.name || 'Valued Client',
        certificate_name: doc.name,
        expiry_date: doc.expiry_date ? new Date(doc.expiry_date).toLocaleDateString('en-IN') : 'Overdue',
      },
      attachments,
      module: 'DIGITAL_VAULT',
    });

    return { success: true, message: `Certificate renewal reminder emailed to ${targetEmail}`, result };
  }

  async editCertificate(id: string, dto: EditCertificateDto, userPayload: any) {
    try {
      const doc = await this.prisma.document.findUnique({
        where: { id },
        include: { client: true, project: true }
      });

      if (!doc) {
        throw new NotFoundException('Certificate document not found');
      }

      const rawEditorId = userPayload?.userId || userPayload?.id || userPayload?.sub;
      let validUser: any = null;

      if (rawEditorId) {
        validUser = await this.prisma.user.findUnique({
          where: { id: rawEditorId },
          include: { roles: { include: { role: true } } }
        });
      }

      if (!validUser) {
        validUser = await this.prisma.user.findFirst({
          where: { is_active: true }
        });
      }

      const editorId = validUser?.id || null;
      const editorName = validUser?.name || validUser?.email || userPayload?.email || 'Authorized User';
      const userRole = validUser?.roles?.[0]?.role?.name || userPayload?.role || 'ADMIN';

      // Find matching certificate record if present
      const certRecord = await this.findMatchingCertificateRecord(doc);

      // Track changed fields
      const changes: Record<string, { old: any; new: any }> = {};

      let newTestDate = doc.test_date;
      let newExpiryDate = doc.expiry_date;

      const oldIssueStr = toIstDateString(doc.test_date || certRecord?.issue_date);
      const oldExpiryStr = toIstDateString(doc.expiry_date || certRecord?.expiry_date);
      const oldValidity = (certRecord?.validity_period || '').trim();

      if (dto.issue_date) {
        const parsedIssueStr = toIstDateString(dto.issue_date);
        const parsedIssue = parsedIssueStr
          ? new Date(`${parsedIssueStr}T00:00:00.000Z`)
          : new Date(dto.issue_date);
        if (!isNaN(parsedIssue.getTime())) {
          const nextIssueStr = toIstDateString(parsedIssue);
          if (!oldIssueStr || oldIssueStr !== nextIssueStr) {
            changes['issue_date'] = {
              old: oldIssueStr,
              new: nextIssueStr || dto.issue_date,
            };
          }
          newTestDate = parsedIssue;
        }
      }

      const nextIssueStr = toIstDateString(newTestDate);
      const issueChanged = Boolean(dto.issue_date && nextIssueStr && nextIssueStr !== oldIssueStr);
      const validityChanged = Boolean(
        dto.validity_period && dto.validity_period.trim() !== oldValidity,
      );
      const dtoExpiryStr = dto.expiry_date ? toIstDateString(dto.expiry_date) : null;
      const expiryMatchesOld = Boolean(dtoExpiryStr && oldExpiryStr && dtoExpiryStr === oldExpiryStr);

      if (
        dto.recalculate_expiry === true ||
        ((issueChanged || validityChanged) && (!dtoExpiryStr || expiryMatchesOld))
      ) {
        const effectiveIssue = newTestDate || certRecord?.issue_date || new Date();
        const period = dto.validity_period || oldValidity || '1 Year';
        newExpiryDate = computeExpiryDate(effectiveIssue, period);
      } else if (dto.expiry_date) {
        const parsedExpiry = dtoExpiryStr
          ? new Date(`${dtoExpiryStr}T00:00:00.000Z`)
          : new Date(dto.expiry_date);
        if (!isNaN(parsedExpiry.getTime())) {
          newExpiryDate = parsedExpiry;
        }
      } else if (dto.validity_period || dto.issue_date) {
        const effectiveIssue = newTestDate || certRecord?.issue_date || new Date();
        const period = dto.validity_period || oldValidity || '1 Year';
        newExpiryDate = computeExpiryDate(effectiveIssue, period);
      }

      const nextExpiryStr = toIstDateString(newExpiryDate);
      if (newExpiryDate && (!oldExpiryStr || oldExpiryStr !== nextExpiryStr)) {
        changes['expiry_date'] = {
          old: oldExpiryStr,
          new: nextExpiryStr,
        };
      }

      if (dto.name && dto.name !== doc.name) {
        changes['name'] = { old: doc.name, new: dto.name };
      }

      if (dto.notes !== undefined && dto.notes !== doc.notes) {
        changes['notes'] = { old: doc.notes || '', new: dto.notes };
      }

      if (dto.certificate_number && certRecord && dto.certificate_number !== certRecord.certificate_no) {
        changes['certificate_number'] = { old: certRecord.certificate_no, new: dto.certificate_number };
      }

      if (dto.validity_period && certRecord && dto.validity_period !== certRecord.validity_period) {
        changes['validity_period'] = { old: certRecord.validity_period, new: dto.validity_period };
      }

      if (dto.metadata && certRecord) {
        changes['metadata'] = { old: certRecord.metadata || null, new: JSON.stringify(dto.metadata) };
      }

      // Execute atomic update across all linked records
      await this.prisma.$transaction(async (tx) => {
        // 1. Update Document
        let updatedNotes = dto.notes !== undefined ? dto.notes : (doc.notes || '');
        const newCertNo = dto.certificate_number || certRecord?.certificate_no;

        if (newCertNo) {
          if (updatedNotes.includes('Certificate No.')) {
            updatedNotes = updatedNotes.replace(/Certificate No\.\s*([A-Za-z0-9\/-]+)/i, `Certificate No. ${newCertNo}`);
          } else if (updatedNotes.includes('GSS/')) {
            updatedNotes = updatedNotes.replace(/GSS\/[A-Za-z0-9\/-]+/i, `${newCertNo}`);
          }
        }

        await tx.document.update({
          where: { id: doc.id },
          data: {
            name: dto.name || doc.name,
            test_date: newTestDate,
            expiry_date: newExpiryDate,
            notes: updatedNotes,
          }
        });

        // 2. Update Certificate if exists
        if (certRecord) {
          let finalMetadata = certRecord.metadata;
          if (dto.metadata) {
            let metaObj = typeof dto.metadata === 'string' ? JSON.parse(dto.metadata) : dto.metadata;
            let existingMeta: any = {};
            if (certRecord.metadata) {
              try { existingMeta = JSON.parse(certRecord.metadata); } catch (e) {}
            }
            finalMetadata = JSON.stringify({
              ...existingMeta,
              ...metaObj,
              field_values: {
                ...(existingMeta.field_values || {}),
                ...(metaObj.field_values || {})
              }
            });
          }

          await tx.certificate.update({
            where: { id: certRecord.id },
            data: {
              certificate_no: dto.certificate_number || certRecord.certificate_no,
              issue_date: newTestDate || certRecord.issue_date,
              expiry_date: newExpiryDate || certRecord.expiry_date,
              validity_period: dto.validity_period || certRecord.validity_period,
              metadata: finalMetadata,
            }
          });

          // 3. Update linked InspectionItem if exists
          if (certRecord.inspection_item_id) {
            const itemData: any = {};
            if (dto.name) itemData.description = dto.name;
            if (dto.certificate_number) itemData.cert_ref_no = dto.certificate_number;
            if (newTestDate) itemData.cert_test_date = newTestDate;
            if (newExpiryDate) itemData.cert_expiry_date = newExpiryDate;
            if (dto.cert_competency_no) itemData.cert_competency_no = dto.cert_competency_no;
            if (dto.metadata) {
              let metaObj = typeof dto.metadata === 'string' ? JSON.parse(dto.metadata) : dto.metadata;
              if (metaObj.field_values) {
                itemData.cert_template_fields = JSON.stringify(metaObj.field_values);
              }
            }

            if (Object.keys(itemData).length > 0) {
              await tx.inspectionItem.update({
                where: { id: certRecord.inspection_item_id },
                data: itemData
              });
            }
          }
        }

        // 3.5 Sync linked Compliance record so Expiry Monitor & Reminders stay consistent
        if (this.prisma.compliance && (doc.compliance_id || (doc.client_id && (certRecord?.certificate_no || doc.certificate_number || dto.certificate_number)))) {
          const oldCertNo = certRecord?.certificate_no || doc.certificate_number;
          let targetCompliance: any = null;
          if (doc.compliance_id) {
            targetCompliance = await tx.compliance.findUnique({ where: { id: doc.compliance_id } });
          } else if (doc.client_id && oldCertNo) {
            targetCompliance = await tx.compliance.findFirst({
              where: { client_id: doc.client_id, reference_number: oldCertNo },
            });
          }
          if (targetCompliance) {
            const compStatus = newExpiryDate
              ? computeCertificateStatus(newExpiryDate, doc.notification_lead_days ?? 30).status
              : targetCompliance.status;
            await tx.compliance.update({
              where: { id: targetCompliance.id },
              data: {
                ...(dto.certificate_number ? { reference_number: dto.certificate_number } : {}),
                ...(newTestDate ? { issue_date: newTestDate } : {}),
                ...(newExpiryDate ? { expiry_date: newExpiryDate } : {}),
                status: compStatus,
              },
            });
          }
        }

        // 4. Record Audit Log if editorId exists
        if (editorId) {
          try {
            await tx.certificateAuditLog.create({
              data: {
                document_id: doc.id,
                certificate_id: certRecord?.id || null,
                edited_by_id: editorId,
                edited_by_name: editorName,
                user_role: userRole,
                changed_fields: JSON.stringify(Object.keys(changes)),
                previous_values: JSON.stringify(Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v.old]))),
                new_values: JSON.stringify(Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v.new]))),
                reason: dto.reason || 'Manual certificate details update via Digital Vault',
              }
            });
          } catch (auditErr) {
            console.error('Non-blocking Audit log creation warning:', auditErr);
          }
        }
      });

      if (certRecord) {
        try {
          await this.certificatesService.regeneratePdfFromSnapshot(certRecord.id);
        } catch (regenErr: any) {
          console.warn('[DocumentsService] Certificate PDF regeneration notice after edit:', regenErr?.message);
        }
      }

      const updatedDoc = await this.prisma.document.findUnique({
        where: { id: doc.id },
        include: { client: true, project: true }
      });

      return {
        message: 'Certificate updated and synchronized successfully across ERP!',
        document: updatedDoc,
      };
    } catch (error: any) {
      console.error('Error in editCertificate:', error);
      throw new BadRequestException(error?.message || 'Failed to update certificate');
    }
  }

  async getAuditHistory(documentId: string) {
    const doc = await this.prisma.document.findUnique({ where: { id: documentId } });
    const certRecord = doc ? await this.findMatchingCertificateRecord(doc) : null;

    const idsToSearch = [documentId];
    if (certRecord) idsToSearch.push(certRecord.id);

    const logs = await this.prisma.certificateAuditLog.findMany({
      where: {
        OR: [
          { document_id: { in: idsToSearch } },
          { certificate_id: { in: idsToSearch } }
        ]
      },
      include: {
        edited_by: {
          select: { id: true, name: true, email: true, designation: true }
        }
      },
      orderBy: { created_at: 'desc' }
    });
    return logs;
  }
}
