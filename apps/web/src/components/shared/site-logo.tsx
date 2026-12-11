import Image from 'next/image';

import styles from './site-chrome.module.css';

export function SiteLogo({ preload = false }: { preload?: boolean }) {
  return (
    <Image
      src="/images/best-holiday-packages-logo.png"
      alt="Best Holidays"
      width={1044}
      height={653}
      sizes="(max-width: 1120px) 130px, 140px"
      className={styles.logo}
      preload={preload}
    />
  );
}
