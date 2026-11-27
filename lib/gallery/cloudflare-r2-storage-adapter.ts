import { createHash } from "node:crypto";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

import {
  type GalleryDurableObjectMetadata,
  type GalleryDurableObjectMutation,
  type GalleryDurableObjectObservation,
  type GalleryDurableObjectRead,
  type GalleryDurableStorageAdapter,
  galleryDurableStorageReceipt,
} from "./durable-storage.ts";

export const CLOUDFLARE_R2_ADAPTER_KEY = "cloudflare-r2-s3-v1";

export type CloudflareR2Configuration = Readonly<{
  accountId: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}>;

type CommandClient = Readonly<{ send(command: unknown, options?: { abortSignal?: AbortSignal }): Promise<unknown> }>;
type ProviderResponse = Record<string, unknown>;

const ACCOUNT_ID = /^[0-9a-f]{32}$/i;
const BUCKET = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
const REFERENCE = /^gallery-object-v1:([0-9a-f]{64})$/;
const SHA256 = /^[0-9a-f]{64}$/;

const validConfiguration = (config: CloudflareR2Configuration): boolean =>
  ACCOUNT_ID.test(config.accountId) && BUCKET.test(config.bucket)
  && config.accessKeyId.length > 0 && config.secretAccessKey.length > 0
  && config.accessKeyId.length <= 512 && config.secretAccessKey.length <= 512;

export const cloudflareR2ConfigurationFromEnvironment = (
  environment: NodeJS.ProcessEnv,
): CloudflareR2Configuration => {
  const config = Object.freeze({
    accountId: environment.R2_ACCOUNT_ID ?? "",
    bucket: environment.R2_BUCKET ?? "",
    accessKeyId: environment.R2_ACCESS_KEY_ID ?? "",
    secretAccessKey: environment.R2_SECRET_ACCESS_KEY ?? "",
  });
  if (!validConfiguration(config)) throw new Error("R2_CONFIGURATION_INVALID");
  return config;
};

const statusOf = (error: unknown): number | undefined => {
  if (!error || typeof error !== "object") return undefined;
  const metadata = (error as { $metadata?: { httpStatusCode?: unknown } }).$metadata;
  return typeof metadata?.httpStatusCode === "number" ? metadata.httpStatusCode : undefined;
};

const providerFailure = (error: unknown): { state: "UNCERTAIN" | "FAILED"; code: string } => {
  const status = statusOf(error);
  if (status === undefined || status >= 500 || status === 408 || status === 429) {
    return Object.freeze({ state: "UNCERTAIN", code: "PROVIDER_UNAVAILABLE" });
  }
  return Object.freeze({ state: "FAILED", code: "PROVIDER_REJECTED" });
};

const digest = (value: string): string => createHash("sha256").update(value).digest("hex");
const digestBytes = (value: Uint8Array): string => createHash("sha256").update(value).digest("hex");

const keyFor = (tenantId: string, storageReference: string): string | undefined => {
  const match = REFERENCE.exec(storageReference);
  if (!match) return undefined;
  return `nrdc/gallery/v1/${digest(tenantId)}/${match[1]}`;
};

const metadataFrom = (response: ProviderResponse): GalleryDurableObjectMetadata | undefined => {
  const providerMetadata = response.Metadata;
  if (!providerMetadata || typeof providerMetadata !== "object") return undefined;
  const entries = Object.fromEntries(Object.entries(providerMetadata as Record<string, unknown>)
    .map(([key, value]) => [key.toLowerCase(), value]));
  const checksum = entries["nrdc-sha256"];
  const byteCountText = entries["nrdc-byte-count"];
  const mimeType = response.ContentType;
  const contentLength = response.ContentLength;
  if (typeof checksum !== "string" || !SHA256.test(checksum)
    || typeof byteCountText !== "string" || !/^[1-9][0-9]*$/.test(byteCountText)
    || typeof mimeType !== "string" || !mimeType.includes("/")) return undefined;
  const byteCount = BigInt(byteCountText);
  if (typeof contentLength === "number" && BigInt(contentLength) !== byteCount) return undefined;
  return Object.freeze({ checksum: `sha256:${checksum}`, mimeType, byteCount });
};

const collectBody = async (body: unknown, maxByteCount: bigint): Promise<Uint8Array | undefined> => {
  if (!body) return undefined;
  if (typeof (body as { transformToByteArray?: unknown }).transformToByteArray === "function") {
    const value = await (body as { transformToByteArray(): Promise<Uint8Array> }).transformToByteArray();
    return BigInt(value.byteLength) <= maxByteCount ? new Uint8Array(value) : undefined;
  }
  if (!(Symbol.asyncIterator in Object(body))) return undefined;
  const chunks: Uint8Array[] = [];
  let count = BigInt(0);
  for await (const raw of body as AsyncIterable<unknown>) {
    const chunk = raw instanceof Uint8Array ? raw : undefined;
    if (!chunk) return undefined;
    count += BigInt(chunk.byteLength);
    if (count > maxByteCount) return undefined;
    chunks.push(chunk);
  }
  const result = new Uint8Array(Number(count));
  let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.byteLength; }
  return result;
};

