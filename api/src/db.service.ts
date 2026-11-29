import { Injectable, OnModuleDestroy } from '@nestjs/common';
import pg from 'pg';

@Injectable()
export class DbService implements OnModuleDestroy {
  // one connection pool for the whole app
  readonly pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

  async onModuleDestroy() {
    await this.pool.end();
  }
}
