import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  AlertNotification,
  AlertRule,
  AuditActionType,
  AuditLogEntry,
  AuditStatus,
  BackupSnapshotMeta,
  CustomerCompany,
  FleetVehicle,
  HistoryActionEntry,
  InventoryItem,
  LoadRequest,
  LogisticsDatabase,
  PublicSystemUser,
  Shipment,
  SystemUser,
} from '../src/types/logistics.ts';
import { createDefaultRolePresets } from '../src/lib/rbac.ts';
import {
  calculateBearing,
  getHubByName,
  haversineDistanceKm,
  interpolateCoords,
  SOMALI_HUBS,
} from '../src/lib/somaliaCorridors.ts';
import {
  decryptBackupPayload,
  encryptBackupPayload,
  sha256Hex,
} from './security.ts';
import { scheduleFirestoreSync } from './firestoreAdmin.ts';

const DATA_DIR = process.env.VERCEL
  ? path.join('/tmp', 'sahan-xamuul-data')
  : path.resolve(process.cwd(), '.data');
const DB_FILE = path.join(DATA_DIR, 'logistics-db.json');
const BACKUPS_DIR = path.join(DATA_DIR, 'backups');

export function hasLocalDbFile(): boolean {
  return fs.existsSync(DB_FILE);
}

function ensureDirs(): void {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(BACKUPS_DIR)) fs.mkdirSync(BACKUPS_DIR, { recursive: true });
}

function buildSeedShipment(params: {
  id: string;
  trackingCode: string;
  customerId: string;
  customerName: string;
  cargoTitle: string;
  cargoWeightKg: number;
  packageCount: number;
  priority: Shipment['priority'];
  origin: string;
  destination: string;
  progressPct: number;
  speedKmh: number;
  status: Shipment['status'];
  delayReason?: string;
  vehicleId: string;
  vehiclePlate: string;
  vehicleType: Shipment['vehicleType'];
  driverName: string;
  driverPhone: string;
  carrierName: string;
  rateUsd: number;
  nowIso: string;
}): Shipment {
  const originHub = getHubByName(params.origin);
  const destHub = getHubByName(params.destination);
  const currentCoords = interpolateCoords(originHub, destHub, params.progressPct);
  const nextCoords = interpolateCoords(originHub, destHub, Math.min(100, params.progressPct + 5));
  const heading = calculateBearing(currentCoords, nextCoords);
  const distanceKm = haversineDistanceKm(originHub, destHub);
  const remainingKm = Math.max(0, Math.round(distanceKm * (1 - params.progressPct / 100)));
  const avgSpeed = params.speedKmh > 0 ? params.speedKmh : 54;
  const etaHours = params.status === 'Delivered' ? 0 : Math.max(1, Math.round(remainingKm / avgSpeed));
  const etaIso = new Date(Date.now() + etaHours * 3600 * 1000).toISOString();

  const milestones: Shipment['milestones'] = [
    {
      id: `${params.id}-m1`,
      status: 'Pending',
      location: `${originHub.name} Freight Terminal`,
      note: 'Cargo manifest registered and customs clearance verified.',
      timestamp: new Date(Date.now() - 18 * 3600 * 1000).toISOString(),
      actor: 'Amina Warsame',
    },
  ];
  if (params.status !== 'Pending') {
    milestones.push({
      id: `${params.id}-m2`,
      status: 'Dispatched',
      location: `${originHub.name} Gate 3`,
      note: `Assigned to ${params.vehiclePlate} (${params.driverName}).`,
      timestamp: new Date(Date.now() - 12 * 3600 * 1000).toISOString(),
      actor: 'Amina Warsame',
    });
  }
  if (params.status === 'In-Transit' || params.status === 'Delayed' || params.status === 'Delivered') {
    milestones.push({
      id: `${params.id}-m3`,
      status: 'In-Transit',
      location: `${originHub.name} → ${destHub.name} Corridor`,
      note: `Active telemetry tracking at ${params.progressPct}% corridor completion.`,
      timestamp: new Date(Date.now() - 5 * 3600 * 1000).toISOString(),
      actor: params.driverName,
    });
  }
  if (params.status === 'Delayed') {
    milestones.push({
      id: `${params.id}-m4`,
      status: 'Delayed',
      location: `${originHub.name} → ${destHub.name} Checkpoint`,
      note: params.delayReason || 'Seasonal road checkpoint inspection.',
      timestamp: new Date(Date.now() - 1 * 3600 * 1000).toISOString(),
      actor: params.driverName,
    });
  }
  if (params.status === 'Delivered') {
    milestones.push({
      id: `${params.id}-m5`,
      status: 'Delivered',
      location: `${destHub.name} Receiving Hub`,
      note: 'Cargo delivered and verified via digital ePOD.',
      timestamp: new Date(Date.now() - 2 * 3600 * 1000).toISOString(),
      actor: params.driverName,
    });
  }

  return {
    id: params.id,
    trackingCode: params.trackingCode,
    customerId: params.customerId,
    customerName: params.customerName,
    cargoTitle: params.cargoTitle,
    cargoWeightKg: params.cargoWeightKg,
    packageCount: params.packageCount,
    priority: params.priority,
    originCity: originHub.name,
    destinationCity: destHub.name,
    originCoords: { lat: originHub.lat, lng: originHub.lng },
    destinationCoords: { lat: destHub.lat, lng: destHub.lng },
    currentCoords,
    heading,
    speedKmh: params.speedKmh,
    progressPct: params.progressPct,
    distanceKm,
    etaHours,
    etaIso,
    status: params.status,
    delayReason: params.delayReason,
    vehicleId: params.vehicleId,
    vehiclePlate: params.vehiclePlate,
    vehicleType: params.vehicleType,
    driverName: params.driverName,
    driverPhone: params.driverPhone,
    carrierName: params.carrierName,
    rateUsd: params.rateUsd,
    epodVerified: params.status === 'Delivered',
    milestones,
    telemetryHistory: [
      {
        lat: currentCoords.lat,
        lng: currentCoords.lng,
        speedKmh: params.speedKmh,
        heading,
        timestamp: params.nowIso,
      },
    ],
    createdAt: new Date(Date.now() - 20 * 3600 * 1000).toISOString(),
    updatedAt: params.nowIso,
  };
}

