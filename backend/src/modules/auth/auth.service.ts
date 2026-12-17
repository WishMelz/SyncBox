import type { EntityManager } from 'typeorm';
import { matchCounter, openSecret, recoveryHash } from './totp';
import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { LoginDto, SetupDto } from './auth.dto';
import { hashPassword, verifyPassword } from './password';
import { EventBus } from '../../events/events.service';
import { PresenceTracker } from './presence.tracker';

export interface CurrentUser {
  id: string;
  username: string;
  name: string;
  createdAt: string;
  deviceId?: string | null;
}
interface UserRow {
  id: string;
  username: string;
  name: string;
  created_at: string;
  password_hash: string;
  totp_secret?: string | null;
  totp_last_counter?: number;
  recovery_hashes?: string | null;
}
export interface VerifiedSecurityProof {
  userId: string;
  passwordHash: string;
  totpSecretCipher: string | null;
  totpSecretPlain: string | null;
}
export const SESSION_SECONDS = 365 * 24 * 60 * 60;
export const SESSION_RENEW_INTERVAL_MS = 6 * 60 * 60 * 1000;
const MAX_TRACKED_SESSIONS = 10_000;
const DUMMY_PASSWORD_HASH = `${'0'.repeat(32)}:${'0'.repeat(128)}`;
export const tokenDigest = (token: string) => createHash('sha256').update(token).digest('hex');
const digest = tokenDigest;
const publicUser = (row: UserRow): CurrentUser => ({
  id: row.id,
  username: row.username,
  name: row.name,
  createdAt: row.created_at,
});

@Injectable()
export class AuthService {
  private readonly lastRenewed = new Map<string, number>();

  constructor(
    private readonly db: DatabaseService,
    private readonly events: EventBus,
    private readonly presence: PresenceTracker,
  ) {}

  async status() {
    const [row] = await this.db.query('SELECT COUNT(*) AS total FROM users');
    return { initialized: row.total > 0 };
  }
  async setup(dto: SetupDto) {
    if ((await this.status()).initialized)
      throw new ConflictException('初始化已完成，请使用已有账号登录');
    const passwordHash = await hashPassword(dto.password);
    const row: UserRow = {
      id: randomUUID(),
      username: dto.username,
      name: dto.username,
      created_at: new Date().toISOString(),
      password_hash: passwordHash,
    };
    const token = randomBytes(32).toString('hex');
    try {
      await this.db.transaction(async (manager) => {
        const [existing] = await manager.query('SELECT COUNT(*) AS total FROM users');
        if (existing.total > 0) throw new ConflictException('初始化已完成，请使用已有账号登录');
        await manager.query(
          'INSERT INTO users (id,email,name,password_hash,created_at,username) VALUES (?,?,?,?,?,?)',
          [row.id, row.username, row.name, row.password_hash, row.created_at, row.username],
        );
        await manager.query('INSERT INTO sessions (token_hash,user_id,expires_at) VALUES (?,?,?)', [
          digest(token),
          row.id,
          Date.now() + SESSION_SECONDS * 1000,
        ]);
      });
    } catch (error) {
      if (error instanceof Error && /UNIQUE constraint failed/.test(error.message)) {
        throw new ConflictException('初始化已完成，请使用已有账号登录');
      }
      throw error;
    }
    return {
      accessToken: token,
      tokenType: 'Bearer',
      expiresIn: SESSION_SECONDS,
      user: publicUser(row),
    };
  }

  async login(dto: LoginDto) {
    const rows: UserRow[] = await this.db.query(
      'SELECT * FROM users WHERE username = ? COLLATE NOCASE',
      [dto.username],
    );
    const row = rows[0];
    // Perform the same expensive password derivation for unknown accounts.
    const valid = await verifyPassword(dto.password, row?.password_hash ?? DUMMY_PASSWORD_HASH);
    if (!row || !valid) throw new UnauthorizedException('用户名或密码错误');
    // Complete the password step before asking for the second factor. No
    // session or login challenge is created until the verification code passes.
    if (row.totp_secret && !dto.code) {
      throw new UnauthorizedException({
        code: 'TWO_FACTOR_REQUIRED',
        message: '密码已验证，请输入验证器动态码或恢复码',
      });
    }
    // Decrypt TOTP secret outside the SQLite transaction to avoid holding write locks during scrypt.
    let totpSecretPlain: string | null = null;
    if (row.totp_secret) {
      try {
        totpSecretPlain = await openSecret(row.totp_secret, dto.password);
      } catch {
        throw new UnauthorizedException('用户名或密码错误');
      }
    }
    const proof: VerifiedSecurityProof = {
      userId: row.id,
      passwordHash: row.password_hash,
      totpSecretCipher: row.totp_secret ?? null,
      totpSecretPlain,
    };
    const token = randomBytes(32).toString('hex');
    const now = Date.now();
    await this.db.transaction(async (manager) => {
      await this.consumeSecurityProof(manager, proof, dto.code);
      await manager.query('DELETE FROM sessions WHERE expires_at <= ?', [now]);
      await manager.query('INSERT INTO sessions (token_hash,user_id,expires_at) VALUES (?,?,?)', [
        digest(token),
        row.id,
        now + SESSION_SECONDS * 1000,
      ]);
    });
    return {
      accessToken: token,
      tokenType: 'Bearer',
      expiresIn: SESSION_SECONDS,
      user: publicUser(row),
    };
  }

