import { loadConfig } from '../src/config';

describe('config', () => {
  it('runs everything in one process by default, with no accounts needed', () => {
    const c = loadConfig({ NODE_ENV: 'development' });
    expect(c.bus).toMatchObject({ kind: 'memory', visibilityTimeoutMs: 5000, maxReceives: 3, queuePrefix: 'waybill-' });
    expect(c.runWorkers).toBe(true);
    expect(c.runRelay).toBe(true);
    expect(c.store).toBe(true);
  });

  it('needs a topic for the AWS bus and uses the 30 second timeout there', () => {
    expect(() => loadConfig({ BUS: 'aws' })).toThrow(/SNS_TOPIC_ARN/);
    const c = loadConfig({ BUS: 'aws', SNS_TOPIC_ARN: 'arn:aws:sns:us-east-1:000000000000:waybill-events', AWS_ENDPOINT_URL: 'http://localhost:4566' });
    expect(c.bus).toMatchObject({ kind: 'aws', visibilityTimeoutMs: 30000, endpoint: 'http://localhost:4566' });
  });

  it('refuses production without Postgres', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/DATABASE_URL/);
    const c = loadConfig({ NODE_ENV: 'production', DATABASE_URL: 'postgres://x', RUN_WORKERS: 'false', BUS: 'aws', SNS_TOPIC_ARN: 'arn' });
    expect(c.session.secure).toBe(true);
    expect(c.runWorkers).toBe(false);
  });

  it('turns off the timers in tests so they drive the pipeline by hand', () => {
    const c = loadConfig({ NODE_ENV: 'test' });
    expect(c.runWorkers).toBe(false);
    expect(c.runRelay).toBe(false);
  });
});