function createInitialDatabase(): LogisticsDatabase {
  const nowIso = new Date().toISOString();
  const roles = createDefaultRolePresets(nowIso);

  const users: SystemUser[] = [
    {
      id: 'usr-admin',
      username: 'admin',
      email: 'admin@sahanxamuul.so',
      fullName: 'Abdirahman Farah',
      phone: '+252 63 500 1000',
      roleId: 'role-super-admin',
      roleName: 'Super Admin',
      status: 'Active',
      terminal: 'Muqdisho Port HQ',
      region: 'Banaadir',
      passwordHash: '', // Claimed via first-run bootstrap-admin or ADMIN_PASSCODE
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'usr-director',
      username: 'halima.ops',
      email: 'halima@sahanxamuul.so',
      fullName: 'Halima Duale',
      phone: '+252 63 442 8190',
      roleId: 'role-ops-director',
      roleName: 'Operations Director',
      status: 'Active',
      terminal: 'Berbera Corridor Hub',
      region: 'Saaxil',
      passwordHash: '',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'usr-dispatch',
      username: 'amina.dispatch',
      email: 'amina@sahanxamuul.so',
      fullName: 'Amina Warsame',
      phone: '+252 63 523 7711',
      roleId: 'role-lead-dispatcher',
      roleName: 'Lead Dispatcher',
      status: 'Active',
      terminal: 'Muqdisho Dispatch Center',
      region: 'Banaadir',
      passwordHash: '',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'usr-fleet',
      username: 'mohamed.fleet',
      email: 'mohamed@sahanxamuul.so',
      fullName: 'Mohamed Shire',
      phone: '+252 90 774 3310',
      roleId: 'role-fleet-manager',
      roleName: 'Fleet & Maintenance Manager',
      status: 'Active',
      terminal: 'Boosaaso Depot',
      region: 'Bari',
      passwordHash: '',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'usr-driver',
      username: 'hassan.driver',
      email: 'hassan@sahanxamuul.so',
      fullName: 'Hassan Guled',
      phone: '+252 63 410 9982',
      roleId: 'role-driver',
      roleName: 'Driver',
      status: 'Active',
      linkedDriverId: 'veh-1',
      terminal: 'Berbera Gate 2',
      region: 'Saaxil',
      passwordHash: '',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'usr-customer',
      username: 'barwaaqo.trade',
      email: 'logistics@barwaaqotrading.so',
      fullName: 'Fartun Adan',
      phone: '+252 63 590 4412',
      roleId: 'role-customer',
      roleName: 'Customer / Shipper',
      status: 'Active',
      terminal: 'Bakaara Trade Hub',
      region: 'Banaadir',
      passwordHash: '',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  const customers: CustomerCompany[] = [
    {
      id: 'cust-1',
      companyName: 'Barwaaqo General Trading',
      registrationCode: 'SOM-COM-8812',
      contactName: 'Fartun Adan',
      email: 'logistics@barwaaqotrading.so',
      phone: '+252 63 590 4412',
      city: 'Muqdisho',
      industry: 'Food Staples & Grains',
      verified: true,
      totalLoads: 42,
      createdAt: nowIso,
    },
    {
      id: 'cust-2',
      companyName: 'Saaxil Cold Chain Pharma',
      registrationCode: 'SML-PHR-3019',
      contactName: 'Dr. Ismail Muse',
      email: 'supply@saaxilpharma.so',
      phone: '+252 63 441 2290',
      city: 'Hargeysa',
      industry: 'Medical & Cold Chain',
      verified: true,
      totalLoads: 19,
      createdAt: nowIso,
    },
    {
      id: 'cust-3',
      companyName: 'Bari Construction & Steel',
      registrationCode: 'PNT-IND-5540',
      contactName: 'Saeed Jama',
      email: 'dispatch@baristeel.so',
      phone: '+252 90 779 1120',
      city: 'Boosaaso',
      industry: 'Construction Materials',
      verified: true,
      totalLoads: 27,
      createdAt: nowIso,
    },
    {
      id: 'cust-4',
      companyName: 'Jubba Agro Exports',
      registrationCode: 'JUB-AGR-2091',
      contactName: 'Khadija Omar',
      email: 'exports@jubbaagro.so',
      phone: '+252 63 512 8834',
      city: 'Kismaayo',
      industry: 'Agricultural Produce',
      verified: false,
      totalLoads: 6,
      createdAt: nowIso,
    },
  ];

  const vehicles: FleetVehicle[] = [
    {
      id: 'veh-1',
      plateNumber: 'SL-4082-B',
      trailerNumber: 'TRL-902',
      vehicleType: 'Konteener 40ft',
      capacityKg: 28000,
      driverName: 'Hassan Guled',
      driverPhone: '+252 63 410 9982',
      carrierName: 'Sahan Express Fleet',
      homeHub: 'Berbera',
      currentHub: 'Hargeysa',
      availability: 'On-Trip',
      activeShipmentId: 'shp-1',
      gpsDeviceId: 'GPS-HORN-101',
      lastServiceDate: '2026-11-18',
      createdAt: nowIso,
    },
    {
      id: 'veh-2',
      plateNumber: 'BN-7721-M',
      trailerNumber: 'TRL-414',
      vehicleType: 'Xamuul Weyn 20T',
      capacityKg: 20000,
      driverName: 'Liban Nur',
      driverPhone: '+252 63 540 2219',
      carrierName: 'Banaadir Heavy Haulage',
      homeHub: 'Muqdisho',
      currentHub: 'Gaalkacyo',
      availability: 'On-Trip',
      activeShipmentId: 'shp-2',
      gpsDeviceId: 'GPS-HORN-102',
      lastServiceDate: '2026-11-29',
      createdAt: nowIso,
    },
    {
      id: 'veh-3',
      plateNumber: 'PL-2190-G',
      trailerNumber: 'REF-108',
      vehicleType: 'Gaari Qaboojiye',
      capacityKg: 14000,
      driverName: 'Yusuf Barre',
      driverPhone: '+252 90 778 5521',
      carrierName: 'Puntland Cold Logistics',
      homeHub: 'Boosaaso',
      currentHub: 'Garoowe',
      availability: 'On-Trip',
      activeShipmentId: 'shp-3',
      gpsDeviceId: 'GPS-HORN-103',
      lastServiceDate: '2026-12-01',
      createdAt: nowIso,
    },
    {
      id: 'veh-4',
      plateNumber: 'BN-3318-K',
      trailerNumber: 'TRL-510',
      vehicleType: 'Gaari Dhexdhexaad 10T',
      capacityKg: 10000,
      driverName: 'Abdikadir Ali',
      driverPhone: '+252 63 588 0194',
      carrierName: 'Sahan Express Fleet',
      homeHub: 'Muqdisho',
      currentHub: 'Muqdisho',
      availability: 'Available',
      gpsDeviceId: 'GPS-HORN-104',
      lastServiceDate: '2026-12-03',
      createdAt: nowIso,
    },
    {
      id: 'veh-5',
      plateNumber: 'SL-8840-T',
      trailerNumber: 'TNK-205',
      vehicleType: 'Booyad / Shidaal',
      capacityKg: 24000,
      driverName: 'Dahir Osman',
      driverPhone: '+252 63 449 7731',
      carrierName: 'Red Sea Fuel Carriers',
      homeHub: 'Berbera',
      currentHub: 'Berbera',
      availability: 'Available',
      gpsDeviceId: 'GPS-HORN-105',
      lastServiceDate: '2026-11-24',
      createdAt: nowIso,
    },
    {
      id: 'veh-6',
      plateNumber: 'PL-6051-B',
      trailerNumber: 'TRL-771',
      vehicleType: 'Xamuul Weyn 20T',
      capacityKg: 20000,
      driverName: 'Mustafe Egal',
      driverPhone: '+252 90 771 4409',
      carrierName: 'Horn Corridor Transport',
      homeHub: 'Boosaaso',
      currentHub: 'Boosaaso',
      availability: 'Available',
      gpsDeviceId: 'GPS-HORN-106',
      lastServiceDate: '2026-12-04',
      createdAt: nowIso,
    },
    {
      id: 'veh-7',
      plateNumber: 'JB-1149-K',
      vehicleType: 'Gaari Qaboojiye',
      capacityKg: 14000,
      driverName: 'Warsame Hussein',
      driverPhone: '+252 63 519 6640',
      carrierName: 'Jubba Reefer Lines',
      homeHub: 'Kismaayo',
      currentHub: 'Kismaayo',
      availability: 'Maintenance',
      gpsDeviceId: 'GPS-HORN-107',
      lastServiceDate: '2026-10-15',
      createdAt: nowIso,
    },
  ];

  const shipments: Shipment[] = [
    buildSeedShipment({
      id: 'shp-1',
      trackingCode: 'SOM-2026-4810',
      customerId: 'cust-1',
      customerName: 'Barwaaqo General Trading',
      cargoTitle: '40ft Container — Import Rice & Cooking Oil',
      cargoWeightKg: 24500,
      packageCount: 480,
      priority: 'Priority',
      origin: 'Berbera',
      destination: 'Tog Wajaale',
      progressPct: 68,
      speedKmh: 62,
      status: 'In-Transit',
      vehicleId: 'veh-1',
      vehiclePlate: 'SL-4082-B',
      vehicleType: 'Konteener 40ft',
      driverName: 'Hassan Guled',
      driverPhone: '+252 63 410 9982',
      carrierName: 'Sahan Express Fleet',
      rateUsd: 1850,
      nowIso,
    }),
    buildSeedShipment({
      id: 'shp-2',
      trackingCode: 'SOM-2026-4811',
      customerId: 'cust-3',
      customerName: 'Bari Construction & Steel',
      cargoTitle: 'Structural Rebar & Solar Mounting Frames',
      cargoWeightKg: 19200,
      packageCount: 120,
      priority: 'Standard',
      origin: 'Muqdisho',
      destination: 'Garoowe',
      progressPct: 54,
      speedKmh: 0,
      status: 'Delayed',
      delayReason: 'Mudug corridor weighbridge & axle inspection queue (est. 2h delay).',
      vehicleId: 'veh-2',
      vehiclePlate: 'BN-7721-M',
      vehicleType: 'Xamuul Weyn 20T',
      driverName: 'Liban Nur',
      driverPhone: '+252 63 540 2219',
      carrierName: 'Banaadir Heavy Haulage',
      rateUsd: 2650,
      nowIso,
    }),
    buildSeedShipment({
      id: 'shp-3',
      trackingCode: 'SOM-2026-4812',
      customerId: 'cust-2',
      customerName: 'Saaxil Cold Chain Pharma',
      cargoTitle: 'Temperature-Controlled Vaccines & IV Solutions (2°C–8°C)',
      cargoWeightKg: 8400,
      packageCount: 210,
      priority: 'Cold Chain',
      origin: 'Boosaaso',
      destination: 'Gaalkacyo',
      progressPct: 42,
      speedKmh: 58,
      status: 'In-Transit',
      vehicleId: 'veh-3',
      vehiclePlate: 'PL-2190-G',
      vehicleType: 'Gaari Qaboojiye',
      driverName: 'Yusuf Barre',
      driverPhone: '+252 90 778 5521',
      carrierName: 'Puntland Cold Logistics',
      rateUsd: 2200,
      nowIso,
    }),
    buildSeedShipment({
      id: 'shp-4',
      trackingCode: 'SOM-2026-4805',
      customerId: 'cust-1',
      customerName: 'Barwaaqo General Trading',
      cargoTitle: 'Regional Wholesale Sugar & Flour Pallets',
      cargoWeightKg: 16500,
      packageCount: 330,
      priority: 'Standard',
      origin: 'Muqdisho',
      destination: 'Baydhabo',
      progressPct: 100,
      speedKmh: 0,
      status: 'Delivered',
      vehicleId: 'veh-4',
      vehiclePlate: 'BN-3318-K',
      vehicleType: 'Gaari Dhexdhexaad 10T',
      driverName: 'Abdikadir Ali',
      driverPhone: '+252 63 588 0194',
      carrierName: 'Sahan Express Fleet',
      rateUsd: 1120,
      nowIso,
    }),
    buildSeedShipment({
      id: 'shp-5',
      trackingCode: 'SOM-2026-4815',
      customerId: 'cust-4',
      customerName: 'Jubba Agro Exports',
      cargoTitle: 'Dried Lemon & Sesame Seed Export Lots',
      cargoWeightKg: 11800,
      packageCount: 260,
      priority: 'Priority',
      origin: 'Kismaayo',
      destination: 'Muqdisho',
      progressPct: 14,
      speedKmh: 48,
      status: 'Dispatched',
      vehicleId: 'veh-6',
      vehiclePlate: 'PL-6051-B',
      vehicleType: 'Xamuul Weyn 20T',
      driverName: 'Mustafe Egal',
      driverPhone: '+252 90 771 4409',
      carrierName: 'Horn Corridor Transport',
      rateUsd: 1640,
      nowIso,
    }),
  ];

  const loadRequests: LoadRequest[] = [
    {
      id: 'lr-1',
      requestCode: 'RAR-2026-104',
      customerId: 'cust-2',
      customerName: 'Saaxil Cold Chain Pharma',
      originCity: 'Berbera',
      destinationCity: 'Hargeysa',
      cargoTitle: 'Hospital Diagnostic Equipment & Reagents',
      cargoDescription: 'Palletized medical devices requiring steady transit and port clearance documentation.',
      packageCount: 64,
      weightKg: 7200,
      requiredVehicleType: 'Gaari Dhexdhexaad 10T',
      priority: 'Priority',
      offeredRateUsd: 980,
      pickupDate: '2026-12-12',
      status: 'Published',
      reviewedBy: 'Amina Warsame',
      applications: [
        {
          id: 'app-1',
          loadRequestId: 'lr-1',
          vehicleId: 'veh-4',
          vehiclePlate: 'BN-3318-K',
          vehicleType: 'Gaari Dhexdhexaad 10T',
          driverName: 'Abdikadir Ali',
          driverPhone: '+252 63 588 0194',
          carrierName: 'Sahan Express Fleet',
          proposedRateUsd: 950,
          estimatedHours: 4,
          note: 'Ready for immediate morning loading at Berbera Gate 2.',
          status: 'Pending',
          submittedBy: 'Mohamed Shire',
          createdAt: nowIso,
        },
      ],
      createdBy: 'Dr. Ismail Muse',
      createdAt: new Date(Date.now() - 8 * 3600 * 1000).toISOString(),
      updatedAt: nowIso,
    },
    {
      id: 'lr-2',
      requestCode: 'RAR-2026-105',
      customerId: 'cust-3',
      customerName: 'Bari Construction & Steel',
      originCity: 'Boosaaso',
      destinationCity: 'Garoowe',
      cargoTitle: 'Diesel Generator Units & Fuel Drums',
      cargoDescription: 'Two 250kVA generators plus sealed fuel supply drums for Nugaal solar substation.',
      packageCount: 32,
      weightKg: 18500,
      requiredVehicleType: 'Xamuul Weyn 20T',
      priority: 'Standard',
      offeredRateUsd: 1750,
      pickupDate: '2026-12-13',
      status: 'PendingReview',
      applications: [],
      createdBy: 'Saeed Jama',
      createdAt: new Date(Date.now() - 3 * 3600 * 1000).toISOString(),
      updatedAt: nowIso,
    },
    {
      id: 'lr-3',
      requestCode: 'RAR-2026-106',
      customerId: 'cust-1',
      customerName: 'Barwaaqo General Trading',
      originCity: 'Berbera',
      destinationCity: 'Tog Wajaale',
      cargoTitle: 'Bulk Refined Diesel Supply Tanker',
      cargoDescription: 'Cross-border commercial fuel shipment with customs transit bond.',
      packageCount: 1,
      weightKg: 23000,
      requiredVehicleType: 'Booyad / Shidaal',
      priority: 'Priority',
      offeredRateUsd: 2150,
      pickupDate: '2026-12-14',
      status: 'Published',
      reviewedBy: 'Amina Warsame',
      applications: [],
      createdBy: 'Fartun Adan',
      createdAt: new Date(Date.now() - 5 * 3600 * 1000).toISOString(),
      updatedAt: nowIso,
    },
  ];

  const inventory: InventoryItem[] = [
    {
      id: 'inv-1',
      sku: 'MGQ-GRAIN-50K',
      name: 'Basmati Rice 50kg Export Sacks',
      category: 'Food Staples',
      hubCity: 'Muqdisho',
      warehouseZone: 'Port Shed A-04',
      unit: 'sacks',
      quantityOnHand: 1420,
      reservedQty: 320,
      reorderThreshold: 400,
      lastSyncedAt: nowIso,
      source: 'wms_webhook',
    },
    {
      id: 'inv-2',
      sku: 'BBO-COLD-VAX',
      name: 'Insulated Cold-Chain Vaccine Crates',
      category: 'Medical Cold Chain',
      hubCity: 'Berbera',
      warehouseZone: 'Reefer Bay C-01',
      unit: 'crates',
      quantityOnHand: 38,
      reservedQty: 14,
      reorderThreshold: 50,
      lastSyncedAt: nowIso,
      source: 'wms_webhook',
    },
    {
      id: 'inv-3',
      sku: 'BSA-STEEL-16M',
      name: '16mm Structural Steel Rebar Bundles',
      category: 'Construction',
      hubCity: 'Boosaaso',
      warehouseZone: 'Yard B-11',
      unit: 'bundles',
      quantityOnHand: 285,
      reservedQty: 60,
      reorderThreshold: 120,
      lastSyncedAt: nowIso,
      source: 'manual',
    },
    {
      id: 'inv-4',
      sku: 'HGA-SOLAR-550',
      name: '550W Monocrystalline Solar Panels',
      category: 'Energy & Telecom',
      hubCity: 'Hargeysa',
      warehouseZone: 'Depot H-02',
      unit: 'pallets',
      quantityOnHand: 22,
      reservedQty: 8,
      reorderThreshold: 30,
      lastSyncedAt: nowIso,
      source: 'manual',
    },
    {
      id: 'inv-5',
      sku: 'KMU-SESAME-25',
      name: 'Export-Grade Sesame Bags 25kg',
      category: 'Agriculture',
      hubCity: 'Kismaayo',
      warehouseZone: 'Port Terminal K-03',
      unit: 'bags',
      quantityOnHand: 640,
      reservedQty: 180,
      reorderThreshold: 200,
      lastSyncedAt: nowIso,
      source: 'manual',
    },
  ];

  const notifications: AlertNotification[] = [
    {
      id: 'ntf-1',
      category: 'shipment',
      channel: 'sms',
      triggerEvent: 'Delayed',
      title: 'Corridor Delay Reported — SOM-2026-4811',
      message: 'BN-7721-M delayed on Muqdisho → Garoowe corridor due to Mudug weighbridge inspection.',
      read: false,
      shipmentId: 'shp-2',
      trackingCode: 'SOM-2026-4811',
      createdAt: new Date(Date.now() - 45 * 60 * 1000).toISOString(),
    },
    {
      id: 'ntf-2',
      category: 'workflow',
      channel: 'email',
      triggerEvent: 'Workflow',
      title: 'New Load Request Pending Review — RAR-2026-105',
      message: 'Bari Construction & Steel submitted a 18.5T Boosaaso → Garoowe cargo request.',
      read: false,
      loadRequestId: 'lr-2',
      createdAt: new Date(Date.now() - 3 * 3600 * 1000).toISOString(),
    },
    {
      id: 'ntf-3',
      category: 'system',
      channel: 'webhook',
      triggerEvent: 'LowStock',
      title: 'Low Stock Alert — BBO-COLD-VAX (Berbera)',
      message: 'On-hand stock (38 crates) dropped below reorder threshold (50 crates).',
      read: false,
      createdAt: new Date(Date.now() - 90 * 60 * 1000).toISOString(),
    },
  ];

  const alertRules: AlertRule[] = [
    {
      id: 'rule-1',
      name: 'Corridor Delay Escalation',
      triggerEvent: 'Delayed',
      channels: ['sms', 'email'],
      recipientTarget: 'ops-desk@sahanxamuul.so',
      enabled: true,
      lastTriggeredAt: new Date(Date.now() - 45 * 60 * 1000).toISOString(),
      createdAt: nowIso,
    },
    {
      id: 'rule-2',
      name: 'Delivery Confirmation & ePOD Dispatch',
      triggerEvent: 'Delivered',
      channels: ['email', 'webhook'],
      recipientTarget: 'billing@sahanxamuul.so',
      webhookUrl: 'https://hooks.sahanxamuul.example/v1/delivery-events',
      enabled: true,
      createdAt: nowIso,
    },
    {
      id: 'rule-3',
      name: 'Warehouse Low Stock Alert',
      triggerEvent: 'LowStock',
      channels: ['email', 'sms'],
      recipientTarget: 'wms-alerts@sahanxamuul.so',
      enabled: true,
      lastTriggeredAt: new Date(Date.now() - 90 * 60 * 1000).toISOString(),
      createdAt: nowIso,
    },
  ];

  const historyActions: HistoryActionEntry[] = [
    {
      id: 'hist-1',
      module: 'Dispatch',
      action: 'DISPATCH_CREATED',
      actorName: 'Amina Warsame',
      actorRole: 'Lead Dispatcher',
      entityCode: 'SOM-2026-4810',
      summary: 'Dispatched 40ft container on Berbera → Tog Wajaale corridor with SL-4082-B.',
      timestamp: new Date(Date.now() - 12 * 3600 * 1000).toISOString(),
    },
    {
      id: 'hist-2',
      module: 'Marketplace',
      action: 'LOAD_PUBLISHED',
      actorName: 'Amina Warsame',
      actorRole: 'Lead Dispatcher',
      entityCode: 'RAR-2026-104',
      summary: 'Approved and published Saaxil Cold Chain Pharma request to Fleet Load Board.',
      timestamp: new Date(Date.now() - 6 * 3600 * 1000).toISOString(),
    },
    {
      id: 'hist-3',
      module: 'Inventory',
      action: 'WMS_SYNC',
      actorName: 'WMS Store Command',
      actorRole: 'System',
      entityCode: 'BBO-COLD-VAX',
      summary: 'Updated Berbera cold-chain crate stock to 38 units; triggered LowStock alert.',
      timestamp: new Date(Date.now() - 90 * 60 * 1000).toISOString(),
    },
  ];

  const auditLogs: AuditLogEntry[] = [
    {
      id: 'aud-1',
      actionType: 'SYSTEM',
      status: 'Success',
      actorId: 'system',
      actorName: 'Sahan Xamuul Core',
      actorRole: 'System',
      resource: 'database/seed',
      summary: 'Initialized Horn of Africa corridor datastore with 9 Somali hubs and 8 RBAC presets.',
      details: { hubs: 9, roles: roles.length },
      ipAddress: '127.0.0.1',
      deviceInfo: 'Server Runtime',
      timestamp: nowIso,
    },
  ];

  return {
    meta: {
      version: 1,
      bootstrapped: false,
      lastUpdatedAt: nowIso,
      processedMutationIds: [],
    },
    settings: {
      companyName: 'Sahan Xamuul Logistics',
      hotlinePhone: '+252 63 500 8080',
      supportEmail: 'dispatch@sahanxamuul.so',
      headquartersCity: 'Muqdisho',
      defaultLocale: 'en',
      currency: 'USD',
      requireAdminApprovalForLoads: true,
      onlyIdleVehiclesCanApply: true,
      autoDispatchShipmentOnAccept: true,
      autoDailyBackups: true,
      operatingHubs: SOMALI_HUBS.map((h) => ({ ...h, active: true })),
      updatedAt: nowIso,
    },
    roles,
    users,
    customers,
    vehicles,
    loadRequests,
    shipments,
    epods: [],
    inventory,
    notifications,
    alertRules,
    auditLogs,
    historyActions,
    backups: [],
  };
}

let cachedDb: LogisticsDatabase | null = null;
let cachedDbMtimeMs = 0;

export function loadDb(): LogisticsDatabase {
  ensureDirs();
  if (fs.existsSync(DB_FILE)) {
    try {
      const stat = fs.statSync(DB_FILE);
      if (cachedDb && stat.mtimeMs === cachedDbMtimeMs) {
        return cachedDb;
      }
      const raw = fs.readFileSync(DB_FILE, 'utf8');
      cachedDb = JSON.parse(raw) as LogisticsDatabase;
      if (
        cachedDb.settings &&
        (!Array.isArray(cachedDb.settings.operatingHubs) || cachedDb.settings.operatingHubs.length === 0)
      ) {
        cachedDb.settings.operatingHubs = SOMALI_HUBS.map((h) => ({ ...h, active: true }));
      }
      cachedDbMtimeMs = stat.mtimeMs;
      return cachedDb;
    } catch {
      if (cachedDb) return cachedDb;
      // Fall through to reinitialize if corrupted
    }
  }
  cachedDb = createInitialDatabase();
  saveDbLocalOnly(cachedDb);
  return cachedDb;
}

export function saveDbLocalOnly(db: LogisticsDatabase): void {
  ensureDirs();
  cachedDb = db;
  const tmpFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmpFile, DB_FILE);
  try {
    cachedDbMtimeMs = fs.statSync(DB_FILE).mtimeMs;
  } catch {
    // ignore stat error
  }
}

export function saveDb(db: LogisticsDatabase): void {
  db.meta.lastUpdatedAt = new Date().toISOString();
  saveDbLocalOnly(db);
  scheduleFirestoreSync(db);
}

export function toPublicUser(user: SystemUser): PublicSystemUser {
  const { passwordHash: _ignored, ...rest } = user;
  return rest;
}

export function appendAuditLog(
  db: LogisticsDatabase,
  entry: {
    actionType: AuditActionType;
    status: AuditStatus;
    actorId: string;
    actorName: string;
    actorRole: string;
    resource: string;
    summary: string;
    details?: Record<string, unknown>;
    ipAddress?: string;
    deviceInfo?: string;
  }
): AuditLogEntry {
  const item: AuditLogEntry = {
    id: `aud-${crypto.randomUUID().slice(0, 8)}`,
    actionType: entry.actionType,
    status: entry.status,
    actorId: entry.actorId,
    actorName: entry.actorName,
    actorRole: entry.actorRole,
    resource: entry.resource,
    summary: entry.summary,
    details: entry.details ?? {},
    ipAddress: entry.ipAddress ?? '127.0.0.1',
    deviceInfo: entry.deviceInfo ?? 'Web Client',
    timestamp: new Date().toISOString(),
  };
  db.auditLogs.unshift(item);
  if (db.auditLogs.length > 500) db.auditLogs.length = 500;
  return item;
}

export function appendHistoryAction(
  db: LogisticsDatabase,
  entry: {
    module: string;
    action: string;
    actorName: string;
    actorRole: string;
    entityCode?: string;
    summary: string;
  }
): HistoryActionEntry {
  const item: HistoryActionEntry = {
    id: `hist-${crypto.randomUUID().slice(0, 8)}`,
    ...entry,
    timestamp: new Date().toISOString(),
  };
  db.historyActions.unshift(item);
  if (db.historyActions.length > 500) db.historyActions.length = 500;
  return item;
}

export function createBackupSnapshot(
  db: LogisticsDatabase,
  createdBy: string,
  trigger: 'manual' | 'scheduled'
): BackupSnapshotMeta {
  ensureDirs();
  const id = `bkp-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const fileName = `${id}.json`;
  const targetPath = path.resolve(BACKUPS_DIR, fileName);
  if (!targetPath.startsWith(BACKUPS_DIR + path.sep)) {
    throw new Error('Invalid backup path.');
  }
  const snapshotJson = JSON.stringify(db, null, 2);
  const { payload, encrypted } = encryptBackupPayload(snapshotJson);
  fs.writeFileSync(targetPath, payload, 'utf8');
  const sizeBytes = Buffer.byteLength(payload, 'utf8');
  const sha256 = sha256Hex(payload);
  const meta: BackupSnapshotMeta = {
    id,
    fileName,
    createdAt: new Date().toISOString(),
    createdBy,
    trigger,
    sizeBytes,
    sha256,
    encrypted,
  };
  db.backups.unshift(meta);
  if (db.backups.length > 30) db.backups.length = 30;
  saveDb(db);
  return meta;
}

export function readBackupFile(meta: BackupSnapshotMeta): { raw: string; verified: boolean } {
  ensureDirs();
  const safeName = path.basename(meta.fileName);
  const resolved = path.resolve(BACKUPS_DIR, safeName);
  if (!resolved.startsWith(BACKUPS_DIR + path.sep) || !fs.existsSync(resolved)) {
    throw new Error('Backup snapshot file not found.');
  }
  const raw = fs.readFileSync(resolved, 'utf8');
  const actualHash = sha256Hex(raw);
  return { raw, verified: actualHash === meta.sha256 };
}

export function restoreBackupSnapshot(
  db: LogisticsDatabase,
  backupId: string
): LogisticsDatabase {
  const meta = db.backups.find((b) => b.id === backupId);
  if (!meta) throw new Error('Backup snapshot not found.');
  const { raw, verified } = readBackupFile(meta);
  if (!verified) {
    throw new Error('Backup SHA-256 checksum mismatch; restore aborted.');
  }
  const decryptedJson = decryptBackupPayload(raw, meta.encrypted);
  const parsed = JSON.parse(decryptedJson) as LogisticsDatabase;
  // Preserve current backup index so user doesn't lose snapshot records
  parsed.backups = db.backups;
  // Preserve current user credentials & bootstrap flag so admin isn't locked out
  if (!parsed.meta.bootstrapped && db.meta.bootstrapped) {
    parsed.meta.bootstrapped = true;
  }
  saveDb(parsed);
  return parsed;
}
