import fs from 'fs';
import path from 'path';

export type EnvKey = 'qa' | 'dev' | 'prod';

export interface CookieConfig {
  name: string;
  value: string;
  domain: string;
  path: string;
  secure: boolean;
  httpOnly: boolean;
}

export interface EnvironmentProfile {
  name: string;
  baseUrl: string;
  loginUrl: string;
  loginPath: string;
  appointmentPath: string;
  reportsPath: string;
  username: string;
  password: string;
  outletId: string;
  cookies: CookieConfig[];
}

export interface ResolvedEnv extends EnvironmentProfile {
  key: EnvKey;
  appointmentUrl: string;
  reportsUrl: string;
  manualCaptchaPause: boolean;
  sharedTestData: EnvironmentsFile['sharedTestData'];
  validationRules: EnvironmentsFile['validationRules'];
}

interface EnvironmentsFile {
  defaultEnv: EnvKey;
  environments: Record<EnvKey, EnvironmentProfile>;
  sharedTestData: {
    branch: { name: string; outletId: string; location: string };
    client: { name: string; countryCode: string; mobile: string; clientId: string; email: string };
    services: {
      primary: { name: string; durationMins: number; price: number; taxPercent: number; staff: string; resource: string };
      secondary: { name: string; durationMins: number; price: number; taxPercent: number; staff: string; resource: string };
    };
    scheduling: {
      useCurrentDate: boolean;
      useCurrentTime: boolean;
      dateFormat: string;
      timeSlotStrategy: string;
    };
  };
  validationRules: Array<{
    id: string;
    screen: string;
    description: string;
    alertOn: string;
  }>;
}

const candidatePaths = [
  typeof __dirname !== 'undefined' ? path.resolve(__dirname, 'environments.json') : '',
  path.resolve(process.cwd(), 'config', 'environments.json'),
  path.resolve(process.cwd(), 'environments.json'),
].filter(Boolean);

const configPath = candidatePaths.find((p) => fs.existsSync(p));
if (!configPath) {
  throw new Error(`Could not locate environments.json. Checked: ${candidatePaths.join(', ')}`);
}
const rawConfig: EnvironmentsFile = JSON.parse(fs.readFileSync(configPath, 'utf-8'));

/** Normalizes user-supplied environment aliases (`live` -> `prod`, case-insensitive). */
export function normalizeEnvKey(input?: string): EnvKey {
  const value = (input ?? rawConfig.defaultEnv).trim().toLowerCase();
  if (value === 'live' || value === 'production' || value === 'prod') return 'prod';
  if (value === 'qa') return 'qa';
  if (value === 'dev' || value === 'development') return 'dev';
  throw new Error(`Unsupported environment "${input}". Valid options: qa, dev, prod (or live).`);
}

/** Resolves full environment settings with optional process.env overrides. */
export function resolveEnv(envInput?: string): ResolvedEnv {
  const key = normalizeEnvKey(envInput ?? process.env.ENV ?? process.env.TEST_ENV);
  const profile = rawConfig.environments[key];
  const baseUrl = (process.env.BASE_URL ?? profile.baseUrl).replace(/\/+$/, '');
  const loginUrl = process.env.LOGIN_URL ?? `${baseUrl}${profile.loginPath}`;

  const cookies = profile.cookies.map((c, idx) =>
    idx === 0
      ? {
          ...c,
          name: process.env.COOKIE_NAME ?? c.name,
          value: process.env.COOKIE_VALUE ?? c.value,
          domain: new URL(baseUrl).hostname,
        }
      : c
  );

  const outletId = process.env.OUTLET_ID ?? profile.outletId;

  return {
    ...profile,
    key,
    baseUrl,
    loginUrl,
    appointmentUrl: `${baseUrl}${profile.appointmentPath}`,
    reportsUrl: `${baseUrl}${profile.reportsPath}`,
    username: process.env.MIOSALON_USERNAME ?? profile.username,
    password: process.env.MIOSALON_PASSWORD ?? profile.password,
    outletId,
    cookies,
    manualCaptchaPause: process.env.MANUAL_CAPTCHA_PAUSE === 'true',
    sharedTestData: {
      ...rawConfig.sharedTestData,
      branch: {
        ...rawConfig.sharedTestData.branch,
        outletId,
      },
    },
    validationRules: rawConfig.validationRules,
  };
}

/** Returns dynamic current date and time strings matching MioSalon's UI format. */
export function getCurrentDateTimeLabels(now: Date = new Date()): { currentDate: string; currentTime: string } {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const day = String(now.getDate()).padStart(2, '0');
  const month = months[now.getMonth()];
  const year = now.getFullYear();

  const hours24 = now.getHours();
  const period = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 || 12;
  const mins = String(now.getMinutes()).padStart(2, '0');

  return {
    currentDate: `${day} ${month}, ${year}`,
    currentTime: `${hours12}:${mins} ${period}`,
  };
}

export const availableEnvs: EnvKey[] = ['qa', 'dev', 'prod'];
export const env: ResolvedEnv = resolveEnv();
