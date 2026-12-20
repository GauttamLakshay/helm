import { safeStorage } from 'electron';
import type { SaveProviderConfigInput } from '../shared/ipc';
import { PROVIDER_CATALOG } from '../shared/providers';
import type { ProviderCredentialStatus, ProviderId } from '../shared/types';
import type { HelmDB } from '../backend/db';
import type { SecretVaultBackend } from '../backend/service';

function makeHint(secret: string | null): string | null {
  if (!secret) return null;
  if (secret.length <= 6) return '••••••';
  return `${secret.slice(0, 3)}••••${secret.slice(-4)}`;
}

/**
 * OS-backed credential vault using Electron `safeStorage` (Windows DPAPI).
 * Never persists plaintext API keys. If OS encryption is unavailable, refuses
 * to write secrets to disk and keeps them strictly in volatile process memory.
 */
export class ElectronSecretVault implements SecretVaultBackend {
  private readonly volatileKeys = new Map<ProviderId, string>();
  private constructor(
    private readonly db: HelmDB,
    public readonly encryptionBackend: 'os-safestorage' | 'memory-only' | 'unavailable'
  ) {}

  static async create(db: HelmDB): Promise<ElectronSecretVault> {
    let available = false;
    try {
      const ss = safeStorage as unknown as {
        isAsyncEncryptionAvailable?: () => Promise<boolean>;
        isEncryptionAvailable: () => boolean;
      };
      available = ss.isAsyncEncryptionAvailable
        ? await ss.isAsyncEncryptionAvailable()
        : ss.isEncryptionAvailable();
    } catch {
      available = false;
    }
    return new ElectronSecretVault(db, available ? 'os-safestorage' : 'memory-only');
  }

  private async encrypt(plain: string): Promise<string> {
    const ss = safeStorage as unknown as {
      encryptStringAsync?: (value: string) => Promise<Buffer>;
      encryptString: (value: string) => Buffer;
    };
    const buf = ss.encryptStringAsync
      ? await ss.encryptStringAsync(plain)
      : ss.encryptString(plain);
    return buf.toString('base64');
  }

  private decrypt(cipherB64: string): string {
    const buf = Buffer.from(cipherB64, 'base64');
    return safeStorage.decryptString(buf);
  }

  getStatus(providerId: ProviderId): ProviderCredentialStatus {
    const row = this.db.getEncryptedSecret(providerId);
    const volatile = this.volatileKeys.get(providerId) ?? null;
    const hasSecret = Boolean(row?.cipherB64 || volatile);
    return {
      providerId,
      hasSecret,
      secretHint: volatile ? makeHint(volatile) : row?.hint ?? null,
      baseUrl: row?.baseUrl ?? null,
      encryptionBackend: row?.cipherB64 ? 'os-safestorage' : this.encryptionBackend,
      updatedAt: row?.updatedAt ?? null,
    };
  }

  listStatuses(): ProviderCredentialStatus[] {
    return PROVIDER_CATALOG.map((p) => this.getStatus(p.id));
  }

  async save(input: SaveProviderConfigInput): Promise<ProviderCredentialStatus> {
    const existing = this.db.getEncryptedSecret(input.providerId);
    let cipherB64 = existing?.cipherB64 ?? null;
    let hint = existing?.hint ?? null;
    let backend = this.encryptionBackend;

    if (input.clearApiKey) {
      cipherB64 = null;
      hint = null;
      this.volatileKeys.delete(input.providerId);
    } else if (typeof input.apiKey === 'string' && input.apiKey.trim().length > 0) {
      const clean = input.apiKey.trim();
      hint = makeHint(clean);
      if (this.encryptionBackend === 'os-safestorage') {
        cipherB64 = await this.encrypt(clean);
        backend = 'os-safestorage';
        this.volatileKeys.delete(input.providerId);
      } else {
        // Refuse silent plaintext storage on disk.
        cipherB64 = null;
        backend = 'memory-only';
        this.volatileKeys.set(input.providerId, clean);
      }
    }

    const baseUrl = input.baseUrl !== undefined ? (input.baseUrl.trim() || null) : existing?.baseUrl ?? null;

    this.db.upsertEncryptedSecret({
      providerId: input.providerId,
      cipherB64,
      hint,
      baseUrl,
      encryptionBackend: backend,
    });

    return this.getStatus(input.providerId);
  }

  revoke(providerId: ProviderId): ProviderCredentialStatus {
    this.volatileKeys.delete(providerId);
    this.db.deleteEncryptedSecret(providerId);
    return this.getStatus(providerId);
  }

  getDecrypted(providerId: ProviderId): { apiKey: string | null; baseUrl: string | null } {
    const row = this.db.getEncryptedSecret(providerId);
    let apiKey: string | null = this.volatileKeys.get(providerId) ?? null;
    if (!apiKey && row?.cipherB64 && this.encryptionBackend === 'os-safestorage') {
      try {
        apiKey = this.decrypt(row.cipherB64);
      } catch {
        apiKey = null;
      }
    }
    return {
      apiKey,
      baseUrl: row?.baseUrl ?? null,
    };
  }
}
