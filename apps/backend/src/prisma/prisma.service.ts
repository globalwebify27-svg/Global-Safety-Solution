import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { withAccelerate } from '@prisma/extension-accelerate';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  private _extendedClient: any;

  constructor() {
    super();
    const dbUrl = process.env.DATABASE_URL || '';
    if (dbUrl.startsWith('prisma://')) {
      this._extendedClient = this.$extends(withAccelerate());
      
      return new Proxy(this, {
        get(target, prop, receiver) {
          if (Reflect.has(target._extendedClient, prop)) {
            return Reflect.get(target._extendedClient, prop, receiver);
          }
          return Reflect.get(target, prop, receiver);
        },
      });
    }
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}

