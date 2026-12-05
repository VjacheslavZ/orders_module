import {
  BadRequestException,
  NotFoundException,
  NotImplementedException,
} from '@nestjs/common';
import { CouponNotApplicableError } from '../../modules/orders/pricing/pricing.js';
import {
  BusinessRuleError,
  ConflictError,
  NotFoundError,
  RequestValidationError,
} from './app-error.js';
import { toApiError } from './to-api-error.js';

describe('toApiError', () => {
  it.each([
    [new NotFoundError('THING_NOT_FOUND', 'No thing'), 404],
    [new ConflictError('OUT_OF_STOCK', 'Sold out'), 409],
    [new BusinessRuleError('COUPON_EXPIRED', 'Expired'), 422],
  ])('maps %s to its status and code', (error, statusCode) => {
    expect(toApiError(error)).toEqual({
      statusCode,
      code: error.code,
      message: error.message,
    });
  });

  it('maps domain errors thrown from pure code', () => {
    expect(toApiError(new CouponNotApplicableError('TECH15'))).toEqual({
      statusCode: 422,
      code: 'COUPON_NOT_APPLICABLE',
      message: 'Coupon TECH15 does not apply to any item in this order',
      details: [
        { path: 'couponCode', message: 'Matches no item in the basket' },
      ],
    });
  });

  it('keeps validation details and summarises them in the message', () => {
    const error = new RequestValidationError([
      { path: 'email', message: 'Invalid email' },
      { path: 'items.0.quantity', message: 'Too small' },
      { path: '', message: 'Bad request' },
    ]);

    expect(toApiError(error)).toEqual({
      statusCode: 400,
      code: 'VALIDATION_FAILED',
      message: 'email: Invalid email; items.0.quantity: Too small; Bad request',
      details: error.details,
    });
  });

  it.each([
    [new NotFoundException('Cannot GET /x'), 404, 'NOT_FOUND', 'Cannot GET /x'],
    [new NotImplementedException('Soon'), 501, 'NOT_IMPLEMENTED', 'Soon'],
    [
      new BadRequestException(['a is wrong', 'b is wrong']),
      400,
      'BAD_REQUEST',
      'a is wrong; b is wrong',
    ],
  ])(
    'maps Nest HTTP exceptions by status (%s)',
    (error, statusCode, code, message) => {
      expect(toApiError(error)).toEqual({ statusCode, code, message });
    },
  );

  it.each([new Error('connection refused at 10.0.0.5'), 'a string', null])(
    'hides unexpected errors behind a generic 500 (%s)',
    (thrown) => {
      expect(toApiError(thrown)).toEqual({
        statusCode: 500,
        code: 'INTERNAL_ERROR',
        message: 'Internal server error',
      });
    },
  );
});