  async prepareSecurityVerification(
    id: string,
    password: string,
    code?: string,
  ): Promise<VerifiedSecurityProof> {
    const rows: UserRow[] = await this.db.query('SELECT * FROM users WHERE id=?', [id]);
    const row = rows[0];
    const valid = await verifyPassword(password, row?.password_hash ?? DUMMY_PASSWORD_HASH);
    if (!row || !valid) throw new UnauthorizedException('密码错误，请重试');
    let totpSecretPlain: string | null = null;
    if (row.totp_secret) {
      if (!code) {
        throw new UnauthorizedException({
          code: 'TWO_FACTOR_REQUIRED',
          message: '请输入验证器动态码或恢复码',
        });
      }
      try {
        totpSecretPlain = await openSecret(row.totp_secret, password);
      } catch {
        throw new UnauthorizedException('密码错误，请重试');
      }
    }
    return {
      userId: row.id,
      passwordHash: row.password_hash,
      totpSecretCipher: row.totp_secret ?? null,
      totpSecretPlain,
    };
  }

  async consumeSecurityProof(manager: EntityManager, proof: VerifiedSecurityProof, code?: string) {
    const [row] = await manager.query('SELECT * FROM users WHERE id=?', [proof.userId]);
    if (!row || row.password_hash !== proof.passwordHash) {
      throw new UnauthorizedException('密码错误，请重试');
    }
    const currentCipher = (row.totp_secret as string | null | undefined) ?? null;
    if (currentCipher !== proof.totpSecretCipher) {
      if (currentCipher && !code) {
        throw new UnauthorizedException({
          code: 'TWO_FACTOR_REQUIRED',
          message: '请输入验证器动态码或恢复码',
        });
      }
      throw new UnauthorizedException('安全状态已变更，请重试');
    }
    if (currentCipher) {
      if (!code || !proof.totpSecretPlain) {
        throw new UnauthorizedException({
          code: 'TWO_FACTOR_REQUIRED',
          message: '请输入验证器动态码或恢复码',
        });
      }
      const counter = matchCounter(proof.totpSecretPlain, code, row.totp_last_counter);
      if (counter !== null) {
        await manager.query('UPDATE users SET totp_last_counter=? WHERE id=?', [
          counter,
          proof.userId,
        ]);
      } else {
        const hashes: string[] = JSON.parse(row.recovery_hashes ?? '[]');
        const index = hashes.indexOf(recoveryHash(code));
        if (index < 0)
          throw new UnauthorizedException('动态码无效或已使用，请等待下一组动态码，或使用恢复码');
        hashes.splice(index, 1);
        await manager.query('UPDATE users SET recovery_hashes=? WHERE id=?', [
          JSON.stringify(hashes),
          proof.userId,
        ]);
      }
    }
    return row;
  }

  async validateSession(
    token: string,
    touchPresence = true,
    now = Date.now(),
  ): Promise<CurrentUser> {
    if (!/^[a-f0-9]{64}$/.test(token)) throw new UnauthorizedException('登录已失效，请重新登录');
    const hash = digest(token);
    const rows: (UserRow & { device_id: string | null; expires_at: number })[] =
      await this.db.query(
        `SELECT u.*, s.device_id, s.expires_at FROM users u JOIN sessions s ON s.user_id = u.id WHERE s.token_hash = ? AND s.expires_at > ?`,
        [hash, now],
      );
    const row = rows[0];
    if (!row) throw new UnauthorizedException('登录已失效，请重新登录');
    const targetExpiresAt = now + SESSION_SECONDS * 1000;
    if (targetExpiresAt - Number(row.expires_at) >= SESSION_RENEW_INTERVAL_MS) {
      await this.touchSession(hash, targetExpiresAt, now);
    }
    if (touchPresence && row.device_id) {
      await this.presence.touch(row.id, row.device_id, this.db);
    }
    return { ...publicUser(row), deviceId: row.device_id };
  }

  private async touchSession(tokenHash: string, targetExpiresAt: number, now: number) {
    const previous = this.lastRenewed.get(tokenHash);
    if (previous !== undefined && now - previous < SESSION_RENEW_INTERVAL_MS) {
      return;
    }
    if (!this.lastRenewed.has(tokenHash) && this.lastRenewed.size >= MAX_TRACKED_SESSIONS) {
      const oldest = this.lastRenewed.keys().next().value;
      if (oldest !== undefined) this.lastRenewed.delete(oldest);
    }
    this.lastRenewed.delete(tokenHash);
    this.lastRenewed.set(tokenHash, now);
    try {
      await this.db.query('UPDATE sessions SET expires_at = ? WHERE token_hash = ?', [
        targetExpiresAt,
        tokenHash,
      ]);
    } catch (error) {
      this.lastRenewed.delete(tokenHash);
      throw error;
    }
  }

  clearSessionCache() {
    this.lastRenewed.clear();
  }

  async authenticate(token: string): Promise<CurrentUser> {
    return this.validateSession(token, true);
  }

  async logout(token: string) {
    const hash = digest(token);
    this.lastRenewed.delete(hash);
    await this.db.query('DELETE FROM sessions WHERE token_hash = ?', [hash]);
    this.events.revokeByTokenHash(hash);
  }
}
