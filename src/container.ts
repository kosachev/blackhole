import { AmoService } from "./amo/amo.service";
import { CallRequestService } from "./amo/call-request.service";
import { LeadCreateService } from "./amo/lead-create.service";
import { VisitReminderService } from "./amo/visit-reminder.service";
import { LeadAddWebhook } from "./amo/webhooks/lead-add.webhook";
import { LeadChangeWebhook } from "./amo/webhooks/lead-change.webhook";
import { LeadStatusWebhook } from "./amo/webhooks/lead-status.webhook";
import { UtmService } from "./analytics/utm.service";
import { CdekDeltaService } from "./cdek/cdek-delta.service";
import { CdekPvzCheckService } from "./cdek/cdek-pvz-check.service";
import { CdekRegistryCheckService } from "./cdek/cdek-registry-check.service";
import { CdekStuckCheckService } from "./cdek/cdek-stuck-check.service";
import { CdekWebhookCheckService } from "./cdek/cdek-webhook-check.service";
import { CdekService } from "./cdek/cdek.service";
import { DownloadPhotoWebhook } from "./cdek/webhooks/download-photo.webhook";
import { OrderStatusWebhook } from "./cdek/webhooks/order-status.webhook";
import { PrealertCloseWebhook } from "./cdek/webhooks/prealert-close.webhook";
import { PrintFormWebhook } from "./cdek/webhooks/print-form.webhook";
import type { Config } from "./core/config";
import { Scheduler } from "./core/scheduler";
import { ArchiveLogsJob } from "./cron/jobs/archive-logs.cron";
import { BackupJob } from "./cron/jobs/backup.cron";
import { DbService } from "./db/db.service";
import { GoogleSheetsService } from "./google-sheets/google-sheets.service";
import { LogViewerService } from "./log-viewer/log-viewer.service";
import { MailService } from "./mail/mail.service";
import { PDFService } from "./pdf/pdf.service";
import { PostTrackingService } from "./post/post-tracking.service";
import { SmsService } from "./sms/sms.service";
import { GatewayWebhook } from "./sms/webhooks/gateway.webhook";
import { StatusWebhook } from "./sms/webhooks/status.webhook";
import { TBankReceiptStatusCheckService } from "./tbank/tbank-receipt-status-check.service";
import { TBankService } from "./tbank/tbank.service";
import { NotificationPaymentWebhook } from "./tbank/webhooks/notification-payment.webhook";
import { TelegramService } from "./telegram/telegram.service";
import { TildaService } from "./tilda/tilda.service";
import { DbUiAuthService } from "./web/db-ui/auth/db-ui-auth.service";
import { DbUiRealtimeService } from "./web/db-ui/db-ui-realtime.service";
import { DbUiService } from "./web/db-ui/db-ui.service";
import { RealtimeService } from "./web/realtime/realtime.service";
import { DeliveryPriceService } from "./web/shared/delivery-price.service";
import { AddressSanitizerService } from "./web/userscripts/services/address-sanitizer.service";
import { CdekPickupService } from "./web/userscripts/services/cdek-pickup.service";
import { CloneLeadService } from "./web/userscripts/services/clone-lead.service";
import { ContactMergeService } from "./web/userscripts/services/contact-merge.service";
import { FirstLeadInteractionService } from "./web/userscripts/services/first-lead-interaction.service";
import { PartialReturnService } from "./web/userscripts/services/partial-return.service";
import { PaymentCancelService } from "./web/userscripts/services/payment-cancel.service";
import { PermitService } from "./web/userscripts/services/permit.service";
import { PrintPdfService } from "./web/userscripts/services/print-pdf.service";
import { PVZPickerService } from "./web/userscripts/services/pvz-picker.service";
import { SmsUserScriptService } from "./web/userscripts/services/sms.service";
import { YandexDiskService } from "./yandex-disk/yandex-disk.service";
import { YandexMetrikaService } from "./yandex-metrika/yandex-metrika.service";

export type ContainerOverrides = {
  db?: DbService;
  mail?: MailService;
  telegram?: TelegramService;
  amo?: AmoService;
  cdek?: CdekService;
  googleSheets?: GoogleSheetsService;
  yandexDisk?: YandexDiskService;
  cdekWebhookCheck?: CdekWebhookCheckService;
  deliveryPrice?: DeliveryPriceService;
};

