import mysql from 'mysql2/promise';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { dbConfig } from '../config/database.js';
import { config } from '../utils/config.js';
import { projectRoot } from '../config/env.js';

export const ENCRYPTED_BACKUP_FORMAT = 'ctump-encrypted-backup-v1';

export function encryptBackupContent(plaintext, secret) {
  if (typeof secret !== 'string' || secret.trim().length < 16) {
    throw new Error('Khóa mã hóa bản sao lưu (BACKUP_ENCRYPTION_KEY) phải có tối thiểu 16 ký tự.');
  }
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = scryptSync(secret.trim(), salt, 32);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify(
    {
      format: ENCRYPTED_BACKUP_FORMAT,
      cipher: 'aes-256-gcm',
      createdAt: new Date().toISOString(),
      salt: salt.toString('hex'),
      iv: iv.toString('hex'),
      tag: tag.toString('hex'),
      ciphertext: encrypted.toString('base64'),
    },
    null,
    2
  );
}

export function decryptBackupContent(rawContent, secret) {
  const parsed = typeof rawContent === 'string' ? JSON.parse(rawContent) : rawContent;
  if (!parsed || parsed.format !== ENCRYPTED_BACKUP_FORMAT) {
    return typeof rawContent === 'string' ? rawContent : JSON.stringify(rawContent);
  }
  if (typeof secret !== 'string' || !secret.trim()) {
    throw new Error('Bản sao lưu đã được mã hóa AES-256-GCM. Vui lòng cung cấp BACKUP_ENCRYPTION_KEY để giải mã.');
  }
  const salt = Buffer.from(parsed.salt, 'hex');
  const iv = Buffer.from(parsed.iv, 'hex');
  const tag = Buffer.from(parsed.tag, 'hex');
  const ciphertext = Buffer.from(parsed.ciphertext, 'base64');
  const key = scryptSync(secret.trim(), salt, 32);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

export function readSnapshotFile(filePath, secret = config.backupEncryptionKey) {
  const resolved = path.resolve(filePath);
  const raw = fs.readFileSync(resolved, 'utf8');
  const shaPath = path.join(path.dirname(resolved), 'database.sha256');
  if (fs.existsSync(shaPath)) {
    const expected = fs.readFileSync(shaPath, 'utf8').trim();
    const actual = createHash('sha256').update(raw).digest('hex');
    if (actual !== expected) throw new Error('Checksum backup không khớp.');
  }
  const parsed = JSON.parse(raw);
  if (parsed?.format === ENCRYPTED_BACKUP_FORMAT) {
    return JSON.parse(decryptBackupContent(parsed, secret));
  }
  return parsed;
}

export const identifier = value => {
  if (!/^[A-Za-z0-9_]+$/.test(value)) throw new Error('Tên database/bảng không hợp lệ.');
  return String.fromCharCode(96) + value + String.fromCharCode(96);
};
export async function maintenanceConnection(database = dbConfig.database) {
  const connection = await mysql.createConnection({
    host: dbConfig.host, port: dbConfig.port, user: dbConfig.user,
    password: dbConfig.password, database, charset: 'utf8mb4',
    timezone: 'Z', dateStrings: true, connectTimeout: 5000,
  });
  await connection.query("SET time_zone = '+00:00'");
  return connection;
}
export async function snapshotDatabase(connection, { copyUploads = true, encryptionKey = config.backupEncryptionKey } = {}) {
  await connection.query("SET time_zone = '+00:00'");
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const [database] = await connection.query('SELECT DATABASE() AS name');
  const directory = path.join(projectRoot, 'backups', database[0].name + '-' + stamp);
  fs.mkdirSync(directory, { recursive: true });
  const snapshot = { database: database[0].name, createdAt: new Date().toISOString(), timezone:'+00:00', tables: {} };
  await connection.query('START TRANSACTION WITH CONSISTENT SNAPSHOT');
  try {
    const [tables] = await connection.query('SHOW FULL TABLES WHERE Table_type = ?', ['BASE TABLE']);
    for (const row of tables) {
      const name = Object.values(row)[0];
      const [ddl] = await connection.query('SHOW CREATE TABLE ' + identifier(name));
      const [rows] = await connection.query('SELECT * FROM ' + identifier(name));
      snapshot.tables[name] = { create: ddl[0]['Create Table'], rows };
    }
    await connection.commit();
  } catch (error) { await connection.rollback(); throw error; }
  const plainJson = JSON.stringify(snapshot, null, 2);
  const useEncryption = typeof encryptionKey === 'string' && encryptionKey.trim().length >= 16;
  const persistedContent = useEncryption ? encryptBackupContent(plainJson, encryptionKey) : plainJson;
  const file = path.join(directory, useEncryption ? 'database.enc.json' : 'database.json');
  fs.writeFileSync(file, persistedContent, { mode: 0o600 });
  fs.writeFileSync(path.join(directory, 'database.sha256'), createHash('sha256').update(persistedContent).digest('hex'));
  if (copyUploads && fs.existsSync(config.uploadDir)) fs.cpSync(config.uploadDir, path.join(directory, 'uploads'), { recursive: true, errorOnExist: true });
  return { file, encrypted: useEncryption, directory, snapshot };
}
export async function restoreIntoEmptyDatabase(connection, snapshot) {
  const [existing] = await connection.query('SHOW TABLES');
  if (existing.length) throw new Error('Chỉ được phục hồi vào database trống.');
  if (!/^[+-][0-9]{2}:[0-9]{2}$/.test(snapshot.timezone || '')) throw new Error('Backup không có múi giờ hợp lệ.');
  await connection.query('SET time_zone = ?', [snapshot.timezone]);
  await connection.query('SET FOREIGN_KEY_CHECKS = 0');
  try {
    for (const table of Object.values(snapshot.tables)) await connection.query(table.create);
    for (const [name, table] of Object.entries(snapshot.tables)) {
      for (const row of table.rows) {
        const keys = Object.keys(row);
        const values = keys.map(key => {
          const value = row[key];
          if (value?.type === 'Buffer' && Array.isArray(value.data)) return Buffer.from(value.data);
          return value && typeof value === 'object' ? JSON.stringify(value) : value;
        });
        await connection.query('INSERT INTO ' + identifier(name) + ' (' + keys.map(identifier).join(',') + ') VALUES (' + keys.map(() => '?').join(',') + ')', values);
      }
    }
  } finally { await connection.query('SET FOREIGN_KEY_CHECKS = 1'); }
}
