/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type OrderStatus = 
  | 'PENDING_APPROVAL' 
  | 'APPROVED_BY_SALES' 
  | 'SENT_TO_FACTORY' 
  | 'VEHICLE_ASSIGNED' 
  | 'WAREHOUSE_LOADED' 
  | 'LOADED_AND_DISPATCHED' 
  | 'REJECTED';

export interface VehicleDetails {
  vehicleType: string; // e.g., تریلی، کامیون جفت، کامیون تک، خاور
  driverName: string;
  driverPhone: string;
  licensePlate: string;
  shippingAgency: string;
  estimatedArrival?: string;
  billOfLadingNumber?: string; // شماره بارنامه صادره از سیستم باربری صادرکننده
}

export interface WarehouseDetails {
  loadedPalletsCount?: number;       // تعداد پالت بارگیری شده (ویژه صادراتی)
  actualQuantity?: number;           // مقدار واقعی بارگیری شده (قالب یا عدد فله)
  packagingType?: 'PALLET' | 'BULK'; // پالت (صادراتی) یا فله چیدمان دستی (داخلی)
  exitPermitNumber?: string;         // شماره برگ حواله خروج کالا از انبار
  weighbridgeGross?: number;         // وزن پر باسکول (کیلوگرم)
  weighbridgeTare?: number;          // وزن خالی باسکول (کیلوگرم)
  weighbridgeNet?: number;           // وزن خالص کالا (کیلوگرم)
  warehouseKeeperName?: string;      // نام انباردار مسئول
  loadedAt?: string;                 // زمان ثبت بارگیری و صدور حواله
  warehouseNotes?: string;           // توضیحات و ملاحظات انبار
  productionBatch?: string;          // شماره ردیف / لات تولید
  packageQualityConfirmed?: boolean; // تایید سلامت بسته‌بندی و چیدمان بار
  strappingConfirmed?: boolean; // تایید تسمه‌کشی استاندارد بار
}

export interface SecurityGateDetails {
  gatePassNumber?: string;           // شماره پروانه الکترونیکی خروج گیت حراست
  officerName?: string;              // نام افسر حراست / نگهبان شیفت درب خروج
  gateExitAt?: string;               // تاریخ و ساعت دقیق خروج از گیت کارخانه
  plateMatchConfirmed?: boolean;     // تایید تطبیق پلاک فیزیکی خودرو با بارنامه
  driverIdConfirmed?: boolean;       // تایید هویت و مدارک راننده
  permitMatchConfirmed?: boolean;    // تایید رویت و ابطال برگ حواله انبار
  billOfLadingChecked?: boolean;     // تایید رویت و دریافت بارنامه رسمی باربری
  warehouseSlipChecked?: boolean;    // تایید رویت و دریافت برگه خروج انبار
  sealNumber?: string;               // شماره پلمپ بار (ویژه بارهای حساس یا صادراتی)
  securityNotes?: string;            // توضیحات و ملاحظات حراست درب خروج
}

export interface Order {
  id: string;
  orderNumber: string;
  customerName: string; // Name of the agent representative
  agentCode: string;
  productId: string;
  productName: string;
  quantity: number; // e.g., in tons or counts
  unit: string;
  destinationCity: string;
  exactAddress: string;
  phoneNumber: string;
  buyerName?: string;
  notes?: string;
  createdAt: string;
  sentToFactoryAt?: string; // زمان ارسال به خط کارخانه
  status: OrderStatus;
  priorityIndex?: number; // Sorting rank designated by the manager
  statusHistory: {
    status: OrderStatus;
    updatedAt: string;
    comment?: string;
  }[];
  vehicleDetails?: VehicleDetails;
  warehouseDetails?: WarehouseDetails;
  securityGateDetails?: SecurityGateDetails;
  rejectionReason?: string;
  itemsJson?: string;
  paymentTrackingCode?: string;
  paymentReceiptUrl?: string;
  paymentReceiptName?: string;
  financialDocId?: string;
  shippingCompanyId?: string; // شناسه شرکت حمل و نقل ارجاع شده
  isExportOrder?: boolean;    // آیا سفارش صادراتی است
  destinationCountry?: string; // کشور مقصد صادراتی
  packagingType?: 'PALLET' | 'BULK'; // نوع بسته‌بندی: پالت (صادراتی) یا فله (داخلی)
  deliveryLocationUrl?: string; // لینک یا مختصات نقشه تخلیه بار (گوگل مپ، نشان، بلد)
  vehicleType?: string;        // نوع ناوگان درخواستی
  hasPendingEdit?: boolean;    // آیا سفارش ویرایش شده و در انتظار تایید مدیر بازرگانی است
  pendingEditData?: string;    // اطلاعات متنی/JSON ویرایش شده در انتظار تایید
  editSuspendedPreviousStatus?: OrderStatus; // وضعیت سفارش قبل از تعلیق به دلیل ویرایش نماینده
  recentlyEditedNotice?: string; // برچسب اعلام تغییرات به سایر واحدها پس از تایید مدیریت
  warehouseDiscrepancy?: {
    reason: string;
    reportedAt: string;
    reporterName: string;
    requestedQuantity?: number;
  };
  securityDetained?: {
    reason: string;
    detainedAt: string;
    officerName: string;
    action: 'RETURNED_TO_WAREHOUSE' | 'RETURNED_TO_SHIPPING';
  };
}

