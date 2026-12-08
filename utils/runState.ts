import fs from 'fs';
import path from 'path';
import { getCurrentDateTimeLabels, type EnvKey, type ResolvedEnv } from '../config/env';

export interface ServiceBookingState {
  name: string;
  staff: string;
  resource: string;
  timeSlot?: string;
  price?: number;
  durationMins?: number;
}

export interface RunState {
  envKey: EnvKey;
  outletId: string;
  startedAt: string;
  updatedAt: string;
  appointment: {
    dateLabel: string;
    timeSlot: string;
    clientName: string;
    clientMobile: string;
    clientId: string;
    services: ServiceBookingState[];
    appointmentId?: string;
  };
  billing: {
    quickSaleUrl?: string;
    subTotal?: number;
    tax?: number;
    grandTotal?: number;
    cashPaid?: number;
    payableAmount?: number;
  };
  invoice: {
    invoiceNo?: string;
    invoiceUrl?: string;
    correctedInvoiceUrl?: string;
    isEdited: boolean;
  };
}

export interface RunStatePatch {
  appointment?: Partial<RunState['appointment']>;
  billing?: Partial<RunState['billing']>;
  invoice?: Partial<RunState['invoice']>;
}

/** Creates a fresh typed RunState initialized with dynamic current date/time and shared test data. */
export function createRunState(resolvedEnv: ResolvedEnv, now: Date = new Date()): RunState {
  const { currentDate, currentTime } = getCurrentDateTimeLabels(now);
  const { client, services } = resolvedEnv.sharedTestData;
  const isoNow = now.toISOString();

  return {
    envKey: resolvedEnv.key,
    outletId: resolvedEnv.outletId,
    startedAt: isoNow,
    updatedAt: isoNow,
    appointment: {
      dateLabel: currentDate,
      timeSlot: currentTime,
      clientName: client.name,
      clientMobile: client.mobile,
      clientId: client.clientId,
      services: [
        {
          name: services.primary.name,
          staff: services.primary.staff,
          resource: services.primary.resource,
          price: services.primary.price,
          durationMins: services.primary.durationMins,
        },
      ],
    },
    billing: {},
    invoice: {
      isEdited: false,
    },
  };
}

/** Merges updated runtime fields (slot, invoice #, URLs) into RunState and bumps `updatedAt`. */
export function updateRunState(state: RunState, patch: RunStatePatch): RunState {
  if (patch.appointment) {
    Object.assign(state.appointment, patch.appointment);
  }
  if (patch.billing) {
    Object.assign(state.billing, patch.billing);
  }
  if (patch.invoice) {
    Object.assign(state.invoice, patch.invoice);
  }
  state.updatedAt = new Date().toISOString();
  return state;
}

/** Returns default persistence path under `test-results/` for an environment's RunState JSON. */
export function getDefaultRunStatePath(envKey: EnvKey): string {
  return path.resolve(process.cwd(), 'test-results', `run-state-${envKey}.json`);
}

/** Persists RunState to disk so chained or multi-file specs can share runtime identifiers. */
export function saveRunState(state: RunState, filePath = getDefaultRunStatePath(state.envKey)): string {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf-8');
  return filePath;
}

/** Loads previously saved RunState from disk, returning `null` if none exists yet. */
export function loadRunState(envKey: EnvKey, filePath = getDefaultRunStatePath(envKey)): RunState | null {
  if (!fs.existsSync(filePath)) {
    return null;
  }
  return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as RunState;
}

/** Removes any persisted RunState JSON for the given environment or file path. */
export function clearRunState(envKey: EnvKey, filePath = getDefaultRunStatePath(envKey)): void {
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }
}
