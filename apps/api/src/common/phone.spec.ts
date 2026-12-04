import { BadRequestException } from '@nestjs/common';
import { normalizeNepalMobile } from './phone';

describe('normalizeNepalMobile', () => {
  it.each([
    ['9841234567', '9841234567'], ['984-123-4567', '9841234567'], ['+977 984 1234567', '9841234567'],
    ['977 9841234567', '9841234567'], ['00977-9841234567', '9841234567'], ['(980) 1234567', '9801234567'], ['9612345678', '9612345678'],
  ])('accepts %s', (input, expected) => expect(normalizeNepalMobile(input)).toBe(expected));
  it.each(['', '12345', '014123456', '9141234567', '984123456', '98412345678', 'abcdefghij', '+9779841234', '+1 415 555 2671'])('rejects %j', (input) =>
    expect(() => normalizeNepalMobile(input)).toThrow(BadRequestException));
});