export interface Product {
  id: string;
  code?: string;
  name: string;
  category: string;
  pricePerUnit: number;
  unit: string;
  description: string;
  weight?: string; // Weight in kg or gr (e.g. "۲.۵ کیلوگرم")
  dimensions?: string; // Dimensions (e.g. "۲۵ * ۴۰ سانتی‌متر")
  coverageInfo?: string; // Usage info e.g., "۱۴ عدد در هر مترمربع" or "۱۲ عدد در هر متر طول"
  isEnabled: boolean; // فعال/غیرفعال بودن محصول
  primaryUnit?: string;      // واحد اصلی / واحد تولید (مثال: قالب)
  secondaryUnit?: string;    // واحد فرعی / واحد فروش (مثال: مترمربع)
  conversionRatio?: number;  // هر ۱ واحد فروش معادل چند واحد تولید است (مثال: ۱۴)
  defaultQuantity?: number;  // مقدار پیش‌فرض سفارش پیشنهادی مدیر بازرگانی (مثال: ۳۳۰)
  imageUrl?: string;         // تصویر محصول (آدرس URL یا بیس۶۴)
}

export type PersonType = 'REAL' | 'LEGAL';

export interface TerritoryAssignment {
  province: string;
  allCities: boolean; // if true, covers whole province
  cities?: string[];  // if allCities is false, list of specific cities in this province
}

export interface Agent {
  id: string;
  fullName: string; // نام و نام خانوادگی نماینده مسئول
  alias: string; // نام مستعار نمایندگی
  agentCode: string; // کد نمایندگی
  phoneNumber: string; // شماره تماس
  address: string; // آدرس مکتوب
  area: string; // محدوده فعالیت نمایندگی
  territories?: TerritoryAssignment[]; // محدوده تفکیکی استان‌ها و شهرها
  isExportAgent?: boolean; // آیا نمایندگی مجاز به ثبت سفارش صادراتی است
  isEnabled: boolean; // فعال / غیرفعال بودن
  personType?: PersonType; // 'REAL' (حقیقی) | 'LEGAL' (حقوقی)
  companyName?: string; // نام شرکت یا موسسه حقوقی
  registrationNumber?: string; // شماره ثبت شخص حقوقی
  economicCode?: string; // شماره اقتصادی (مشترک)
  nationalId?: string; // شناسه ملی (برای اشخاص حقوقی)
  nationalCode?: string; // کد ملی نماینده (برای اشخاص حقیقی)
  userId?: string; // شناسه حساب کاربری متناظر
}

export interface ShippingCompany {
  id: string;
  name: string;
  code: string;
  phoneNumber: string;
  managerName: string;
  address?: string;
  isEnabled: boolean;
  password?: string;
  nationalId?: string; // شناسه ملی (برای شرکت‌های حمل و نقل)
  economicCode?: string; // شماره اقتصادی (برای شرکت‌های حمل و نقل)
  userId?: string; // شناسه حساب کاربری متناظر
}

export interface PermanentDriver {
  id: string;
  driverName: string;
  driverPhone: string;
  licensePlate: string;
  vehicleType: string;
  shippingAgency?: string;
  nationalCode?: string;
  smartCardNumber?: string;
  isEnabled: boolean;
}

export type UserRole = 
  | 'SYSTEM_ADMIN' 
  | 'REPRESENTATIVE' 
  | 'SALES_MANAGER' 
  | 'FACTORY_TRANSPORT' 
  | 'SHIPPING_COMPANY' 
  | 'PRODUCT_WAREHOUSE' 
  | 'SECURITY_GATE' 
  | 'DRIVER' 
  | 'INFRASTRUCTURE';

export interface AppUser {
  id: string;
  username: string;
  fullName: string;
  phoneNumber: string;
  email?: string | null;
  emailVerified?: boolean;
  emailVerifiedAt?: string | null;
  role: UserRole;
  agentCode?: string | null;
  shippingCompanyId?: string | null;
  isEnabled: boolean;
  isOnline?: boolean;
  lastSeenAt?: string | null;
  mustChangePassword?: boolean;
  token?: string;
}

export type EmailProviderType = 'SMTP' | 'WEBHOOK_API';
export type WebhookProviderAdapter = 'GENERIC' | 'RESEND' | 'POSTMARK';

export interface EmailSettings {
  providerType: EmailProviderType;
  isEnabled: boolean;
  senderName: string;
  senderEmail: string;
  allowPasswordReset: boolean;
  allowNotifications: boolean;
  // SMTP
  smtpHost?: string;
  smtpPort?: number;
  smtpSecure?: boolean;
  smtpUser?: string;
  smtpPassword?: string;
  passwordConfigured?: boolean;
  clearSmtpPassword?: boolean;
  // Webhook / API
  webhookProvider?: WebhookProviderAdapter;
  apiUrl?: string;
  apiKey?: string;
  apiKeyConfigured?: boolean;
  clearApiKey?: boolean;
  apiMethod?: 'POST' | 'PUT';
  customHeaders?: string;
  encryptionKeyConfigured?: boolean;
}
