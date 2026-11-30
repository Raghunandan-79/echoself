import path from "node:path";
import fs from "node:fs/promises";
import { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { env } from "../config/env.js";

export interface ObjectHead {
  size: number;
}

export interface StorageDriver {
  presignPut(key: string, mimeType: string, expiresInSec: number): Promise<string>;
  presignGet(key: string, expiresInSec: number, downloadName?: string): Promise<string>;
  putObject(key: string, body: Buffer, mimeType?: string): Promise<void>;
  getObject(key: string): Promise<Buffer>;
  headObject(key: string): Promise<ObjectHead | null>;
  deleteObject(key: string): Promise<void>;
}

function assertSafeKey(key: string): string {
  if (!key || key.includes("..") || path.isAbsolute(key) || key.includes("\\")) {
    throw new Error(`Invalid storage object key: ${key}`);
  }
  return key;
}

/* ---------- Local filesystem driver (development only) ---------- */

const localRoot = path.resolve(env.STORAGE_LOCAL_DIR);

export function resolveLocalObjectPath(key: string): string {
  const safe = assertSafeKey(key);
  const full = path.resolve(localRoot, safe);
  if (!full.startsWith(localRoot + path.sep)) {
    throw new Error(`Invalid storage object key: ${key}`);
  }
  return full;
}

class LocalDriver implements StorageDriver {
  async presignPut(): Promise<string> {
    throw new Error("presignPut is not supported by the local storage driver");
  }
  async presignGet(): Promise<string> {
    throw new Error("presignGet is not supported by the local storage driver");
  }
  async putObject(key: string, body: Buffer): Promise<void> {
    const file = resolveLocalObjectPath(key);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, body);
  }
  async getObject(key: string): Promise<Buffer> {
    return fs.readFile(resolveLocalObjectPath(key));
  }
  async headObject(key: string): Promise<ObjectHead | null> {
    try {
      const stat = await fs.stat(resolveLocalObjectPath(key));
      return stat.isFile() ? { size: stat.size } : null;
    } catch {
      return null;
    }
  }
  async deleteObject(key: string): Promise<void> {
    await fs.rm(resolveLocalObjectPath(key), { force: true });
  }
}

/* ---------- Cloudflare R2 driver (S3-compatible) ---------- */

class R2Driver implements StorageDriver {
  private client: S3Client;
  private bucket: string;

  constructor() {
    this.bucket = env.R2_BUCKET_NAME;
    this.client = new S3Client({
      region: "auto",
      endpoint: env.R2_ENDPOINT || undefined,
      credentials: {
        accessKeyId: env.R2_ACCESS_KEY_ID,
        secretAccessKey: env.R2_SECRET_ACCESS_KEY,
      },
    });
  }

  async presignPut(key: string, mimeType: string, expiresInSec: number): Promise<string> {
    const cmd = new PutObjectCommand({
      Bucket: this.bucket,
      Key: assertSafeKey(key),
      ContentType: mimeType,
    });
    return getSignedUrl(this.client, cmd, { expiresIn: expiresInSec });
  }

  async presignGet(key: string, expiresInSec: number, downloadName?: string): Promise<string> {
    const cmd = new GetObjectCommand({
      Bucket: this.bucket,
      Key: assertSafeKey(key),
      ...(downloadName
        ? { ResponseContentDisposition: `attachment; filename="${downloadName.replace(/[^\w.\-]/g, "_")}"` }
        : {}),
    });
    return getSignedUrl(this.client, cmd, { expiresIn: expiresInSec });
  }

  async putObject(key: string, body: Buffer, mimeType?: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: assertSafeKey(key),
        Body: body,
        ContentType: mimeType,
      }),
    );
  }

  async getObject(key: string): Promise<Buffer> {
    const res = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: assertSafeKey(key) }),
    );
    const bytes = await res.Body?.transformToByteArray();
    if (!bytes) throw new Error(`Empty object body for key ${key}`);
    return Buffer.from(bytes);
  }

  async headObject(key: string): Promise<ObjectHead | null> {
    try {
      const res = await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: assertSafeKey(key) }),
      );
      return { size: res.ContentLength ?? 0 };
    } catch (err) {
      const status = (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      const name = (err as { name?: string }).name;
      if (status === 404 || status === 403 || name === "NotFound" || name === "NoSuchKey") return null;
      throw err;
    }
  }

  async deleteObject(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: assertSafeKey(key) }),
    );
  }
}

export const storageDriverName = env.STORAGE_DRIVER;
export const storage: StorageDriver =
  env.STORAGE_DRIVER === "r2" ? new R2Driver() : new LocalDriver();
