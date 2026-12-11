import { createClerkClient } from '@clerk/backend';
import { z } from 'zod';

import { DomainError } from '../../common/errors/domain-error';

export async function verifiedClerkEmail(clerkId: string, secretKey: string | undefined) {
  if (!secretKey)
    throw new DomainError(
      'CLERK_DIRECTORY_NOT_CONFIGURED',
      'The account email directory is unavailable.',
      503,
    );
  let user;
  try {
    user = await createClerkClient({ secretKey }).users.getUser(clerkId);
  } catch {
    throw new DomainError(
      'CLERK_DIRECTORY_UNAVAILABLE',
      'The verified account email could not be retrieved.',
      503,
    );
  }
  const primary = user.emailAddresses.find((address) => address.id === user.primaryEmailAddressId);
  const email = z.email().safeParse(primary?.emailAddress);
  if (!primary || primary.verification?.status !== 'verified' || !email.success)
    throw new DomainError(
      'ACCOUNT_EMAIL_UNVERIFIED',
      'The account needs a verified primary email for notifications.',
      409,
    );
  return email.data;
}
