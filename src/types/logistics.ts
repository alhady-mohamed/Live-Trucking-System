export type LocaleCode =
  | 'so'
  | 'en'
  | 'ar'
  | 'am'
  | 'sw'
  | 'om'
  | 'ti'
  | 'fr'
  | 'it'
  | 'tr'
  | 'es'
  | 'de'
  | 'pt'
  | 'zh'
  | 'hi';

export type CurrencyCode = 'USD' | 'SOS';

export type RbacPageId =
  | 'map'
  | 'customers'
  | 'fleet'
  | 'epod'
  | 'inventory'
  | 'analytics'
  | 'notifications'
  | 'management'
  | 'settings';

export type RbacAction = 'read' | 'write' | 'update' | 'import' | 'export';

export type ActionPermissions = Record<RbacAction, boolean>;

export type PagePermissions = Record<string, ActionPermissions>;

export type RolePermissionMatrix = Record<RbacPageId, PagePermissions>;

export interface RolePreset {
  id: string;
  name: string;
  description: string;
  locked: boolean;
  permissions: RolePermissionMatrix;
  createdAt: string;
  updatedAt: string;
}

export type UserAccountStatus = 'Active' | 'Locked' | 'Disabled';

export interface SystemUser {
  id: string;
  username: string;
  email: string;
  fullName: string;
  phone: string;
  roleId: string;
  roleName: string;
  status: UserAccountStatus;
  linkedDriverId?: string;
  terminal?: string;
  region?: string;
  avatarUrl?: string;
  isOnDuty?: boolean;
  liveLat?: number;
  liveLng?: number;
  liveSpeedKmh?: number;
  liveHeading?: number;
  liveAccuracyM?: number;
  liveUpdatedAt?: string;
  passwordHash: string;
  lastLoginAt?: string;
  createdAt: string;
  updatedAt: string;
}

export type PublicSystemUser = Omit<SystemUser, 'passwordHash'>;

export interface DriverLiveLocation {
  uid: string;
  displayName: string;
  phone?: string;
  vehiclePlate?: string;
  vehicleId?: string;
  isOnDuty: boolean;
  lat: number;
  lng: number;
  speedKmh: number;
  heading: number;
  accuracyM?: number;
  updatedAt: string;
}

export interface SomaliHub {
  id: string;
  name: string;
  region: string;
  regionId?: string;
  lat: number;
  lng: number;
  code: string;
  type: 'port' | 'hub' | 'border';
  active?: boolean;
  notes?: string;
  updatedAt?: string;
}

export interface OperatingRegion {
  id: string;
  name: string;
  code: string;
  lat: number;
  lng: number;
  active: boolean;
  notes?: string;
  createdAt?: string;
  updatedAt?: string;
}

export type VehicleType =
  | 'Xamuul Weyn 20T'
  | 'Gaari Qaboojiye'
  | 'Konteener 40ft'
  | 'Gaari Dhexdhexaad 10T'
  | 'Booyad / Shidaal';

export type VehicleAvailability = 'Available' | 'On-Trip' | 'Maintenance';

export interface FleetVehicle {
  id: string;
  plateNumber: string;
  trailerNumber?: string;
  vehicleType: VehicleType;
  capacityKg: number;
  driverName: string;
  driverPhone: string;
  carrierName: string;
  homeHub: string;
  currentHub: string;
  availability: VehicleAvailability;
  activeShipmentId?: string;
  gpsDeviceId: string;
  lastServiceDate: string;
  createdAt: string;
}

export type ShipmentStatus =
  | 'Pending'
  | 'Dispatched'
  | 'In-Transit'
  | 'Delayed'
  | 'Delivered';

export type LoadPriority = 'Standard' | 'Priority' | 'Cold Chain';

export interface ShipmentMilestone {
  id: string;
  status: ShipmentStatus;
  location: string;
  note: string;
  timestamp: string;
  actor: string;
}

export interface TelemetryPoint {
  lat: number;
  lng: number;
  speedKmh: number;
  heading: number;
  timestamp: string;
}

export interface Shipment {
  id: string;
  trackingCode: string; // SOM-2026-XXXX
  linkedLoadRequestId?: string;
  customerId?: string;
  customerName: string;
  cargoTitle: string;
  cargoWeightKg: number;
  packageCount: number;
  priority: LoadPriority;
  originCity: string;
  destinationCity: string;
  originCoords: { lat: number; lng: number };
  destinationCoords: { lat: number; lng: number };
  currentCoords: { lat: number; lng: number };
  heading: number;
  speedKmh: number;
  progressPct: number;
  distanceKm: number;
  etaHours: number;
  etaIso: string;
  status: ShipmentStatus;
  delayReason?: string;
  vehicleId?: string;
  vehiclePlate: string;
  vehicleType: VehicleType;
  driverName: string;
  driverPhone: string;
  carrierName: string;
  rateUsd: number;
  epodId?: string;
  epodVerified: boolean;
  milestones: ShipmentMilestone[];
  telemetryHistory: TelemetryPoint[];
  createdAt: string;
  updatedAt: string;
}

export type LoadRequestStatus =
  | 'PendingReview'
  | 'Published'
  | 'Assigned'
  | 'Rejected';

export type ApplicationStatus = 'Pending' | 'Accepted' | 'Declined';

