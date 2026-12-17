import { getCustomerInformation } from '@/config/server-env';

export function CustomerReviews() {
  const { trustpilotWidgetUrl } = getCustomerInformation();
  if (!trustpilotWidgetUrl) return null;
  return (
    <section
      className="mx-auto w-full max-w-7xl px-4 py-12"
      aria-label="Customer reviews on Trustpilot"
    >
      <iframe
        src={trustpilotWidgetUrl}
        title="Best Holidays customer reviews on Trustpilot"
        className="h-80 w-full border-0"
        loading="lazy"
        referrerPolicy="strict-origin-when-cross-origin"
      />
    </section>
  );
}
