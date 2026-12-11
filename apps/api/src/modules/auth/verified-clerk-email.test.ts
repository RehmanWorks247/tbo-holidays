import { beforeEach, describe, expect, it, vi } from 'vitest';

import { verifiedClerkEmail } from './verified-clerk-email';

const { getUser } = vi.hoisted(() => ({ getUser: vi.fn() }));
vi.mock('@clerk/backend', () => ({ createClerkClient: () => ({ users: { getUser } }) }));
const primary = {
  id: 'one',
  emailAddress: 'account@example.test',
  verification: { status: 'verified' },
};
describe('transactional email to the account owner', () => {
  beforeEach(() => {
    getUser.mockReset();
  });
  it('selects only the verified primary address returned by Clerk', async () => {
    getUser.mockResolvedValue({
      primaryEmailAddressId: 'one',
      emailAddresses: [{ ...primary, id: 'two', emailAddress: 'alternate@example.test' }, primary],
    });
    await expect(verifiedClerkEmail('owner', 'synthetic')).resolves.toBe(primary.emailAddress);
    expect(getUser).toHaveBeenCalledWith('owner');
  });
  it('rejects a missing or unverified primary address, without substituting a verified alternative', async () => {
    for (const address of [null, { ...primary, verification: { status: 'unverified' } }]) {
      getUser.mockResolvedValue({
        primaryEmailAddressId: 'one',
        emailAddresses: [{ ...primary, id: 'two' }, ...(address ? [address] : [])],
      });
      await expect(verifiedClerkEmail('owner', 'synthetic')).rejects.toMatchObject({
        code: 'ACCOUNT_EMAIL_UNVERIFIED',
      });
    }
  });
  it('preserves retryable directory failure without leaking provider errors', async () => {
    getUser.mockRejectedValue(new Error('upstream secret'));
    await expect(verifiedClerkEmail('owner', 'synthetic')).rejects.toMatchObject({
      code: 'CLERK_DIRECTORY_UNAVAILABLE',
      status: 503,
    });
    await expect(verifiedClerkEmail('owner', undefined)).rejects.toMatchObject({
      code: 'CLERK_DIRECTORY_NOT_CONFIGURED',
    });
  });
});
