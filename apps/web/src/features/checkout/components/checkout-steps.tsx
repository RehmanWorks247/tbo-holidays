'use client';

import { CircleCheck } from 'lucide-react';
import { type ReactNode, useEffect, useRef } from 'react';

import styles from './live-checkout.module.css';

const steps = ['Extras', 'Passengers', 'Payment'] as const;
export type CheckoutStep = (typeof steps)[number];

export function CheckoutSteps({
  step,
  onReturn,
}: {
  step: CheckoutStep;
  onReturn?: Partial<Record<CheckoutStep, () => void>>;
}) {
  return (
    <nav aria-label="Checkout progress" lang="en">
      <ol className={styles.steps}>
        {steps.map((label, index) => {
          const complete = index < steps.indexOf(step);
          const content = (
            <>
              <b aria-hidden="true">{complete ? <CircleCheck size={17} /> : index + 1}</b>
              <span>{label}</span>
              {complete && <span className="sr-only"> (completed)</span>}
            </>
          );
          const back = complete && onReturn?.[label];
          return (
            <li
              key={label}
              data-complete={complete || undefined}
              aria-current={label === step ? 'step' : undefined}
            >
              {back ? (
                <button type="button" onClick={back}>
                  {content}
                </button>
              ) : (
                <span>{content}</span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export function CheckoutStepPanel({ step, children }: { step: CheckoutStep; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const previous = useRef(step);
  useEffect(() => {
    if (previous.current !== step) {
      previous.current = step;
      panel.current?.focus({ preventScroll: true });
      panel.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
    }
  }, [step]);
  return (
    <div className={styles.stepPanel} ref={panel} tabIndex={-1}>
      {children}
    </div>
  );
}
