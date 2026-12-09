import { Injectable, BadRequestException, Logger, OnModuleInit } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class AttendanceService implements OnModuleInit {
  private readonly logger = new Logger(AttendanceService.name);

  constructor(private prisma: PrismaService) {}

  onModuleInit() {
    // Non-blocking startup catch-up for any missed 9:00 PM auto punch-outs
    setImmediate(() => {
      this.autoPunchOutOpenSessions().catch((err) => {
        this.logger.warn(
          `Startup attendance auto punch-out catch-up notice: ${err?.message || err}`,
        );
      });
    });
  }

  /**
   * Automatically closes any active employee attendance sessions at 9:00 PM (server time)
   * if the employee forgot to punch out. Never overwrites manually completed records.
   */
  @Cron('0 21 * * *')
  async autoPunchOutOpenSessions(now: Date = new Date()): Promise<{
    processed: number;
    closedCount: number;
  }> {
    const openSessions = await this.prisma.attendance.findMany({
      where: {
        check_in: { not: null },
        check_out: null,
      },
    });

    if (!openSessions || openSessions.length === 0) {
      return { processed: 0, closedCount: 0 };
    }

    let closedCount = 0;

    for (const session of openSessions) {
      if (!session.check_in || session.check_out) continue;

      const recordDate = new Date(session.date);
      if (isNaN(recordDate.getTime())) continue;

      // Prisma @db.Date values arrive as UTC midnight (YYYY-MM-DDT00:00:00.000Z)
      const year = recordDate.getUTCFullYear();
      const month = recordDate.getUTCMonth();
      const day = recordDate.getUTCDate();

      const ninePmServer = new Date(year, month, day, 21, 0, 0, 0);

      // Do not auto punch-out before 9:00 PM server time for that attendance date
      if (now.getTime() < ninePmServer.getTime()) {
        continue;
      }

      const checkInTime = new Date(session.check_in);
      let punchOutTime = ninePmServer;

      // If employee punched in after 9:00 PM, close at end of that day only once the day has passed
      if (checkInTime.getTime() > ninePmServer.getTime()) {
        const endOfDayServer = new Date(year, month, day, 23, 59, 59, 0);
        if (now.getTime() <= endOfDayServer.getTime()) {
          continue;
        }
        punchOutTime = endOfDayServer;
      }

      try {
        const updateResult = await this.prisma.attendance.updateMany({
          where: {
            id: session.id,
            check_out: null,
          },
          data: {
            check_out: punchOutTime,
            ...(session.location_out
              ? {}
              : { location_out: 'Auto Punch-Out (9:00 PM)' }),
          },
        });

        if (updateResult.count > 0) {
          closedCount++;
        }
      } catch (err: any) {
        this.logger.error(
          `Failed auto punch-out for attendance ${session.id}: ${err?.message || err}`,
        );
      }
    }

    if (closedCount > 0) {
      this.logger.log(
        `[AttendanceAutoPunchOut] Automatically punched out ${closedCount} open attendance session(s) at 9:00 PM server time.`,
      );
    }

    return { processed: openSessions.length, closedCount };
  }

  async checkIn(userId: string, location?: string) {
    const now = new Date();
    const dateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const dateObj = new Date(dateStr);

    const existing = await this.prisma.attendance.findUnique({
      where: {
        user_id_date: {
          user_id: userId,
          date: dateObj,
        },
      },
    });

    if (existing) {
      throw new BadRequestException('Already checked in for today');
    }

    return this.prisma.attendance.create({
      data: {
        user_id: userId,
        date: dateObj,
        check_in: new Date(),
        location_in: location,
        status: 'PRESENT',
      },
    });
  }

  async checkOut(userId: string, location?: string) {
    const now = new Date();
    const dateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const dateObj = new Date(dateStr);

    const existing = await this.prisma.attendance.findUnique({
      where: {
        user_id_date: {
          user_id: userId,
          date: dateObj,
        },
      },
    });

    if (!existing) {
      throw new BadRequestException('No check-in record found for today');
    }

    if (existing.check_out) {
      throw new BadRequestException('Already checked out for today');
    }

    return this.prisma.attendance.update({
      where: { id: existing.id },
      data: {
        check_out: new Date(),
        location_out: location,
      },
    });
  }

  async getAttendance(userId: string) {
    return this.prisma.attendance.findMany({
      where: { user_id: userId },
      orderBy: { date: 'desc' },
    });
  }

  async getAllAttendance() {
    return this.prisma.attendance.findMany({
      include: { user: true },
      orderBy: { date: 'desc' },
    });
  }
}
