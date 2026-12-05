import { createHash } from 'node:crypto';

export function fingerprint(
  tenantId: string,
  { service, check, region }: { service: string; check: string; region: string },
): string {
  return createHash('sha256')
    .update(`${tenantId}|${service}|${check}|${region}`)
    .digest('hex')
    .slice(0, 32);
}

export function correlationKey(
  tenantId: string,
  { service, region }: { service: string; region: string },
): string {
  return `${tenantId}|${service}|${region}`;
}
