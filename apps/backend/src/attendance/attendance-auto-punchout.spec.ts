import { AttendanceService } from './attendance.service';

describe('AttendanceService 9:00 PM Automatic Punch-Out', () => {
  let records: any[];
  let mockPrisma: any;
  let attendanceService: AttendanceService;

  beforeEach(() => {
    records = [];

    mockPrisma = {
      attendance: {
        findMany: jest.fn(async ({ where }: any = {}) => {
          return records.filter((r) => {
            if (where?.check_in?.not === null && r.check_in === null) return false;
            if (where?.check_out === null && r.check_out !== null) return false;
            return true;
          });
        }),
        updateMany: jest.fn(async ({ where, data }: any) => {
          let count = 0;
          records = records.map((r) => {
            if (r.id === where.id && (where.check_out === undefined || r.check_out === where.check_out)) {
              count++;
              return { ...r, ...data };
            }
            return r;
          });
          return { count };
        }),
      },
    };

    attendanceService = new AttendanceService(mockPrisma);
  });

  it('does NOT punch out today active sessions before 9:00 PM server time', async () => {
    records.push({
      id: 'att-today-early',
      user_id: 'u1',
      date: new Date('2026-12-09T00:00:00.000Z'),
      check_in: new Date(2026, 11, 9, 9, 30, 0),
      check_out: null,
      location_in: '23.3441, 85.3096',
      location_out: null,
      status: 'PRESENT',
    });

    const beforeNinePm = new Date(2026, 11, 9, 20, 59, 0);
    const res = await attendanceService.autoPunchOutOpenSessions(beforeNinePm);

    expect(res.closedCount).toBe(0);
    expect(records[0].check_out).toBeNull();
  });

  it('closes active session at exact 9:00 PM server time without touching manually completed records or creating duplicates', async () => {
    const manualCheckOut = new Date(2026, 11, 9, 18, 15, 0);
    records.push(
      {
        id: 'att-forgot',
        user_id: 'u1',
        date: new Date('2026-12-09T00:00:00.000Z'),
        check_in: new Date(2026, 11, 9, 9, 15, 0),
        check_out: null,
        location_in: '23.3441, 85.3096',
        location_out: null,
        status: 'PRESENT',
      },
      {
        id: 'att-manual',
        user_id: 'u2',
        date: new Date('2026-12-09T00:00:00.000Z'),
        check_in: new Date(2026, 11, 9, 9, 0, 0),
        check_out: manualCheckOut,
        location_in: '23.3441, 85.3096',
        location_out: '23.3450, 85.3100',
        status: 'PRESENT',
      },
    );

    const atNinePm = new Date(2026, 11, 9, 21, 0, 0);
    const res = await attendanceService.autoPunchOutOpenSessions(atNinePm);

    expect(res.closedCount).toBe(1);
    expect(records).toHaveLength(2);

    // Forgotten session closed at 9:00 PM server time
    expect(records[0].check_out).toEqual(new Date(2026, 11, 9, 21, 0, 0, 0));
    expect(records[0].location_out).toBe('Auto Punch-Out (9:00 PM)');
    expect(records[0].status).toBe('PRESENT');

    // Manually completed record completely untouched
    expect(records[1].check_out).toEqual(manualCheckOut);
    expect(records[1].location_out).toBe('23.3450, 85.3100');

    // Re-running is idempotent
    const secondRes = await attendanceService.autoPunchOutOpenSessions(new Date(2026, 11, 9, 21, 5, 0));
    expect(secondRes.closedCount).toBe(0);
    expect(records).toHaveLength(2);
  });

  it('closes forgotten historical sessions (e.g., 17 Oct 2026 20:43) at 21:00:00 of their respective date', async () => {
    records.push({
      id: 'att-oct-17',
      user_id: 'u1',
      date: new Date('2026-10-17T00:00:00.000Z'),
      check_in: new Date(2026, 9, 17, 20, 43, 0),
      check_out: null,
      location_in: 'Remote / Field',
      location_out: null,
      status: 'PRESENT',
    });

    const dec9Morning = new Date(2026, 11, 9, 11, 46, 17);
    const res = await attendanceService.autoPunchOutOpenSessions(dec9Morning);

    expect(res.closedCount).toBe(1);
    expect(records[0].check_out).toEqual(new Date(2026, 9, 17, 21, 0, 0, 0));
    expect(records[0].location_out).toBe('Auto Punch-Out (9:00 PM)');
    const durationMinutes =
      (records[0].check_out.getTime() - records[0].check_in.getTime()) / (1000 * 60);
    expect(durationMinutes).toBe(17);
  });

  it('handles late night check-in after 9:00 PM safely without negative working hours', async () => {
    records.push({
      id: 'att-late',
      user_id: 'u3',
      date: new Date('2026-12-08T00:00:00.000Z'),
      check_in: new Date(2026, 11, 8, 21, 30, 0),
      check_out: null,
      location_in: 'Remote / Field',
      location_out: null,
      status: 'PRESENT',
    });

    // Same night at 22:00 -> do not prematurely close
    const sameNight = new Date(2026, 11, 8, 22, 0, 0);
    const resSameNight = await attendanceService.autoPunchOutOpenSessions(sameNight);
    expect(resSameNight.closedCount).toBe(0);
    expect(records[0].check_out).toBeNull();

    // Next day catch-up -> closes at 23:59:59 of Dec 8 (non-negative duration)
    const nextDay = new Date(2026, 11, 9, 9, 0, 0);
    const resNextDay = await attendanceService.autoPunchOutOpenSessions(nextDay);
    expect(resNextDay.closedCount).toBe(1);
    expect(records[0].check_out).toEqual(new Date(2026, 11, 8, 23, 59, 59, 0));
    expect(records[0].check_out.getTime()).toBeGreaterThan(records[0].check_in.getTime());
  });
});
