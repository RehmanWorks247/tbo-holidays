import {
  type PackagePaymentStatus,
  packagePaymentStatusSchema,
  type PackageRefundApproval,
  type PaymentMethodsResponse,
} from '@hotel/contracts';
import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Payment, Prisma, TboPackageOffer } from '@prisma/client';

import { DomainError } from '../../common/errors/domain-error';
import type { Environment } from '../../config/environment';
import { DatabaseService } from '../../database/database.service';
import { PAYMENT_PROVIDER, type PaymentProvider } from './providers/payment-provider';

@Injectable()
export class PackagePaymentsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly config: ConfigService<Environment, true>,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}

  private async offer(db: Prisma.TransactionClient, id: string, userId?: string) {
    const offer = await db.tboPackageOffer.findFirst({
      where: { id, ...(userId ? { enquiry: { userId } } : {}) },
      include: { payment: { include: { refunds: true } } },
    });
    if (!offer) throw new DomainError('PACKAGE_OFFER_NOT_FOUND', 'Package offer not found.', 404);
    return offer;
  }

  private payable(offer: TboPackageOffer): boolean {
    return Boolean(
      this.config.get('TBO_PACKAGE_PAYMENTS_ENABLED', { infer: true }) &&
      offer.status === 'confirmed' &&
      offer.confirmationReference &&
      offer.requestedAt &&
      offer.completedAt &&
      offer.contactEmail &&
      offer.totalAmount > 0 &&
      this.originalAgency(offer),
    );
  }

  private originalAgency(offer: TboPackageOffer) {
    return (
      !!offer.supplierAccountId &&
      offer.supplierAccountId === this.config.get('TBO_PACKAGE_AGENCY_ID', { infer: true }) &&
      offer.supplierEnvironment === this.config.get('TBO_SUPPLIER_ENVIRONMENT', { infer: true })
    );
  }

  private matchesMerchant(payment: Payment) {
    return (
      payment.provider === this.provider.name &&
      !!payment.merchantAccountId &&
      payment.merchantAccountId ===
        this.config.get('TBO_PACKAGE_STRIPE_ACCOUNT_ID', { infer: true })
    );
  }

  async methods(userId: string, id: string): Promise<PaymentMethodsResponse> {
    const offer = await this.offer(this.db, id, userId);
    const response = this.provider.methods?.(offer.currency, 'package') ?? {
      provider: 'disabled' as const,
      checkoutAvailable: false,
      methods: [],
      eligibility: 'confirmed_at_checkout' as const,
      reason: 'PAYMENT_NOT_CONFIGURED',
    };
    if (
      !this.payable(offer) ||
      (offer.payment &&
        (!this.matchesMerchant(offer.payment) ||
          offer.payment.status !== 'PAYMENT_PENDING' ||
          offer.payment.requiresReconciliation ||
          (offer.payment.checkoutExpiresAt && offer.payment.checkoutExpiresAt <= new Date())))
    )
      return { ...response, methods: [], checkoutAvailable: false, reason: 'PACKAGE_NOT_PAYABLE' };
    return response;
  }

  async status(id: string, userId?: string): Promise<PackagePaymentStatus> {
    const { currency, payment } = await this.offer(this.db, id, userId);
    const paid =
      payment && ['PAYMENT_SUCCEEDED', 'REFUND_PENDING', 'REFUNDED'].includes(payment.status);
    return packagePaymentStatusSchema.parse({
      paymentStatus: payment?.status ?? 'PAYMENT_PENDING',
      checkoutStarted: Boolean(payment),
      paymentReviewRequired: payment?.requiresReconciliation ?? false,
      currency,
      paidAmount: paid ? payment.amount : 0,
      refundedAmount:
        payment?.refunds.reduce((sum, r) => sum + (r.status === 'SUCCEEDED' ? r.amount : 0), 0) ??
        0,
      refundReviewRequired:
        payment?.refunds.some((r) => r.status === 'FAILED' || !!r.lastError) ?? false,
    });
  }

  async checkoutScope(userId: string, id: string) {
    const offer = await this.offer(this.db, id, userId);
    const merchant = this.config.get('TBO_PACKAGE_STRIPE_ACCOUNT_ID', { infer: true });
    if (
      !this.payable(offer) ||
      !merchant ||
      (offer.payment &&
        (!this.matchesMerchant(offer.payment) ||
          offer.payment.amount !== offer.totalAmount ||
          offer.payment.currency !== offer.currency))
    )
      throw new DomainError(
        'PACKAGE_NOT_PAYABLE',
        'This package is unavailable for collection.',
        409,
      );
    await this.verifyMerchant(merchant, offer.supplierEnvironment, true);
    return merchant;
  }

  async verifyMerchant(merchant: string | null, environment: string, requireCharges = false) {
    if (!merchant || !this.provider.verifyMerchant)
      throw new DomainError(
        'PACKAGE_MERCHANT_UNAVAILABLE',
        'The original payment account is unavailable.',
        503,
      );
    await this.provider.verifyMerchant(merchant, environment, requireCharges);
  }

  async reserve(
    tx: Prisma.TransactionClient,
    userId: string,
    id: string,
    merchantAccountId: string,
  ) {
    const offer = await this.offer(tx, id, userId);
    if (!this.payable(offer) || offer.payment)
      throw new DomainError('CHECKOUT_CONFLICT', 'Reload the package before checkout.', 409);
    return {
      packageOfferId: offer.id,
      amount: offer.totalAmount,
      currency: offer.currency,
      merchantAccountId,
    };
  }

  async approveRefund(actorId: string, id: string, input: PackageRefundApproval) {
    const original = await this.offer(this.db, id);
    const payment = original.payment;
    if (
      !payment ||
      !this.originalAgency(original) ||
      !this.matchesMerchant(payment) ||
      original.status !== 'confirmed' ||
      original.confirmationReference !== input.confirmationReference ||
      payment.currency !== input.currency ||
      original.currency !== input.currency ||
      payment.amount !== original.totalAmount ||
      input.amount > payment.amount
    )
      throw new DomainError(
        'PACKAGE_REFUND_UNAVAILABLE',
        'Check the supplier confirmation, currency and payment before refund approval.',
        409,
      );
    await this.verifyMerchant(payment.merchantAccountId, original.supplierEnvironment);
    await this.db.$transaction(async (tx) => {
      // Lock the original payment before checking an existing settlement or recording a refund.
      const current = await tx.payment.update({
        where: { id: payment.id },
        data: { updatedAt: new Date() },
      });
      const existing = await tx.refund.findUnique({
        where: { idempotencyKey: 'package-settlement:' + id },
      });
      if (existing) {
        if (
          existing.settlementReference !== input.supplierSettlementReference ||
          existing.amount !== input.amount
        )
          throw new DomainError(
            'PACKAGE_SETTLEMENT_CONFLICT',
            'A different settlement was already recorded.',
            409,
          );
        return;
      }
      if (
        current.status !== 'PAYMENT_SUCCEEDED' ||
        current.requiresReconciliation ||
        !current.providerPaymentId
      )
        throw new DomainError(
          'PACKAGE_PAYMENT_UNSETTLED',
          'A verified successful payment is required.',
          409,
        );
      const refund = await tx.refund.create({
        data: {
          packageOfferId: id,
          paymentId: current.id,
          amount: input.amount,
          currency: current.currency,
          reason: 'Staff verified the final supplier cancellation settlement.',
          settlementReference: input.supplierSettlementReference,
          idempotencyKey: 'package-settlement:' + id,
        },
      });
      await tx.payment.update({ where: { id: current.id }, data: { status: 'REFUND_PENDING' } });
      await tx.outboxEvent.create({
        data: {
          kind: 'REFUND_PROCESSING',
          aggregateId: refund.id,
          dedupeKey: 'package-refund:' + refund.id,
        },
      });
      await tx.auditLog.create({
        data: {
          userId: actorId,
          action: 'package.refund_approved',
          metadata: { packageOfferId: id, refundId: refund.id },
        },
      });
    });
    return this.status(id);
  }
}
