// @ts-check
// Against a real S3-compatible service, such as a local Garage; skipped unless S3_ENDPOINT,
// S3_BUCKET, AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY are set.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeS3Bucket } from '../src/bucket.js';

const { S3_ENDPOINT, S3_BUCKET, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, S3_REGION } = process.env;
const configured = !!(S3_ENDPOINT && S3_BUCKET && AWS_ACCESS_KEY_ID && AWS_SECRET_ACCESS_KEY);

test('an object put in an S3 bucket comes back byte for byte', { skip: !configured }, async () => {
  const bucket = makeS3Bucket(fetch, {
    endpoint: S3_ENDPOINT || '',
    bucket: S3_BUCKET || '',
    accessKeyId: AWS_ACCESS_KEY_ID || '',
    secretAccessKey: AWS_SECRET_ACCESS_KEY || '',
    region: S3_REGION,
  });
  const body = crypto.getRandomValues(new Uint8Array(5000));
  const name = `test/${Date.now()}`;
  await bucket.put(name, body);
  assert.deepEqual(await bucket.get(name), body);
});
