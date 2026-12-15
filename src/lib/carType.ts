import type { Deal } from './api';

/** Car types the "Car type" filter offers, in the order it lists them. */
export const CAR_TYPES = [
  'Economy',
  'Compact',
  'Mid-size',
  'Standard',
  'Full-size',
  'Premium and luxury',
  'Compact SUV',
  'Mid-size SUV',
  'Standard SUV',
  'Full-size SUV',
  'Large SUV',
  'Minivan',
  'Passenger van',
  'Cargo van',
  'Pickup truck',
  'Convertible',
  'Special',
  'Other',
] as const;
export type CarType = (typeof CAR_TYPES)[number];

/**
 * The "Car type" filter's groups, as priceline.com lists them: Car, SUV and Van open into their
 * sizes; the rest stand on their own under "More". Every car type is in exactly one group.
 */
export const CAR_TYPE_GROUPS: ReadonlyArray<{ name: string; types: readonly CarType[] }> = [
  { name: 'Car', types: ['Economy', 'Compact', 'Mid-size', 'Standard', 'Full-size', 'Premium and luxury'] },
  { name: 'SUV', types: ['Compact SUV', 'Mid-size SUV', 'Standard SUV', 'Full-size SUV', 'Large SUV'] },
  { name: 'Van', types: ['Minivan', 'Passenger van', 'Cargo van'] },
  { name: 'More', types: ['Pickup truck', 'Convertible', 'Special', 'Other'] },
];

/**
 * The car model a deal names ("Toyota RAV4"), for the "Car model" filter: `key` matches the same
 * model however it is written, `label` is how the filter shows it. Null when the offer names no
 * model ("Vehicle determined at pick-up", "Manager's special").
 */
export function carModelOf(d: Pick<Deal, 'vehicleName'>): { key: string; label: string } | null {
  const name = d.vehicleName
    .replace(/\s+or similar.*$/i, '')
    .replace(/\s*\(.*\)\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!/[a-z]/i.test(name)) return null;
  if (/determined|choice|special|mystery|surprise|any make|unknown|^car$|^vehicle$/i.test(name)) return null;
  // Words with a digit are model codes, written in capitals ("Rav4" -> "RAV4", "Cx-50" -> "CX-50"),
  // and so are drive and trim short forms ("Awd" -> "AWD").
  const label = name
    .split(' ')
    .map((w) => (/\d|^(awd|fwd|rwd|ev|gt|hd)$/i.test(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ');
  return { key: label.toLowerCase(), label };
}

/** ACRISS 1st letter (size) for cars. */
const CAR_SIZE: Record<string, CarType> = {
  M: 'Economy',
  N: 'Economy',
  E: 'Economy',
  H: 'Economy',
  C: 'Compact',
  D: 'Compact',
  I: 'Mid-size',
  J: 'Mid-size',
  S: 'Standard',
  R: 'Standard',
  F: 'Full-size',
  G: 'Full-size',
  P: 'Premium and luxury',
  U: 'Premium and luxury',
  L: 'Premium and luxury',
  W: 'Premium and luxury',
  X: 'Special',
};

/** ACRISS 1st letter (size) for SUVs. */
const SUV_SIZE: Record<string, CarType> = {
  M: 'Compact SUV',
  N: 'Compact SUV',
  E: 'Compact SUV',
  H: 'Compact SUV',
  C: 'Compact SUV',
  D: 'Compact SUV',
  I: 'Mid-size SUV',
  J: 'Mid-size SUV',
  S: 'Standard SUV',
  R: 'Standard SUV',
  F: 'Full-size SUV',
  G: 'Full-size SUV',
  P: 'Full-size SUV',
  U: 'Full-size SUV',
  L: 'Full-size SUV',
  W: 'Full-size SUV',
  O: 'Full-size SUV',
};

/**
 * The car type a deal is listed under. VanScan's own classes win (a 7-seat SUV is a Large SUV
 * everywhere); otherwise the vehicle code says size and body ("ICAR" mid-size car, "IFAR"
 * mid-size SUV, "PPAR" pickup); without a code, the category wording.
 */
export function carTypeOf(d: Pick<Deal, 'vehicleClass' | 'sipp' | 'category'>): CarType {
  if (d.vehicleClass === 'PASSENGER_VAN') return 'Passenger van';
  if (d.vehicleClass === 'MINIVAN') return 'Minivan';
  if (d.vehicleClass === 'LARGE_SUV') return 'Large SUV';
  const code = (d.sipp ?? '').toUpperCase();
  if (/^[A-Z]{4}$/.test(code)) {
    const [size, body] = [code[0], code[1]];
    if (body === 'P' || body === 'Q') return 'Pickup truck';
    if (body === 'K') return 'Cargo van';
    if (body === 'V') return 'Passenger van';
    if (body === 'M') return 'Minivan';
    if (body === 'T' || body === 'N') return 'Convertible';
    if (body === 'F' || body === 'G' || body === 'J') return SUV_SIZE[size] ?? 'Mid-size SUV';
    if (CAR_SIZE[size]) return CAR_SIZE[size];
  }
  const c = d.category.toLowerCase();
  if (/pickup|truck/.test(c)) return 'Pickup truck';
  if (/suv|crossover/.test(c)) return 'Mid-size SUV';
  if (/cargo|commercial/.test(c)) return 'Cargo van';
  if (/economy|mini\b/.test(c)) return 'Economy';
  if (/compact/.test(c)) return 'Compact';
  if (/intermediate|mid-?size/.test(c)) return 'Mid-size';
  if (/standard/.test(c)) return 'Standard';
  if (/full-?size/.test(c)) return 'Full-size';
  if (/premium|luxury/.test(c)) return 'Premium and luxury';
  return 'Other';
}
