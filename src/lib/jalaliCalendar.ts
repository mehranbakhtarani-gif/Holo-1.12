/**
 * Exact Jalali (Solar Hijri / Shamsi) Calendar & Leap-Year Arithmetic Module
 *
 * Implements the standard Iranian astronomical/Borkowski JDN algorithm accurate across
 * centuries (verified for 1300–1500 SH, including leap years 1395, 1399, 1403, 1408, 1412,
 * and non-leap years 1404, 1405, 1406, 1407).
 *
 * Prevents invalid Esfand 30 entries in non-leap years and eliminates multi-year drift in
 * Cheque Ras-Giri (راس‌گیری), interest/aging calculations, and fiscal-year boundaries.
 */

export interface JalaliDateParts {
  year: number;
  month: number;
  day: number;
}

export interface GregorianDateParts {
  year: number;
  month: number;
  day: number;
}

const JALALI_BREAKS = [
  -61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181,
  1210, 1635, 2060, 2097, 2192, 2262, 2324, 2394, 2456, 3178,
];

function div(a: number, b: number): number {
  return Math.trunc(a / b);
}

function mod(a: number, b: number): number {
  return a - Math.trunc(a / b) * b;
}

function jalCal(jy: number): { leap: number; gy: number; march: number } {
  const bl = JALALI_BREAKS.length;
  const gy = jy + 621;
  let leapJ = -14;
  let jp = JALALI_BREAKS[0];
  let jm = 0;
  let jump = 0;

  if (jy < jp || jy >= JALALI_BREAKS[bl - 1]) {
    throw new RangeError(`Jalali year out of supported astronomical range: ${jy}`);
  }

  for (let i = 1; i < bl; i++) {
    jm = JALALI_BREAKS[i];
    jump = jm - jp;
    if (jy < jm) break;
    leapJ = leapJ + div(jump, 33) * 8 + div(mod(jump, 33), 4);
    jp = jm;
  }

  let n = jy - jp;
  leapJ = leapJ + div(n, 33) * 8 + div(mod(n, 33) + 3, 4);
  if (mod(jump, 33) === 4 && jump - n === 4) {
    leapJ += 1;
  }

  const leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150;
  const march = 20 + leapJ - leapG;

  if (jump - n < 6) {
    n = n - jump + div(jump + 4, 33) * 33;
  }
  let leap = mod(mod(n + 1, 33) - 1, 4);
  if (leap === -1) {
    leap = 4;
  }

  return { leap, gy, march };
}

function g2d(gy: number, gm: number, gd: number): number {
  let d =
    div((gy + div(gm - 8, 6) + 100100) * 1461, 4) +
    div(153 * mod(gm + 9, 12) + 2, 5) +
    gd -
    34840408;
  d = d - div(div(gy + 100100 + div(gm - 8, 6), 100) * 3, 4) + 752;
  return d;
}

function d2g(jdn: number): GregorianDateParts {
  let j = 4 * jdn + 139361631;
  j = j + div(div(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908;
  const i = div(mod(j, 1461), 4) * 5 + 308;
  const day = div(mod(i, 153), 5) + 1;
  const month = mod(div(i, 153), 12) + 1;
  const year = div(j, 1461) - 100100 + div(8 - month, 6);
  return { year, month, day };
}

/**
 * Returns true if the given Shamsi (Jalali) year is a leap year (Esfand has 30 days).
 * Examples: 1399 -> true, 1403 -> true, 1404 -> false, 1405 -> false, 1408 -> true.
 */
export function isJalaliLeapYear(year: number): boolean {
  if (!Number.isInteger(year) || year < 1 || year > 3177) return false;
  return jalCal(year).leap === 0;
}

/**
 * Exact length in days of a Shamsi month (1..12) in a specific Shamsi year.
 */
export function getJalaliMonthLength(year: number, month: number): number {
  if (month >= 1 && month <= 6) return 31;
  if (month >= 7 && month <= 11) return 30;
  if (month === 12) return isJalaliLeapYear(year) ? 30 : 29;
  return 0;
}

export function normalizePersianDateDigits(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

export function parseShamsiDate(date: string): JalaliDateParts | null {
  const normalized = normalizePersianDateDigits(date);
  const match = /^(\d{4})\/(\d{2})\/(\d{2})$/.exec(normalized);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isInteger(year) || year < 1200 || year > 1600) return null;
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  const maxDay = getJalaliMonthLength(year, month);
  if (!Number.isInteger(day) || day < 1 || day > maxDay) return null;
  return { year, month, day };
}

export function isValidJalaliDate(date: string): boolean {
  const parsed = parseShamsiDate(date);
  return parsed !== null && parsed.year >= 1300 && parsed.year <= 1500;
}

export function jalaliToJdn(year: number, month: number, day: number): number {
  const r = jalCal(year);
  return g2d(r.gy, 3, r.march) + (month - 1) * 31 - div(month, 7) * (month - 7) + day - 1;
}

export function jdnToJalali(jdn: number): JalaliDateParts {
  const gy = d2g(jdn).year;
  let jy = gy - 621;
  const r = jalCal(jy);
  const jdn1f = g2d(gy, 3, r.march);
  let k = jdn - jdn1f;

  if (k >= 0) {
    if (k <= 185) {
      const month = 1 + div(k, 31);
      const day = mod(k, 31) + 1;
      return { year: jy, month, day };
    }
    k -= 186;
  } else {
    jy -= 1;
    k += 179;
    if (r.leap === 1) k += 1;
  }

  const month = 7 + div(k, 30);
  const day = mod(k, 30) + 1;
  return { year: jy, month, day };
}

export function jalaliToGregorian(year: number, month: number, day: number): GregorianDateParts {
  return d2g(jalaliToJdn(year, month, day));
}

export function gregorianToJalali(year: number, month: number, day: number): JalaliDateParts {
  return jdnToJalali(g2d(year, month, day));
}

export function formatJalaliDate(parts: JalaliDateParts): string {
  return `${String(parts.year).padStart(4, '0')}/${String(parts.month).padStart(2, '0')}/${String(parts.day).padStart(2, '0')}`;
}

export function shamsiDateToJdn(shamsiDate: string): number {
  const parsed = parseShamsiDate(shamsiDate);
  if (!parsed) return 0;
  return jalaliToJdn(parsed.year, parsed.month, parsed.day);
}

export function jdnToShamsiDate(jdn: number): string {
  if (!Number.isFinite(jdn) || jdn <= 0) return '1405/01/01';
  return formatJalaliDate(jdnToJalali(Math.round(jdn)));
}

export function diffShamsiDays(fromShamsi: string, toShamsi: string): number {
  const a = shamsiDateToJdn(fromShamsi);
  const b = shamsiDateToJdn(toShamsi);
  if (a === 0 || b === 0) return 0;
  return b - a;
}

/**
 * Returns the exact final calendar day of a Shamsi fiscal year (`YYYY/12/30` in leap years, `YYYY/12/29` otherwise).
 */
export function getFiscalYearEndShamsiDate(fiscalYear: string): string {
  const y = Number(normalizePersianDateDigits(fiscalYear));
  if (!Number.isInteger(y) || y < 1200 || y > 1600) return `${fiscalYear}/12/29`;
  const lastEsfandDay = getJalaliMonthLength(y, 12);
  return `${String(y).padStart(4, '0')}/12/${String(lastEsfandDay).padStart(2, '0')}`;
}
