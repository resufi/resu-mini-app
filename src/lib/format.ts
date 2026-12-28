import { DECIMALS } from './units.ts';
import { t } from "../i18n/index.ts";

const ONE = 10n ** DECIMALS;

export function fmtAmount(
    units: bigint,
    maxFractionDigits = 2,
    decimals: bigint = DECIMALS,
): string {
    const one = decimals === DECIMALS ? ONE : 10n ** decimals;
    const negative = units < 0n;
    const abs = negative ? -units : units;
    const whole = abs / one;
    const frac = abs % one;

    let fracStr = frac.toString().padStart(Number(decimals), '0').slice(0, maxFractionDigits);
    fracStr = fracStr.replace(/0+$/, '');

    const wholeStr = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const body = fracStr ? `${wholeStr}.${fracStr}` : wholeStr;

    return negative ? `−${body}` : body;
}

export function parseAmount(
    input: string,
    decimals: bigint = DECIMALS,
): bigint | null {
    const one = decimals === DECIMALS ? ONE : 10n ** decimals;
    const cleaned = input.trim().replace(/\s/g, '');
    if (!cleaned) return null;

    let normalised: string;
    if (/^\d{1,3}(,\d{3})*(\.\d*)?$/.test(cleaned)) {
        normalised = cleaned.replace(/,/g, '');
    } else if (/^\d*\.?\d*$/.test(cleaned)) {
        normalised = cleaned;
    } else {
        return null;
    }

    const [whole = '0', frac = ''] = normalised.split('.');
    if (frac.length > Number(decimals)) return null;

    const units = BigInt(whole || '0') * one + BigInt((frac || '0').padEnd(Number(decimals), '0'));
    return units > 0n ? units : null;
}

export function fmtBps(bps: number): string {
    return `${bps / 100}%`;
}

/** A decimal fraction as a signed percentage: 0.0521 → "+5.21%". */
export function fmtApy(fraction: number): string {
    const pct = fraction * 100;
    const sign = pct < 0 ? '−' : '+';
    return `${sign}${Math.abs(pct).toFixed(2)}%`;
}

export function fmtDuration(seconds: number): string {
    const days = Math.round(seconds / 86400);
    if (days >= 1) return t("{count} days", { count: days });
    const hours = Math.round(seconds / 3600);
    return t("{count} hours", { count: hours });
}

export function shortAddress(a: string): string {
    return a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a;
}

export function toGram(units: bigint, rate: number): bigint {
    return (units * BigInt(Math.round(rate * 1e6))) / 1_000_000n;
}

export function sharePrice(totalAssets: bigint, totalShares: bigint): string {
    if (totalShares === 0n) return '1.0000';
    const scaled = (totalAssets * 10000n) / totalShares;
    return `${scaled / 10000n}.${(scaled % 10000n).toString().padStart(4, '0')}`;
}

/** Keeps only digits and one decimal point; a comma becomes a point. */
export function amountInput(value: string): string {
	const s = value.replace(/,/g, ".").replace(/[^\d.]/g, "");
	const dot = s.indexOf(".");
	return dot === -1 ? s : s.slice(0, dot + 1) + s.slice(dot + 1).replace(/\./g, "");
}
