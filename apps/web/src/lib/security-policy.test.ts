import { describe, expect, it } from 'vitest';

import { contentSecurityPolicy } from './security-policy';

describe('production browser policy', () => {
  it('allows only nonce-trusted scripts, prevents framing and objects, and scopes backend connections', () => {
    const policy = contentSecurityPolicy(
      'unique-nonce',
      'https://api.example.test/api/v1',
      `pk_live_${btoa('clerk.example.test$')}`,
      false,
    );
    expect(policy).toContain("'nonce-unique-nonce' 'strict-dynamic'");
    expect(policy).not.toContain("'unsafe-eval'");
    expect(policy).toContain("object-src 'none'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain('https://api.example.test');
    expect(policy).toContain('https://clerk.example.test');
    expect(policy).not.toContain('/api/v1');
  });
  it('does not inject a malformed Clerk host into the policy', () => {
    expect(
      contentSecurityPolicy(
        'nonce',
        'https://api.example.test',
        `pk_live_${btoa('bad.test; object-src *$')}`,
        false,
      ),
    ).not.toContain('object-src *');
  });
});
