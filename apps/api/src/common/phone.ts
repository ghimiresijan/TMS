import { BadRequestException } from '@nestjs/common';

/** Normalises a Nepal mobile number to its 10 digits (e.g. "+977 984-1234567" -> "9841234567"). */
export function normalizeNepalMobile(input: string): string {
  let d = input.replace(/[\s\-().]/g, '');
  if (d.startsWith('+')) {
    // An explicit "+" makes the country code certain: it must be Nepal's, and it is always stripped.
    if (!d.startsWith('+977')) throw new BadRequestException('Invalid Nepal mobile number');
    d = d.slice(4);
  } else if (d.startsWith('00977')) d = d.slice(5);
  else if (d.startsWith('977') && d.length === 13) d = d.slice(3); // bare "977" is only a prefix when the length proves it
  if (!/^9[6-8][0-9]{8}$/.test(d)) throw new BadRequestException('Invalid Nepal mobile number');
  return d;
}
