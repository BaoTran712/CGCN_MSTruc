import { createHash, randomUUID } from 'node:crypto';
import { query, execute, transaction } from '../utils/db.js';
import { redactSensitive } from '../utils/logger.js';

export const GENESIS_AUDIT_HASH = '0'.repeat(64);

function computeLegacyAuditEntryHash(prevHash, entry) {
  const canonical = [
    String(prevHash || GENESIS_AUDIT_HASH),
    String(entry.id || ''),
    String(entry.eventType || entry.event_type || ''),
    String(entry.outcome || 'SUCCESS'),
    String(entry.actorId || entry.actor_id || ''),
    String(entry.actorEmail || entry.actor_email || ''),
    String(entry.resourceType || entry.resource_type || ''),
    String(entry.resourceId || entry.resource_id || ''),
    String(entry.ipAddress || entry.ip_address || ''),
  ].join('|');
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

function normalizeAuditTimestamp(val) {
  if (!val) return '';
  const d = val instanceof Date ? val : new Date(val);
  return Number.isNaN(d.getTime()) ? String(val) : d.toISOString().slice(0, 19) + 'Z';
}

function normalizeAuditMetadata(val) {
  if (val === null || val === undefined || val === '') return '';
  if (typeof val === 'string') {
    try {
      return JSON.stringify(JSON.parse(val));
    } catch {
      return val;
    }
  }
  return JSON.stringify(val);
}

export function computeAuditEntryHash(prevHash, entry) {
  const created = normalizeAuditTimestamp(entry.createdAt || entry.created_at);
  const meta = normalizeAuditMetadata(entry.metadata);
  const canonical = [
    String(prevHash || GENESIS_AUDIT_HASH),
    String(entry.id || ''),
    String(entry.eventType || entry.event_type || ''),
    String(entry.outcome || 'SUCCESS'),
    String(entry.actorId || entry.actor_id || ''),
    String(entry.actorEmail || entry.actor_email || ''),
    String(entry.resourceType || entry.resource_type || ''),
    String(entry.resourceId || entry.resource_id || ''),
    String(entry.ipAddress || entry.ip_address || ''),
    ...(created || meta ? [created, meta] : []),
  ].join('|');
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export function verifyAuditChain(rows = []) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return { valid: true, totalChecked: 0, brokenAtId: null, reason: null };
  }
  let expectedPrev = GENESIS_AUDIT_HASH;
  for (const row of rows) {
    const prevHash = String(row.prev_hash || row.prevHash || '');
    const entryHash = String(row.entry_hash || row.entryHash || '');
    if (prevHash !== expectedPrev) {
      return {
        valid: false,
        totalChecked: rows.length,
        brokenAtId: row.id,
        reason: `Chuỗi liên kết prev_hash bị đứt tại bản ghi ${row.id}.`,
      };
    }
    const recomputed = computeAuditEntryHash(prevHash, row);
    const recomputedLegacy = computeLegacyAuditEntryHash(prevHash, row);
    if (recomputed !== entryHash && recomputedLegacy !== entryHash) {
      return {
        valid: false,
        totalChecked: rows.length,
        brokenAtId: row.id,
        reason: `Nội dung bản ghi ${row.id} không khớp mã băm SHA-256 (có dấu hiệu chỉnh sửa trái phép).`,
      };
    }
    expectedPrev = entryHash;
  }
  return { valid: true, totalChecked: rows.length, brokenAtId: null, reason: null };
}

function extractIp(req) {
  return String(req?.ip || req?.socket?.remoteAddress || '').slice(0, 45) || null;
}

export const securityAuditService = {
  async recordEvent({
    req = null,
    actor = null,
    eventType,
    resourceType = null,
    resourceId = null,
    outcome = 'SUCCESS',
    metadata = null,
  }) {
    if (!eventType) return null;
    const id = `sec-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
    const ipAddress = extractIp(req);
    const userAgent = req?.headers?.['user-agent'] ? String(req.headers['user-agent']).slice(0, 500) : null;
    const requestId = req?.requestId || req?.headers?.['x-request-id'] || null;
    const effectiveActor = actor || req?.user || null;
    const safeOutcome = ['SUCCESS', 'FAILURE', 'DENIED'].includes(outcome) ? outcome : 'SUCCESS';
    const safeMetadata = metadata ? JSON.stringify(redactSensitive(metadata)) : null;

    try {
      const createdAtDate = new Date();
      const createdAtSql = createdAtDate.toISOString().slice(0, 19).replace('T', ' ');
      return await transaction(async () => {
        const [lockRow] = await query("SELECT GET_LOCK('ctump_sec_audit_chain', 5) AS locked");
        const acquired = Number(lockRow?.locked) === 1;
        try {
          const [latest] = await query(
            'SELECT entry_hash FROM security_audit_logs ORDER BY created_at DESC, id DESC LIMIT 1'
          );
          const prevHash = latest?.entry_hash || GENESIS_AUDIT_HASH;
          const entry = {
            id,
            eventType,
            outcome: safeOutcome,
            actorId: effectiveActor?.id || null,
            actorEmail: effectiveActor?.email || null,
            resourceType,
            resourceId,
            ipAddress,
            metadata: safeMetadata,
            createdAt: createdAtDate,
          };
          const entryHash = computeAuditEntryHash(prevHash, entry);
          await execute(
            `INSERT INTO security_audit_logs
              (id, request_id, ip_address, user_agent, actor_id, actor_email, actor_role,
               event_type, resource_type, resource_id, outcome, metadata, prev_hash, entry_hash, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              id,
              requestId ? String(requestId).slice(0, 64) : null,
              ipAddress,
              userAgent,
              entry.actorId,
              entry.actorEmail,
              effectiveActor?.role || null,
              eventType,
              resourceType,
              resourceId ? String(resourceId).slice(0, 100) : null,
              safeOutcome,
              safeMetadata,
              prevHash,
              entryHash,
              createdAtSql,
            ]
          );
          return { id, prevHash, entryHash };
        } finally {
          if (acquired) {
            await query("SELECT RELEASE_LOCK('ctump_sec_audit_chain')");
          }
        }
      });
    } catch {
      return null;
    }
  },

  async listRecent(limit = 100) {
    const safeLimit = Math.min(500, Math.max(1, Number(limit) || 100));
    const rows = await query(
      `SELECT * FROM security_audit_logs ORDER BY created_at DESC, id DESC LIMIT ${safeLimit}`
    );
    return rows.map((row) => ({
      id: row.id,
      requestId: row.request_id,
      ipAddress: row.ip_address,
      userAgent: row.user_agent,
      actorId: row.actor_id,
      actorEmail: row.actor_email,
      actorRole: row.actor_role,
      eventType: row.event_type,
      resourceType: row.resource_type,
      resourceId: row.resource_id,
      outcome: row.outcome,
      metadata: typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata,
      prevHash: row.prev_hash,
      entryHash: row.entry_hash,
      createdAt: row.created_at ? new Date(row.created_at).toISOString() : null,
    }));
  },

  async verifyStoredChain() {
    const rows = await query('SELECT * FROM security_audit_logs ORDER BY created_at ASC, id ASC');
    return verifyAuditChain(rows);
  },
};
