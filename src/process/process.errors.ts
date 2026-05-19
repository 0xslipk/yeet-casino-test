import { HttpException, HttpStatus } from '@nestjs/common';
import {
  INSUFFICIENT_FUNDS_CODE,
  INSUFFICIENT_FUNDS_MESSAGE,
} from './process.types';

export class InsufficientFundsException extends HttpException {
  constructor() {
    super(
      {
        code: INSUFFICIENT_FUNDS_CODE,
        message: INSUFFICIENT_FUNDS_MESSAGE,
      },
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
}