export interface VehicleApplication {
  id: string;
  loadRequestId: string;
  vehicleId: string;
  vehiclePlate: string;
  vehicleType: VehicleType;
  driverName: string;
  driverPhone: string;
  carrierName: string;
  proposedRateUsd: number;
  estimatedHours: number;
  note: string;
  status: ApplicationStatus;
  submittedBy: string;
  submittedByUserId?: string;
  createdAt: string;
}

export interface LoadRequest {
  id: string;
  requestCode: string; // RAR-2026-XXX
  customerId: string;
  customerName: string;
  originCity: string;
  destinationCity: string;
  cargoTitle: string;
  cargoDescription: string;
  packageCount: number;
  weightKg: number;
  requiredVehicleType: VehicleType;
  priority: LoadPriority;
  offeredRateUsd: number;
  pickupDate: string;
  status: LoadRequestStatus;
  reviewNote?: string;
  reviewedBy?: string;
  linkedShipmentId?: string;
  linkedTrackingCode?: string;
  applications: VehicleApplication[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerCompany {
  id: string;
  companyName: string;
  registrationCode: string;
  contactName: string;
  email: string;
  phone: string;
  city: string;
  industry: string;
  verified: boolean;
  totalLoads: number;
  createdAt: string;
}

export type EpodAttachmentType = 'bol' | 'manifest' | 'cargo_photo';

export interface EpodAttachment {
  id: string;
  type: EpodAttachmentType;
  fileName: string;
  mimeType: string;
  dataUrl: string;
}

export interface EpodSubmission {
  id: string;
  clientMutationId: string;
  shipmentId: string;
  trackingCode: string;
  recipientName: string;
  recipientTitle: string;
  deliveryNotes: string;
  signatureDataUrl: string;
  gpsCoords: { lat: number; lng: number } | null;
  attachments: EpodAttachment[];
  submittedBy: string;
  submittedAt: string;
  verified: boolean;
}

export interface InventoryItem {
  id: string;
  sku: string;
  name: string;
  category: string;
  hubCity: string;
  warehouseZone: string;
  unit: string;
  quantityOnHand: number;
  reservedQty: number;
  reorderThreshold: number;
  lastSyncedAt: string;
  source: 'manual' | 'wms_webhook';
}

export type NotificationCategory = 'workflow' | 'shipment' | 'system';
export type NotificationChannel = 'email' | 'sms' | 'webhook';
export type AlertTriggerEvent =
  | 'Pending'
  | 'Dispatched'
  | 'In-Transit'
  | 'Delayed'
  | 'Delivered'
  | 'LowStock';

export interface AlertNotification {
  id: string;
  category: NotificationCategory;
  channel: NotificationChannel;
  triggerEvent: AlertTriggerEvent | 'Workflow' | 'Security';
  title: string;
  message: string;
  read: boolean;
  shipmentId?: string;
  trackingCode?: string;
  loadRequestId?: string;
  createdAt: string;
}

export interface AlertRule {
  id: string;
  name: string;
  triggerEvent: AlertTriggerEvent;
  channels: NotificationChannel[];
  recipientTarget: string;
  webhookUrl?: string;
  enabled: boolean;
  lastTriggeredAt?: string;
  createdAt: string;
}

export type AuditActionType =
  | 'CREATE'
  | 'UPDATE'
  | 'DELETE'
  | 'LOGIN'
  | 'PERMISSION_CHANGE'
  | 'ACCOUNT_LOCK'
  | 'EXPORT'
  | 'SYSTEM';

export type AuditStatus = 'Success' | 'Warning' | 'Failed' | 'Flagged';

export interface AuditLogEntry {
  id: string;
  actionType: AuditActionType;
  status: AuditStatus;
  actorId: string;
  actorName: string;
  actorRole: string;
  resource: string;
  summary: string;
  details: Record<string, unknown>;
  ipAddress: string;
  deviceInfo: string;
  timestamp: string;
}

export interface HistoryActionEntry {
  id: string;
  module: string;
  action: string;
  actorName: string;
  actorRole: string;
  entityCode?: string;
  summary: string;
  timestamp: string;
}

export interface SystemSettings {
  companyName: string;
  tagline?: string;
  hotlinePhone: string;
  supportEmail: string;
  headquartersCity: string;
  defaultLocale: LocaleCode;
  currency: CurrencyCode;
  requireAdminApprovalForLoads: boolean;
  onlyIdleVehiclesCanApply: boolean;
  autoDispatchShipmentOnAccept: boolean;
  autoDailyBackups: boolean;
  operatingHubs?: SomaliHub[];
  exportHeaderImage?: string;
  exportFooterImage?: string;
  updatedAt: string;
}

export interface BackupSnapshotMeta {
  id: string;
  fileName: string;
  createdAt: string;
  createdBy: string;
  trigger: 'manual' | 'scheduled';
  sizeBytes: number;
  sha256: string;
  encrypted: boolean;
}

export interface LogisticsDatabase {
  meta: {
    version: number;
    bootstrapped: boolean;
    lastUpdatedAt: string;
    processedMutationIds: string[];
  };
  settings: SystemSettings;
  roles: RolePreset[];
  users: SystemUser[];
  customers: CustomerCompany[];
  vehicles: FleetVehicle[];
  loadRequests: LoadRequest[];
  shipments: Shipment[];
  epods: EpodSubmission[];
  inventory: InventoryItem[];
  notifications: AlertNotification[];
  alertRules: AlertRule[];
  auditLogs: AuditLogEntry[];
  historyActions: HistoryActionEntry[];
  backups: BackupSnapshotMeta[];
}