export function createContainer(config: Config, overrides: ContainerOverrides = {}) {
  const scheduler = new Scheduler();
  const realtime = new RealtimeService();
  const db = overrides.db ?? new DbService(config);
  const mail = overrides.mail ?? new MailService(config);
  const telegram = overrides.telegram ?? new TelegramService(config);
  const amo = overrides.amo ?? new AmoService(config);
  const cdek = overrides.cdek ?? new CdekService(config);
  const googleSheets = overrides.googleSheets ?? new GoogleSheetsService(config);
  const sms = new SmsService(config, db, googleSheets, telegram, scheduler);
  const tbank = new TBankService(config);
  const yandexDisk = overrides.yandexDisk ?? new YandexDiskService(config);
  const yandexMetrika = new YandexMetrikaService(config);
  const pdf = new PDFService(config);
  const utm = new UtmService();
  const logViewer = new LogViewerService();

  const callRequest = new CallRequestService(amo);
  const leadCreate = new LeadCreateService(config, telegram, amo);
  const visitReminder = new VisitReminderService(amo, scheduler);
  const leadStatusWebhook = new LeadStatusWebhook(
    config,
    amo,
    cdek,
    telegram,
    mail,
    pdf,
    yandexDisk,
    yandexMetrika,
    db,
    googleSheets,
    tbank,
  );
  const leadAddWebhook = new LeadAddWebhook(
    config,
    amo,
    cdek,
    telegram,
    mail,
    pdf,
    yandexDisk,
    yandexMetrika,
    db,
    googleSheets,
    tbank,
  );
  const leadChangeWebhook = new LeadChangeWebhook(
    config,
    amo,
    cdek,
    telegram,
    mail,
    pdf,
    yandexDisk,
    yandexMetrika,
    db,
    googleSheets,
    tbank,
  );

  const cdekDelta = new CdekDeltaService(db, scheduler);
  const cdekPvzCheck = new CdekPvzCheckService(cdek, amo, scheduler);
  const cdekRegistryCheck = new CdekRegistryCheckService(cdek, amo, db, googleSheets, scheduler);
  const cdekStuck = new CdekStuckCheckService(config, amo, telegram, db, scheduler);
  const cdekWebhookCheck = overrides.cdekWebhookCheck ?? new CdekWebhookCheckService(config, cdek, telegram, scheduler);
  const orderStatusWebhook = new OrderStatusWebhook(amo, cdek, telegram, yandexDisk, db, googleSheets);
  const downloadPhotoWebhook = new DownloadPhotoWebhook(amo, cdek, telegram, yandexDisk, db, googleSheets);
  const prealertCloseWebhook = new PrealertCloseWebhook(amo, cdek, telegram, yandexDisk, db, googleSheets);
  const printFormWebhook = new PrintFormWebhook(amo, cdek, telegram, yandexDisk, db, googleSheets);

  const deliveryPrice =
    overrides.deliveryPrice ?? new DeliveryPriceService(config, amo, cdek, db, googleSheets, scheduler);
  const dbUiAuth = new DbUiAuthService(config);
  const dbUi = new DbUiService(db, config);
  const dbUiRealtime = new DbUiRealtimeService(realtime, dbUiAuth);

  const partialReturn = new PartialReturnService(amo);
  const cdekPickup = new CdekPickupService(amo, cdek);
  const printPdf = new PrintPdfService(yandexDisk);
  const pvzPicker = new PVZPickerService(amo, cdek);
  const permit = new PermitService(config, amo);
  const addressSanitizer = new AddressSanitizerService(config);
  const contactMerge = new ContactMergeService(amo);
  const cloneLead = new CloneLeadService(amo);
  const firstLeadInteraction = new FirstLeadInteractionService(amo, utm);
  const paymentCancel = new PaymentCancelService(amo, tbank);
  const smsUserScript = new SmsUserScriptService(sms);

  const tilda = new TildaService(leadCreate, callRequest);
  const smsStatusWebhook = new StatusWebhook(amo, sms, db);
  const smsGatewayWebhook = new GatewayWebhook(config, amo, sms, db, telegram, mail);
  const notificationPaymentWebhook = new NotificationPaymentWebhook(config, amo, tbank, telegram);
  const tbankReceiptStatusCheck = new TBankReceiptStatusCheckService(amo, tbank, scheduler);
  const postTracking = new PostTrackingService(config, amo, scheduler);

  const archiveLogsJob = new ArchiveLogsJob(config, scheduler);
  const backupJob = new BackupJob(config, db, scheduler);

  return {
    config,
    scheduler,
    realtime,
    db,
    mail,
    telegram,
    amo,
    cdek,
    sms,
    tbank,
    yandexDisk,
    yandexMetrika,
    pdf,
    googleSheets,
    utm,
    logViewer,
    callRequest,
    leadCreate,
    visitReminder,
    leadStatusWebhook,
    leadAddWebhook,
    leadChangeWebhook,
    cdekDelta,
    cdekPvzCheck,
    cdekRegistryCheck,
    cdekStuck,
    cdekWebhookCheck,
    orderStatusWebhook,
    downloadPhotoWebhook,
    prealertCloseWebhook,
    printFormWebhook,
    deliveryPrice,
    dbUiAuth,
    dbUi,
    dbUiRealtime,
    partialReturn,
    cdekPickup,
    printPdf,
    pvzPicker,
    permit,
    addressSanitizer,
    contactMerge,
    cloneLead,
    firstLeadInteraction,
    paymentCancel,
    smsUserScript,
    tilda,
    smsStatusWebhook,
    smsGatewayWebhook,
    notificationPaymentWebhook,
    tbankReceiptStatusCheck,
    postTracking,
    archiveLogsJob,
    backupJob,

    async init(): Promise<void> {
      await db.onModuleInit?.();
      await pdf.onModuleInit?.();
      deliveryPrice.onModuleInit?.();
      googleSheets.onModuleInit?.();
      cdekWebhookCheck.onModuleInit?.();
    },

    async bootstrap(): Promise<void> {
      await cdekDelta.onApplicationBootstrap?.();
      cdekStuck.onApplicationBootstrap?.();
      cdekPvzCheck.onApplicationBootstrap?.();
      cdekRegistryCheck.onApplicationBootstrap?.();
      cdekWebhookCheck.onApplicationBootstrap?.();
      deliveryPrice.onApplicationBootstrap?.();
      visitReminder.onApplicationBootstrap?.();
      tbankReceiptStatusCheck.onApplicationBootstrap?.();
      postTracking.onApplicationBootstrap?.();
      sms.onApplicationBootstrap?.();
      archiveLogsJob.onApplicationBootstrap?.();
      backupJob.onApplicationBootstrap?.();
      realtime.start();
    },

    async close(): Promise<void> {
      realtime.shutdown();
      scheduler.stopAll();
      cdekStuck.onModuleDestroy?.();
      db.onModuleDestroy?.();
    },
  };
}

export type AppContainer = ReturnType<typeof createContainer>;
