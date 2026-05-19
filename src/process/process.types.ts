import { ApiProperty } from '@nestjs/swagger';

export const INSUFFICIENT_FUNDS_CODE = 100;
export const INSUFFICIENT_FUNDS_MESSAGE =
  'Player has not enough funds to process an action';

export class ProcessTransaction {
  @ApiProperty({
    description: 'Action identifier',
    example: '550e8400-e29b-41d4-a716-446655440000',
  })
  action_id: string;

  @ApiProperty({
    description: 'Transaction ID',
    example: 'tx_12345',
  })
  tx_id: string;
}

export class ProcessBalanceResponse {
  @ApiProperty({
    description: 'Current player balance in cents',
    type: 'integer',
    example: 50000,
  })
  balance: number;
}

export class ProcessActionsResponse extends ProcessBalanceResponse {
  @ApiProperty({
    description: 'Game round ID',
    example: 'round_12345',
  })
  game_id: string;

  @ApiProperty({
    description: 'Array of processed transactions',
    type: [ProcessTransaction],
  })
  transactions: ProcessTransaction[];
}

export type ProcessResponse = ProcessBalanceResponse | ProcessActionsResponse;
