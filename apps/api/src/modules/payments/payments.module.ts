import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { Environment } from '../../config/environment';
import { TboModule } from '../tbo/tbo.module';
import {
  AdminPackagePaymentsController,
  PackagePaymentsController,
} from './package-payments.controller';
import { PackagePaymentsService } from './package-payments.service';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { DisabledPaymentProvider } from './providers/disabled-payment.provider';
import { PAYMENT_PROVIDER } from './providers/payment-provider';
import { PaypalPaymentProvider } from './providers/paypal-payment.provider';
import { StripePaymentProvider } from './providers/stripe-payment.provider';

@Module({
  imports: [TboModule],
  controllers: [PaymentsController, PackagePaymentsController, AdminPackagePaymentsController],
  providers: [
    PaymentsService,
    PackagePaymentsService,
    DisabledPaymentProvider,
    StripePaymentProvider,
    PaypalPaymentProvider,
    {
      provide: PAYMENT_PROVIDER,
      inject: [
        ConfigService,
        DisabledPaymentProvider,
        StripePaymentProvider,
        PaypalPaymentProvider,
      ],
      useFactory: (
        config: ConfigService<Environment, true>,
        disabled: DisabledPaymentProvider,
        stripe: StripePaymentProvider,
        paypal: PaypalPaymentProvider,
      ) => ({ disabled, stripe, paypal })[config.get('PAYMENT_PROVIDER', { infer: true })],
    },
  ],
  exports: [PaymentsService],
})
export class PaymentsModule {}
