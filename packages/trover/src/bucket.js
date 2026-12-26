// @ts-check
/** @file Buckets of objects by name: one over the S3 API, one in memory. */
import { AwsClient } from 'aws4fetch';

const { freeze } = Object;

/**
 * @typedef {object} Bucket
 * @property {(name: string, body: Uint8Array<ArrayBuffer>) => Promise<void>} put
 * @property {(name: string) => Promise<Uint8Array<ArrayBuffer>>} get
 */

/**
 * @typedef {{ endpoint: string, bucket: string, accessKeyId: string, secretAccessKey: string, region?: string }} S3Config
 */

/** The environment variables that name a bucket, for a script's usage text. */
export const S3_ENV_HELP = `The bucket: S3_ENDPOINT (such as http://127.0.0.1:3900), S3_BUCKET,
AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, and optionally S3_REGION.`;

/**
 * Read a bucket's configuration from environment variables.
 *
 * @param {Record<string, string | undefined>} env
 * @returns {S3Config}
 */
export const s3ConfigFrom = (env) => {
  const required = (/** @type {string} */ name) => {
    const value = env[name];
    if (!value) throw Error(`${name} is not set\n\n${S3_ENV_HELP}`);
    return value;
  };
  return freeze({
    endpoint: required('S3_ENDPOINT'),
    bucket: required('S3_BUCKET'),
    accessKeyId: required('AWS_ACCESS_KEY_ID'),
    secretAccessKey: required('AWS_SECRET_ACCESS_KEY'),
    region: env.S3_REGION,
  });
};

/**
 * A bucket on any S3-compatible service (R2, Garage, AWS), addressed path-style.
 *
 * @see https://docs.aws.amazon.com/AmazonS3/latest/userguide/VirtualHosting.html#path-style-access path-style URLs
 * @see https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-authenticating-requests.html request signing (SigV4)
 *
 * @param {typeof fetch} fetch
 * @param {S3Config} opts
 * @returns {Bucket}
 */
export const makeS3Bucket = (fetch, { endpoint, bucket, accessKeyId, secretAccessKey, region = 'auto' }) => {
  const aws = new AwsClient({ accessKeyId, secretAccessKey, service: 's3', region });
  const base = `${endpoint.replace(/\/$/, '')}/${encodeURIComponent(bucket)}`;
  /** @param {string} name */
  const url = (name) => `${base}/${name.split('/').map(encodeURIComponent).join('/')}`;

  /**
   * @param {string} name
   * @param {RequestInit} [init]
   */
  const send = async (name, init = {}) => {
    // A URL and init, not a Request: aws4fetch drops the body of a Request it signs.
    const res = await fetch(await aws.sign(url(name), init));
    if (!res.ok) throw Error(`${init.method || 'GET'} ${name}: ${res.status} ${res.statusText}`);
    return res;
  };

  return freeze({
    put: async (name, body) => {
      await send(name, { method: 'PUT', body });
    },
    get: async (name) => {
      const res = await send(name);
      return new Uint8Array(await res.arrayBuffer());
    },
  });
};

/** @returns {Bucket & { names: () => string[] }} */
export const makeMemoryBucket = () => {
  /** @type {Map<string, Uint8Array<ArrayBuffer>>} */
  const objects = new Map();
  return freeze({
    put: async (name, body) => {
      objects.set(name, body.slice());
    },
    get: async (name) => {
      const body = objects.get(name);
      if (!body) throw Error(`no such object: ${name}`);
      return body.slice();
    },
    names: () => [...objects.keys()],
  });
};
