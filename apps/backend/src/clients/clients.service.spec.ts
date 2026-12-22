import { ClientsService } from './clients.service';

describe('ClientsService & Phase 5 Multiple Addresses', () => {
  let clientStore: Map<string, any>;
  let addressStore: Map<string, any[]>;
  let contactStore: Map<string, any[]>;
  let userStore: Map<string, any>;
  let mockPrisma: any;
  let clientsService: ClientsService;

  beforeEach(() => {
    clientStore = new Map([
      [
        'cli-existing',
        {
          id: 'cli-existing',
          name: 'Shalimar Pellet Feeds Ltd',
          billing_address: 'Bela Industrial Area Phase 2',
          city: 'Muzaffarpur',
          state: 'Bihar',
          country: 'India',
          pincode: '842005',
          email: 'info@shalimar.test',
          phone: '9999999999',
          assigned_staff_id: 'staff-1',
        },
      ],
    ]);
    addressStore = new Map([['cli-existing', []]]);
    contactStore = new Map([['cli-existing', []]]);
    userStore = new Map([
      ['staff-1', { id: 'staff-1', name: 'Admin', email: 'admin@globalsafety.com' }],
    ]);

    mockPrisma = {
      user: {
        findFirst: jest.fn(async () => userStore.get('staff-1')),
        findUnique: jest.fn(async ({ where }: any) => userStore.get(where.id) || null),
      },
      client: {
        findMany: jest.fn(async () =>
          Array.from(clientStore.values()).map((c) => ({
            ...c,
            contacts: contactStore.get(c.id) || [],
            addresses: addressStore.get(c.id) || [],
          })),
        ),
        findUnique: jest.fn(async ({ where }: any) => {
          const c = clientStore.get(where.id);
          if (!c) return null;
          return {
            ...c,
            contacts: contactStore.get(c.id) || [],
            addresses: addressStore.get(c.id) || [],
          };
        }),
        create: jest.fn(async ({ data }: any) => {
          const id = `cli-${clientStore.size + 1}`;
          const { contacts, addresses, ...clientFields } = data;
          const created = { id, ...clientFields };
          clientStore.set(id, created);
          contactStore.set(
            id,
            (contacts?.create || []).map((c: any, idx: number) => ({
              id: `contact-${idx + 1}`,
              client_id: id,
              ...c,
            })),
          );
          addressStore.set(
            id,
            (addresses?.create || []).map((a: any, idx: number) => ({
              id: `addr-${idx + 1}`,
              client_id: id,
              ...a,
            })),
          );
          return {
            ...created,
            contacts: contactStore.get(id),
            addresses: addressStore.get(id),
          };
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const existing = clientStore.get(where.id);
          const { contacts, addresses, ...clientFields } = data;
          const updated = { ...existing, ...clientFields };
          clientStore.set(where.id, updated);
          if (contacts?.deleteMany !== undefined) {
            contactStore.set(
              where.id,
              (contacts.create || []).map((c: any, idx: number) => ({
                id: `contact-${idx + 1}`,
                client_id: where.id,
                ...c,
              })),
            );
          }
          if (addresses?.deleteMany !== undefined) {
            addressStore.set(
              where.id,
              (addresses.create || []).map((a: any, idx: number) => ({
                id: `addr-${idx + 1}`,
                client_id: where.id,
                ...a,
              })),
            );
          }
          return {
            ...updated,
            contacts: contactStore.get(where.id) || [],
            addresses: addressStore.get(where.id) || [],
          };
        }),
      },
      auditLog: {
        findMany: jest.fn(async () => []),
        create: jest.fn(async () => ({})),
      },
    };

    clientsService = new ClientsService(
      mockPrisma,
      {} as any,
      {} as any,
      {} as any,
    );
  });

  it('creates client with multiple addresses and syncs primary address to Client columns', async () => {
    const created: any = await clientsService.create({
      name: 'Shree Cement Ltd',
      addresses: [
        {
          label: 'Head Office',
          address_line: 'Plot 12, Main Road',
          city: 'Ranchi',
          state: 'Jharkhand',
          pincode: '834001',
          country: 'India',
          is_primary: true,
        },
        {
          label: 'Aurangabad Plant',
          address_line: 'Biada Industrial Growth Centre',
          city: 'Aurangabad',
          state: 'Bihar',
          pincode: '824101',
          country: 'India',
          is_primary: false,
        },
      ],
    });

    expect(created.billing_address).toBe('Plot 12, Main Road');
    expect(created.city).toBe('Ranchi');
    expect(created.state).toBe('Jharkhand');
    expect(created.addresses).toHaveLength(2);
    expect(created.addresses.filter((a: any) => a.is_primary)).toHaveLength(1);
  });

  it('preserves existing client address when updating unrelated fields and updates primary address cleanly when addresses are edited/removed', async () => {
    // 1. Unrelated update leaves existing billing_address/city/state untouched
    const unchanged: any = await clientsService.update('cli-existing', {
      industry: 'Food & Feeds',
    });
    expect(unchanged.billing_address).toBe('Bela Industrial Area Phase 2');
    expect(unchanged.city).toBe('Muzaffarpur');
    expect(unchanged.state).toBe('Bihar');

    // 2. Adding a second address and switching primary updates Client columns and stores both
    const updated: any = await clientsService.update('cli-existing', {
      addresses: [
        {
          label: 'Head Office',
          address_line: 'Bela Industrial Area Phase 2',
          city: 'Muzaffarpur',
          state: 'Bihar',
          country: 'India',
          pincode: '842005',
          is_primary: false,
        },
        {
          label: 'Regional Plant',
          address_line: 'Sector 4 Industrial Estate',
          city: 'Bokaro',
          state: 'Jharkhand',
          country: 'India',
          pincode: '827004',
          is_primary: true,
        },
      ],
    });

    expect(updated.addresses).toHaveLength(2);
    expect(updated.billing_address).toBe('Sector 4 Industrial Estate');
    expect(updated.city).toBe('Bokaro');
    expect(updated.state).toBe('Jharkhand');

    // 3. Removing one address preserves the remaining one cleanly
    const afterRemove: any = await clientsService.update('cli-existing', {
      addresses: [
        {
          label: 'Head Office',
          address_line: 'Bela Industrial Area Phase 2',
          city: 'Muzaffarpur',
          state: 'Bihar',
          country: 'India',
          pincode: '842005',
          is_primary: true,
        },
      ],
    });

    expect(afterRemove.addresses).toHaveLength(1);
    expect(afterRemove.billing_address).toBe('Bela Industrial Area Phase 2');
    expect(afterRemove.city).toBe('Muzaffarpur');
  });

  it('gracefully falls back when client_addresses relation or table is unavailable', async () => {
    const origFindMany = mockPrisma.client.findMany;
    mockPrisma.client.findMany = jest.fn(async (args: any) => {
      if (args?.include?.addresses) {
        throw new Error('Unknown field `addresses` for include statement on model `Client`.');
      }
      const existing = clientStore.get('cli-existing');
      return [{ ...existing, contacts: [] }];
    });

    const rows: any[] = await clientsService.findAll();
    expect(rows).toHaveLength(1);
    expect(rows[0].addresses).toHaveLength(1);
    expect(rows[0].addresses[0].address_line).toBe('Bela Industrial Area Phase 2');
    expect(rows[0].addresses[0].is_primary).toBe(true);
    mockPrisma.client.findMany = origFindMany;
  });
});
