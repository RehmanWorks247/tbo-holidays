'use client';

import {
  Bookmark,
  BriefcaseBusiness,
  CalendarDays,
  Heart,
  Plane,
  PlaneTakeoff,
  UserRound,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

import styles from './account.module.css';

export function AccountNavigation() {
  const pathname = usePathname();
  return (
    <nav className={styles.navigation} aria-label="Your account" lang="en">
      {[
        { href: '/bookings', label: 'My trips', icon: CalendarDays },
        { href: '/account/flights', label: 'My flights', icon: PlaneTakeoff },
        { href: '/favorites', label: 'Saved hotels', icon: Heart },
        { href: '/account/saved-holidays', label: 'Saved holidays', icon: Bookmark },
        { href: '/account/packages', label: 'Package offers', icon: BriefcaseBusiness },
        { href: '/account/enquiries', label: 'Package enquiries', icon: Plane },
        { href: '/account', label: 'Personal details', icon: UserRound },
      ].map(({ href, label, icon: Icon }) => (
        <Link
          key={href}
          href={href}
          aria-current={
            pathname === href ||
            (href === '/account/packages' && pathname?.startsWith('/account/packages/')) ||
            (href === '/account/flights' && pathname?.startsWith('/account/flights/')) ||
            (href === '/bookings' && pathname?.startsWith('/booking/'))
              ? 'page'
              : undefined
          }
        >
          <Icon size={19} aria-hidden="true" />
          {label}
        </Link>
      ))}
    </nav>
  );
}
