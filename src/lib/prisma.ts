import { PrismaClient } from '@prisma/client'

const getDatabaseUrl = () => {
  const url = process.env.DATABASE_URL;
  if (!url) return undefined;
  const separator = url.includes('?') ? '&' : '?';
  const params: string[] = [];
  if (!url.includes('connection_limit=')) params.push('connection_limit=20');
  if (!url.includes('pool_timeout=')) params.push('pool_timeout=30');
  if (!url.includes('connect_timeout=')) params.push('connect_timeout=30');
  return params.length > 0 ? `${url}${separator}${params.join('&')}` : url;
};

const prismaClientSingleton = () => {
  return new PrismaClient({
    datasources: {
      db: {
        url: getDatabaseUrl()
      }
    }
  })
}

const SCHEMA_VERSION = 'v18_export_inbound_inbox_backfill_20261212';

declare global {
  var prismaGlobal: undefined | ReturnType<typeof prismaClientSingleton>;
  var prismaSchemaVersion: undefined | string;
}

const prisma = (globalThis.prismaGlobal && globalThis.prismaSchemaVersion === SCHEMA_VERSION)
  ? globalThis.prismaGlobal
  : (() => {
      const client = prismaClientSingleton();
      // Cache unconditionally in both dev and production so warm serverless
      // workers share a single PrismaClient & connection pool across route chunks.
      globalThis.prismaGlobal = client;
      globalThis.prismaSchemaVersion = SCHEMA_VERSION;
      return client;
    })();

export { prisma }
export default prisma
