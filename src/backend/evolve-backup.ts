import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto';
import { open, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gzip, gunzip } from 'node:zlib';
import { z } from 'zod';
import { MAX_PAYLOAD, snapshotV1Schema, type EvolveStore, type Snapshot } from './evolve';
import { revisionBackupSchema } from './forge';

const magicV1 = Buffer.from('HELM-EVOLVE-1\n');
const magicV2 = Buffer.from('HELM-EVOLVE-2\n');
const snapshotV2Schema = z.strictObject({
  version: z.literal(2),
  project: z.string().max(4096),
  created: z.iso.datetime(),
  entries: snapshotV1Schema.shape.entries,
  skillRevisions: z.array(revisionBackupSchema),
}).refine((data) => {
  const seen = new Set<string>();
  const activeCount = new Map<string, number>();
  for (const rev of data.skillRevisions) {
    const key = `${rev.skillDigest}:${rev.version}`;
    if (seen.has(key)) return false;
    seen.add(key);
    if (rev.isActive) {
      const next = (activeCount.get(rev.skillDigest) ?? 0) + 1;
      if (next > 1) return false;
      activeCount.set(rev.skillDigest, next);
    }
  }
  return true;
}, { message: 'Backup contains duplicate or conflicting skill revisions.' });
const maxFile = MAX_PAYLOAD + 1024 * 1024;
export function checkPassword(value: string) {
  if (typeof value !== 'string' || value.trim().length < 12 || value.length > 512)
    throw new Error('Use a passphrase of 12 to 512 characters.');
}

function keyFor(password: string, salt: Buffer) {
  checkPassword(password);
  return new Promise<Buffer>((resolve,reject) => {
    scrypt(password,salt,32,{ N: 65536, r: 8, p: 2, maxmem: 96 * 1024 * 1024 },
      (err,key) => err ? reject(err) : resolve(key));
  });
}

async function encode(data: Snapshot, password: string) {
  const header = data.version === 2 ? magicV2 : magicV1;
  const salt = randomBytes(16);
  const nonce = randomBytes(12);
  const json = Buffer.from(JSON.stringify(data));
  if (json.length > MAX_PAYLOAD) throw new Error('Backup exceeds 64 MiB.');
  const compressed = await promisify(gzip)(json);
  const key = await keyFor(password,salt);
  try {
    const cipher = createCipheriv('aes-256-gcm',key,nonce);
    cipher.setAAD(header);
    return Buffer.concat([header,salt,nonce,cipher.update(compressed),cipher.final(),cipher.getAuthTag()]);
  } finally { key.fill(0); }
}

export async function readBackup(file: string, password: string): Promise<Snapshot> {
  const handle = await open(file,'r');
  let bytes: Buffer;
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > maxFile || stat.size <= magicV1.length+44)
      throw new Error('Invalid backup size.');
    bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes,offset,bytes.length-offset,offset);
      if (!bytesRead) throw new Error('Incomplete backup.');
      offset += bytesRead;
    }
  } finally { await handle.close(); }
  const isV2 = bytes.subarray(0, magicV2.length).equals(magicV2);
  const isV1 = !isV2 && bytes.subarray(0, magicV1.length).equals(magicV1);
  if (!isV1 && !isV2) throw new Error('Unsupported Evolve backup.');
  const header = isV2 ? magicV2 : magicV1;
  const payload = bytes.subarray(header.length);
  const key = await keyFor(password,payload.subarray(0,16));
  try {
    const decipher = createDecipheriv('aes-256-gcm',key,payload.subarray(16,28));
    decipher.setAAD(header);
    decipher.setAuthTag(payload.subarray(-16));
    const compressed = Buffer.concat([decipher.update(payload.subarray(28,-16)),decipher.final()]);
    const json = await promisify(gunzip)(compressed,{ maxOutputLength:MAX_PAYLOAD });
    const parsed = JSON.parse(json.toString('utf8'));
    return isV2 ? snapshotV2Schema.parse(parsed) : snapshotV1Schema.parse(parsed);
  } catch {
    throw new Error('Incorrect passphrase or damaged backup. No entries were changed.');
  } finally { key.fill(0); }
}

// Only publish the final name after syncing, authenticating and validating the staged file.
export async function saveBackup(store: EvolveStore, project: string, folder: string, password: string, secret?: string) {
  checkPassword(password);
  const { revision } = store.settings(project);
  const snapshot = store.snapshot(project);
  const data = await encode(snapshot,password);
  const name = 'Helm-'+snapshot.created.replace(/[:.]/g,'-')+'-'+randomBytes(8).toString('hex')+'.helmevolve';
  const file = join(folder,name);
  const temp = file+'.partial';
  const handle = await open(temp,'wx',0o600);
  try {
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally { await handle.close(); }
    const copy = await readBackup(temp,password);
    const expectedRevs = snapshot.version === 2 ? snapshot.skillRevisions.length : 0;
    const copiedRevs = copy.version === 2 ? copy.skillRevisions.length : 0;
    if (copy.version !== snapshot.version || copy.entries.length !== snapshot.entries.length || copiedRevs !== expectedRevs) {
      throw new Error('Backup validation failed.');
    }
    store.settings(project); // The project might have been removed during encryption.
    await rename(temp,file);
  } catch (e) {
    await unlink(temp).catch(()=>{});
    throw e;
  }
  store.saved(project,revision,snapshot.created,secret ? {folder,secret} : undefined);
  return name;
}

export async function runDaily(store: EvolveStore, unlock: (secret:string)=>string | Promise<string>, now = Date.now()) {
  for (const project of store.due(new Date(now - 86400000).toISOString())) {
    try {
      const { folder, secret } = store.settings(project);
      if (folder && secret) await saveBackup(store,project,folder,await unlock(secret),secret);
    } catch {
      store.failed(project);
    }
  }
}