export class CloudflareR2GalleryStorageAdapter implements GalleryDurableStorageAdapter {
  readonly adapterKey = CLOUDFLARE_R2_ADAPTER_KEY;

  constructor(
    private readonly bucket: string,
    private readonly client: CommandClient,
  ) {
    if (!BUCKET.test(bucket)) throw new Error("R2_CONFIGURATION_INVALID");
  }

  async put(input: Parameters<GalleryDurableStorageAdapter["put"]>[0]): Promise<GalleryDurableObjectMutation> {
    const key = keyFor(input.tenantId, input.storageReference);
    if (!key || input.signal?.aborted || BigInt(input.bytes.byteLength) !== input.metadata.byteCount
      || input.metadata.checksum !== `sha256:${digestBytes(input.bytes)}`) {
      return Object.freeze({ state: "FAILED", code: "INVALID_OBJECT_REQUEST" });
    }
    try {
      await this.client.send(new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: input.bytes,
        ContentLength: input.bytes.byteLength,
        ContentType: input.metadata.mimeType,
        IfNoneMatch: "*",
        Metadata: {
          "nrdc-sha256": input.metadata.checksum.slice("sha256:".length),
          "nrdc-byte-count": input.metadata.byteCount.toString(),
        },
      }), { abortSignal: input.signal });
      return Object.freeze({
        state: "STORED",
        receipt: galleryDurableStorageReceipt(input.tenantId, input.storageReference, input.metadata),
      });
    } catch (error) {
      if (statusOf(error) === 412) {
        const existing = await this.head(input);
        if (existing.state === "FOUND" && existing.metadata.checksum === input.metadata.checksum
          && existing.metadata.mimeType === input.metadata.mimeType
          && existing.metadata.byteCount === input.metadata.byteCount) {
          return Object.freeze({ state: "STORED", receipt: existing.receipt });
        }
        return Object.freeze({ state: "FAILED", code: "OBJECT_CONFLICT" });
      }
      return providerFailure(error);
    }
  }

  async head(input: Parameters<GalleryDurableStorageAdapter["head"]>[0]): Promise<GalleryDurableObjectObservation> {
    const key = keyFor(input.tenantId, input.storageReference);
    if (!key || input.signal?.aborted) return Object.freeze({ state: "FAILED", code: "INVALID_OBJECT_REQUEST" });
    try {
      const response = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
        { abortSignal: input.signal }) as ProviderResponse;
      const metadata = metadataFrom(response);
      if (!metadata) return Object.freeze({ state: "FAILED", code: "MALFORMED_PROVIDER_RESPONSE" });
      return Object.freeze({
        state: "FOUND",
        metadata,
        receipt: galleryDurableStorageReceipt(input.tenantId, input.storageReference, metadata),
      });
    } catch (error) {
      return statusOf(error) === 404 ? Object.freeze({ state: "MISSING" }) : providerFailure(error);
    }
  }

  async get(input: Parameters<GalleryDurableStorageAdapter["get"]>[0]): Promise<GalleryDurableObjectRead> {
    const key = keyFor(input.tenantId, input.storageReference);
    if (!key || input.signal?.aborted || input.maxByteCount <= BigInt(0)) {
      return Object.freeze({ state: "FAILED", code: "INVALID_OBJECT_REQUEST" });
    }
    try {
      const response = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }),
        { abortSignal: input.signal }) as ProviderResponse;
      const metadata = metadataFrom(response);
      if (!metadata || metadata.byteCount > input.maxByteCount) {
        return Object.freeze({ state: "FAILED", code: "MALFORMED_PROVIDER_RESPONSE" });
      }
      const bytes = await collectBody(response.Body, input.maxByteCount);
      if (!bytes || BigInt(bytes.byteLength) !== metadata.byteCount) {
        return Object.freeze({ state: "FAILED", code: "MALFORMED_PROVIDER_RESPONSE" });
      }
      return Object.freeze({
        state: "FOUND", bytes, metadata,
        receipt: galleryDurableStorageReceipt(input.tenantId, input.storageReference, metadata),
      });
    } catch (error) {
      return statusOf(error) === 404 ? Object.freeze({ state: "MISSING" }) : providerFailure(error);
    }
  }

  async delete(input: Parameters<GalleryDurableStorageAdapter["delete"]>[0]): Promise<GalleryDurableObjectMutation> {
    const key = keyFor(input.tenantId, input.storageReference);
    if (!key || input.signal?.aborted) return Object.freeze({ state: "FAILED", code: "INVALID_OBJECT_REQUEST" });
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
        { abortSignal: input.signal });
      return Object.freeze({ state: "DELETED", receipt: `gallery-delete-v1:${digest(`${input.tenantId}:${input.storageReference}`)}` });
    } catch (error) {
      return providerFailure(error);
    }
  }
}

export const createCloudflareR2GalleryStorageAdapter = (
  config: CloudflareR2Configuration,
): CloudflareR2GalleryStorageAdapter => {
  if (!validConfiguration(config)) throw new Error("R2_CONFIGURATION_INVALID");
  const client = new S3Client({
    region: "auto",
    endpoint: `https://${config.accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  });
  return new CloudflareR2GalleryStorageAdapter(config.bucket, client);
};
