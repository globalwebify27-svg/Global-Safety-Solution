import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class NotificationsService {
  constructor(private prisma: PrismaService) {}

  async create(data: {
    user_id: string;
    title: string;
    message: string;
    type?: string;
    link?: string;
  }) {
    return this.prisma.notification.create({
      data: {
        ...data,
        type: data.type || 'INFO',
      },
    });
  }

  async findAll(userId: string) {
    return this.prisma.notification.findMany({
      where: { user_id: userId },
      orderBy: { created_at: 'desc' },
      take: 50,
    });
  }

  async markAsRead(id: string) {
    return this.prisma.notification.update({
      where: { id },
      data: { is_read: true },
    });
  }

  async markAllAsRead(userId: string) {
    return this.prisma.notification.updateMany({
      where: { user_id: userId, is_read: false },
      data: { is_read: true },
    });
  }

  async remove(id: string) {
    return this.prisma.notification.delete({ where: { id } });
  }

  // Helper for broadcast strictly to active admin roles
  async notifyAdmins(
    title: string,
    message: string,
    type: string = 'INFO',
    link?: string,
  ) {
    const admins = await this.prisma.user.findMany({
      where: {
        is_active: true,
        OR: [
          { email: { in: ['admin@globalsafety.com', 'amrvbloggers@gmail.com'] } },
          {
            roles: {
              some: {
                role: {
                  name: { in: ['SUPER_ADMIN', 'ADMIN', 'ORGANIZATION_ADMIN', 'OFFICE_ADMIN'] },
                },
              },
            },
          },
        ],
      },
      select: { id: true },
    });

    for (const admin of admins) {
      await this.create({
        user_id: admin.id,
        title,
        message,
        type,
        link,
      });
    }
  }

  async notifyUser(
    user_id: string,
    title: string,
    message: string,
    type: string = 'INFO',
    link?: string,
  ) {
    return this.create({
      user_id,
      title,
      message,
      type,
      link,
    });
  }
}
